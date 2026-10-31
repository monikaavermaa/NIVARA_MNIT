const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const BASIC = 1;
const ref = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
const units = (n) => ethers.parseEther(String(n));

async function deploy() {
  const [admin, alice, bob, mallory, treasury, carol] = await ethers.getSigners();
  const kyc = await (await ethers.getContractFactory("KYCRegistry")).deploy(admin.address);
  const tinr = await (await ethers.getContractFactory("TestINR")).deploy(admin.address);
  const token = await (await ethers.getContractFactory("NivaraAssetToken")).deploy(admin.address, await kyc.getAddress(), "ipfs://demo/{id}.json");
  const market = await (await ethers.getContractFactory("FractionalMarket")).deploy(await token.getAddress(), await tinr.getAddress(), treasury.address);
  await token.setExempt(await market.getAddress(), true);

  const expiry = (await time.latest()) + 365 * 24 * 3600;
  await kyc.setVerified(alice.address, BASIC, expiry, ref("alice-kyc"));
  await kyc.setVerified(bob.address, BASIC, expiry, ref("bob-kyc"));
  await kyc.setVerified(carol.address, BASIC, expiry, ref("carol-kyc"));

  // Series 1 = DEMO gold lot, 1 unit = 0.01 g, price 75 tINR
  await token.createSeries(1, "DEMO Gold Lot GL-2026-0001", ref("GOLD:GL-2026-0001"), 10_000, units(75));
  await token.mint(await market.getAddress(), 1, 5_000);
  for (const s of [alice, bob, mallory, carol]) {
    await tinr.connect(s).faucet();
    await tinr.connect(s).approve(await market.getAddress(), ethers.MaxUint256);
    await token.connect(s).setApprovalForAll(await market.getAddress(), true);
  }
  return { admin, alice, bob, mallory, treasury, carol, kyc, tinr, token, market, expiry };
}

describe("KYC compliance", () => {
  it("lets a verified wallet buy fractions in the primary market", async () => {
    const { alice, token, market, tinr, treasury } = await deploy();
    await expect(market.connect(alice).buyPrimary(1, 10)).to.emit(market, "PrimaryBought").withArgs(alice.address, 1, 10, units(750));
    expect(await token.balanceOf(alice.address, 1)).to.equal(10);
    expect(await tinr.balanceOf(treasury.address)).to.equal(units(750));
  });

  it("blocks an unverified wallet from buying", async () => {
    const { mallory, market, token } = await deploy();
    await expect(market.connect(mallory).buyPrimary(1, 10)).to.be.revertedWithCustomError(token, "NotKYCVerified").withArgs(mallory.address);
  });

  it("blocks peer transfers to an unverified wallet", async () => {
    const { alice, mallory, market, token } = await deploy();
    await market.connect(alice).buyPrimary(1, 10);
    await expect(token.connect(alice).safeTransferFrom(alice.address, mallory.address, 1, 1, "0x"))
      .to.be.revertedWithCustomError(token, "NotKYCVerified");
  });

  it("blocks frozen and expired wallets", async () => {
    const { alice, bob, kyc, market, token } = await deploy();
    await market.connect(alice).buyPrimary(1, 10);
    await kyc.setFrozen(bob.address, true);
    await expect(token.connect(alice).safeTransferFrom(alice.address, bob.address, 1, 1, "0x")).to.be.revertedWithCustomError(token, "NotKYCVerified");
    await kyc.setFrozen(bob.address, false);
    await time.increase(366 * 24 * 3600);
    await expect(token.connect(alice).safeTransferFrom(alice.address, bob.address, 1, 1, "0x")).to.be.revertedWithCustomError(token, "NotKYCVerified");
  });

  it("only KYC_ROLE can verify wallets", async () => {
    const { mallory, kyc, expiry } = await deploy();
    await expect(kyc.connect(mallory).setVerified(mallory.address, BASIC, expiry, ref("x"))).to.be.revertedWithCustomError(kyc, "AccessControlUnauthorizedAccount");
  });
});

describe("Collateral and mint guardrails", () => {
  it("rejects a second series over the same collateral reference", async () => {
    const { token } = await deploy();
    await expect(token.createSeries(2, "Second claim on same lot", ref("GOLD:GL-2026-0001"), 100, units(75)))
      .to.be.revertedWithCustomError(token, "DuplicateCollateralReference")
      .withArgs(ref("GOLD:GL-2026-0001"), 1);
  });

  it("caps minting at maxSupply", async () => {
    const { token, admin } = await deploy();
    await expect(token.mint(admin.address, 1, 5_001)).to.be.revertedWithCustomError(token, "MaxSupplyExceeded").withArgs(1, 5_001, 5_000);
  });

  it("restricts minting and series creation to ISSUER_ROLE", async () => {
    const { token, mallory } = await deploy();
    await expect(token.connect(mallory).mint(mallory.address, 1, 1)).to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
    await expect(token.connect(mallory).createSeries(9, "x", ref("y"), 1, 1)).to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
  });
});

describe("Guardian pause (approval-gated mitigation)", () => {
  it("only GUARDIAN_ROLE can pause", async () => {
    const { token, alice } = await deploy();
    await expect(token.connect(alice).pauseSeries(1, ref("FND-1"))).to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount");
  });

  it("pausing blocks buys and transfers; unpausing restores them", async () => {
    const { token, market, alice, bob, admin } = await deploy();
    await market.connect(alice).buyPrimary(1, 5);
    await expect(token.connect(admin).pauseSeries(1, ref("FND-1"))).to.emit(token, "SeriesPaused").withArgs(1, admin.address, ref("FND-1"));
    await expect(market.connect(bob).buyPrimary(1, 1)).to.be.revertedWithCustomError(token, "SeriesIsPaused");
    await expect(token.connect(alice).safeTransferFrom(alice.address, bob.address, 1, 1, "0x")).to.be.revertedWithCustomError(token, "SeriesIsPaused");
    await token.connect(admin).unpauseSeries(1);
    await market.connect(bob).buyPrimary(1, 1);
    expect(await token.balanceOf(bob.address, 1)).to.equal(1);
  });
});

describe("Secondary listings", () => {
  it("escrows, partially fills with a 0.25% fee, and cancels", async () => {
    const { token, market, tinr, alice, bob, treasury } = await deploy();
    await market.connect(alice).buyPrimary(1, 20);
    const aliceBefore = await tinr.balanceOf(alice.address);
    await market.connect(alice).list(1, 20, units(80));
    expect(await token.balanceOf(alice.address, 1)).to.equal(0);

    await expect(market.connect(bob).fill(1, 5)).to.emit(market, "Filled").withArgs(1, bob.address, 5, units(400), units(1));
    expect(await token.balanceOf(bob.address, 1)).to.equal(5);
    expect(await tinr.balanceOf(alice.address)).to.equal(aliceBefore + units(399));
    expect(await tinr.balanceOf(treasury.address)).to.equal(units(1500) + units(1));

    await expect(market.connect(bob).cancel(1)).to.be.revertedWithCustomError(market, "NotSeller");
    await market.connect(alice).cancel(1);
    expect(await token.balanceOf(alice.address, 1)).to.equal(15);
    await expect(market.connect(bob).fill(1, 1)).to.be.revertedWithCustomError(market, "ListingInactive");
  });

  it("faucet enforces a daily cooldown", async () => {
    const { tinr, alice } = await deploy();
    await expect(tinr.connect(alice).faucet()).to.be.revertedWithCustomError(tinr, "FaucetCooldown");
  });
});
