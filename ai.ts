/**
 * Provider-agnostic AI explainer with a deterministic fallback.
 * The model only RE-WORDS facts that code already computed. It never calculates numbers,
 * never changes data and never triggers actions.
 */
export type Lang = "en" | "hinglish";

export interface ExplainResult { text: string; provider: string; model: string | null; generated: "LLM" | "TEMPLATE"; note: string }

export function llmStatus(): { configured: boolean; provider: string; model: string | null } {
  const provider = (process.env.LLM_PROVIDER || "").toLowerCase();
  const ok = !!process.env.LLM_API_KEY && !!process.env.LLM_MODEL && (provider === "anthropic" || provider === "openai");
  return { configured: ok, provider: ok ? provider : "none", model: ok ? process.env.LLM_MODEL! : null };
}

const SYSTEM = [
  "You explain risk findings about tokenised real-world assets to retail investors in plain language.",
  "Use ONLY the facts in the JSON you are given. Do not invent numbers, names, dates, causes or outcomes.",
  "Never say an asset is safe, verified, fraudulent or a good/bad investment. A match is a potential conflict requiring review.",
  "Missing evidence means unknown. End with: 'Educational explanation, not investment advice.'",
  "Keep it under 170 words. Use short paragraphs or 3-5 bullets.",
].join(" ");

async function callLlm(facts: unknown, lang: Lang): Promise<string> {
  const { provider } = llmStatus();
  const user = `Language: ${lang === "hinglish" ? "Hinglish (Hindi in Roman script mixed with English, simple words)" : "simple English"}\nFacts (JSON):\n${JSON.stringify(facts, null, 2)}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20_000);
  try {
    if (provider === "anthropic") {
      const r = await fetch(process.env.LLM_BASE_URL || "https://api.anthropic.com/v1/messages", {
        method: "POST", signal: ctrl.signal,
        headers: { "content-type": "application/json", "x-api-key": process.env.LLM_API_KEY!, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: process.env.LLM_MODEL, max_tokens: 500, system: SYSTEM, messages: [{ role: "user", content: user }] }),
      });
      if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
      const j = (await r.json()) as { content?: { type: string; text?: string }[] };
      return (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n").trim();
    }
    const r = await fetch(process.env.LLM_BASE_URL || "https://api.openai.com/v1/chat/completions", {
      method: "POST", signal: ctrl.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.LLM_API_KEY}` },
      body: JSON.stringify({ model: process.env.LLM_MODEL, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }], max_tokens: 500 }),
    });
    if (!r.ok) throw new Error(`LLM HTTP ${r.status}`);
    const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
    return (j.choices?.[0]?.message?.content ?? "").trim();
  } finally {
    clearTimeout(t);
  }
}

export async function explain(facts: unknown, template: (lang: Lang) => string, lang: Lang): Promise<ExplainResult> {
  const st = llmStatus();
  if (st.configured) {
    try {
      const text = await callLlm(facts, lang);
      if (text) return { text, provider: st.provider, model: st.model, generated: "LLM", note: "AI-generated wording of facts computed by Nivara's deterministic rules. Check numbers against the finding." };
    } catch (e) {
      return { text: template(lang), provider: "template", model: null, generated: "TEMPLATE", note: `LLM unavailable (${(e as Error).message}); deterministic template shown instead.` };
    }
  }
  return { text: template(lang), provider: "template", model: null, generated: "TEMPLATE", note: "No LLM configured (LLM_PROVIDER / LLM_API_KEY / LLM_MODEL). Deterministic template explanation." };
}

// ---------------- deterministic templates ----------------
interface FindingFacts { title: string; severity: string; matchKind: string; explanation: string; limitations: string; nextAction: string; ruleName: string }

export function findingTemplate(f: FindingFacts) {
  return (lang: Lang) => {
    const kind = f.matchKind === "POSSIBLE" ? (lang === "en" ? "a POSSIBLE match" : "ek POSSIBLE match") : f.matchKind === "COVERAGE_GAP" ? (lang === "en" ? "a gap in the evidence" : "evidence mein gap") : (lang === "en" ? "a potential conflict" : "ek potential conflict");
    if (lang === "hinglish") {
      return [
        `Kya mila: ${f.title}. Ye ${kind} hai, severity ${f.severity}.`,
        `Kyun matter karta hai: ${f.explanation}`,
        `Kya pakka nahi hai: ${f.limitations}`,
        `Agla step: ${f.nextAction}`,
        "Educational explanation, not investment advice.",
      ].join("\n\n");
    }
    return [
      `What Nivara found: ${f.title}. This is ${kind} (severity ${f.severity}, rule: ${f.ruleName}).`,
      `Why it matters: ${f.explanation}`,
      `What this does NOT prove: ${f.limitations}`,
      `Suggested next step: ${f.nextAction}`,
      "Educational explanation, not investment advice.",
    ].join("\n\n");
  };
}

interface AssetFacts {
  name: string; type: string; rights: string; healthScore: number | null; coveragePct: number;
  concerns: string[]; unknowns: string[]; findings: { title: string; severity: string }[];
}

export function assetTemplate(a: AssetFacts) {
  return (lang: Lang) => {
    const top = a.findings.slice(0, 4);
    if (lang === "hinglish") {
      return [
        `Aap kya khareed rahe ho: ${a.rights}`,
        `Nivara Evidence Health (prototype): ${a.healthScore ?? "N/A"}/100, coverage ${a.coveragePct}%. Coverage kam ho toh matlab bahut kuch check hi nahi ho paya — iska matlab "safe" nahi hai.`,
        top.length ? `Main risks:\n${top.map((f) => `• [${f.severity}] ${f.title}`).join("\n")}` : "Is asset pe abhi koi open finding nahi hai — lekin iska matlab guarantee nahi hai.",
        a.unknowns.length ? `Check nahi ho paya (UNKNOWN): ${a.unknowns.join(", ")}.` : "",
        "Yaad rakho: token sirf ek digital claim hai; asset ka hona, title aur liquidity alag se prove karne padte hain.",
        "Educational explanation, not investment advice.",
      ].filter(Boolean).join("\n\n");
    }
    return [
      `What you would hold: ${a.rights}`,
      `Nivara Evidence Health (prototype): ${a.healthScore ?? "N/A"}/100 with ${a.coveragePct}% coverage. Low coverage means much could not be checked — it does not mean safe.`,
      top.length ? `Main risks found:\n${top.map((f) => `• [${f.severity}] ${f.title}`).join("\n")}` : "No open findings on this asset right now — that is not a guarantee.",
      a.concerns.length ? `Dimensions of concern: ${a.concerns.join(", ")}.` : "",
      a.unknowns.length ? `Could not be checked (UNKNOWN): ${a.unknowns.join(", ")}.` : "",
      "Remember: a token is a digital claim. It does not by itself prove the asset exists, that title is valid, or that you can sell.",
      "Educational explanation, not investment advice.",
    ].filter(Boolean).join("\n\n");
  };
}
