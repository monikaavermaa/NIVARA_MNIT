import type { AssetRec, EvidenceRec, Finding } from "./engine";
import { freshness, loadSnapshot, todayIso, type Snapshot, type SeriesRec, evaluate, reconcileSeries, type Affected, type FindingDraft, type Severity } from "./engine";
import type { DB } from "./db";
import { z } from "zod";
import { normaliseRef, stableHash } from "./util";

// ── from health.ts ───────────────────────────────────────────────
/**
 * Nivara Evidence Health (prototype) — NOT a credit rating, NOT investment advice.
 * Each dimension is assessed separately. Missing evidence makes a dimension UNKNOWN: it lowers
 * COVERAGE and is excluded from the score — it is never counted as safe.
 */
export type DimStatus = "OK" | "WATCH" | "CONCERN" | "UNKNOWN" | "NOT_APPLICABLE";

export interface Dimension {
  key: string; label: string; weight: number; status: DimStatus; reason: string;
  evidenceIds: string[]; findingIds: string[]; lastObserved: string | null; missing: string[];
}

export interface Health {
  assetId: string; score: number | null; coveragePct: number; dimensions: Dimension[]; formula: string; label: string;
}

const WEIGHTS: Record<string, number> = { identity: 0.2, backing: 0.2, custody: 0.15, freshness: 0.1, claims: 0.15, liquidity: 0.1, legal: 0.1 };
const STATUS_VALUE: Record<string, number> = { OK: 1, WATCH: 0.6, CONCERN: 0.2 };

export const HEALTH_FORMULA =
  "score = 100 × Σ(weight × value) / Σ(weight) over dimensions with evidence (OK = 1.0, WATCH = 0.6, CONCERN = 0.2). " +
  "coverage = Σ(weight of dimensions with evidence) / Σ(weight of applicable dimensions). UNKNOWN dimensions are excluded from the score and reduce coverage. " +
  "Weights: identity 0.20, backing 0.20, custody 0.15, freshness 0.10, claim reconciliation 0.15, liquidity evidence 0.10, legal completeness 0.10.";

const DIM_SPEC: Record<string, { label: string; kinds: Record<AssetRec["type"], string[] | null>; rules: string[] }> = {
  identity: { label: "Identity", kinds: { REAL_ESTATE: ["TITLE_DEED"], DIGITAL_GOLD: ["ASSAY_CERT"], BOND: ["OFFER_DOC"] }, rules: ["R01_REFERENCE_COLLISION", "R03_DOCUMENT_NUMBER_REUSE", "R05_FUZZY_IDENTITY", "R02_DOCUMENT_HASH_REUSE", "R15_RE_STALE_VALUATION", "R16_RE_MISSING_TITLE_OR_ENCUMBRANCE", "R17_DG_PRODUCT_TYPE_ISOLATION", "R18_DG_REUSED_LOT_CERTIFICATE"] },
  backing: { label: "Backing", kinds: { REAL_ESTATE: ["VALUATION_REPORT", "TITLE_DEED"], DIGITAL_GOLD: ["CUSTODY_STATEMENT"], BOND: ["BACKING_STATEMENT"] }, rules: ["R08_BACKING_RECONCILIATION", "R01_REFERENCE_COLLISION", "R17_DG_PRODUCT_TYPE_ISOLATION", "R18_DG_REUSED_LOT_CERTIFICATE"] },
  custody: { label: "Custody", kinds: { REAL_ESTATE: null, DIGITAL_GOLD: ["CUSTODY_STATEMENT", "INSURANCE_CERT"], BOND: ["BACKING_STATEMENT"] }, rules: ["R04_CUSTODY_OVERLAP", "R13_CONCENTRATION"] },
  freshness: { label: "Freshness", kinds: { REAL_ESTATE: [], DIGITAL_GOLD: [], BOND: [] }, rules: ["R10_STALE_EVIDENCE"] },
  claims: { label: "Claim reconciliation", kinds: { REAL_ESTATE: ["ENCUMBRANCE_CERT"], DIGITAL_GOLD: ["CUSTODY_STATEMENT"], BOND: ["TRUSTEE_CERT"] }, rules: ["R06_CLAIM_OVERLAP", "R07_UNDISCLOSED_ENCUMBRANCE", "R04_CUSTODY_OVERLAP", "R09_CROSS_ASSET_DEPENDENCY"] },
  liquidity: { label: "Liquidity evidence", kinds: { REAL_ESTATE: [], DIGITAL_GOLD: [], BOND: [] }, rules: [] },
  legal: { label: "Legal-document completeness", kinds: { REAL_ESTATE: ["OFFERING_DOC", "ENCUMBRANCE_CERT", "LEASE_DEED"], DIGITAL_GOLD: ["REDEMPTION_TERMS"], BOND: ["TRUSTEE_CERT", "RATING_LETTER"] }, rules: ["R11_MISSING_EVIDENCE", "R12_BOND_PAYMENT_DELAY", "R07_UNDISCLOSED_ENCUMBRANCE", "R16_RE_MISSING_TITLE_OR_ENCUMBRANCE"] },
};

