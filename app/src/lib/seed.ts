/**
 * DEMO / SYNTHETIC seed data. Every name, address, identifier, document and value below is invented.
 * Fixture statuses such as SOURCE_CHECKED or INDEPENDENTLY_ATTESTED are labels inside this synthetic
 * dataset — Nivara does not connect to any registry, custodian or auditor in demo mode.
 */
import type { DB } from "./db";
import { did, sha256Hex, normaliseDocNumber, normaliseRef } from "./util";
import { appendAudit } from "./db";

export const SEED_AS_OF = "2026-10-30";
const T = "2026-10-30T09:00:00.000Z";

type PartyKind = "ISSUER" | "CUSTODIAN" | "TRUSTEE" | "VALUER" | "AUDITOR" | "RATING_AGENCY" | "GUARANTOR" | "PLATFORM" | "TENANT" | "OWNER";

const PARTIES: [string, string, PartyKind, Record<string, unknown>?][] = [
  ["p_platform", "Nivara Demo Marketplace", "PLATFORM", { note: "This prototype's own testnet marketplace" }],
  ["p_brickbyte", "BrickByte Fractions (DEMO platform)", "PLATFORM"],
  ["p_swarna_app", "SwarnaChain dApp (DEMO platform)", "PLATFORM"],
  ["p_ratna_app", "Ratna eGold App (DEMO platform)", "PLATFORM"],
  ["p_aravali", "Aravali Realty Tokens Pvt Ltd (DEMO)", "ISSUER"],
  ["p_lakecity", "Lakecity Estates LLP (DEMO)", "ISSUER"],
  ["p_hadoti", "Hadoti Retail Assets LLP (DEMO)", "ISSUER"],
  ["p_kanak", "Kanak Digital Gold Ltd (DEMO)", "ISSUER"],
  ["p_swarna", "SwarnaChain Labs Pvt Ltd (DEMO)", "ISSUER"],
  ["p_ratna", "Ratna Bullion Services Pvt Ltd (DEMO)", "ISSUER"],
  ["p_pinkcity", "Pink City Housing Finance Ltd (DEMO)", "ISSUER"],
  ["p_thar", "Thar Infra Finance Ltd (DEMO)", "ISSUER"],
  ["p_svi", "Secure Vaults India Pvt Ltd (DEMO)", "CUSTODIAN", { vaults: ["SVI-Jaipur-V2"] }],
  ["p_bbc", "Bharat Bullion Custody Ltd (DEMO)", "CUSTODIAN", { vaults: ["BBC-Mumbai-V1"] }],
  ["p_depo", "Demo Securities Depository (DEMO)", "CUSTODIAN", { note: "Holds bond units for wrapper SPV" }],
  ["p_meridian", "Meridian Trusteeship Services (DEMO)", "TRUSTEE"],
  ["p_raomehta", "Rao & Mehta Valuers (DEMO)", "VALUER"],
  ["p_assay", "Demo Assay & Hallmarking Lab (DEMO)", "AUDITOR"],
  ["p_rating", "Demo Ratings Agency (DEMO)", "RATING_AGENCY"],
  ["p_tenant", "Demo Tenant Co (DEMO)", "TENANT"],
  ["p_goldbridge", "GoldBridge ETF Services (DEMO)", "ISSUER"],
];

interface AssetSeed {
  key: string;
  type: "REAL_ESTATE" | "DIGITAL_GOLD" | "BOND";
  name: string;
  issuer: string;
  platform: string;
  custodian?: string;
  trustee?: string;
  refType: string;
  refRaw: string;
  rights: string;
  details: Record<string, unknown>;
}

