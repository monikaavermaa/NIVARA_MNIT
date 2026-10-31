import model from "./eligibility-model.json";
import { RISK_LABELS, TIER_LABELS } from "./suitability";

/**
 * Buy eligibility — a random forest decides whether this investor may place this order.
 * Inputs describe the investor (age, risk profile, KYC tier), the asset (risk tier, lock-in, open alerts, evidence
 * health) and the order (share of wallet, portfolio concentration, yearly limit used). The forest is trained offline
 * by scripts/tools.ts (train) and stored in eligibility-model.json; this file holds the algorithm and the runtime.
 * Every decision is explained with per-feature contributions (the change in the eligible-vote along each tree's path),
 * so a refusal always comes with the reasons that drove it.
 */
export const FEATURES = ["age", "risk_score", "asset_tier", "tier_gap", "lock_in", "order_share", "concentration", "limit_used", "serious_alerts", "evidence_health", "full_kyc"] as const;
export type FeatureId = (typeof FEATURES)[number];
export type Features = Record<FeatureId, number>;

// ── random forest ───────────────────────────────────────────
/** One CART tree as parallel arrays. Leaf ⇔ f[i] === -1. v[i] = share of "eligible" samples at node i. */
export interface Tree { f: number[]; t: number[]; l: number[]; r: number[]; v: number[] }

/** Deterministic PRNG so training is reproducible. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const gini = (pos: number, n: number) => (n === 0 ? 0 : 1 - (pos / n) ** 2 - (1 - pos / n) ** 2);

/** Grows one Gini tree on `rows` (indices into X), trying `mtry` random features per split. Adds impurity decrease to `importance`. */
function growTree(X: number[][], y: number[], rows: number[], o: { maxDepth: number; minLeaf: number; mtry: number }, rand: () => number, importance: number[]): Tree {
  const tree: Tree = { f: [], t: [], l: [], r: [], v: [] };
  const d = X[0].length;
  const make = (idx: number[], depth: number): number => {
    const id = tree.f.length;
    const pos = idx.reduce((s, i) => s + y[i], 0);
    tree.f.push(-1); tree.t.push(0); tree.l.push(-1); tree.r.push(-1); tree.v.push(Math.round((pos / idx.length) * 1000) / 1000);
    if (depth >= o.maxDepth || idx.length < 2 * o.minLeaf || pos === 0 || pos === idx.length) return id;
    const parentImp = gini(pos, idx.length);
    let best = { gain: 1e-9, f: -1, t: 0 };
    const feats = Array.from({ length: d }, (_, i) => i).sort(() => rand() - 0.5).slice(0, o.mtry);
    for (const f of feats) {
      const sorted = idx.slice().sort((a, b) => X[a][f] - X[b][f]);
      let lp = 0;
      for (let k = 0; k < sorted.length - 1; k++) {
        lp += y[sorted[k]];
        const nl = k + 1, nr = sorted.length - nl;
        if (nl < o.minLeaf || nr < o.minLeaf || X[sorted[k]][f] === X[sorted[k + 1]][f]) continue;
        const gain = parentImp - (nl * gini(lp, nl) + nr * gini(pos - lp, nr)) / sorted.length;
        if (gain > best.gain) best = { gain, f, t: (X[sorted[k]][f] + X[sorted[k + 1]][f]) / 2 };
      }
    }
    if (best.f < 0) return id;
    importance[best.f] += best.gain * idx.length;
    tree.f[id] = best.f; tree.t[id] = Math.round(best.t * 10000) / 10000;
    tree.l[id] = make(idx.filter((i) => X[i][best.f] <= best.t), depth + 1);
    tree.r[id] = make(idx.filter((i) => X[i][best.f] > best.t), depth + 1);
    return id;
  };
  make(rows, 0);
  return tree;
}

export function trainForest(X: number[][], y: number[], opts: { trees?: number; maxDepth?: number; minLeaf?: number; seed?: number } = {}) {
  const { trees = 60, maxDepth = 8, minLeaf = 12, seed = 7 } = opts;
  const rand = rng(seed);
  const d = X[0].length;
  const importance = new Array(d).fill(0);
  const forest: Tree[] = [];
  for (let k = 0; k < trees; k++) {
    const boot = Array.from({ length: X.length }, () => Math.floor(rand() * X.length));
    forest.push(growTree(X, y, boot, { maxDepth, minLeaf, mtry: Math.max(1, Math.round(Math.sqrt(d))) }, rand, importance));
  }
  const total = importance.reduce((a, b) => a + b, 0) || 1;
  return { trees: forest, importance: importance.map((v) => Math.round((v / total) * 1000) / 1000) };
}