export function computeHealth(snap: Snapshot, asset: AssetRec, findings: Finding[], orderBookSeriesIds: Set<string>): Health {
  const ev = snap.evidence.filter((e) => e.assetId === asset.id && e.status !== "REJECTED" && e.status !== "NOT_PROVIDED");
  const seriesIds = snap.series.filter((s) => s.assetId === asset.id).map((s) => s.id);
  const related = findings.filter((f) => f.active && !["FALSE_POSITIVE", "RESOLVED"].includes(f.reviewerStatus) && f.affected.some((a) => a.id === asset.id || seriesIds.includes(a.id)));
  const latest = (list: EvidenceRec[]) => list.map((e) => e.observedAt ?? e.issuedAt).filter(Boolean).sort().pop() ?? null;

  const dims: Dimension[] = Object.entries(DIM_SPEC).map(([key, spec]) => {
    const kinds = spec.kinds[asset.type];
    const weight = WEIGHTS[key];
    const fs = related.filter((f) => spec.rules.includes(f.ruleId));
    const worst = fs.some((f) => f.severity === "CRITICAL" || f.severity === "HIGH") ? "CONCERN" : fs.length ? "WATCH" : "OK";
    const base = { key, label: spec.label, weight, findingIds: fs.map((f) => f.id) };
    if (kinds === null) return { ...base, status: "NOT_APPLICABLE" as DimStatus, reason: "Not applicable to this asset type", evidenceIds: [], lastObserved: null, missing: [] };

    if (key === "freshness") {
      if (!ev.length) return { ...base, status: "UNKNOWN" as DimStatus, reason: "No evidence provided", evidenceIds: [], lastObserved: null, missing: [] };
      const stale = ev.filter((e) => e.status === "STALE" || freshness(e, snap.asOf).stale);
      const status: DimStatus = stale.length === 0 ? "OK" : stale.length >= 2 ? "CONCERN" : "WATCH";
      return { ...base, status, reason: stale.length ? `${stale.length} of ${ev.length} evidence items stale as of ${snap.asOf}` : `All ${ev.length} items within freshness rules as of ${snap.asOf}`, evidenceIds: stale.map((e) => e.id), lastObserved: latest(ev), missing: [] };
    }
    if (key === "liquidity") {
      const has = seriesIds.some((id) => orderBookSeriesIds.has(id));
      return { ...base, status: has ? ("WATCH" as DimStatus) : ("UNKNOWN" as DimStatus), reason: has ? "Only a SYNTHETIC order book exists (no live liquidity data) — see Liquidity Lab" : "No order-book or trading evidence", evidenceIds: [], lastObserved: null, missing: has ? [] : ["order book / trading history"] };
    }
    const matching = ev.filter((e) => kinds.includes(e.kind));
    const missing = kinds.filter((k) => !matching.some((e) => e.kind === k));
    if (!matching.length) return { ...base, status: "UNKNOWN" as DimStatus, reason: `NOT PROVIDED: ${kinds.join(", ")}`, evidenceIds: [], lastObserved: null, missing };
    let status: DimStatus = worst as DimStatus;
    if (status === "OK" && missing.length) status = "WATCH";
    if (status === "OK" && matching.every((e) => e.status === "ISSUER_SUBMITTED")) status = "WATCH";
    const reason = fs.length
      ? `${fs.length} open finding(s): ${[...new Set(fs.map((f) => f.ruleId))].join(", ")}`
      : missing.length ? `Partial: missing ${missing.join(", ")}`
      : matching.every((e) => e.status === "ISSUER_SUBMITTED") ? "Only issuer-submitted evidence" : "Evidence present, no open findings";
    return { ...base, status, reason, evidenceIds: matching.map((e) => e.id), lastObserved: latest(matching), missing };
  });

  const applicable = dims.filter((d) => d.status !== "NOT_APPLICABLE");
  const known = applicable.filter((d) => d.status !== "UNKNOWN");
  const wKnown = known.reduce((t, d) => t + d.weight, 0);
  const wApp = applicable.reduce((t, d) => t + d.weight, 0);
  const score = wKnown > 0 ? Math.round((100 * known.reduce((t, d) => t + d.weight * STATUS_VALUE[d.status], 0)) / wKnown) : null;
  return {
    assetId: asset.id, score, coveragePct: wApp > 0 ? Math.round((100 * wKnown) / wApp) : 0, dimensions: dims, formula: HEALTH_FORMULA,
    label: "Nivara Evidence Health (prototype) — not a credit rating or investment advice",
  };
}

// ── from graph.ts ────────────────────────────────────────────────
/**
 * Financial Domino / Dependency Graph — generated from stored relationships (foreign keys, claims,
 * evidence links, holdings and the relationships table). Nothing is hard-coded.
 */
export type NodeKind = "asset" | "series" | "party" | "reference" | "evidence" | "claim" | "wallet";
export type RelType = "BACKED_BY" | "HELD_BY" | "CUSTODIED_BY" | "ISSUED_BY" | "SECURED_BY" | "CLAIMS_RIGHT_TO" | "EVIDENCED_BY" | "DEPENDS_ON" | "HELD_IN" | "GUARANTEED_BY" | "TRUSTEE_FOR" | "LISTED_ON";

export interface GNode { id: string; kind: NodeKind; entityId: string; label: string; sub: string; assetType?: string; severity?: string }
export interface GEdge { id: string; source: string; target: string; rel: RelType; origin: string }

export interface GraphData { nodes: GNode[]; edges: GEdge[] }

