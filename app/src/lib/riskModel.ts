import model from "./risk-model.json";

// ── questions ───────────────────────────────────────────────
/**
 * Suitability question bank and age bands. Each option's `value` is its feature encoding for the risk model:
 * 0 = least capacity/appetite for risk … max = most. The trained model (risk-model.json) decides which
 * questions each age band is asked; "experience" is always asked because it also gates the FULL limit tier.
 */
export interface Question { id: string; text: string; options: { label: string; value: number }[] }

export const AGE_BANDS = [
  { id: "18-25", label: "18–25", min: 18, max: 25 },
  { id: "26-35", label: "26–35", min: 26, max: 35 },
  { id: "36-50", label: "36–50", min: 36, max: 50 },
  { id: "51-60", label: "51–60", min: 51, max: 60 },
  { id: "60+", label: "60+", min: 61, max: 200 },
] as const;
export type BandId = (typeof AGE_BANDS)[number]["id"];

export function bandFor(age: number): BandId {
  return (AGE_BANDS.find((b) => age >= b.min && age <= b.max) ?? AGE_BANDS[0]).id;
}

export const CORE_QUESTION = "experience";

const q = (id: string, text: string, labels: string[]): Question => ({ id, text, options: labels.map((label, value) => ({ label, value })) });

export const QUESTIONS: Question[] = [
  q("experience", "Have you invested before?", ["Never", "A little — FDs, mutual funds", "Yes — stocks, bonds or more"]),
  q("horizon", "When might you need this money back?", ["Within a year", "In 1–3 years", "In 3–7 years", "Not for 7+ years"]),
  q("loss_reaction", "If your investment fell 20% in a month, what would you do?", ["Sell everything", "Sell some", "Wait it out", "Buy more"]),
  q("emergency_fund", "Do you have savings to cover 6 months of expenses?", ["No", "Some", "Yes"]),
  q("income", "How steady is your income?", ["No regular income", "It varies", "Steady salary", "Very secure (govt job / pension)"]),
  q("dependents", "How many people depend on your income?", ["3 or more", "1–2", "None"]),
  q("debt", "Do you have high-interest loans (credit card, personal loan)?", ["Yes, large", "Yes, small", "None"]),
  q("goal", "What is your main goal?", ["Protect my savings", "Regular income", "Balanced growth", "Maximum growth"]),
  q("study", "Are you studying or just starting your career?", ["Still studying", "First few years of work", "Settled in my career"]),
  q("retirement", "Are your retirement savings on track?", ["Not really", "Somewhat", "Yes"]),
  q("pension", "Do you get, or expect, a pension?", ["No", "A small one", "Yes, enough to live on"]),
  q("withdrawals", "Will you need to withdraw money regularly for living costs?", ["Yes, most of it", "Some", "No"]),
  q("health_cover", "Do you have health insurance for big medical bills?", ["No", "Basic", "Comprehensive"]),
  q("concentration", "What share of your savings would go into tokenised assets?", ["More than half", "25–50%", "10–25%", "Under 10%"]),
];

export const QUESTION_BY_ID = Object.fromEntries(QUESTIONS.map((x) => [x.id, x])) as Record<string, Question>;
export const maxValue = (id: string) => QUESTION_BY_ID[id].options.length - 1;

// ── softmax ─────────────────────────────────────────────────
/** Multinomial logistic regression (softmax), trained with full-batch gradient descent + L2. No dependencies. */
export interface SoftmaxModel { features: string[]; classes: number[]; weights: number[][]; bias: number[] }

export function predictProba(m: Pick<SoftmaxModel, "weights" | "bias">, x: number[]): number[] {
  const z = m.weights.map((w, k) => m.bias[k] + w.reduce((s, wi, i) => s + wi * x[i], 0));
  const mx = Math.max(...z);
  const e = z.map((v) => Math.exp(v - mx));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}

export function train(X: number[][], y: number[], nClasses: number, opts: { epochs?: number; lr?: number; l2?: number } = {}) {
  const { epochs = 600, lr = 0.8, l2 = 1e-3 } = opts;
  const d = X[0].length, n = X.length;
  const weights = Array.from({ length: nClasses }, () => new Array(d).fill(0));
  const bias = new Array(nClasses).fill(0);
  for (let ep = 0; ep < epochs; ep++) {
    const gW = Array.from({ length: nClasses }, () => new Array(d).fill(0));
    const gB = new Array(nClasses).fill(0);
    for (let r = 0; r < n; r++) {
      const p = predictProba({ weights, bias }, X[r]);
      for (let k = 0; k < nClasses; k++) {
        const err = p[k] - (y[r] === k ? 1 : 0);
        gB[k] += err;
        for (let i = 0; i < d; i++) gW[k][i] += err * X[r][i];
      }
    }
    for (let k = 0; k < nClasses; k++) {
      bias[k] -= (lr * gB[k]) / n;
      for (let i = 0; i < d; i++) weights[k][i] -= lr * (gW[k][i] / n + l2 * weights[k][i]);
    }
  }
  return { weights, bias };
}

export const argmax = (p: number[]) => p.indexOf(Math.max(...p));

export function accuracy(m: Pick<SoftmaxModel, "weights" | "bias">, X: number[][], y: number[]) {
  return X.reduce((s, x, i) => s + (argmax(predictProba(m, x)) === y[i] ? 1 : 0), 0) / X.length;
}

/** Share of predictions within one class of the truth (risk scores are ordinal, so off-by-one matters less). */
export function withinOne(m: Pick<SoftmaxModel, "weights" | "bias">, X: number[][], y: number[]) {
  return X.reduce((s, x, i) => s + (Math.abs(argmax(predictProba(m, x)) - y[i]) <= 1 ? 1 : 0), 0) / X.length;
}

// ── riskModel ───────────────────────────────────────────────
/** Runtime for the trained age-aware suitability model (trained by scripts/tools.ts (train)). */
type BandModel = (typeof model.bands)[keyof typeof model.bands];
const bandModel = (band: BandId) => (model.bands as Record<string, BandModel>)[band];

export function questionsFor(age: number): { band: BandId; questions: Question[] } {
  const band = bandFor(age);
  return { band, questions: bandModel(band).features.map((id) => QUESTION_BY_ID[id]) };
}

export function scoreRisk(age: number, answers: Record<string, number>) {
  const band = bandFor(age);
  const m = bandModel(band);
  for (const id of m.features) {
    const v = answers[id];
    if (!Number.isInteger(v) || v < 0 || v > maxValue(id)) throw new Error(`Answer the question "${QUESTION_BY_ID[id].text}"`);
  }
  const p = predictProba(m, m.features.map((id) => answers[id] / maxValue(id)));
  return {
    band,
    riskScore: m.classes[argmax(p)],
    probabilities: Object.fromEntries(m.classes.map((c, i) => [c, Math.round(p[i] * 1000) / 1000])),
    modelAccuracy: m.metrics,
  };
}

export const modelInfo = { trainedAt: model.trainedAt, note: model.note };