const ASSETS: AssetSeed[] = [
  {
    key: "a_re1", type: "REAL_ESTATE", name: "Jaipur Office Unit A, Malviya Nagar (DEMO)", issuer: "p_aravali", platform: "p_platform",
    refType: "PARCEL", refRaw: "RJ-JPR-MALVIYANAGAR-1142-A",
    rights: "Fractional economic interest in the SPV that owns the unit; pro-rata share of net rent (per DEMO offering document). Not direct title.",
    details: { property_id: "PROP-JPR-0001", address: "Unit A, Plot 1142, Malviya Nagar, Jaipur 302017", lat: 26.853, lon: 75.805, rera_ref: "RAJ/P/2023/DEMO-0001", owner_entity: "Aravali Office SPV-1 Pvt Ltd (DEMO)", legal_structure: "SPV shares, fractionalised", area_sqft: 1800, occupancy: "LEASED", rent_monthly_inr: 135000, lease_expiry: "2028-03-31" },
  },
  {
    key: "a_re2", type: "REAL_ESTATE", name: "Fateh Sagar Lakeview Villa 7, Udaipur (DEMO)", issuer: "p_aravali", platform: "p_platform",
    refType: "PARCEL", refRaw: "RJ-UDR-FATEHSAGAR-0907",
    rights: "Fractional economic interest in Lakeview Villa SPV; holiday-rental income pro-rata (DEMO).",
    details: { property_id: "PROP-UDR-0007", address: "Lakeview Villa No. 7, Fateh Sagar Road, Udaipur 313001", lat: 24.601, lon: 73.673, owner_entity: "Lakeview Villa SPV Pvt Ltd (DEMO)", legal_structure: "SPV shares, fractionalised", area_sqft: 3200, occupancy: "SHORT_STAY", rent_monthly_inr: 110000 },
  },
  {
    key: "a_re2b", type: "REAL_ESTATE", name: "Lake Villa 7, Fatehsagar — listed on BrickByte (DEMO)", issuer: "p_lakecity", platform: "p_brickbyte",
    refType: "PARCEL", refRaw: "RJ UDR FATEHSAGAR 0907",
    rights: "60% fractional ownership units in Lakecity Estates LLP's claimed interest in the villa (DEMO listing data).",
    details: { property_id: "BB-UDR-LV7", address: "Villa 7, Lakeview, Fatehsagar Rd, Udaipur", lat: 24.6011, lon: 73.6731, owner_entity: "Lakecity Estates LLP (DEMO)", legal_structure: "LLP interest, fractionalised", area_sqft: 3200, occupancy: "UNKNOWN" },
  },
  {
    key: "a_re3", type: "REAL_ESTATE", name: "Kota Retail Shop 12, Gumanpura (DEMO)", issuer: "p_aravali", platform: "p_platform",
    refType: "PARCEL", refRaw: "RJ-KOT-GUMANPURA-012",
    rights: "Fractional economic interest in Aravali Retail SPV-3; pro-rata rent (DEMO).",
    details: { property_id: "PROP-KOT-0012", address: "Shop 12, Gumanpura Market, Kota 324007", lat: 25.179, lon: 75.839, owner_entity: "Aravali Retail SPV-3 Pvt Ltd (DEMO)", legal_structure: "SPV shares, fractionalised", area_sqft: 450, occupancy: "LEASED", rent_monthly_inr: 38000 },
  },
  {
    key: "a_re4", type: "REAL_ESTATE", name: "Shop No. 12, Gumanpura Mkt — listed on BrickByte (DEMO)", issuer: "p_hadoti", platform: "p_brickbyte",
    refType: "PARCEL", refRaw: "RJ-KOT-GMP-12",
    rights: "Fractional units in Hadoti Retail Assets LLP's shop interest (DEMO listing data).",
    details: { property_id: "BB-KOT-GMP12", address: "Shop No. 12, Gumanpura Mkt, Kota", lat: 25.1791, lon: 75.8392, owner_entity: "Hadoti Retail Assets LLP (DEMO)", legal_structure: "LLP interest, fractionalised", area_sqft: 450, occupancy: "UNKNOWN" },
  },
  {
    key: "a_g1", type: "DIGITAL_GOLD", name: "Kanak Digital Gold — Pool A (DEMO)", issuer: "p_kanak", platform: "p_platform", custodian: "p_svi",
    refType: "GOLD_LOT", refRaw: "GL-2026-0001",
    rights: "Claim on allocated grams of 999.9 gold in the operator's pool; redemption per DEMO terms. App-based digital gold (not an ETF or EGR).",
    details: { product_type: "APP_DIGITAL_GOLD", operator: "Kanak Digital Gold Ltd (DEMO)", lot_id: "GL-2026-0001", bar_ids: ["SVI-B-10021", "SVI-B-10022", "SVI-B-10023", "SVI-B-10024", "SVI-B-10025", "SVI-B-10026", "SVI-B-10027", "SVI-B-10028", "SVI-B-10029", "SVI-B-10030"], purity: "999.9", vault: "SVI-Jaipur-V2", allocation_status: "ALLOCATED", demo_price_per_gram_inr: 7800, redemption: "Delivery ≥ 1 g or sale at app price (DEMO terms)" },
  },
  {
    key: "a_g2", type: "DIGITAL_GOLD", name: "SwarnaChain Vaulted Gold Token (DEMO)", issuer: "p_swarna", platform: "p_swarna_app", custodian: "p_bbc",
    refType: "GOLD_LOT", refRaw: "BBC-LOT-5520",
    rights: "1 token = claim on 1 g of vaulted gold held by the custodian for the issuer (DEMO). Vaulted/tokenised gold.",
    details: { product_type: "VAULTED_TOKENISED_GOLD", operator: "SwarnaChain Labs Pvt Ltd (DEMO)", lot_id: "BBC-LOT-5520", purity: "999.9", vault: "BBC-Mumbai-V1", allocation_status: "ALLOCATED", demo_price_per_gram_inr: 7800 },
  },
  {
    key: "a_g3", type: "DIGITAL_GOLD", name: "Ratna eGold Savings (DEMO)", issuer: "p_ratna", platform: "p_ratna_app", custodian: "p_bbc",
    refType: "GOLD_LOT", refRaw: "BBC LOT 5520",
    rights: "App-based digital gold balance in grams, stated as allocated from a custodian lot (DEMO).",
    details: { product_type: "APP_DIGITAL_GOLD", operator: "Ratna Bullion Services Pvt Ltd (DEMO)", lot_id: "BBC LOT 5520", purity: "999.9", vault: "BBC-Mumbai-V1", allocation_status: "STATED_ALLOCATED", demo_price_per_gram_inr: 7800 },
  },
  // a_g4: GoldBridge Gold ETF — same lot as a_g1 but different product_type and operator (triggers R17, R01, R18 via shared custody doc)
  {
    key: "a_g4", type: "DIGITAL_GOLD", name: "GoldBridge Gold ETF – Series 1 (DEMO)", issuer: "p_goldbridge", platform: "p_platform", custodian: "p_svi",
    refType: "GOLD_LOT", refRaw: "GL-2026-0001",
    rights: "Units in a Gold ETF that states backing from the same SVI lot GL-2026-0001 (DEMO). Distinct legal product from app-based digital gold.",
    details: { product_type: "GOLD_ETF", operator: "GoldBridge ETF Services (DEMO)", lot_id: "GL-2026-0001", purity: "999.9", vault: "SVI-Jaipur-V2", allocation_status: "STATED_ALLOCATED" },
  },
  {
    key: "a_b1", type: "BOND", name: "Pink City Housing Finance 8.90% 2029 Secured NCD (DEMO)", issuer: "p_pinkcity", platform: "p_platform", custodian: "p_depo", trustee: "p_meridian",
    refType: "BOND", refRaw: "DEMOIN0PCHF29",
    rights: "Token wrapper: each unit = economic interest in ₹1,000 face of the NCD held by the wrapper SPV; coupons passed through (DEMO).",
    details: { isin_or_demo_id: "DEMOIN0PCHF29", series: "A", face_value_inr: 1000, issue_size_inr: 500000000, coupon_pct: 8.9, frequency: "ANNUAL", maturity: "2029-06-30", seniority: "SENIOR", secured: true, collateral_ref: "RECV-POOL-PCHF-01", rating: "AA (DEMO)", rating_date: "2026-05-12" },
  },
  {
    key: "a_b2", type: "BOND", name: "Thar Infra Finance 10.25% 2028 Secured NCD (DEMO)", issuer: "p_thar", platform: "p_platform", custodian: "p_depo", trustee: "p_meridian",
    refType: "BOND", refRaw: "DEMOIN0THAR28",
    rights: "Token wrapper over ₹1,000 face units; NCD secured by mortgage on parcel RJ-UDR-FATEHSAGAR-0907 per trustee certificate (DEMO).",
    details: { isin_or_demo_id: "DEMOIN0THAR28", series: "2028", face_value_inr: 1000, issue_size_inr: 200000000, coupon_pct: 10.25, frequency: "SEMI_ANNUAL", maturity: "2028-11-30", seniority: "SENIOR", secured: true, collateral_ref: "RJ-UDR-FATEHSAGAR-0907", rating: "BBB+ (DEMO)", rating_date: "2026-04-02" },
  },
  {
    key: "a_b3", type: "BOND", name: "Thar Infra Finance 11.00% 2027 NCD Series B (DEMO)", issuer: "p_thar", platform: "p_platform", custodian: "p_depo",
    refType: "BOND", refRaw: "DEMOIN0THAR27B",
    rights: "Token wrapper over ₹1,000 face units of an unsecured NCD (DEMO).",
    details: { isin_or_demo_id: "DEMOIN0THAR27B", series: "B", face_value_inr: 1000, issue_size_inr: 150000000, coupon_pct: 11.0, frequency: "SEMI_ANNUAL", maturity: "2027-04-30", seniority: "SENIOR", secured: false, rating: "BBB (DEMO)", rating_date: "2025-03-10" },
  },
];

interface SeriesSeed {
  key: string; asset: string; issuer: string; platform: string; name: string; symbol: string;
  refType: string; refRaw: string; supply: number; unitSize: number; unit: string; nav: number;
  scope?: string; onchain?: number; listed: boolean;
}

