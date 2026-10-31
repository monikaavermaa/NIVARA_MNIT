// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title KYCRegistry (DEMO / SIMULATED KYC)
/// @notice Stores the outcome of a *simulated* KYC check. Only a hash of the
///         off-chain record is stored; no personal data is ever written on-chain.
contract KYCRegistry is AccessControl {
    bytes32 public constant KYC_ROLE = keccak256("KYC_ROLE");

    enum Tier { None, Basic, Full }

    struct Record {
        bool verified;
        bool frozen;
        Tier tier;
        uint64 expiry;
        bytes32 kycHash;
    }

    mapping(address => Record) private _records;

    event Verified(address indexed wallet, Tier tier, uint64 expiry, bytes32 kycHash);
    event Revoked(address indexed wallet);
    event Frozen(address indexed wallet, bool frozen);

    error InvalidTier();
    error ExpiryInPast();

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(KYC_ROLE, admin);
    }

    function setVerified(address wallet, Tier tier, uint64 expiry, bytes32 kycHash) external onlyRole(KYC_ROLE) {
        if (tier == Tier.None) revert InvalidTier();
        if (expiry <= block.timestamp) revert ExpiryInPast();
        Record storage r = _records[wallet];
        r.verified = true;
        r.tier = tier;
        r.expiry = expiry;
        r.kycHash = kycHash;
        emit Verified(wallet, tier, expiry, kycHash);
    }

    function revoke(address wallet) external onlyRole(KYC_ROLE) {
        delete _records[wallet];
        emit Revoked(wallet);
    }

    function setFrozen(address wallet, bool frozen) external onlyRole(KYC_ROLE) {
        _records[wallet].frozen = frozen;
        emit Frozen(wallet, frozen);
    }

    function recordOf(address wallet) external view returns (Record memory) {
        return _records[wallet];
    }

    /// @notice True when the wallet passed (simulated) KYC, is not frozen and the check has not expired.
    function isAllowed(address wallet) public view returns (bool) {
        Record storage r = _records[wallet];
        return r.verified && !r.frozen && r.expiry > block.timestamp;
    }
}