/* eslint-disable @typescript-eslint/no-explicit-any */
export function buildGraph(db: DB, opts: { includeEvidence?: boolean; includeClaims?: boolean; includeWallets?: boolean } = {}): GraphData {
  const nodes = new Map<string, GNode>();
  const edges = new Map<string, GEdge>();
  const add = (n: GNode) => nodes.set(n.id, n);
  const link = (source: string, target: string, rel: RelType, origin: string) => {
    if (!nodes.has(source) || !nodes.has(target)) return;
    const id = `${source}|${rel}|${target}`;
    edges.set(id, { id, source, target, rel, origin });
  };

  const parties = db.prepare("SELECT id, name, kind FROM parties").all() as any[];
  for (const p of parties) add({ id: `party:${p.id}`, kind: "party", entityId: p.id, label: p.name, sub: p.kind });

  const assets = db.prepare("SELECT * FROM assets").all() as any[];
  for (const a of assets) {
    add({ id: `asset:${a.id}`, kind: "asset", entityId: a.id, label: a.name, sub: a.type.replace("_", " "), assetType: a.type });
    add({ id: `reference:${a.primary_ref_norm}`, kind: "reference", entityId: a.primary_ref_norm, label: a.primary_ref_norm, sub: `${a.primary_ref_type} reference`, assetType: a.type });
  }
  const series = db.prepare("SELECT * FROM token_series").all() as any[];
  const assetType = new Map(assets.map((a) => [a.id, a.type]));
  for (const s of series) {
    add({ id: `series:${s.id}`, kind: "series", entityId: s.id, label: `${s.symbol}`, sub: `${s.name}${s.status === "PAUSED" ? " · PAUSED" : ""}`, assetType: assetType.get(s.asset_id) });
    add({ id: `reference:${s.collateral_ref_norm}`, kind: "reference", entityId: s.collateral_ref_norm, label: s.collateral_ref_norm, sub: `${s.collateral_ref_type} reference`, assetType: assetType.get(s.asset_id) });
  }
  const claims = db.prepare("SELECT * FROM claims WHERE status = 'ACTIVE'").all() as any[];
  for (const c of claims) add({ id: `reference:${c.ref_norm}`, kind: "reference", entityId: c.ref_norm, label: c.ref_norm, sub: `${c.ref_type} reference` });
  if (opts.includeClaims) for (const c of claims) add({ id: `claim:${c.id}`, kind: "claim", entityId: c.id, label: c.claim_type.replace(/_/g, " "), sub: c.claimant });

  // --- edges from foreign keys ---
  for (const a of assets) {
    link(`asset:${a.id}`, `party:${a.issuer_id}`, "ISSUED_BY", "assets.issuer_id");
    if (a.platform_id) link(`asset:${a.id}`, `party:${a.platform_id}`, "LISTED_ON", "assets.platform_id");
    if (a.custodian_id) link(`asset:${a.id}`, `party:${a.custodian_id}`, "CUSTODIED_BY", "assets.custodian_id");
    if (a.trustee_id) link(`asset:${a.id}`, `party:${a.trustee_id}`, "DEPENDS_ON", "assets.trustee_id (trustee)");
    link(`asset:${a.id}`, `reference:${a.primary_ref_norm}`, "BACKED_BY", "assets.primary_ref_norm");
  }
  for (const s of series) {
    link(`series:${s.id}`, `asset:${s.asset_id}`, "DEPENDS_ON", "token_series.asset_id");
    link(`series:${s.id}`, `reference:${s.collateral_ref_norm}`, "BACKED_BY", "token_series.collateral_ref_norm");
    link(`series:${s.id}`, `party:${s.issuer_id}`, "ISSUED_BY", "token_series.issuer_id");
  }
  for (const c of claims) {
    if (c.custodian_id) link(`reference:${c.ref_norm}`, `party:${c.custodian_id}`, "HELD_BY", "claims.custodian_id");
    if (["SECURITY_INTEREST", "LIEN"].includes(c.claim_type) && c.asset_id) link(`asset:${c.asset_id}`, `reference:${c.ref_norm}`, "SECURED_BY", `claims(${c.claim_type})`);
    if (opts.includeClaims) {
      link(`claim:${c.id}`, `reference:${c.ref_norm}`, "CLAIMS_RIGHT_TO", "claims.ref_norm");
      if (c.token_series_id) link(`series:${c.token_series_id}`, `claim:${c.id}`, "DEPENDS_ON", "claims.token_series_id");
      else if (c.asset_id) link(`asset:${c.asset_id}`, `claim:${c.id}`, "DEPENDS_ON", "claims.asset_id");
    }
  }
  if (opts.includeEvidence) {
    const ev = db.prepare("SELECT id, asset_id, token_series_id, kind, title, status FROM evidence").all() as any[];
    for (const e of ev) {
      add({ id: `evidence:${e.id}`, kind: "evidence", entityId: e.id, label: e.kind.replace(/_/g, " "), sub: `${e.title} · ${e.status}` });
      if (e.asset_id) link(`asset:${e.asset_id}`, `evidence:${e.id}`, "EVIDENCED_BY", "evidence.asset_id");
    }
  }
  if (opts.includeWallets) {
    const ws = db.prepare("SELECT w.id, w.label, h.token_series_id FROM holdings h JOIN wallets w ON w.id = h.wallet_id WHERE h.units > 0").all() as any[];
    for (const w of ws) {
      add({ id: `wallet:${w.id}`, kind: "wallet", entityId: w.id, label: w.label.replace("Demo Investor — ", ""), sub: "DEMO wallet" });
      link(`wallet:${w.id}`, `series:${w.token_series_id}`, "HELD_IN", "holdings");
    }
  }
  const rels = db.prepare("SELECT * FROM relationships").all() as any[];
  for (const r of rels) link(`${r.from_kind}:${r.from_id}`, `${r.to_kind}:${r.to_id}`, r.rel_type, `relationships(${r.source})`);

  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface TraversalHit { nodeId: string; depth: number; path: string[]; explanation: string }

/**
 * Breadth-first traversal (undirected) from start nodes. Party and wallet nodes are reached but not expanded
 * (unless they are a start node) so one big issuer doesn't flood the result; returns each reached
 * node with the exact edge path that connects it.
 */
export function traverse(g: GraphData, startIds: string[], maxDepth = 3): TraversalHit[] {
  const byNode = new Map<string, GEdge[]>();
  for (const e of g.edges) {
    (byNode.get(e.source) ?? byNode.set(e.source, []).get(e.source)!).push(e);
    (byNode.get(e.target) ?? byNode.set(e.target, []).get(e.target)!).push(e);
  }
  const label = new Map(g.nodes.map((n) => [n.id, n.label]));
  const kind = new Map(g.nodes.map((n) => [n.id, n.kind]));
  const starts = startIds.filter((id) => label.has(id));
  const seen = new Map<string, TraversalHit>();
  const queue: TraversalHit[] = [];
  for (const id of starts) {
    const h = { nodeId: id, depth: 0, path: [id], explanation: `${label.get(id)} — directly named in the incident` };
    seen.set(id, h);
    queue.push(h);
  }
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur.depth >= maxDepth) continue;
    if (cur.depth > 0 && (kind.get(cur.nodeId) === "party" || kind.get(cur.nodeId) === "wallet")) continue;
    const list = (byNode.get(cur.nodeId) ?? []).slice().sort((a, b) => a.id.localeCompare(b.id));
    for (const e of list) {
      const next = e.source === cur.nodeId ? e.target : e.source;
      if (seen.has(next)) continue;
      const arrow = e.source === cur.nodeId ? `—${e.rel}→` : `←${e.rel}—`;
      const prevExpl = cur.depth === 0 ? label.get(cur.nodeId) : cur.explanation;
      const hit = { nodeId: next, depth: cur.depth + 1, path: [...cur.path, e.id, next], explanation: `${prevExpl} ${arrow} ${label.get(next)}` };
      seen.set(next, hit);
      queue.push(hit);
    }
  }
  return [...seen.values()].sort((a, b) => a.depth - b.depth || a.nodeId.localeCompare(b.nodeId));
}