const SERIES: SeriesSeed[] = [
  { key: "ts_re1", asset: "a_re1", issuer: "p_aravali", platform: "p_platform", name: "JPR Office A Fractions", symbol: "JOFA", refType: "PARCEL", refRaw: "RJ-JPR-MALVIYANAGAR-1142-A", supply: 10000, unitSize: 0.0001, unit: "OWNERSHIP_FRACTION", nav: 2500, scope: "ARAVALI-SPV1", onchain: 2, listed: true },
  { key: "ts_re2", asset: "a_re2", issuer: "p_aravali", platform: "p_platform", name: "UDR Villa 7 Fractions", symbol: "UDV7", refType: "PARCEL", refRaw: "RJ-UDR-FATEHSAGAR-0907", supply: 5000, unitSize: 0.0002, unit: "OWNERSHIP_FRACTION", nav: 3600, scope: "LAKEVIEW-SPV", listed: true },
  { key: "ts_re2b", asset: "a_re2b", issuer: "p_lakecity", platform: "p_brickbyte", name: "LakeVilla7 Shares", symbol: "LV7", refType: "PARCEL", refRaw: "RJ UDR FATEHSAGAR 0907", supply: 3000, unitSize: 0.0002, unit: "OWNERSHIP_FRACTION", nav: 3500, scope: "LAKECITY-LLP", listed: false },
  { key: "ts_re3", asset: "a_re3", issuer: "p_aravali", platform: "p_platform", name: "Kota Shop 12 Fractions", symbol: "KS12", refType: "PARCEL", refRaw: "RJ-KOT-GUMANPURA-012", supply: 4000, unitSize: 0.00025, unit: "OWNERSHIP_FRACTION", nav: 1200, scope: "ARAVALI-SPV3", listed: true },
  { key: "ts_re4", asset: "a_re4", issuer: "p_hadoti", platform: "p_brickbyte", name: "Gumanpura12 Units", symbol: "GP12", refType: "PARCEL", refRaw: "RJ-KOT-GMP-12", supply: 2000, unitSize: 0.0005, unit: "OWNERSHIP_FRACTION", nav: 1150, scope: "HADOTI-LLP", listed: false },
  { key: "ts_g1", asset: "a_g1", issuer: "p_kanak", platform: "p_platform", name: "Kanak Gold Pool A", symbol: "KGA", refType: "GOLD_LOT", refRaw: "GL-2026-0001", supply: 900000, unitSize: 0.01, unit: "g", nav: 78, scope: "KANAK-POOL-A", onchain: 1, listed: true },
  { key: "ts_g2", asset: "a_g2", issuer: "p_swarna", platform: "p_swarna_app", name: "SwarnaChain Gold", symbol: "SWG", refType: "GOLD_LOT", refRaw: "BBC-LOT-5520", supply: 4600, unitSize: 1, unit: "g", nav: 7800, scope: "SWARNA-VAULT", listed: false },
  { key: "ts_g3", asset: "a_g3", issuer: "p_ratna", platform: "p_ratna_app", name: "Ratna eGold", symbol: "RTG", refType: "GOLD_LOT", refRaw: "BBC LOT 5520", supply: 1500, unitSize: 1, unit: "g", nav: 7800, scope: "RATNA-POOL", listed: false },
  // ts_g4: GoldBridge ETF referencing same lot GL-2026-0001 (different product_type) — triggers R17
  { key: "ts_g4", asset: "a_g4", issuer: "p_goldbridge", platform: "p_platform", name: "GoldBridge Gold ETF Series 1", symbol: "GBETF", refType: "GOLD_LOT", refRaw: "GL-2026-0001", supply: 50000, unitSize: 0.01, unit: "g", nav: 78, scope: "GOLDBRIDGE-ETF-1", listed: false },
  { key: "ts_b1", asset: "a_b1", issuer: "p_pinkcity", platform: "p_platform", name: "PCHF 8.90% 2029 Wrapper", symbol: "PCHF29", refType: "BOND", refRaw: "DEMOIN0PCHF29", supply: 20000, unitSize: 1000, unit: "INR_FACE", nav: 1012, scope: "NIVARA-BOND-SPV", onchain: 3, listed: true },
  { key: "ts_b2", asset: "a_b2", issuer: "p_thar", platform: "p_platform", name: "THAR 10.25% 2028 Wrapper", symbol: "THAR28", refType: "BOND", refRaw: "DEMOIN0THAR28", supply: 15000, unitSize: 1000, unit: "INR_FACE", nav: 985, scope: "NIVARA-BOND-SPV", listed: true },
  { key: "ts_b3", asset: "a_b3", issuer: "p_thar", platform: "p_platform", name: "THAR 11.00% 2027 B Wrapper", symbol: "THAR27B", refType: "BOND", refRaw: "DEMOIN0THAR27B", supply: 10000, unitSize: 1000, unit: "INR_FACE", nav: 940, scope: "NIVARA-BOND-SPV", listed: true },
];

interface ClaimSeed {
  key: string; asset: string; series?: string; claimant: string; legal: string; type: string; priority?: number;
  refType: string; refRaw: string; qty?: number; unit?: string; custodian?: string; vault?: string; from: string; to?: string;
}