/** Mean of the trees' leaf values = P(eligible), plus each feature's average push along the decision paths. */
export function predictForest(trees: Tree[], x: number[]) {
  const contrib = new Array(x.length).fill(0);
  let p = 0;
  for (const t of trees) {
    let n = 0;
    while (t.f[n] !== -1) {
      const next = x[t.f[n]] <= t.t[n] ? t.l[n] : t.r[n];
      contrib[t.f[n]] += t.v[next] - t.v[n];
      n = next;
    }
    p += t.v[n];
  }
  return { probability: p / trees.length, contributions: contrib.map((c) => c / trees.length) };
}

// ── runtime ─────────────────────────────────────────────────
const TREES = model.trees as Tree[];
export const THRESHOLD = 0.5;
export const eligibilityModelInfo = { kind: "Random forest", trees: TREES.length, trainedAt: model.trainedAt, metrics: model.metrics, importance: model.importance as Record<string, number>, note: model.note };

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Plain-language reason for one feature, phrased for whichever way it pushed the decision. */
function reason(id: FeatureId, x: Features, against: boolean): string {
  const tier = `${TIER_LABELS[x.asset_tier]?.toLowerCase() ?? ""} risk (${x.asset_tier}/5)`;
  const profile = `${RISK_LABELS[x.risk_score] ?? "unknown"} profile (${x.risk_score}/5)`;
  switch (id) {
    case "tier_gap": case "asset_tier": case "risk_score":
      return against ? `This asset is ${tier} — above your ${profile}` : `This asset's ${tier} fits your ${profile}`;
    case "age": return against ? `At ${x.age}, an asset this hard to exit is a weaker fit` : `Your age (${x.age}) suits this holding period`;
    case "lock_in": return against ? `It's hard to exit (lock-in ${x.lock_in}/5)` : `It's easy to exit (lock-in ${x.lock_in}/5)`;
    case "order_share": return against ? `This order is ${pct(x.order_share)} of your wallet balance` : `The order is a modest ${pct(x.order_share)} of your wallet`;
    case "concentration": return against ? `${pct(x.concentration)} of your portfolio would be in this one asset` : `Your portfolio stays diversified (${pct(x.concentration)} in this asset)`;
    case "limit_used": return against ? `It uses ${pct(x.limit_used)} of your yearly investment limit` : `Well within your yearly limit (${pct(x.limit_used)} used)`;
    case "serious_alerts": return against ? `${x.serious_alerts} serious open alert${x.serious_alerts === 1 ? "" : "s"} on this asset` : x.serious_alerts ? `Only ${x.serious_alerts} serious alert(s) on this asset` : "No serious open alerts on this asset";
    case "evidence_health": return against ? `Evidence health is only ${x.evidence_health}/100` : `Strong evidence health (${x.evidence_health}/100)`;
    case "full_kyc": return against ? "Basic KYC tier (limited investing experience)" : "Full KYC tier (experienced investor)";
  }
}

export interface EligibilityResult {
  eligible: boolean;
  probability: number;
  reasons: string[];
  features: Features;
  contributions: { feature: FeatureId; value: number; push: number }[];
  model: { kind: string; trees: number; accuracy: number };
}

export function checkEligibility(x: Features): EligibilityResult {
  const { probability, contributions } = predictForest(TREES, FEATURES.map((f) => x[f]));
  const eligible = probability >= THRESHOLD;
  const ranked = FEATURES.map((feature, i) => ({ feature, value: x[feature], push: Math.round(contributions[i] * 1000) / 1000 }))
    .sort((a, b) => (eligible ? b.push - a.push : a.push - b.push));
  // tier_gap / asset_tier / risk_score all phrase the same mismatch — say it once.
  const seen = new Set<string>();
  const reasons = ranked.filter((c) => (eligible ? c.push > 0.005 : c.push < -0.005))
    .map((c) => reason(c.feature, x, !eligible)).filter((r) => !seen.has(r) && seen.add(r)).slice(0, 3);
  return { eligible, probability: Math.round(probability * 1000) / 1000, reasons, features: x, contributions: ranked, model: { kind: "Random forest", trees: TREES.length, accuracy: model.metrics.testAccuracy } };
}
