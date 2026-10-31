// Deploys the DEMO contracts and writes addresses + ABIs for the web app.
// Usage: npx hardhat run scripts/deploy.js --network localhost|sepolia|amoy
const { ethers, network, artifacts } = require("hardhat");
const fs = require("fs");
const path = require("path");

const ref = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));

// Normalised collateral references MUST match the app's normaliseRef() (app/src/lib/normalise.ts).
const SERIES = [
  { id: 1, name: "Kanak Gold Pool A — KGA (DEMO, 0.01 g/unit)", ref: "GOLD_LOT:GL20260001", max: 900_000, price: "78", mint: 100_000 },
  { id: 2, name: "JPR Office A Fractions — JOFA (DEMO, 1/10,000 share)", ref: "PARCEL:RJJPRMALVIYANAGAR1142A", max: 10_000, price: "2500", mint: 5_000 },
  { id: 3, name: "PCHF 8.90% 2029 Wrapper — PCHF29 (DEMO, ₹1,000 face/unit)", ref: "BOND:DEMOIN0PCHF29", max: 20_000, price: "1012", mint: 10_000 },
];

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Network ${network.name} (chainId ${network.config.chainId}) deployer ${deployer.address}`);

  const kyc = await (await ethers.getContractFactory("KYCRegistry")).deploy(deployer.address);
  await kyc.waitForDeployment();
  const tinr = await (await ethers.getContractFactory("TestINR")).deploy(deployer.address);
  await tinr.waitForDeployment();
  const token = await (await ethers.getContractFactory("NivaraAssetToken")).deploy(deployer.address, await kyc.getAddress(), "ipfs://demo/{id}.json");
  await token.waitForDeployment();
  const treasury = process.env.TREASURY_ADDRESS || deployer.address;
  const market = await (await ethers.getContractFactory("FractionalMarket")).deploy(await token.getAddress(), await tinr.getAddress(), treasury);
  await market.waitForDeployment();
  await (await token.setExempt(await market.getAddress(), true)).wait();

  for (const s of SERIES) {
    await (await token.createSeries(s.id, s.name, ref(s.ref), s.max, ethers.parseEther(s.price))).wait();
    await (await token.mint(await market.getAddress(), s.id, s.mint)).wait();
    console.log(`  series ${s.id}: ${s.name}`);
  }

  const out = {
    network: network.name,
    chainId: network.config.chainId,
    deployedAt: new Date().toISOString(),
    addresses: {
      KYCRegistry: await kyc.getAddress(),
      TestINR: await tinr.getAddress(),
      NivaraAssetToken: await token.getAddress(),
      FractionalMarket: await market.getAddress(),
    },
    series: SERIES.map(({ id, name, ref: r }) => ({ id, name, collateralRef: r })),
    abis: {},
  };
  for (const name of Object.keys(out.addresses)) out.abis[name] = (await artifacts.readArtifact(name)).abi;

  if (network.name === "hardhat") {
    console.log("In-process 'hardhat' network is ephemeral: NOT writing a deployment file (use --network localhost or sepolia).");
    console.log(out.addresses);
    return;
  }
  const target = path.join(__dirname, "..", "..", "app", "src", "config", `deployment.${network.config.chainId}.json`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(out, null, 2));
  console.log(`Wrote ${target}`);
  console.log(out.addresses);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