const CLAIMS: ClaimSeed[] = [
  { key: "c_re1_own", asset: "a_re1", series: "ts_re1", claimant: "JOFA token holders", legal: "Aravali Office SPV-1 Pvt Ltd (DEMO)", type: "OWNERSHIP_FRACTION", refType: "PARCEL", refRaw: "RJ-JPR-MALVIYANAGAR-1142-A", qty: 1, unit: "FRACTION", from: "2025-04-01" },
  { key: "c_re1_lease", asset: "a_re1", claimant: "Demo Tenant Co (DEMO)", legal: "Aravali Office SPV-1 Pvt Ltd (DEMO)", type: "LEASE", priority: 2, refType: "PARCEL", refRaw: "RJ-JPR-MALVIYANAGAR-1142-A", from: "2025-04-01", to: "2028-03-31" },
  { key: "c_re2_own", asset: "a_re2", series: "ts_re2", claimant: "UDV7 token holders", legal: "Lakeview Villa SPV Pvt Ltd (DEMO)", type: "OWNERSHIP_FRACTION", refType: "PARCEL", refRaw: "RJ-UDR-FATEHSAGAR-0907", qty: 1, unit: "FRACTION", from: "2025-06-01" },
  { key: "c_re2b_own", asset: "a_re2b", series: "ts_re2b", claimant: "LV7 token holders", legal: "Lakecity Estates LLP (DEMO)", type: "OWNERSHIP_FRACTION", refType: "PARCEL", refRaw: "RJ UDR FATEHSAGAR 0907", qty: 0.6, unit: "FRACTION", from: "2026-02-15" },
  { key: "c_b2_mortgage", asset: "a_b2", claimant: "Meridian Trusteeship Services (DEMO) for THAR28 NCD holders", legal: "Thar Infra Finance Ltd (DEMO)", type: "SECURITY_INTEREST", refType: "PARCEL", refRaw: "RJ-UDR-FATEHSAGAR-0907", from: "2025-11-01", to: "2028-11-30" },
  { key: "c_re3_own", asset: "a_re3", series: "ts_re3", claimant: "KS12 token holders", legal: "Aravali Retail SPV-3 Pvt Ltd (DEMO)", type: "OWNERSHIP_FRACTION", refType: "PARCEL", refRaw: "RJ-KOT-GUMANPURA-012", qty: 1, unit: "FRACTION", from: "2025-01-10" },
  { key: "c_re4_own", asset: "a_re4", series: "ts_re4", claimant: "GP12 token holders", legal: "Hadoti Retail Assets LLP (DEMO)", type: "OWNERSHIP_FRACTION", refType: "PARCEL", refRaw: "RJ-KOT-GMP-12", qty: 1, unit: "FRACTION", from: "2026-05-01" },
  { key: "c_g1", asset: "a_g1", series: "ts_g1", claimant: "KGA token holders", legal: "Kanak Digital Gold Ltd (DEMO)", type: "RESERVE_ALLOCATION", refType: "GOLD_LOT", refRaw: "GL-2026-0001", qty: 9000, unit: "g", custodian: "p_svi", vault: "SVI-Jaipur-V2", from: "2026-01-01" },
  { key: "c_g2", asset: "a_g2", series: "ts_g2", claimant: "SWG token holders", legal: "SwarnaChain Labs Pvt Ltd (DEMO)", type: "RESERVE_ALLOCATION", refType: "GOLD_LOT", refRaw: "BBC-LOT-5520", qty: 4600, unit: "g", custodian: "p_bbc", vault: "BBC-Mumbai-V1", from: "2025-12-01" },
  { key: "c_g3", asset: "a_g3", series: "ts_g3", claimant: "Ratna eGold customers", legal: "Ratna Bullion Services Pvt Ltd (DEMO)", type: "RESERVE_ALLOCATION", refType: "GOLD_LOT", refRaw: "BBC LOT 5520", qty: 1500, unit: "g", custodian: "p_bbc", vault: "BBC-Mumbai-V1", from: "2026-03-01" },
  // c_g4: GoldBridge ETF allocation from same SVI lot — triggers R04 overlap
  { key: "c_g4", asset: "a_g4", series: "ts_g4", claimant: "GBETF token holders", legal: "GoldBridge ETF Services (DEMO)", type: "RESERVE_ALLOCATION", refType: "GOLD_LOT", refRaw: "GL-2026-0001", qty: 500, unit: "g", custodian: "p_svi", vault: "SVI-Jaipur-V2", from: "2026-09-01" },
  { key: "c_b1_sec", asset: "a_b1", claimant: "Meridian Trusteeship Services (DEMO) for PCHF29 NCD holders", legal: "Pink City Housing Finance Ltd (DEMO)", type: "SECURITY_INTEREST", refType: "RECEIVABLES_POOL", refRaw: "RECV-POOL-PCHF-01", from: "2024-07-01", to: "2029-06-30" },
  { key: "c_b1_cpn", asset: "a_b1", series: "ts_b1", claimant: "PCHF29 wrapper holders", legal: "Nivara Demo Bond SPV (DEMO)", type: "COUPON_RIGHT", refType: "BOND", refRaw: "DEMOIN0PCHF29", qty: 20000000, unit: "INR_FACE", from: "2024-07-01", to: "2029-06-30" },
  { key: "c_b2_cpn", asset: "a_b2", series: "ts_b2", claimant: "THAR28 wrapper holders", legal: "Nivara Demo Bond SPV (DEMO)", type: "COUPON_RIGHT", refType: "BOND", refRaw: "DEMOIN0THAR28", qty: 15000000, unit: "INR_FACE", from: "2025-11-30", to: "2028-11-30" },
  { key: "c_b3_cpn", asset: "a_b3", series: "ts_b3", claimant: "THAR27B wrapper holders", legal: "Nivara Demo Bond SPV (DEMO)", type: "COUPON_RIGHT", refType: "BOND", refRaw: "DEMOIN0THAR27B", qty: 10000000, unit: "INR_FACE", from: "2025-03-31", to: "2027-04-30" },
];

interface EvidenceSeed {
  key: string; asset: string; series?: string; kind: string; title: string; sourceType: string; sourceParty?: string;
  submitter: string; docNo?: string; issued?: string; observed?: string; validFrom?: string; validUntil?: string;
  scope?: string; status: string; facts?: Record<string, unknown>; notes?: string; contentKey?: string;
}

