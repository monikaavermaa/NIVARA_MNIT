/**
 * Project tools — one entry point for the maintenance scripts.
 *   npm run models:download   → tsx scripts/tools.ts models     download the OpenCV models for the KYC face/age check
 *   npm run ml:train          → tsx scripts/tools.ts train      retrain the age-aware questionnaire model
 *   npm run ml:eligibility    → tsx scripts/tools.ts eligibility retrain the buy-eligibility random forest
 *   npm run db:reset          → tsx scripts/tools.ts reset      archive the database and reload the demo seed
 */
import { createWriteStream, existsSync, mkdirSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import fs from "node:fs";
import path from "node:path";
import { AGE_BANDS, CORE_QUESTION, QUESTIONS, maxValue, type BandId, accuracy, train, withinOne, type SoftmaxModel } from "../src/lib/riskModel";
import { FEATURES, predictForest, rng, trainForest, type Features } from "../src/lib/eligibility";
import { resetDatabase } from "../src/lib/db";

// Downloads the OpenCV models used by the KYC face check into app/models (git-ignored).
// Usage: npm run models:download
async function downloadModels() {
  const DIR = path.join(__dirname, "..", "models");
  const MODELS = [
    // Face detection + 5 landmarks (OpenCV Zoo, MIT)
    { file: "face_detection_yunet_2023mar.onnx", min: 100_000, url: "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx" },
    // Face recognition embeddings (OpenCV Zoo, Apache-2.0)
    { file: "face_recognition_sface_2021dec.onnx", min: 30_000_000, url: "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx" },
    // Age classifier, Levi & Hassner 2015 (released for research use) — 8 age buckets
    { file: "age_deploy.prototxt", min: 1_000, url: "https://raw.githubusercontent.com/smahesh29/Gender-and-Age-Detection/master/age_deploy.prototxt" },
    { file: "age_net.caffemodel", min: 40_000_000, url: "https://raw.githubusercontent.com/smahesh29/Gender-and-Age-Detection/master/age_net.caffemodel" },
  ];

  mkdirSync(DIR, { recursive: true });
  for (const m of MODELS) {
    const target = path.join(DIR, m.file);
    if (existsSync(target) && statSync(target).size >= m.min) { console.log(`✓ ${m.file} (already present)`); continue; }
    process.stdout.write(`↓ ${m.file} … `);
    const res = await fetch(m.url);
    if (!res.ok || !res.body) throw new Error(`${m.file}: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), createWriteStream(target));
    const size = statSync(target).size;
    if (size < m.min) throw new Error(`${m.file}: only ${size} bytes — the URL may have returned a Git LFS pointer`);
    console.log(`${(size / 1e6).toFixed(1)} MB`);
  }
  console.log(`Models ready in ${DIR}`);
}

/**
 * Trains the age-aware suitability model and writes src/lib/risk-model.json.  Usage: npm run ml:train
 *
 * Data: SYNTHETIC investors from the simulator below (no real people). For each age band the simulator encodes
 * which circumstances drive risk capacity at that stage of life — e.g. an emergency fund and debt matter most at
 * 18–25, dependents at 36–50, pensions and withdrawals at 60+. The pipeline then:
 *   1. trains a softmax model on all questions for the band,
 *   2. ranks questions by permutation importance on held-out data,
 *   3. keeps the top QUESTIONS_PER_BAND (plus the core "experience" question),
 *   4. retrains on just those and reports held-out accuracy.
 * So the questions a person is asked are chosen by what the model found predictive for their age.
 * Because the labels come from a simulator, accuracy shows the pipeline works — not that the model is validated
 * on real investors. Swap `simulate()` for real labelled data to train it for real.
 */
async function trainModel() {
  const QUESTIONS_PER_BAND = 4; // + the core question = 5 asked
  const PER_BAND = 3000;
  const SEED = 20261031;

  function rng(seed: number) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const rand = rng(SEED);
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  const pick = (n: number, bias = 0) => Math.max(0, Math.min(n - 1, Math.floor((rand() + bias) * n))); // bias skews the answer up/down

  /** How much each answer moves risk capacity, by age band (0 = irrelevant at that age). */
  const DRIVERS: Record<BandId, Record<string, number>> = {
    "18-25": { experience: 0.6, loss_reaction: 1.0, emergency_fund: 1.3, debt: 1.1, study: 0.9, horizon: 0.5 },
    "26-35": { experience: 0.6, loss_reaction: 1.0, debt: 1.0, income: 1.0, horizon: 0.9, goal: 0.6 },
    "36-50": { experience: 0.5, loss_reaction: 0.9, dependents: 1.3, income: 0.9, retirement: 0.7, concentration: 0.6 },
    "51-60": { experience: 0.5, loss_reaction: 0.8, retirement: 1.3, horizon: 1.1, health_cover: 0.8, concentration: 0.6 },
    "60+": { experience: 0.4, loss_reaction: 0.8, pension: 1.4, withdrawals: 1.3, health_cover: 1.0, horizon: 0.5 },
  };
  const BAND_SHIFT: Record<BandId, number> = { "18-25": 0.4, "26-35": 0.3, "36-50": 0, "51-60": -0.4, "60+": -0.8 };
  const ANSWER_SKEW: Partial<Record<BandId, Partial<Record<string, number>>>> = {
    "18-25": { study: -0.3, pension: -0.4, retirement: -0.3, dependents: 0.3 },
    "60+": { pension: 0.2, study: 0.4, horizon: -0.2 },
  };

  function simulate(band: BandId) {
    const x = QUESTIONS.map((qq) => pick(qq.options.length, ANSWER_SKEW[band]?.[qq.id] ?? 0));
    const norm = x.map((v, i) => v / maxValue(QUESTIONS[i].id) - 0.5);
    const latent = BAND_SHIFT[band] + QUESTIONS.reduce((s, qq, i) => s + (DRIVERS[band][qq.id] ?? 0) * norm[i], 0) + 0.25 * gauss();
    return { x, latent };
  }

  // Fixed global cut points so older bands genuinely skew towards lower risk scores.
  const CUTS = [-1.0, -0.35, 0.35, 1.0];
  const label = (latent: number) => CUTS.filter((c) => latent > c).length; // 0..4  → risk score 1..5

  function featurize(raw: number[], ids: string[]) {
    return ids.map((id) => raw[QUESTIONS.findIndex((qq) => qq.id === id)] / maxValue(id));
  }

  const out: { trainedAt: string; seed: number; samplesPerBand: number; note: string; bands: Record<string, SoftmaxModel & { metrics: Record<string, number>; importance: Record<string, number> }> } = {
    trainedAt: new Date().toISOString(), seed: SEED, samplesPerBand: PER_BAND,
    note: "Trained on SYNTHETIC investors from scripts/tools.ts (train) — demonstrates the pipeline; not validated on real people.",
    bands: {},
  };

  for (const band of AGE_BANDS.map((b) => b.id)) {
    const rows = Array.from({ length: PER_BAND }, () => simulate(band));
    const y = rows.map((r) => label(r.latent));
    const split = Math.floor(PER_BAND * 0.8);
    const allIds = QUESTIONS.map((qq) => qq.id);
    const Xall = rows.map((r) => featurize(r.x, allIds));
    const full = train(Xall.slice(0, split), y.slice(0, split), 5);
    const base = accuracy(full, Xall.slice(split), y.slice(split));

    // Permutation importance on the held-out split: accuracy lost when one question's answers are shuffled.
    const importance: Record<string, number> = {};
    allIds.forEach((id, j) => {
      const shuffled = Xall.slice(split).map((r) => [...r]);
      const col = shuffled.map((r) => r[j]).sort(() => rand() - 0.5);
      shuffled.forEach((r, i) => { r[j] = col[i]; });
      importance[id] = Math.round((base - accuracy(full, shuffled, y.slice(split))) * 1000) / 1000;
    });
    const ranked = allIds.filter((id) => id !== CORE_QUESTION).sort((a, b) => importance[b] - importance[a]);
    const features = [CORE_QUESTION, ...ranked.slice(0, QUESTIONS_PER_BAND)];

    const X = rows.map((r) => featurize(r.x, features));
    const m = train(X.slice(0, split), y.slice(0, split), 5);
    const metrics = {
      accuracy_all_questions: Math.round(base * 1000) / 1000,
      accuracy: Math.round(accuracy(m, X.slice(split), y.slice(split)) * 1000) / 1000,
      within_one: Math.round(withinOne(m, X.slice(split), y.slice(split)) * 1000) / 1000,
      test_samples: PER_BAND - split,
    };
    out.bands[band] = { features, classes: [1, 2, 3, 4, 5], weights: m.weights.map((w) => w.map((v) => Math.round(v * 1e4) / 1e4)), bias: m.bias.map((v) => Math.round(v * 1e4) / 1e4), metrics, importance };
    console.log(`${band.padEnd(6)} asks [${features.join(", ")}]  accuracy ${(metrics.accuracy * 100).toFixed(1)}% (all 14 questions: ${(metrics.accuracy_all_questions * 100).toFixed(1)}%), within ±1: ${(metrics.within_one * 100).toFixed(1)}%`);
  }

  const target = path.join(__dirname, "..", "src", "lib", "risk-model.json");
  fs.writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
  console.log(`Wrote ${target}`);
}

/**
 * Trains the buy-eligibility random forest and writes src/lib/eligibility-model.json.  Usage: npm run ml:eligibility
 *
 * Data: SYNTHETIC orders (investor × asset × order size), labelled by an expert suitability policy that encodes what a
 * careful advisor would refuse — e.g. an asset far above the investor's risk profile, a hard-to-exit asset for an older
 * investor putting in a big share of their money, one asset dominating the portfolio, or weak evidence for a cautious
 * investor. 4% of labels are flipped to mimic inconsistent human judgement, so the forest has to generalise rather
 * than memorise rules. Reports held-out accuracy, precision/recall for refusals and feature importance.
 */
async function trainEligibility() {
  const N = 8000, SEED = 20261101, NOISE = 0.04;
  const rand = rng(SEED);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const choice = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

  function sample(): Features {
    const age = int(18, 80);
    const risk_score = Math.max(1, Math.min(5, Math.round(3.6 - (age - 18) / 28 + (rand() - 0.5) * 3.2)));
    const asset_tier = choice([2, 3, 3, 3, 4, 4, 5, 5]);
    const lock_in = asset_tier === 5 ? choice([4, 5, 5]) : int(1, asset_tier);
    return {
      age, risk_score, asset_tier, tier_gap: asset_tier - risk_score, lock_in,
      order_share: Math.round(Math.min(1, rand() ** 1.6 * 1.05) * 1000) / 1000,
      concentration: Math.round(rand() ** 1.3 * 1000) / 1000,
      limit_used: Math.round(rand() * 1.15 * 1000) / 1000,
      serious_alerts: Math.min(6, Math.floor(-Math.log(rand() + 1e-9) * 1.1)),
      evidence_health: int(20, 100),
      full_kyc: rand() < 0.45 ? 1 : 0,
    };
  }

  /** The policy the forest learns: 1 = eligible. */
  function policy(x: Features): number {
    const refuse =
      x.tier_gap >= 3 ||
      (x.tier_gap === 2 && x.age >= 60) ||
      (x.age >= 65 && x.lock_in >= 4 && x.order_share > 0.25) ||
      (x.age <= 21 && x.asset_tier >= 5 && !x.full_kyc) ||
      (x.concentration > 0.6 && x.asset_tier >= 4) ||
      x.limit_used > 1 ||
      (x.serious_alerts >= 3 && x.risk_score <= 2) ||
      (x.evidence_health < 40 && x.risk_score <= 3) ||
      (x.order_share > 0.8 && x.risk_score <= 2);
    return refuse ? 0 : 1;
  }

  const rows = Array.from({ length: N }, sample);
  const X = rows.map((r) => FEATURES.map((f) => r[f]));
  const truth = rows.map(policy);
  const y = truth.map((v) => (rand() < NOISE ? 1 - v : v));
  const split = Math.floor(N * 0.8);
  const { trees, importance } = trainForest(X.slice(0, split), y.slice(0, split), { trees: 60, maxDepth: 8, minLeaf: 12, seed: SEED });

  // Held-out evaluation against the noise-free policy.
  let tp = 0, tn = 0, fp = 0, fn = 0;
  for (let i = split; i < N; i++) {
    const pred = predictForest(trees, X[i]).probability >= 0.5 ? 1 : 0;
    if (pred === 1 && truth[i] === 1) tp++; else if (pred === 0 && truth[i] === 0) tn++; else if (pred === 1) fp++; else fn++;
  }
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const metrics = {
    testAccuracy: r3((tp + tn) / (N - split)),
    refusalPrecision: r3(tn / (tn + fn || 1)),
    refusalRecall: r3(tn / (tn + fp || 1)),
    testSamples: N - split,
    eligibleShare: r3(truth.reduce((a, b) => a + b, 0) / N),
  };
  const out = {
    trainedAt: new Date().toISOString(), seed: SEED, samples: N, labelNoise: NOISE,
    note: "Random forest (60 trees) trained on SYNTHETIC orders labelled by an expert suitability policy — demonstrates the pipeline; not validated on real investors.",
    features: FEATURES, metrics,
    importance: Object.fromEntries(FEATURES.map((f, i) => [f, importance[i]])),
    trees,
  };
  const target = path.join(__dirname, "..", "src", "lib", "eligibility-model.json");
  fs.writeFileSync(target, JSON.stringify(out) + "\n");
  console.log(`Random forest: ${trees.length} trees, held-out accuracy ${(metrics.testAccuracy * 100).toFixed(1)}%, refusals precision ${(metrics.refusalPrecision * 100).toFixed(1)}% / recall ${(metrics.refusalRecall * 100).toFixed(1)}%`);
  console.log("Feature importance:", Object.entries(out.importance).sort((a, b) => b[1] - a[1]).map(([f, v]) => `${f} ${(v * 100).toFixed(0)}%`).join(", "));
  console.log(`Wrote ${target} (${(fs.statSync(target).size / 1024).toFixed(0)} KB)`);
}
async function resetDemo() {
  const r = resetDatabase();
  console.log("Demo database reset.", r.archivedTo ? `Previous database archived to ${r.archivedTo}` : "");
}

const TOOLS: Record<string, () => Promise<void>> = { models: downloadModels, train: trainModel, eligibility: trainEligibility, reset: resetDemo };
const tool = TOOLS[process.argv[2]];
if (!tool) { console.error(`Usage: tsx scripts/tools.ts <${Object.keys(TOOLS).join("|")}>`); process.exit(1); }
tool().catch((e) => { console.error("✗", (e as Error).message); process.exit(1); });