export function nodeIdFor(kind: string, id: string): string {
  return `${kind}:${id}`;
}

// ── from liquidity.ts ────────────────────────────────────────────
/**
 * Liquidity Crisis Lab — walks a SIMULATED order book. Scenario only: not live liquidity,
 * not a promise of execution, not a forecast.
 */
export interface Level { price: number; units: number }

export interface LiquidityInput {
  seriesSymbol: string; supply: number; nav: number; bids: Level[]; asks: Level[];
  exitPct: number; // share of total supply trying to exit, 0..100
  dailyReplenishPct?: number; // assumption: new bid volume per day as % of supply
}

export interface LiquidityResult {
  assumptions: string[];
  exitUnits: number; filledUnits: number; unfilledUnits: number; filledPct: number;
  proceedsInr: number; avgPrice: number | null; worstPrice: number | null; mid: number | null; bestBid: number | null; bestAsk: number | null;
  spreadPct: number | null; slippagePct: number | null; navDiscountPct: number | null;
  levelsConsumed: { price: number; units: number; available: number }[];
  depthWithin2Pct: number; depthWithin5Pct: number; totalBidDepth: number;
  queueDays: number | null;
  label: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export function simulateExit(i: LiquidityInput): LiquidityResult {
  const bids = [...i.bids].sort((a, b) => b.price - a.price);
  const asks = [...i.asks].sort((a, b) => a.price - b.price);
  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const mid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : bestBid ?? bestAsk;
  const replenish = i.dailyReplenishPct ?? 1;
  const exitUnits = Math.round((Math.max(0, Math.min(100, i.exitPct)) / 100) * i.supply);
  let remaining = exitUnits;
  let proceeds = 0;
  const consumed: LiquidityResult["levelsConsumed"] = [];
  for (const l of bids) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, l.units);
    consumed.push({ price: l.price, units: take, available: l.units });
    proceeds += take * l.price;
    remaining -= take;
  }
  const filled = exitUnits - remaining;
  const avg = filled > 0 ? proceeds / filled : null;
  const depthWithin = (pct: number) => (mid ? bids.filter((b) => b.price >= mid * (1 - pct / 100)).reduce((t, b) => t + b.units, 0) : 0);
  const dailyNew = (replenish / 100) * i.supply;
  return {
    assumptions: [
      `Order book is SYNTHETIC (seeded around NAV ₹${i.nav}); no live market data is used.`,
      `${i.exitPct}% of total supply (${exitUnits.toLocaleString("en-IN")} units) tries to sell at once as market orders.`,
      "Sellers walk the bid side from best price downward; no new bids arrive during the exit.",
      `Queue estimate assumes new bid volume of ${replenish}% of supply per day (assumption, not forecast).`,
      "No fees, taxes or settlement failures are modelled.",
    ],
    exitUnits, filledUnits: filled, unfilledUnits: remaining, filledPct: exitUnits ? r2((filled / exitUnits) * 100) : 0,
    proceedsInr: r2(proceeds), avgPrice: avg === null ? null : r2(avg), worstPrice: consumed.length ? consumed[consumed.length - 1].price : null,
    mid: mid === null ? null : r2(mid), bestBid, bestAsk,
    spreadPct: bestBid !== null && bestAsk !== null && mid ? r2(((bestAsk - bestBid) / mid) * 100) : null,
    slippagePct: avg !== null && mid ? r2(((mid - avg) / mid) * 100) : null,
    navDiscountPct: avg !== null ? r2(((i.nav - avg) / i.nav) * 100) : null,
    levelsConsumed: consumed,
    depthWithin2Pct: depthWithin(2), depthWithin5Pct: depthWithin(5), totalBidDepth: bids.reduce((t, b) => t + b.units, 0),
    queueDays: remaining > 0 ? (dailyNew > 0 ? Math.ceil(remaining / dailyNew) : null) : 0,
    label: "SCENARIO on a SIMULATED order book — not live liquidity, not a promise, not a forecast",
  };
}