const EVIDENCE: EvidenceSeed[] = [
  // ---- Real estate ----
  { key: "e_re1_title", asset: "a_re1", kind: "TITLE_DEED", title: "Sale deed extract — Unit A, Plot 1142", sourceType: "REGISTRY_EXTRACT", submitter: "Aravali Realty Tokens (issuer)", docNo: "SD-JPR-2019-11420", issued: "2019-08-14", observed: "2026-09-10", status: "SOURCE_CHECKED", facts: { owner: "Aravali Office SPV-1 Pvt Ltd (DEMO)", parcel: "RJ-JPR-MALVIYANAGAR-1142-A" } },
  { key: "e_re1_enc", asset: "a_re1", kind: "ENCUMBRANCE_CERT", title: "Encumbrance certificate 2014–2026", sourceType: "REGISTRY_EXTRACT", submitter: "Aravali Realty Tokens (issuer)", docNo: "EC-JPR-2026-55120", issued: "2026-09-05", observed: "2026-09-05", status: "HASH_CHECKED", facts: { encumbrances: [], period: "2014-01-01/2026-09-01" } },
  { key: "e_re1_val", asset: "a_re1", kind: "VALUATION_REPORT", title: "Independent valuation report", sourceType: "VALUER", sourceParty: "p_raomehta", submitter: "Rao & Mehta Valuers (DEMO)", docNo: "RMV-2026-0412", issued: "2026-08-20", observed: "2026-08-20", status: "INDEPENDENTLY_ATTESTED", facts: { value_inr: 25000000, valuation_date: "2026-08-20", method: "income + comparables" }, notes: "Synthetic attestation fixture" },
  { key: "e_re1_offer", asset: "a_re1", kind: "OFFERING_DOC", title: "Offering document — JOFA fractions", sourceType: "ISSUER", submitter: "Aravali Realty Tokens (issuer)", docNo: "OD-JOFA-2025", issued: "2025-03-20", observed: "2025-03-20", status: "ISSUER_SUBMITTED" },
  { key: "e_re1_lease", asset: "a_re1", kind: "LEASE_DEED", title: "Lease deed with Demo Tenant Co", sourceType: "ISSUER", submitter: "Aravali Realty Tokens (issuer)", docNo: "LD-JPR-2025-07", issued: "2025-03-28", observed: "2025-03-28", validFrom: "2025-04-01", validUntil: "2028-03-31", status: "HASH_CHECKED", facts: { rent_monthly_inr: 135000 } },

  { key: "e_re2_title", asset: "a_re2", kind: "TITLE_DEED", title: "Sale deed extract — Villa 7, Fateh Sagar", sourceType: "REGISTRY_EXTRACT", submitter: "Aravali Realty Tokens (issuer)", docNo: "SD-UDR-2018-0907", issued: "2018-11-02", observed: "2026-05-02", status: "SOURCE_CHECKED", facts: { owner: "Lakeview Villa SPV Pvt Ltd (DEMO)", parcel: "RJ-UDR-FATEHSAGAR-0907" } },
  { key: "e_re2_enc", asset: "a_re2", kind: "ENCUMBRANCE_CERT", title: "Encumbrance certificate (as of May 2025)", sourceType: "REGISTRY_EXTRACT", submitter: "Aravali Realty Tokens (issuer)", docNo: "EC-UDR-2025-0907", issued: "2025-05-20", observed: "2025-05-20", status: "ISSUER_SUBMITTED", facts: { encumbrances: [], period: "2013-01-01/2025-05-15" } },
  { key: "e_re2_val", asset: "a_re2", kind: "VALUATION_REPORT", title: "Valuation report — Villa 7", sourceType: "VALUER", sourceParty: "p_raomehta", submitter: "Rao & Mehta Valuers (DEMO)", docNo: "RMV-2026-0188", issued: "2026-04-10", observed: "2026-04-10", status: "HASH_CHECKED", facts: { value_inr: 18000000, valuation_date: "2026-04-10" } },
  { key: "e_re2_offer", asset: "a_re2", kind: "OFFERING_DOC", title: "Offering document — UDV7 fractions", sourceType: "ISSUER", submitter: "Aravali Realty Tokens (issuer)", docNo: "OD-UDV7-2025", issued: "2025-05-25", observed: "2025-05-25", status: "ISSUER_SUBMITTED" },

  { key: "e_re2b_title", asset: "a_re2b", kind: "TITLE_DEED", title: "Title document submitted to BrickByte", sourceType: "ISSUER", submitter: "Lakecity Estates LLP (issuer)", docNo: "SD/UDR/2018/0907", issued: "2018-11-02", observed: "2026-02-01", status: "ISSUER_SUBMITTED", facts: { owner: "Lakecity Estates LLP (DEMO)", parcel: "RJ UDR FATEHSAGAR 0907" } },
  { key: "e_re2b_val", asset: "a_re2b", kind: "VALUATION_REPORT", title: "Issuer valuation summary", sourceType: "ISSUER", submitter: "Lakecity Estates LLP (issuer)", docNo: "LC-VAL-2026-01", issued: "2026-01-15", observed: "2026-01-15", status: "ISSUER_SUBMITTED", facts: { value_inr: 17500000, valuation_date: "2026-01-15" } },
  { key: "e_re2b_offer", asset: "a_re2b", kind: "OFFERING_DOC", title: "BrickByte listing terms — LV7", sourceType: "ISSUER", submitter: "Lakecity Estates LLP (issuer)", docNo: "BB-LV7-TERMS", issued: "2026-02-10", observed: "2026-02-10", status: "ISSUER_SUBMITTED" },

  { key: "e_re3_title", asset: "a_re3", kind: "TITLE_DEED", title: "Sale deed extract — Shop 12", sourceType: "REGISTRY_EXTRACT", submitter: "Aravali Realty Tokens (issuer)", docNo: "SD-KOT-2016-0012", issued: "2016-02-18", observed: "2025-12-01", status: "SOURCE_CHECKED", facts: { owner: "Aravali Retail SPV-3 Pvt Ltd (DEMO)" } },
  { key: "e_re3_enc", asset: "a_re3", kind: "ENCUMBRANCE_CERT", title: "Encumbrance certificate 2012–2026", sourceType: "REGISTRY_EXTRACT", submitter: "Aravali Realty Tokens (issuer)", docNo: "EC-KOT-2026-0712", issued: "2026-07-01", observed: "2026-07-01", status: "HASH_CHECKED", facts: { encumbrances: [] } },
  { key: "e_re3_val", asset: "a_re3", kind: "VALUATION_REPORT", title: "Valuation report — Shop 12 (2024)", sourceType: "VALUER", sourceParty: "p_raomehta", submitter: "Rao & Mehta Valuers (DEMO)", docNo: "RMV-2024-0577", issued: "2024-06-15", observed: "2024-06-15", validUntil: "2025-06-14", status: "HASH_CHECKED", facts: { value_inr: 4800000, valuation_date: "2024-06-15" } },
  { key: "e_re3_offer", asset: "a_re3", kind: "OFFERING_DOC", title: "Offering document — KS12 fractions", sourceType: "ISSUER", submitter: "Aravali Realty Tokens (issuer)", docNo: "OD-KS12-2025", issued: "2024-12-20", observed: "2024-12-20", status: "ISSUER_SUBMITTED" },

  { key: "e_re4_title", asset: "a_re4", kind: "TITLE_DEED", title: "Title document submitted to BrickByte", sourceType: "ISSUER", submitter: "Hadoti Retail Assets LLP (issuer)", docNo: "SD-KOT-2016-1012", issued: "2016-02-18", observed: "2026-04-20", status: "ISSUER_SUBMITTED", facts: { owner: "Hadoti Retail Assets LLP (DEMO)" } },
  { key: "e_re4_val", asset: "a_re4", kind: "VALUATION_REPORT", title: "Issuer valuation summary", sourceType: "ISSUER", submitter: "Hadoti Retail Assets LLP (issuer)", docNo: "HRA-VAL-2026", issued: "2026-04-25", observed: "2026-04-25", status: "ISSUER_SUBMITTED", facts: { value_inr: 2300000, valuation_date: "2026-04-25" } },

  // ---- Digital gold ----
  { key: "e_g1_custody", asset: "a_g1", kind: "CUSTODY_STATEMENT", title: "Custodian holding statement — lot GL-2026-0001", sourceType: "CUSTODIAN", sourceParty: "p_svi", submitter: "Secure Vaults India (DEMO)", docNo: "SVI-CS-2026-10-0001", issued: "2026-10-15", observed: "2026-10-15", validUntil: "2027-01-13", scope: "KANAK-POOL-A", status: "INDEPENDENTLY_ATTESTED", facts: { lot_ref: "GL-2026-0001", reserve_grams: 10000, purity: "999.9", vault: "SVI-Jaipur-V2", snapshot_date: "2026-10-15", bar_count: 10 }, notes: "Synthetic attestation fixture" },
  { key: "e_g1_assay", asset: "a_g1", kind: "ASSAY_CERT", title: "Assay certificate — 10 bars", sourceType: "AUDITOR", sourceParty: "p_assay", submitter: "Demo Assay & Hallmarking Lab (DEMO)", docNo: "ASSAY-GL-0001-26", issued: "2026-07-02", observed: "2026-07-02", status: "HASH_CHECKED", facts: { purity: "999.9", bars: 10 } },
  { key: "e_g1_ins", asset: "a_g1", kind: "INSURANCE_CERT", title: "Vault insurance certificate", sourceType: "CUSTODIAN", sourceParty: "p_svi", submitter: "Secure Vaults India (DEMO)", docNo: "INS-SVI-2026-44", issued: "2026-04-01", observed: "2026-04-01", validFrom: "2026-04-01", validUntil: "2027-03-31", status: "HASH_CHECKED" },
  { key: "e_g1_redeem", asset: "a_g1", kind: "REDEMPTION_TERMS", title: "Redemption terms — Pool A", sourceType: "ISSUER", submitter: "Kanak Digital Gold (issuer)", docNo: "KDG-RT-2026", issued: "2026-01-01", observed: "2026-01-01", status: "ISSUER_SUBMITTED" },

  { key: "e_g2_custody", asset: "a_g2", kind: "CUSTODY_STATEMENT", title: "Custodian holding statement — lot BBC-LOT-5520", sourceType: "CUSTODIAN", sourceParty: "p_bbc", submitter: "Bharat Bullion Custody (DEMO)", docNo: "BBC-CS-2026-10-5520", issued: "2026-10-20", observed: "2026-10-20", validUntil: "2027-01-18", scope: "SWARNA-VAULT", status: "HASH_CHECKED", facts: { lot_ref: "BBC-LOT-5520", reserve_grams: 4000, purity: "999.9", vault: "BBC-Mumbai-V1", snapshot_date: "2026-10-20" } },
  { key: "e_g2_assay", asset: "a_g2", kind: "ASSAY_CERT", title: "Assay certificate — lot 5520", sourceType: "ISSUER", submitter: "SwarnaChain Labs (issuer)", docNo: "ASSAY-5520-X", issued: "2026-02-11", observed: "2026-02-11", status: "ISSUER_SUBMITTED", facts: { purity: "999.9" }, contentKey: "shared_assay_5520" },
  { key: "e_g2_ins", asset: "a_g2", kind: "INSURANCE_CERT", title: "Vault insurance certificate", sourceType: "ISSUER", submitter: "SwarnaChain Labs (issuer)", docNo: "INS-BBC-2025-19", issued: "2025-10-01", observed: "2025-10-01", validFrom: "2025-10-01", validUntil: "2026-09-30", status: "HASH_CHECKED" },

  { key: "e_g3_alloc", asset: "a_g3", kind: "CUSTODY_STATEMENT", title: "Allocation letter — 1,500 g from lot BBC LOT 5520", sourceType: "ISSUER", submitter: "Ratna Bullion Services (issuer)", docNo: "RATNA-AL-2026-03", issued: "2026-10-01", observed: "2026-10-01", scope: "RATNA-POOL", status: "ISSUER_SUBMITTED", facts: { lot_ref: "BBC LOT 5520", reserve_grams: 1500, purity: "999.9", vault: "BBC-Mumbai-V1", snapshot_date: "2026-10-01" }, notes: "Issuer letter, not a custodian statement" },
  { key: "e_g3_assay", asset: "a_g3", kind: "ASSAY_CERT", title: "Assay certificate (submitted by Ratna)", sourceType: "ISSUER", submitter: "Ratna Bullion Services (issuer)", docNo: "ASSAY 5520 X", issued: "2026-02-11", observed: "2026-03-05", status: "ISSUER_SUBMITTED", facts: { purity: "999.9" }, contentKey: "shared_assay_5520" },
  { key: "e_g3_redeem", asset: "a_g3", kind: "REDEMPTION_TERMS", title: "Redemption terms — Ratna eGold", sourceType: "ISSUER", submitter: "Ratna Bullion Services (issuer)", docNo: "RATNA-RT-2026", issued: "2026-03-01", observed: "2026-03-01", status: "ISSUER_SUBMITTED" },

  // ---- Digital gold — GoldBridge ETF (a_g4) — triggers R17, R01, R18 ----
  // e_g4_custody: same docNo as e_g1_custody (SVI-CS-2026-10-0001) — triggers R18
  { key: "e_g4_custody", asset: "a_g4", kind: "CUSTODY_STATEMENT", title: "Custodian holding statement — lot GL-2026-0001 (GoldBridge ETF)", sourceType: "CUSTODIAN", sourceParty: "p_svi", submitter: "Secure Vaults India (DEMO)", docNo: "SVI-CS-2026-10-0001", issued: "2026-10-15", observed: "2026-10-15", scope: "GOLDBRIDGE-ETF-1", status: "INDEPENDENTLY_ATTESTED", facts: { lot_ref: "GL-2026-0001", reserve_grams: 10000, purity: "999.9", vault: "SVI-Jaipur-V2", snapshot_date: "2026-10-15" }, notes: "Reuses same doc number as Kanak Pool A statement — triggers R18 (DEMO scenario)" },
  { key: "e_g4_assay", asset: "a_g4", kind: "ASSAY_CERT", title: "Assay certificate — GoldBridge ETF lot GL-2026-0001", sourceType: "AUDITOR", sourceParty: "p_assay", submitter: "Demo Assay & Hallmarking Lab (DEMO)", docNo: "ASSAY-GL-0001-26-ETF", issued: "2026-07-02", observed: "2026-07-02", status: "HASH_CHECKED", facts: { purity: "999.9", bars: 10 } },
  { key: "e_g4_ins", asset: "a_g4", kind: "INSURANCE_CERT", title: "Vault insurance certificate — GoldBridge ETF", sourceType: "CUSTODIAN", sourceParty: "p_svi", submitter: "Secure Vaults India (DEMO)", docNo: "INS-SVI-2026-45", issued: "2026-04-01", observed: "2026-04-01", validFrom: "2026-04-01", validUntil: "2027-03-31", status: "HASH_CHECKED" },
  { key: "e_g4_redeem", asset: "a_g4", kind: "REDEMPTION_TERMS", title: "Redemption terms — GoldBridge Gold ETF Series 1", sourceType: "ISSUER", submitter: "GoldBridge ETF Services (issuer)", docNo: "GBETF-RT-2026", issued: "2026-09-01", observed: "2026-09-01", status: "ISSUER_SUBMITTED" },

  // ---- Bonds ----
  { key: "e_b1_im", asset: "a_b1", kind: "OFFER_DOC", title: "Information memorandum — PCHF 2029", sourceType: "ISSUER", submitter: "Pink City Housing Finance (issuer)", docNo: "IM-PCHF-2024-A", issued: "2024-06-20", observed: "2024-06-20", status: "ISSUER_SUBMITTED" },
  { key: "e_b1_trustee", asset: "a_b1", kind: "TRUSTEE_CERT", title: "Debenture trustee security cover certificate", sourceType: "TRUSTEE", sourceParty: "p_meridian", submitter: "Meridian Trusteeship (DEMO)", docNo: "MTS-SC-2026-PCHF", issued: "2026-07-01", observed: "2026-07-01", status: "SOURCE_CHECKED", facts: { security: "RECV-POOL-PCHF-01", security_cover: 1.25 } },
  { key: "e_b1_rating", asset: "a_b1", kind: "RATING_LETTER", title: "Rating letter AA (DEMO)", sourceType: "RATING_AGENCY", sourceParty: "p_rating", submitter: "Demo Ratings Agency", docNo: "DRA-2026-PCHF", issued: "2026-05-12", observed: "2026-05-12", status: "HASH_CHECKED", facts: { rating: "AA (DEMO)" } },
  { key: "e_b1_pay", asset: "a_b1", kind: "PAYMENT_HISTORY", title: "Coupon payment record", sourceType: "TRUSTEE", sourceParty: "p_meridian", submitter: "Meridian Trusteeship (DEMO)", docNo: "MTS-PAY-PCHF-2026", issued: "2026-10-01", observed: "2026-10-01", status: "HASH_CHECKED", facts: { payments: [{ due: "2025-06-30", paid: "2025-06-30", status: "ON_TIME" }, { due: "2026-06-30", paid: "2026-06-30", status: "ON_TIME" }] } },
  { key: "e_b1_backing", asset: "a_b1", series: "ts_b1", kind: "BACKING_STATEMENT", title: "Depository holding statement — wrapper SPV", sourceType: "CUSTODIAN", sourceParty: "p_depo", submitter: "Demo Securities Depository", docNo: "DSD-HS-2026-10-PCHF", issued: "2026-10-25", observed: "2026-10-25", scope: "NIVARA-BOND-SPV", status: "HASH_CHECKED", facts: { instrument: "DEMOIN0PCHF29", face_value_held_inr: 20000000, snapshot_date: "2026-10-25" } },

  { key: "e_b2_im", asset: "a_b2", kind: "OFFER_DOC", title: "Information memorandum — THAR 2028", sourceType: "ISSUER", submitter: "Thar Infra Finance (issuer)", docNo: "IM-THAR-2025-28", issued: "2025-11-10", observed: "2025-11-10", status: "ISSUER_SUBMITTED" },
  { key: "e_b2_trustee", asset: "a_b2", kind: "TRUSTEE_CERT", title: "Trustee certificate — mortgage on Villa 7 parcel", sourceType: "TRUSTEE", sourceParty: "p_meridian", submitter: "Meridian Trusteeship (DEMO)", docNo: "MTS-SC-2026-THAR28", issued: "2026-06-15", observed: "2026-06-15", status: "SOURCE_CHECKED", facts: { security: "Mortgage on parcel RJ-UDR-FATEHSAGAR-0907", security_cover: 1.1 } },
  { key: "e_b2_rating", asset: "a_b2", kind: "RATING_LETTER", title: "Rating letter BBB+ (DEMO)", sourceType: "RATING_AGENCY", sourceParty: "p_rating", submitter: "Demo Ratings Agency", docNo: "DRA-2026-THAR28", issued: "2026-04-02", observed: "2026-04-02", status: "HASH_CHECKED", facts: { rating: "BBB+ (DEMO)" } },
  { key: "e_b2_pay", asset: "a_b2", kind: "PAYMENT_HISTORY", title: "Coupon payment record", sourceType: "TRUSTEE", sourceParty: "p_meridian", submitter: "Meridian Trusteeship (DEMO)", docNo: "MTS-PAY-THAR28-2026", issued: "2026-10-05", observed: "2026-10-05", status: "HASH_CHECKED", facts: { payments: [{ due: "2026-05-31", paid: "2026-05-31", status: "ON_TIME" }] } },
  { key: "e_b2_backing", asset: "a_b2", series: "ts_b2", kind: "BACKING_STATEMENT", title: "Depository holding statement — wrapper SPV", sourceType: "CUSTODIAN", sourceParty: "p_depo", submitter: "Demo Securities Depository", docNo: "DSD-HS-2026-10-THAR28", issued: "2026-10-25", observed: "2026-10-25", scope: "NIVARA-BOND-SPV", status: "HASH_CHECKED", facts: { instrument: "DEMOIN0THAR28", face_value_held_inr: 15000000, snapshot_date: "2026-10-25" } },

  { key: "e_b3_im", asset: "a_b3", kind: "OFFER_DOC", title: "Information memorandum — THAR 2027 Series B", sourceType: "ISSUER", submitter: "Thar Infra Finance (issuer)", docNo: "IM-THAR-2025-27B", issued: "2025-03-15", observed: "2025-03-15", status: "ISSUER_SUBMITTED" },
  { key: "e_b3_rating", asset: "a_b3", kind: "RATING_LETTER", title: "Rating letter BBB (DEMO, 2025)", sourceType: "RATING_AGENCY", sourceParty: "p_rating", submitter: "Demo Ratings Agency", docNo: "DRA-2025-THAR27B", issued: "2025-03-10", observed: "2025-03-10", status: "HASH_CHECKED", facts: { rating: "BBB (DEMO)" } },
  { key: "e_b3_pay", asset: "a_b3", kind: "PAYMENT_HISTORY", title: "Coupon payment record", sourceType: "ISSUER", submitter: "Thar Infra Finance (issuer)", docNo: "THAR-PAY-27B-2026", issued: "2026-10-22", observed: "2026-10-22", status: "ISSUER_SUBMITTED", facts: { payments: [{ due: "2025-09-30", paid: "2025-09-30", status: "ON_TIME" }, { due: "2026-03-31", paid: "2026-03-31", status: "ON_TIME" }, { due: "2026-09-30", paid: "2026-10-21", status: "DELAYED" }] } },
  { key: "e_b3_backing", asset: "a_b3", series: "ts_b3", kind: "BACKING_STATEMENT", title: "Depository holding statement — wrapper SPV", sourceType: "CUSTODIAN", sourceParty: "p_depo", submitter: "Demo Securities Depository", docNo: "DSD-HS-2026-10-THAR27B", issued: "2026-10-25", observed: "2026-10-25", scope: "NIVARA-BOND-SPV", status: "HASH_CHECKED", facts: { instrument: "DEMOIN0THAR27B", face_value_held_inr: 8500000, snapshot_date: "2026-10-25" } },
];