/// @title TestINR (tINR) — DEMO stablecoin with NO real-world value.
/// @notice Testnet-only settlement token for the prototype marketplace.
contract TestINR is ERC20, Ownable {
    uint256 public constant FAUCET_AMOUNT = 10_000 ether; // 10,000 tINR
    uint256 public constant FAUCET_COOLDOWN = 1 days;

    mapping(address => uint256) public lastFaucetAt;

    error FaucetCooldown(uint256 availableAt);

    constructor(address owner_) ERC20("Test INR (DEMO, no value)", "tINR") Ownable(owner_) {}

    function faucet() external {
        uint256 last = lastFaucetAt[msg.sender];
        if (last != 0 && block.timestamp < last + FAUCET_COOLDOWN) {
            revert FaucetCooldown(last + FAUCET_COOLDOWN);
        }
        lastFaucetAt[msg.sender] = block.timestamp;
        _mint(msg.sender, FAUCET_AMOUNT);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}

/// @title NivaraAssetToken — fractional RWA token series (DEMO, testnet only)
/// @notice One ERC-1155 id = one token series over one (synthetic) real-world asset.
///         Guardrails enforced on-chain:
///           1. Every transfer between non-exempt wallets requires simulated KYC.
///           2. A collateral reference (hash of a normalised parcel / gold-lot / bond-collateral id)
///              can back at most ONE series in this contract.
///           3. Minting is capped at maxSupply and restricted to ISSUER_ROLE.
///           4. GUARDIAN_ROLE can pause a series (blocks mint + transfer); pausing needs an
///              explicit transaction signed by the guardian wallet — never automatic.
contract NivaraAssetToken is ERC1155, AccessControl {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant GUARDIAN_ROLE = keccak256("GUARDIAN_ROLE");

    struct Series {
        string name;
        bytes32 collateralRefHash;
        uint256 maxSupply;
        uint256 minted;
        uint256 pricePerUnit; // in tINR base units (18 decimals)
        bool paused;
        bool exists;
    }

    KYCRegistry public immutable kyc;
    mapping(uint256 => Series) public series;
    mapping(bytes32 => uint256) public seriesByCollateral; // refHash => seriesId (0 = none)
    mapping(address => bool) public exempt; // protocol contracts (market, treasury)

    event SeriesCreated(uint256 indexed id, string name, bytes32 indexed collateralRefHash, uint256 maxSupply, uint256 pricePerUnit);
    event SeriesPaused(uint256 indexed id, address indexed guardian, bytes32 findingRef);
    event SeriesUnpaused(uint256 indexed id, address indexed guardian);
    event ExemptSet(address indexed account, bool exempt);

    error SeriesExists(uint256 id);
    error UnknownSeries(uint256 id);
    error InvalidSeriesId();
    error DuplicateCollateralReference(bytes32 refHash, uint256 existingSeriesId);
    error MaxSupplyExceeded(uint256 id, uint256 requested, uint256 remaining);
    error SeriesIsPaused(uint256 id);
    error NotKYCVerified(address account);

    constructor(address admin, KYCRegistry kyc_, string memory uri_) ERC1155(uri_) {
        kyc = kyc_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(ISSUER_ROLE, admin);
        _grantRole(GUARDIAN_ROLE, admin);
    }

    function setExempt(address account, bool isExempt) external onlyRole(DEFAULT_ADMIN_ROLE) {
        exempt[account] = isExempt;
        emit ExemptSet(account, isExempt);
    }

    function createSeries(
        uint256 id,
        string calldata name,
        bytes32 collateralRefHash,
        uint256 maxSupply,
        uint256 pricePerUnit
    ) external onlyRole(ISSUER_ROLE) {
        if (id == 0) revert InvalidSeriesId();
        if (series[id].exists) revert SeriesExists(id);
        uint256 existing = seriesByCollateral[collateralRefHash];
        if (existing != 0) revert DuplicateCollateralReference(collateralRefHash, existing);
        series[id] = Series(name, collateralRefHash, maxSupply, 0, pricePerUnit, false, true);
        seriesByCollateral[collateralRefHash] = id;
        emit SeriesCreated(id, name, collateralRefHash, maxSupply, pricePerUnit);
    }

    function mint(address to, uint256 id, uint256 amount) external onlyRole(ISSUER_ROLE) {
        Series storage s = series[id];
        if (!s.exists) revert UnknownSeries(id);
        uint256 remaining = s.maxSupply - s.minted;
        if (amount > remaining) revert MaxSupplyExceeded(id, amount, remaining);
        s.minted += amount;
        _mint(to, id, amount, "");
    }

    /// @param findingRef keccak256 of the off-chain Nivara finding id that justified the pause.
    function pauseSeries(uint256 id, bytes32 findingRef) external onlyRole(GUARDIAN_ROLE) {
        if (!series[id].exists) revert UnknownSeries(id);
        series[id].paused = true;
        emit SeriesPaused(id, msg.sender, findingRef);
    }

    function unpauseSeries(uint256 id) external onlyRole(GUARDIAN_ROLE) {
        if (!series[id].exists) revert UnknownSeries(id);
        series[id].paused = false;
        emit SeriesUnpaused(id, msg.sender);
    }

    function priceOf(uint256 id) external view returns (uint256) {
        return series[id].pricePerUnit;
    }

    function _checkParty(address account) internal view {
        if (account == address(0) || exempt[account]) return;
        if (!kyc.isAllowed(account)) revert NotKYCVerified(account);
    }

    function _update(address from, address to, uint256[] memory ids, uint256[] memory values) internal override {
        for (uint256 i = 0; i < ids.length; i++) {
            if (series[ids[i]].paused) revert SeriesIsPaused(ids[i]);
        }
        _checkParty(from);
        _checkParty(to);
        super._update(from, to, ids, values);
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC1155, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }
}

/// @title FractionalMarket — primary sale + simple peer listings (DEMO, testnet only, tINR has no value)
/// @notice Primary: buy units from the market's inventory at the series price.
///         Secondary: a seller escrows units in a listing; a buyer fills it atomically.
///         KYC is enforced by NivaraAssetToken on every token movement. Buy eligibility (the random-forest
///         model) runs off-chain in the app before an order is placed.
contract FractionalMarket is ERC1155Holder, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Listing {
        address seller;
        uint256 seriesId;
        uint256 unitsLeft;
        uint256 pricePerUnit;
        bool active;
    }

    NivaraAssetToken public immutable token;
    IERC20 public immutable tinr;
    address public immutable treasury;
    uint256 public constant FEE_BPS = 25; // 0.25%

    uint256 public nextListingId = 1;
    mapping(uint256 => Listing) public listings;

    event PrimaryBought(address indexed buyer, uint256 indexed seriesId, uint256 units, uint256 cost);
    event Listed(uint256 indexed listingId, address indexed seller, uint256 indexed seriesId, uint256 units, uint256 pricePerUnit);
    event Filled(uint256 indexed listingId, address indexed buyer, uint256 units, uint256 cost, uint256 fee);
    event Cancelled(uint256 indexed listingId);

    error ZeroUnits();
    error NotSeller();
    error ListingInactive();
    error NotEnoughUnits(uint256 requested, uint256 available);

    constructor(NivaraAssetToken token_, IERC20 tinr_, address treasury_) {
        token = token_;
        tinr = tinr_;
        treasury = treasury_;
    }

    function buyPrimary(uint256 seriesId, uint256 units) external nonReentrant {
        if (units == 0) revert ZeroUnits();
        uint256 available = token.balanceOf(address(this), seriesId);
        if (units > available) revert NotEnoughUnits(units, available);
        uint256 cost = token.priceOf(seriesId) * units;
        tinr.safeTransferFrom(msg.sender, treasury, cost);
        token.safeTransferFrom(address(this), msg.sender, seriesId, units, "");
        emit PrimaryBought(msg.sender, seriesId, units, cost);
    }

    function list(uint256 seriesId, uint256 units, uint256 pricePerUnit) external nonReentrant returns (uint256 id) {
        if (units == 0) revert ZeroUnits();
        token.safeTransferFrom(msg.sender, address(this), seriesId, units, "");
        id = nextListingId++;
        listings[id] = Listing(msg.sender, seriesId, units, pricePerUnit, true);
        emit Listed(id, msg.sender, seriesId, units, pricePerUnit);
    }

    function fill(uint256 listingId, uint256 units) external nonReentrant {
        Listing storage l = listings[listingId];
        if (!l.active) revert ListingInactive();
        if (units == 0) revert ZeroUnits();
        if (units > l.unitsLeft) revert NotEnoughUnits(units, l.unitsLeft);
        uint256 cost = l.pricePerUnit * units;
        uint256 fee = (cost * FEE_BPS) / 10_000;
        l.unitsLeft -= units;
        if (l.unitsLeft == 0) l.active = false;
        tinr.safeTransferFrom(msg.sender, l.seller, cost - fee);
        if (fee > 0) tinr.safeTransferFrom(msg.sender, treasury, fee);
        token.safeTransferFrom(address(this), msg.sender, l.seriesId, units, "");
        emit Filled(listingId, msg.sender, units, cost, fee);
    }

    function cancel(uint256 listingId) external nonReentrant {
        Listing storage l = listings[listingId];
        if (!l.active) revert ListingInactive();
        if (l.seller != msg.sender) revert NotSeller();
        uint256 units = l.unitsLeft;
        l.active = false;
        l.unitsLeft = 0;
        token.safeTransferFrom(address(this), msg.sender, l.seriesId, units, "");
        emit Cancelled(listingId);
    }
}