// ── from scenarios.ts ────────────────────────────────────────────
/**
 * Adversarial Risk Lab — deterministic, repeatable what-if scenarios.
 * Each run works on an in-memory COPY of the data: nothing in the database is changed.
 * Numbers come from code; AI may only explain them.
 */
export const SCENARIOS = {
  DUPLICATE_COLLATERAL: { title: "Duplicate collateral reference", description: "A new token series appears on another platform citing the same collateral reference as an existing series." },
  STALE_EVIDENCE: { title: "Evidence goes stale", description: "Move the clock forward and see which evidence crosses its freshness rule." },
  SUPPLY_EXCEEDS_BACKING: { title: "Token supply exceeds backing", description: "Extra tokens are minted on a series without new backing." },
  CUSTODIAN_OUTAGE: { title: "Custodian / issuer outage", description: "A custodian or issuer becomes unavailable; trace every series that depends on it." },
  ORACLE_DEVIATION: { title: "Stale or deviating oracle price", description: "The gold price feed deviates from the reference or stops updating." },
  LIQUIDITY_SHOCK: { title: "Liquidity shock / sell pressure", description: "A share of holders tries to exit through the simulated order book." },
  ISSUER_STRESS: { title: "Bond coupon delay / issuer stress", description: "A bond issuer delays coupons and its bonds are marked down." },
  PROPERTY_SHOCK: { title: "Property vacancy / valuation shock", description: "Rent falls and the property is revalued downward." },
} as const;
export type ScenarioType = keyof typeof SCENARIOS;

export const scenarioSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("DUPLICATE_COLLATERAL"), seriesId: z.string().min(1), duplicateSupplyPct: z.number().min(1).max(500).default(50) }),
  z.object({ type: z.literal("STALE_EVIDENCE"), daysForward: z.number().int().min(0).max(1825).default(90) }),
  z.object({ type: z.literal("SUPPLY_EXCEEDS_BACKING"), seriesId: z.string().min(1), extraMintPct: z.number().min(0).max(500).default(20) }),
  z.object({ type: z.literal("CUSTODIAN_OUTAGE"), partyId: z.string().min(1) }),
  z.object({ type: z.literal("ORACLE_DEVIATION"), deviationPct: z.number().min(-90).max(500).default(-8), staleHours: z.number().min(0).max(720).default(30), maxDeviationPct: z.number().min(0.1).max(50).default(2), maxStaleHours: z.number().min(1).max(168).default(24) }),
  z.object({ type: z.literal("LIQUIDITY_SHOCK"), seriesId: z.string().min(1), exitPct: z.number().min(0).max(100).default(25) }),
  z.object({ type: z.literal("ISSUER_STRESS"), issuerId: z.string().min(1), haircutPct: z.number().min(0).max(100).default(30), couponDelayDays: z.number().int().min(0).max(365).default(60) }),
  z.object({ type: z.literal("PROPERTY_SHOCK"), assetId: z.string().min(1), vacancyPct: z.number().min(0).max(100).default(40), valuationShockPct: z.number().min(0).max(90).default(20) }),
]);
export type ScenarioParams = z.infer<typeof scenarioSchema> & { asOf?: string };

export interface ScenarioResult {
  type: ScenarioType; title: string; asOf: string; inputs: Record<string, unknown>; assumptions: string[];
  triggeredRules: { ruleId: string; severity: Severity; title: string; isNew: boolean }[];
  impact: Record<string, unknown>; affected: Affected[]; severity: Severity; confidence: number; mitigations: string[]; disclaimer: string;
}


const inr = (x: number) => `₹${Math.round(x).toLocaleString("en-IN")}`;
const SEV: Severity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"];
const worst = (list: Severity[], dflt: Severity = "INFO"): Severity => (list.length ? SEV[Math.min(...list.map((s) => SEV.indexOf(s)))] : dflt);
const clone = (s: Snapshot): Snapshot => JSON.parse(JSON.stringify(s));
const exposure = (x: SeriesRec) => x.supply * x.nav;
const addDays = (iso: string, d: number) => new Date(Date.parse(iso) + d * 86_400_000).toISOString().slice(0, 10);

function diffFindings(before: FindingDraft[], after: FindingDraft[]) {
  const old = new Set(before.map((f) => f.fingerprint));
  return after.map((f) => ({ ruleId: f.ruleId, severity: f.severity, title: f.title, isNew: !old.has(f.fingerprint) }));
}