const WALLETS = [
  { key: "w_asha", label: "Demo Investor — Asha (BASIC KYC, Conservative)", kyc: "VERIFIED", tier: "BASIC", pan: "ABCPX1234X", risk: 1, tinr: 25000 },
  { key: "w_ravi", label: "Demo Investor — Ravi (FULL KYC)", kyc: "VERIFIED", tier: "FULL", pan: "PQRSX5678X", risk: 4, tinr: 150000 },
  { key: "w_meera", label: "Demo Investor — Meera (no KYC yet)", kyc: "NONE", tier: null, pan: null, risk: null, tinr: 10000 },
];

const HOLDINGS: [string, string, number][] = [
  ["w_asha", "ts_g1", 3000], ["w_asha", "ts_re1", 4], ["w_asha", "ts_b2", 10],
  ["w_ravi", "ts_g1", 12000], ["w_ravi", "ts_re2", 40], ["w_ravi", "ts_b3", 50], ["w_ravi", "ts_b2", 30],
];

export function demoAddress(key: string): string {
  return "0x" + sha256Hex("demo-wallet:" + key).slice(0, 40);
}

export function evidenceDocument(title: string, docNo: string | undefined, issued: string | undefined, facts: Record<string, unknown> | undefined, submitter: string): string {
  return [
    "DEMO / SYNTHETIC DOCUMENT — NOT A REAL DOCUMENT — NO LEGAL OR FINANCIAL VALIDITY",
    `Title: ${title}`,
    `Document number: ${docNo ?? "n/a"}`,
    `Issued: ${issued ?? "n/a"}`,
    `Submitted by: ${submitter}`,
    `Stated facts: ${JSON.stringify(facts ?? {})}`,
    "",
  ].join("\n");
}

/** Synthetic order book around NAV for listed series (deterministic). */
function orderBookLevels(nav: number, supply: number) {
  const bidSteps = [0.005, 0.015, 0.03, 0.06, 0.1, 0.15];
  const bidShares = [0.006, 0.01, 0.014, 0.018, 0.012, 0.01]; // share of supply resting at each level (total 7%)
  const askSteps = [0.005, 0.015, 0.03];
  const askShares = [0.004, 0.006, 0.01];
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    bids: bidSteps.map((s, i) => ({ price: round(nav * (1 - s)), units: Math.max(1, Math.round(supply * bidShares[i])) })),
    asks: askSteps.map((s, i) => ({ price: round(nav * (1 + s)), units: Math.max(1, Math.round(supply * askShares[i])) })),
  };
}

export function seedDatabase(db: DB): void {
  const tx = db.transaction(() => {
    const insParty = db.prepare("INSERT INTO parties (id,name,kind,details_json,is_synthetic,created_at) VALUES (?,?,?,?,1,?)");
    for (const [k, name, kind, details] of PARTIES) insParty.run(did(k), name, kind, JSON.stringify(details ?? {}), T);

    const insAsset = db.prepare(`INSERT INTO assets (id,type,name,issuer_id,platform_id,custodian_id,trustee_id,primary_ref_type,primary_ref_raw,primary_ref_norm,rights_summary,status,is_synthetic,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,'ACTIVE',1,?)`);
    const insDetails = db.prepare("INSERT INTO asset_details (asset_id, details_json) VALUES (?,?)");
    for (const a of ASSETS) {
      insAsset.run(did(a.key), a.type, a.name, did(a.issuer), did(a.platform), a.custodian ? did(a.custodian) : null, a.trustee ? did(a.trustee) : null, a.refType, a.refRaw, normaliseRef(a.refType, a.refRaw), a.rights, T);
      insDetails.run(did(a.key), JSON.stringify(a.details));
    }

    const insSeries = db.prepare(`INSERT INTO token_series (id,asset_id,issuer_id,platform_id,name,symbol,standard,collateral_ref_type,collateral_ref_raw,collateral_ref_norm,total_supply,unit_size,unit,nav_per_unit_inr,backing_scope,onchain_series_id,status,listed_on_marketplace,origin,is_synthetic,created_at)
      VALUES (?,?,?,?,?,?,'ERC-1155',?,?,?,?,?,?,?,?,?,'ACTIVE',?,'SEED',1,?)`);
    const insBook = db.prepare("INSERT INTO order_book (id, token_series_id, side, price_inr, units, source) VALUES (?,?,?,?,?,'SYNTHETIC')");
    for (const s of SERIES) {
      insSeries.run(did(s.key), did(s.asset), did(s.issuer), did(s.platform), s.name, s.symbol, s.refType, s.refRaw, normaliseRef(s.refType, s.refRaw), s.supply, s.unitSize, s.unit, s.nav, s.scope ?? null, s.onchain ?? null, s.listed ? 1 : 0, T);
      if (s.listed) {
        const book = orderBookLevels(s.nav, s.supply);
        book.bids.forEach((l, i) => insBook.run(did(`${s.key}_bid_${i}`), did(s.key), "BID", l.price, l.units));
        book.asks.forEach((l, i) => insBook.run(did(`${s.key}_ask_${i}`), did(s.key), "ASK", l.price, l.units));
      }
    }

    const insClaim = db.prepare(`INSERT INTO claims (id,asset_id,token_series_id,claimant,legal_entity,claim_type,priority,ref_type,ref_raw,ref_norm,quantity,unit,custodian_id,vault,effective_from,effective_to,status,origin,is_synthetic,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'ACTIVE','SEED',1,?)`);
    for (const c of CLAIMS) {
      insClaim.run(did(c.key), did(c.asset), c.series ? did(c.series) : null, c.claimant, c.legal, c.type, c.priority ?? 1, c.refType, c.refRaw, normaliseRef(c.refType, c.refRaw), c.qty ?? null, c.unit ?? null, c.custodian ? did(c.custodian) : null, c.vault ?? null, c.from, c.to ?? null, T);
    }

    const insFile = db.prepare("INSERT OR IGNORE INTO evidence_files (sha256, content, size_bytes, created_at) VALUES (?,?,?,?)");
    const insEv = db.prepare(`INSERT INTO evidence (id,asset_id,token_series_id,kind,title,source_type,source_party_id,submitter,doc_number,doc_number_norm,file_name,mime_type,size_bytes,sha256,issued_at,observed_at,valid_from,valid_until,scope,status,facts_json,notes,is_synthetic,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`);
    const insHist = db.prepare("INSERT INTO evidence_history (id, evidence_id, from_status, to_status, actor, reason, at) VALUES (?,?,?,?,?,?,?)");
    const sharedContent: Record<string, string> = {};
    for (const e of EVIDENCE) {
      let content: string;
      if (e.contentKey) {
        sharedContent[e.contentKey] ??= evidenceDocument("Assay certificate — lot 5520", "ASSAY-5520-X", "2026-02-11", { purity: "999.9", lot: "BBC-LOT-5520" }, "Demo Assay & Hallmarking Lab (DEMO)");
        content = sharedContent[e.contentKey];
      } else {
        content = evidenceDocument(e.title, e.docNo, e.issued, e.facts, e.submitter);
      }
      const buf = Buffer.from(content, "utf8");
      const sha = sha256Hex(buf);
      insFile.run(sha, buf, buf.length, T);
      const id = did(e.key);
      const fileName = `${e.key.replace(/^e_/, "")}.txt`;
      insEv.run(id, did(e.asset), e.series ? did(e.series) : null, e.kind, e.title, e.sourceType, e.sourceParty ? did(e.sourceParty) : null, e.submitter, e.docNo ?? null, e.docNo ? normaliseDocNumber(e.docNo) : null, fileName, "text/plain", buf.length, sha, e.issued ?? null, e.observed ?? null, e.validFrom ?? null, e.validUntil ?? null, e.scope ?? null, e.status, JSON.stringify(e.facts ?? {}), e.notes ?? null, T);
      insHist.run(did(e.key + ":h0"), id, null, e.status, "seed", "Synthetic fixture loaded (status is part of the demo dataset)", T);
    }

    const insWallet = db.prepare(`INSERT INTO wallets (id,label,address,kyc_status,kyc_tier,kyc_hash,kyc_expiry,pan_masked,risk_score,tinr_balance,is_synthetic,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?)`);
    for (const w of WALLETS) {
      const kycHash = w.kyc === "VERIFIED" ? sha256Hex(`${w.key}|${w.pan}|${w.tier}`) : null;
      insWallet.run(did(w.key), w.label, demoAddress(w.key), w.kyc, w.tier, kycHash, w.kyc === "VERIFIED" ? "2027-10-30" : null, w.pan, w.risk, w.tinr, T);
    }
    const insHold = db.prepare("INSERT INTO holdings (id, wallet_id, token_series_id, units) VALUES (?,?,?,?)");
    for (const [w, s, u] of HOLDINGS) insHold.run(did(`${w}:${s}`), did(w), did(s), u);

    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded_at', ?)").run(new Date().toISOString());
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seed_as_of', ?)").run(SEED_AS_OF);
    appendAudit(db, {
      actor: "system",
      action: "DEMO_SEED_LOADED",
      entityType: "database",
      details: { parties: PARTIES.length, assets: ASSETS.length, series: SERIES.length, claims: CLAIMS.length, evidence: EVIDENCE.length, wallets: WALLETS.length, note: "All records are DEMO / SYNTHETIC" },
    });
  });
  tx();
}

export const SEED_KEYS = { did };