export function runScenario(db: DB, params: ScenarioParams): ScenarioResult {
  const asOf = params.asOf ?? todayIso();
  const base = loadSnapshot(db, asOf);
  const baseFindings = evaluate(base);
  const seriesById = new Map(base.series.map((s) => [s.id, s]));
  const assetById = new Map(base.assets.map((a) => [a.id, a]));
  const partyName = (id: string | null) => base.parties.find((p) => p.id === id)?.name ?? "Unknown";
  const disclaimer = "Hypothetical scenario on a copy of DEMO data. Deterministic calculation — not a forecast, rating or investment advice.";

  switch (params.type) {
    case "DUPLICATE_COLLATERAL": {
      const src = seriesById.get(params.seriesId);
      if (!src) throw new Error("Unknown series");
      const s = clone(base);
      const dupSupply = Math.round((src.supply * params.duplicateSupplyPct) / 100);
      const fakeRaw = src.refRaw.toLowerCase().replace(/-/g, " ");
      s.series.push({ ...src, id: "scenario:duplicate-series", name: `Hypothetical duplicate of ${src.symbol}`, symbol: `${src.symbol}-DUP`, platformId: "scenario:other-platform", issuerId: "scenario:other-issuer", supply: dupSupply, refRaw: fakeRaw, refNorm: normaliseRef(src.refType, fakeRaw), origin: "SCENARIO", listed: false });
      s.parties.push({ id: "scenario:other-platform", name: "Hypothetical other platform", kind: "PLATFORM" }, { id: "scenario:other-issuer", name: "Hypothetical other issuer", kind: "ISSUER" });
      const after = evaluate(s);
      const triggered = diffFindings(baseFindings, after).filter((f) => f.isNew);
      const collision = after.find((f) => f.ruleId === "R01_REFERENCE_COLLISION" && f.affected.some((a) => a.id === src.id));
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { series: src.symbol, collateral_ref: src.refNorm, duplicate_raw_reference: fakeRaw, duplicate_supply: dupSupply },
        assumptions: [`A second series citing "${fakeRaw}" (formatted differently) is issued with ${params.duplicateSupplyPct}% of ${src.symbol}'s supply.`, "No new backing is added.", "All other data unchanged."],
        triggeredRules: triggered,
        impact: { combined_entitlement: collision?.calculation?.combined_entitlement ?? null, declared_backing: collision?.calculation?.declared_backing ?? null, excess: collision?.calculation?.excess ?? null, excess_pct_of_backing: collision?.calculation?.excess_pct_of_backing ?? null, unit: src.unit, duplicate_exposure_inr: r2(dupSupply * src.nav), existing_exposure_inr: r2(exposure(src)) },
        affected: collision?.affected ?? [{ kind: "series", id: src.id, label: src.symbol }],
        severity: worst(triggered.map((t) => t.severity)), confidence: 0.95,
        mitigations: ["Require custodian/registry confirmation before listing any series on a reference already in use.", "On-chain guardrail: NivaraAssetToken rejects a second series with the same collateral-reference hash.", "Pause new buys of the original series until reviewed."],
        disclaimer,
      };
    }
    case "STALE_EVIDENCE": {
      const later = addDays(asOf, params.daysForward);
      const s = clone(base);
      s.asOf = later;
      const after = evaluate(s).filter((f) => f.ruleId === "R10_STALE_EVIDENCE");
      const before = new Set(baseFindings.filter((f) => f.ruleId === "R10_STALE_EVIDENCE").map((f) => f.fingerprint));
      const newly = after.filter((f) => !before.has(f.fingerprint));
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { from: asOf, to: later, days_forward: params.daysForward },
        assumptions: ["No evidence is refreshed during the period.", "Freshness windows: custody/backing 90 d, payment 120 d, encumbrance 180 d, valuation/assay/rating/trustee 365 d, plus each item's valid_until."],
        triggeredRules: newly.map((f) => ({ ruleId: f.ruleId, severity: f.severity, title: f.title, isNew: true })),
        impact: { stale_items_now: before.size, stale_items_after: after.length, newly_stale: newly.length, newly_stale_detail: newly.map((f) => ({ title: f.title, reason: f.calculation?.reason })) },
        affected: newly.flatMap((f) => f.affected),
        severity: worst(newly.map((f) => f.severity), "INFO"), confidence: 1,
        mitigations: ["Schedule evidence refresh before freshness windows expire.", "Show 'stale since' banners to investors automatically."],
        disclaimer,
      };
    }
    case "SUPPLY_EXCEEDS_BACKING": {
      const src = seriesById.get(params.seriesId);
      if (!src) throw new Error("Unknown series");
      const s = clone(base);
      const target = s.series.find((x) => x.id === src.id)!;
      target.supply = Math.round(src.supply * (1 + params.extraMintPct / 100));
      const before = reconcileSeries(base, src);
      const after = reconcileSeries(s, target);
      const triggered = diffFindings(baseFindings, evaluate(s)).filter((f) => f.isNew);
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { series: src.symbol, supply_before: src.supply, supply_after: target.supply, extra_mint_pct: params.extraMintPct },
        assumptions: [`${params.extraMintPct}% more tokens are minted without new backing.`, "Backing = latest in-scope statement (unchanged)."],
        triggeredRules: triggered,
        impact: { unit: src.unit, entitlement_before: before.entitlement, entitlement_after: after.entitlement, declared_backing: after.backing ?? "UNKNOWN / NOT PROVIDED", difference_after: after.difference, difference_pct_after: after.differencePct, status_before: before.status, status_after: after.status },
        affected: [{ kind: "series", id: src.id, label: src.symbol }, { kind: "asset", id: src.assetId, label: assetById.get(src.assetId)?.name ?? "" }],
        severity: after.status === "SHORTFALL" ? ((after.differencePct ?? 0) > 25 ? "CRITICAL" : "HIGH") : after.status === "OK" ? "INFO" : "MEDIUM",
        confidence: after.backingSourceIndependent ? 0.95 : 0.8,
        mitigations: ["Enforce maxSupply on-chain (NivaraAssetToken.mint reverts above the cap).", "Require a fresh custodian statement before any mint that raises supply."],
        disclaimer,
      };
    }
    case "CUSTODIAN_OUTAGE": {
      const g = buildGraph(db, { includeWallets: true });
      const hits = traverse(g, [`party:${params.partyId}`], 3);
      const hitIds = new Set(hits.map((h) => h.nodeId));
      const affectedSeries = base.series.filter((x) => hitIds.has(`series:${x.id}`));
      const total = base.series.reduce((t, x) => t + exposure(x), 0);
      const exp = affectedSeries.reduce((t, x) => t + exposure(x), 0);
      const holders = (db.prepare(`SELECT COUNT(DISTINCT wallet_id) c FROM holdings WHERE units > 0 AND token_series_id IN (${affectedSeries.map(() => "?").join(",") || "''"})`).get(...affectedSeries.map((x) => x.id)) as { c: number }).c;
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { party: partyName(params.partyId) },
        assumptions: [`${partyName(params.partyId)} cannot confirm holdings, process redemptions or publish statements.`, "Impact propagates along stored graph edges (up to 3 hops); party nodes other than the start are not expanded."],
        triggeredRules: [],
        impact: { affected_series: affectedSeries.length, affected_exposure_inr: r2(exp), share_of_total_exposure_pct: total ? r2((exp / total) * 100) : 0, demo_wallets_affected: holders, paths: hits.filter((h) => h.nodeId.startsWith("series:")).map((h) => h.explanation) },
        affected: affectedSeries.map((x) => ({ kind: "series" as const, id: x.id, label: `${x.symbol} — ${inr(exposure(x))}` })),
        severity: total && exp / total > 0.3 ? "HIGH" : exp > 0 ? "MEDIUM" : "INFO", confidence: 1,
        mitigations: ["Diversify custodians; cap exposure per custodian.", "Pause redemptions transparently rather than quoting stale balances.", "Pre-agree a backup custodian / trustee step-in plan."],
        disclaimer,
      };
    }
    case "ORACLE_DEVIATION": {
      const gold = base.series.filter((x) => assetById.get(x.assetId)?.type === "DIGITAL_GOLD");
      const refPrice = 7800; // DEMO reference price per gram used across the dataset
      const oraclePrice = r2(refPrice * (1 + params.deviationPct / 100));
      const deviationBreach = Math.abs(params.deviationPct) > params.maxDeviationPct;
      const staleBreach = params.staleHours > params.maxStaleHours;
      const rows = gold.map((x) => {
        const grams = x.supply * (x.unit === "g" ? x.unitSize : 0);
        return { series: x.symbol, grams, value_at_reference_inr: r2(grams * refPrice), value_at_oracle_inr: r2(grams * oraclePrice), mispricing_inr: r2(grams * (oraclePrice - refPrice)) };
      });
      const mis = rows.reduce((t, r) => t + r.mispricing_inr, 0);
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { reference_price_per_g: refPrice, oracle_price_per_g: oraclePrice, deviation_pct: params.deviationPct, oracle_stale_hours: params.staleHours, max_deviation_pct: params.maxDeviationPct, max_stale_hours: params.maxStaleHours },
        assumptions: [`DEMO reference price ₹${refPrice}/g (synthetic, not a live price).`, `Oracle reports ₹${oraclePrice}/g and last updated ${params.staleHours} h ago.`, "All gold series are priced from this one feed."],
        triggeredRules: [
          ...(deviationBreach ? [{ ruleId: "GUARD_ORACLE_DEVIATION", severity: "HIGH" as Severity, title: `Deviation ${params.deviationPct}% exceeds ±${params.maxDeviationPct}% band`, isNew: true }] : []),
          ...(staleBreach ? [{ ruleId: "GUARD_ORACLE_STALENESS", severity: "HIGH" as Severity, title: `Price is ${params.staleHours} h old (> ${params.maxStaleHours} h)`, isNew: true }] : []),
        ],
        impact: { per_series: rows, total_mispricing_inr: r2(mis), circuit_breaker: deviationBreach || staleBreach ? "TRIP — halt primary sales and mark-to-market until feed confirmed" : "No breach" },
        affected: gold.map((x) => ({ kind: "series" as const, id: x.id, label: x.symbol })),
        severity: deviationBreach && staleBreach ? "CRITICAL" : deviationBreach || staleBreach ? "HIGH" : "INFO", confidence: 1,
        mitigations: ["Use two independent price sources with a median and deviation band.", "Halt trading when the feed is older than the staleness limit.", "Display price timestamp next to every valuation."],
        disclaimer,
      };
    }
    case "LIQUIDITY_SHOCK": {
      const src = seriesById.get(params.seriesId);
      if (!src) throw new Error("Unknown series");
      const book = db.prepare("SELECT side, price_inr price, units FROM order_book WHERE token_series_id = ?").all(src.id) as { side: string; price: number; units: number }[];
      const res = simulateExit({ seriesSymbol: src.symbol, supply: src.supply, nav: src.nav, exitPct: params.exitPct, bids: book.filter((b) => b.side === "BID"), asks: book.filter((b) => b.side === "ASK") });
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { series: src.symbol, exit_pct: params.exitPct, nav: src.nav },
        assumptions: book.length ? res.assumptions : ["No order book exists for this series — liquidity is UNKNOWN (not assumed to exist)."],
        triggeredRules: res.unfilledUnits > 0 ? [{ ruleId: "LIQ_UNFILLED_EXIT", severity: res.filledPct < 50 ? "HIGH" : "MEDIUM", title: `${res.unfilledUnits.toLocaleString("en-IN")} units cannot be sold in the simulated book`, isNew: true }] : [],
        impact: { ...res, assumptions: undefined },
        affected: [{ kind: "series", id: src.id, label: src.symbol }],
        severity: !book.length ? "MEDIUM" : res.filledPct < 50 ? "HIGH" : res.unfilledUnits > 0 ? "MEDIUM" : "LOW", confidence: book.length ? 1 : 0.5,
        mitigations: ["Disclose redemption queues and gates up front.", "Tokenisation does not create buyers — set exit expectations accordingly.", "Consider market-maker commitments or periodic redemption windows."],
        disclaimer,
      };
    }
    case "ISSUER_STRESS": {
      const bonds = base.series.filter((x) => x.issuerId === params.issuerId && assetById.get(x.assetId)?.type === "BOND");
      const lossRows = bonds.map((x) => ({ series: x.symbol, exposure_inr: r2(exposure(x)), haircut_loss_inr: r2((exposure(x) * params.haircutPct) / 100), delayed_coupon_inr: r2(((x.supply * x.unitSize * Number(assetById.get(x.assetId)?.details.coupon_pct ?? 0)) / 100) * (params.couponDelayDays / 365)) }));
      const secured = base.claims.filter((c) => c.status === "ACTIVE" && ["SECURITY_INTEREST", "LIEN"].includes(c.claimType) && bonds.some((b) => b.assetId === c.assetId));
      const linked = base.series.filter((x) => secured.some((c) => c.refNorm === x.refNorm) && !bonds.includes(x));
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { issuer: partyName(params.issuerId), haircut_pct: params.haircutPct, coupon_delay_days: params.couponDelayDays },
        assumptions: [`All ${partyName(params.issuerId)} bonds are marked down ${params.haircutPct}%.`, `Next coupons are delayed ${params.couponDelayDays} days (cash shortfall = coupon × delay/365).`, "Secured bonds: trustee may enforce on the collateral, affecting any other product tied to it."],
        triggeredRules: [],
        impact: { per_series: lossRows, total_haircut_loss_inr: r2(lossRows.reduce((t, r) => t + r.haircut_loss_inr, 0)), total_delayed_coupon_inr: r2(lossRows.reduce((t, r) => t + r.delayed_coupon_inr, 0)), collateral_linked_series: linked.map((x) => ({ series: x.symbol, via: x.refNorm, exposure_inr: r2(exposure(x)) })) },
        affected: [...bonds, ...linked].map((x) => ({ kind: "series" as const, id: x.id, label: x.symbol })),
        severity: linked.length ? "HIGH" : bonds.length ? "MEDIUM" : "INFO", confidence: 1,
        mitigations: ["Cap single-issuer exposure.", "Disclose collateral links to property-token holders.", "Monitor trustee notices and payment records."],
        disclaimer,
      };
    }
    case "PROPERTY_SHOCK": {
      const a = assetById.get(params.assetId);
      if (!a || a.type !== "REAL_ESTATE") throw new Error("Choose a real-estate asset");
      const val = base.evidence.filter((e) => e.assetId === a.id && e.kind === "VALUATION_REPORT").sort((x, y) => String(y.issuedAt).localeCompare(String(x.issuedAt)))[0];
      const value = typeof val?.facts.value_inr === "number" ? (val.facts.value_inr as number) : null;
      const rent = typeof a.details.rent_monthly_inr === "number" ? (a.details.rent_monthly_inr as number) : null;
      const newValue = value === null ? null : value * (1 - params.valuationShockPct / 100);
      const series = base.series.filter((x) => x.refNorm === a.refNorm);
      const secured = base.claims.filter((c) => c.status === "ACTIVE" && ["SECURITY_INTEREST", "LIEN"].includes(c.claimType) && c.refNorm === a.refNorm);
      const debtRows = secured.map((c) => {
        const debt = assetById.get(c.assetId ?? "");
        const face = Number(debt?.details.issue_size_inr ?? 0);
        return { secured_instrument: debt?.name ?? c.claimant, face_inr: face, cover_before: value && face ? r2(value / face) : null, cover_after: newValue && face ? r2(newValue / face) : null };
      });
      return {
        type: params.type, title: SCENARIOS[params.type].title, asOf, inputs: { asset: a.name, vacancy_pct: params.vacancyPct, valuation_shock_pct: params.valuationShockPct },
        assumptions: [value === null ? "Latest valuation NOT PROVIDED — value impact UNKNOWN." : `Latest valuation ${inr(value)} (${val?.issuedAt}, ${val?.status}).`, rent === null ? "Rent NOT PROVIDED — income impact UNKNOWN." : `Current rent ${inr(rent)}/month.`, `Vacancy ${params.vacancyPct}% for 12 months; valuation falls ${params.valuationShockPct}%.`],
        triggeredRules: debtRows.filter((d) => d.cover_after !== null && d.cover_after < 1).map((d) => ({ ruleId: "SHOCK_SECURITY_COVER", severity: "HIGH" as Severity, title: `${d.secured_instrument}: security cover falls to ${d.cover_after}×`, isNew: true })),
        impact: {
          annual_rent_shortfall_inr: rent === null ? "UNKNOWN" : r2(rent * 12 * (params.vacancyPct / 100)),
          valuation_before_inr: value ?? "UNKNOWN", valuation_after_inr: newValue === null ? "UNKNOWN" : r2(newValue),
          per_series: series.map((x) => ({ series: x.symbol, ownership_fraction: r2(x.supply * x.unitSize), implied_value_before_inr: value === null ? "UNKNOWN" : r2(value * x.supply * x.unitSize), implied_value_after_inr: newValue === null ? "UNKNOWN" : r2(newValue * x.supply * x.unitSize), nav_exposure_inr: r2(exposure(x)) })),
          ownership_claimed_total: r2(series.reduce((t, x) => t + x.supply * x.unitSize, 0)),
          secured_debt: debtRows,
        },
        affected: [{ kind: "asset", id: a.id, label: a.name }, ...series.map((x) => ({ kind: "series" as const, id: x.id, label: x.symbol }))],
        severity: debtRows.some((d) => d.cover_after !== null && d.cover_after < 1) ? "HIGH" : params.valuationShockPct >= 20 ? "MEDIUM" : "LOW", confidence: value === null ? 0.5 : 0.9,
        mitigations: ["Hold a rent reserve; disclose vacancy history.", "Refresh valuation after material events.", "Where the property also secures debt, disclose enforcement priority to token holders."],
        disclaimer,
      };
    }
  }
}

export function scenarioInputHash(db: DB, params: ScenarioParams): string {
  const asOf = params.asOf ?? todayIso();
  return stableHash({ params: { ...params, asOf }, data: loadSnapshot(db, asOf) });
}
