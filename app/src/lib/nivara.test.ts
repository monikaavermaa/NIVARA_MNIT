import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { confirmDemo, confirmRazorpay, createTopup, getReceipt, listReceipts, verifyReceipt, withdraw, withdrawSchema } from "./payments";
import { createTestDb, reserveBalance, sellbackLimit, verifyAuditChain, withdrawLimit } from "./db";
import { did } from "./util";
import { loadSnapshot, evaluate, reconcileSeries, runScan } from "./engine";
import { signIn, signinSchema, signUp, userForToken, assertDeliverableEmail, issueEmailCode, verifyEmailCode, type Mailer, type MxResolver } from "./auth";
import { buy, sell, createEvidence, challengeEvidence, injectConflict, preTradeCheck, replayScenarioRun, resolveChallenge, saveScenarioRun, submitKyc, createWallet, verifyEvidenceFile, faucet } from "./services";
import { assetRiskTier } from "./suitability";
import { eligibilityModelInfo, predictForest, rng, trainForest } from "./eligibility";
import { questionsFor, scoreRisk } from "./riskModel";
import { ageOn, decideFace, demoAadhaarNumber, isValidAadhaar, recordFaceResult, requestAadhaarOtp, reviewKyc, startKyc, verifyAadhaarOtp } from "./kyc";
import { simulateExit, buildGraph, traverse, computeHealth } from "./analysis";
import { loadCtx } from "./queries";

// ── from engine.test.ts ───────────────────────────────────
const AS_OF = "2026-10-30";

function findings() {
  const db = createTestDb();
  return { db, list: evaluate(loadSnapshot(db, AS_OF)) };
}

describe("seed", () => {
  it("creates all sample assets, series, evidence, claims", () => {
    const db = createTestDb();
    const count = (t: string) => (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;
    expect(count("assets")).toBe(11);
    expect(count("token_series")).toBe(11);
    expect(count("claims")).toBeGreaterThanOrEqual(14);
    expect(count("evidence")).toBeGreaterThanOrEqual(38);
    expect((db.prepare("SELECT COUNT(*) c FROM assets WHERE is_synthetic = 0").get() as { c: number }).c).toBe(0);
    const types = db.prepare("SELECT type, COUNT(*) c FROM assets GROUP BY type").all() as { type: string; c: number }[];
    expect(Object.fromEntries(types.map((t) => [t.type, t.c]))).toEqual({ BOND: 3, DIGITAL_GOLD: 3, REAL_ESTATE: 5 });
  });
});

describe("collateral intelligence rules", () => {
  it("exact duplicate collateral links both gold series and shows the matched reference", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R01_REFERENCE_COLLISION" && x.title.includes("GOLD_LOT:BBCLOT5520"));
    expect(f).toBeDefined();
    const ids = f!.affected.filter((a) => a.kind === "series").map((a) => a.id).sort();
    expect(ids).toEqual([did("ts_g2"), did("ts_g3")].sort());
    expect(f!.matchedFields[0].values.map((v) => v.value)).toEqual(expect.arrayContaining(["BBC-LOT-5520 → GOLD_LOT:BBCLOT5520", "BBC LOT 5520 → GOLD_LOT:BBCLOT5520"]));
    // combined 4600 + 1500 = 6100 g vs custodian reserve 4000 g
    expect(f!.calculation).toMatchObject({ combined_entitlement: 6100, declared_backing: 4000, excess: 2100, excess_pct_of_backing: 52.5 });
    expect(f!.severity).toBe("CRITICAL");
  });

  it("same document hash links both evidence records", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R02_DOCUMENT_HASH_REUSE");
    expect(f).toBeDefined();
    expect(f!.evidenceIds.sort()).toEqual([did("e_g2_assay"), did("e_g3_assay")].sort());
  });

  it("detects the same title-deed number on two real-estate listings", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R03_DOCUMENT_NUMBER_REUSE" && x.title.includes("SDUDR20180907"));
    expect(f).toBeDefined();
    expect(f!.severity).toBe("HIGH");
  });

  it("stale evidence shows timestamp and freshness rule", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R10_STALE_EVIDENCE" && x.evidenceIds.includes(did("e_re3_val")));
    expect(f).toBeDefined();
    expect(f!.calculation).toMatchObject({ valid_until: "2025-06-14", freshness_rule_days: 365 });
    expect(String(f!.matchedFields[0].note)).toContain("valid_until 2025-06-14");
  });

  it("gold reserve reconciliation: SwarnaChain 4,600 g vs 4,000 g = 600 g shortfall (15%)", () => {
    const db = createTestDb();
    const snap = loadSnapshot(db, AS_OF);
    const r = reconcileSeries(snap, snap.series.find((s) => s.id === did("ts_g2"))!);
    expect(r).toMatchObject({ entitlement: 4600, backing: 4000, difference: 600, differencePct: 15, status: "SHORTFALL", backingSourceIndependent: true });
    const clean = reconcileSeries(snap, snap.series.find((s) => s.id === did("ts_g1"))!);
    expect(clean).toMatchObject({ entitlement: 9000, backing: 10000, difference: -1000, status: "OK" });
  });

  it("supply/backing: bond wrapper 10,000 × ₹1,000 vs ₹85,00,000 held = ₹15,00,000 discrepancy", () => {
    const db = createTestDb();
    const snap = loadSnapshot(db, AS_OF);
    const r = reconcileSeries(snap, snap.series.find((s) => s.id === did("ts_b3"))!);
    expect(r).toMatchObject({ entitlement: 10000000, backing: 8500000, difference: 1500000, status: "SHORTFALL" });
  });

  it("ownership claims over Villa 7 total 160%", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R06_CLAIM_OVERLAP");
    expect(f?.calculation).toMatchObject({ total_fraction: 1.6, excess_fraction: 0.6 });
  });

  it("cross-asset dependency links the property tokens to the bond security claim", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R09_CROSS_ASSET_DEPENDENCY");
    expect(f).toBeDefined();
    const ids = f!.affected.map((a) => a.id);
    expect(ids).toEqual(expect.arrayContaining([did("ts_re2"), did("ts_re2b"), did("a_b2"), did("c_b2_mortgage")]));
  });

  it("fuzzy identity is POSSIBLE, never EXACT", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R05_FUZZY_IDENTITY");
    expect(f).toBeDefined();
    expect(f!.matchKind).toBe("POSSIBLE");
    expect(f!.title).toContain("POSSIBLE MATCH");
    expect(f!.affected.map((a) => a.id).sort()).toEqual([did("a_re3"), did("a_re4")].sort());
  });

  it("missing evidence is a coverage gap, never safe", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R11_MISSING_EVIDENCE" && x.affected[0].id === did("a_g3"));
    expect(f?.matchKind).toBe("COVERAGE_GAP");
    expect(f?.explanation).toMatch(/UNKNOWN, not safe/);
  });

  it("delayed coupon is detected with days late", () => {
    const { list } = findings();
    const f = list.find((x) => x.ruleId === "R12_BOND_PAYMENT_DELAY");
    expect(f?.calculation).toMatchObject({ payments: [{ due: "2026-09-30", paid: "2026-10-21", days_late: 21, status: "DELAYED" }] });
  });

  it("clean assets carry no collision or shortfall findings", () => {
    const { list } = findings();
    const cleanIds = [did("a_re1"), did("ts_re1"), did("a_g1"), did("ts_g1")];
    const bad = list.filter((f) => ["R01_REFERENCE_COLLISION", "R02_DOCUMENT_HASH_REUSE", "R06_CLAIM_OVERLAP"].includes(f.ruleId) || (f.ruleId === "R08_BACKING_RECONCILIATION" && f.matchKind === "CALCULATED"))
      .filter((f) => f.affected.some((a) => cleanIds.includes(a.id)));
    expect(bad).toEqual([]);
  });

  it("every finding carries rule, matched fields, explanation, limitations and next action", () => {
    const { list } = findings();
    for (const f of list) {
      expect(f.ruleId).toMatch(/^R\d\d_/);
      expect(f.matchedFields.length).toBeGreaterThan(0);
      expect(f.explanation.length).toBeGreaterThan(20);
      expect(f.limitations.length).toBeGreaterThan(20);
      expect(f.nextAction.length).toBeGreaterThan(10);
      expect(f.title).not.toMatch(/fraud/i);
    }
  });

  it("is deterministic: same inputs produce identical findings", () => {
    const a = findings().list;
    const b = findings().list;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

describe("scan persistence", () => {
  it("upserts by fingerprint, preserves reviewer status and writes an audit event", () => {
    const db = createTestDb();
    const s1 = runScan(db, { asOf: AS_OF });
    expect(s1.newFindings).toBe(s1.findingsCount);
    db.prepare("UPDATE risk_findings SET reviewer_status = 'ACKNOWLEDGED' WHERE rule_id = 'R01_REFERENCE_COLLISION'").run();
    const s2 = runScan(db, { asOf: AS_OF });
    expect(s2.newFindings).toBe(0);
    expect(s2.inputHash).not.toBe(""); // stale transitions change data, so hash may differ — but findings are stable
    const ack = db.prepare("SELECT COUNT(*) c FROM risk_findings WHERE reviewer_status = 'ACKNOWLEDGED'").get() as { c: number };
    expect(ack.c).toBeGreaterThan(0);
    const audits = db.prepare("SELECT COUNT(*) c FROM audit_events WHERE action = 'RISK_SCAN_COMPLETED'").get() as { c: number };
    expect(audits.c).toBe(2);
    const stale = db.prepare("SELECT status FROM evidence WHERE id = ?").get(did("e_re3_val")) as { status: string };
    expect(stale.status).toBe("STALE");
  });
});

// ── from services.test.ts ────────────────────────────────────────


type DBT = ReturnType<typeof createTestDb>;
const ADULT_FACE = { similarity: 0.71, sameFace: true, age: { bucket: "25-32", bucketConfidence: 0.8, expectedAge: 29, pMinorBucket: 0.02, pTeenBucket: 0.05, probabilities: {} } };

/** Answers every age-specific question at the most cautious or the boldest option. */
function answersAt(age: number, style: "cautious" | "bold") {
  return Object.fromEntries(questionsFor(age).questions.map((q) => [q.id, style === "bold" ? q.options.length - 1 : 0]));
}

/** Consent → Aadhaar OTP → face pass, as the KYC page does (face scores injected; OpenCV runs only in the route). */
function verifiedSession(db: DBT, walletId: string, face = ADULT_FACE, dob = "1994-05-17") {
  const { sessionId } = startKyc(db, { walletId, consentAadhaar: true, consentFace: true, declareSynthetic: true });
  const { demoOtp } = requestAadhaarOtp(db, { sessionId, aadhaarNumber: demoAadhaarNumber(), fullName: "Demo Person", dob });
  verifyAadhaarOtp(db, { sessionId, otp: demoOtp });
  recordFaceResult(db, sessionId, face);
  return sessionId;
}

describe("live demo flow", () => {
  it("injecting a conflicting series on the clean gold lot is caught by the next scan", () => {
    const db = createTestDb();
    runScan(db, { asOf: AS_OF });
    const inj = injectConflict(db, { sourceSeriesId: did("ts_g1"), actor: "judge" });
    expect(inj.normalised).toBe("GOLD_LOT:GL20260001");
    runScan(db, { asOf: AS_OF });
    const row = db.prepare("SELECT * FROM risk_findings WHERE rule_id = 'R01_REFERENCE_COLLISION' AND title LIKE '%GL20260001%'").get() as { severity: string; calculation_json: string } | undefined;
    expect(row).toBeDefined();
    const calc = JSON.parse(row!.calculation_json);
    expect(calc).toMatchObject({ combined_entitlement: 13000, declared_backing: 10000, excess: 3000, excess_pct_of_backing: 30 });
    expect(row!.severity).toBe("CRITICAL");
  });
});

describe("evidence workflow", () => {
  it("upload hashes the file but never marks it independently attested", () => {
    const db = createTestDb();
    const r = createEvidence(db, { assetId: did("a_re1"), kind: "OTHER", title: "Site photo", sourceType: "ISSUER", submitter: "Issuer", facts: {} }, { name: "photo.txt", type: "text/plain", bytes: Buffer.from("hello") }, "tester");
    expect(r.status).toBe("HASH_CHECKED");
    expect(r.sha256).toBe("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
    expect(verifyEvidenceFile(db, r.id)).toMatchObject({ matches: true });
  });

  it("rejects disallowed file types", () => {
    const db = createTestDb();
    expect(() => createEvidence(db, { assetId: did("a_re1"), kind: "OTHER", title: "x file", sourceType: "ISSUER", submitter: "Issuer", facts: {} }, { name: "a.exe", type: "application/x-msdownload", bytes: Buffer.from("MZ") })).toThrow(/not allowed/);
  });

  it("challenge → DISPUTED; dismissed restores previous status; history is append-only", () => {
    const db = createTestDb();
    const id = did("e_g3_alloc");
    const { challengeId } = challengeEvidence(db, id, { raisedBy: "analyst", reason: "Allocation letter cites a lot already pledged" });
    expect((db.prepare("SELECT status FROM evidence WHERE id = ?").get(id) as { status: string }).status).toBe("DISPUTED");
    resolveChallenge(db, challengeId, { outcome: "DISMISSED", resolution: "Custodian confirmed separate bars", actor: "admin" });
    expect((db.prepare("SELECT status FROM evidence WHERE id = ?").get(id) as { status: string }).status).toBe("ISSUER_SUBMITTED");
    expect(() => db.prepare("UPDATE evidence_history SET reason = 'x'").run()).toThrow(/append-only/);
  });
});

describe("scenarios", () => {
  it("same inputs produce reproducible results", () => {
    const db = createTestDb();
    const run = saveScenarioRun(db, { type: "SUPPLY_EXCEEDS_BACKING", seriesId: did("ts_g1"), extraMintPct: 20, asOf: AS_OF });
    expect(run.result.impact).toMatchObject({ entitlement_after: 10800, declared_backing: 10000, difference_after: 800, difference_pct_after: 8, status_after: "SHORTFALL" });
    const replay = replayScenarioRun(db, run.id);
    expect(replay.reproduced).toBe(true);
  });

  it("custodian outage traces dependent gold series through the graph", () => {
    const db = createTestDb();
    const run = saveScenarioRun(db, { type: "CUSTODIAN_OUTAGE", partyId: did("p_bbc"), asOf: AS_OF });
    const ids = run.result.affected.map((a) => a.id).sort();
    expect(ids).toEqual([did("ts_g2"), did("ts_g3")].sort());
  });
});

describe("liquidity lab", () => {
  it("shows depth, filled/unfilled quantity and slippage", () => {
    const r = simulateExit({ seriesSymbol: "T", supply: 1000, nav: 100, exitPct: 10, bids: [{ price: 99, units: 30 }, { price: 95, units: 50 }], asks: [{ price: 101, units: 10 }] });
    expect(r).toMatchObject({ exitUnits: 100, filledUnits: 80, unfilledUnits: 20, filledPct: 80, mid: 100, proceedsInr: 7720, avgPrice: 96.5, slippagePct: 3.5, totalBidDepth: 80 });
    expect(r.assumptions.join(" ")).toMatch(/SYNTHETIC/);
  });
});

describe("dependency graph", () => {
  it("is built from stored relationships and links property → bond security claim → series", () => {
    const db = createTestDb();
    const g = buildGraph(db, {});
    const ref = "reference:PARCEL:RJUDRFATEHSAGAR0907";
    expect(g.edges.some((e) => e.source === `asset:${did("a_b2")}` && e.target === ref && e.rel === "SECURED_BY")).toBe(true);
    expect(g.edges.some((e) => e.source === `series:${did("ts_re2")}` && e.target === ref && e.rel === "BACKED_BY")).toBe(true);
    const hits = traverse(g, [`series:${did("ts_re2")}`], 3).map((h) => h.nodeId);
    expect(hits).toEqual(expect.arrayContaining([ref, `asset:${did("a_b2")}`, `series:${did("ts_b2")}`]));
  });
});

describe("marketplace", () => {
  it("KYC gate, risk acknowledgement and tier limit are enforced", () => {
    const db = createTestDb();
    runScan(db, { asOf: AS_OF });
    expect(() => buy(db, { walletId: did("w_meera"), seriesId: did("ts_re1"), units: 1, acknowledgeRisk: false })).toThrow(/KYC/);
    submitKyc(db, { walletId: did("w_meera"), sessionId: verifiedSession(db, did("w_meera")), pan: "ABCDE1234F", tier: "BASIC", answers: answersAt(32, "bold") });
    const ok = buy(db, { walletId: did("w_meera"), seriesId: did("ts_re1"), units: 2, acknowledgeRisk: false });
    expect(ok.cost).toBe(5000);
    // THAR27B has HIGH findings → needs acknowledgement
    expect(() => buy(db, { walletId: did("w_meera"), seriesId: did("ts_b3"), units: 1, acknowledgeRisk: false })).toThrow(/acknowledge/);
    const w = createWallet(db, { label: "Limit test" });
    submitKyc(db, { walletId: w.id, sessionId: verifiedSession(db, w.id), pan: "ABCDE1234F", tier: "BASIC", answers: answersAt(32, "cautious") });
    for (let i = 0; i < 6; i++) faucet(db, w.id);
    // KGA (gold, tier 3) is within this Conservative investor's profile, so the KYC tier limit is what stops it.
    expect(() => buy(db, { walletId: w.id, seriesId: did("ts_g1"), units: 700, acknowledgeRisk: true })).toThrow(/tier limit/);
  });
});

describe("buy eligibility (random forest)", () => {
  it("derives the asset risk tier from lock-in and volatility (a model input)", () => {
    expect(assetRiskTier("REAL_ESTATE", {}, AS_OF).tier).toBe(5);
    expect(assetRiskTier("DIGITAL_GOLD", { redemption: "on demand" }, AS_OF).tier).toBe(3);
    expect(assetRiskTier("BOND", { maturity: "2027-04-30", rating: "BBB (DEMO)", secured: false }, AS_OF)).toMatchObject({ tier: 4, lockIn: { score: 2 }, volatility: { score: 4 } });
    expect(assetRiskTier("BOND", { maturity: "2029-06-30", rating: "AA (DEMO)", secured: true }, AS_OF)).toMatchObject({ tier: 3, lockIn: { score: 3 }, volatility: { score: 1 } });
  });

  it("the training code learns a known rule (sanity check of the forest itself)", () => {
    const rand = rng(1);
    const X = Array.from({ length: 1500 }, () => [rand(), rand(), rand()]);
    const y = X.map(([a, b]) => (a > 0.5 && b < 0.7 ? 1 : 0));
    const { trees, importance } = trainForest(X.slice(0, 1200), y.slice(0, 1200), { trees: 25, seed: 3 });
    const acc = X.slice(1200).filter((x, i) => (predictForest(trees, x).probability >= 0.5 ? 1 : 0) === y[1200 + i]).length / 300;
    expect(acc).toBeGreaterThan(0.95);
    expect(importance[2]).toBeLessThan(importance[0]); // the noise feature matters least
  });

  it("the shipped model is a real forest with good held-out accuracy", () => {
    expect(eligibilityModelInfo.trees).toBeGreaterThanOrEqual(50);
    expect(eligibilityModelInfo.metrics.testAccuracy).toBeGreaterThan(0.95);
  });

  it("refuses a Conservative investor an illiquid, very-high-risk asset and says why — no override", () => {
    const db = createTestDb();
    const asha = did("w_asha"); // risk score 1 (Conservative)
    const jofa = did("ts_re1"); // real estate fraction: tier 5
    const check = preTradeCheck(db, jofa, asha, 1);
    expect(check.eligibility).toMatchObject({ eligible: false });
    expect(check.eligibility!.reasons.join(" ")).toMatch(/above your Conservative profile/);
    expect(() => buy(db, { walletId: asha, seriesId: jofa, units: 1, acknowledgeRisk: true })).toThrow(/Not eligible/);
    // The same investor is eligible for a small order of an asset within reach of her profile.
    expect(preTradeCheck(db, did("ts_g1"), asha, 10).eligibility).toMatchObject({ eligible: true });
  });

  it("a growth investor is eligible for the same asset, and the decision depends on order size", () => {
    const db = createTestDb();
    const ravi = did("w_ravi");
    const small = preTradeCheck(db, did("ts_re1"), ravi, 1).eligibility!;
    expect(small.eligible).toBe(true);
    expect(small.reasons.length).toBeGreaterThan(0);
    const w = db.prepare("SELECT kyc_tier FROM wallets WHERE id = ?").get(ravi) as { kyc_tier: string };
    const huge = preTradeCheck(db, did("ts_re1"), ravi, w.kyc_tier === "FULL" ? 420 : 25).eligibility!; // well past the yearly limit
    expect(huge.probability).toBeLessThan(small.probability);
  });
});
describe("audit + health", () => {
  it("audit chain verifies and evidence health never treats missing data as safe", () => {
    const db = createTestDb();
    runScan(db, { asOf: AS_OF });
    expect(verifyAuditChain(db).intact).toBe(true);
    const ctx = loadCtx(db, AS_OF);
    const g3 = ctx.snap.assets.find((a) => a.id === did("a_g3"))!;
    const h = computeHealth(ctx.snap, g3, ctx.findings, ctx.bookSeries);
    expect(h.coveragePct).toBeLessThan(100);
    const g1 = ctx.snap.assets.find((a) => a.id === did("a_g1"))!;
    const h1 = computeHealth(ctx.snap, g1, ctx.findings, ctx.bookSeries);
    expect(h1.score!).toBeGreaterThan(h.score ?? 0);
    expect(h.dimensions.find((d) => d.key === "liquidity")?.status).toBe("UNKNOWN");
  });
});

describe("identity KYC (Aadhaar + face + age)", () => {
  const teen = { ...ADULT_FACE, age: { ...ADULT_FACE.age, bucket: "15-20", expectedAge: 18.6, pMinorBucket: 0.1, pTeenBucket: 0.7 } };
  const child = { ...ADULT_FACE, age: { ...ADULT_FACE.age, bucket: "8-12", expectedAge: 11, pMinorBucket: 0.8, pTeenBucket: 0.1 } };

  it("validates Aadhaar numbers with the Verhoeff checksum and computes age from DOB", () => {
    for (let i = 0; i < 20; i++) expect(isValidAadhaar(demoAadhaarNumber())).toBe(true);
    const n = demoAadhaarNumber();
    expect(isValidAadhaar(n.slice(0, 11) + ((Number(n[11]) + 1) % 10))).toBe(false);
    expect(isValidAadhaar("123456789012")).toBe(false); // cannot start with 1
    expect([ageOn("2008-10-31", "2026-10-30"), ageOn("2008-10-30", "2026-10-30")]).toEqual([17, 18]);
  });

  it("rejects an Aadhaar that shows the holder is under 18", () => {
    const db = createTestDb();
    const { sessionId } = startKyc(db, { walletId: did("w_meera"), consentAadhaar: true, consentFace: true, declareSynthetic: true });
    expect(() => requestAadhaarOtp(db, { sessionId, aadhaarNumber: demoAadhaarNumber(), fullName: "Kid", dob: "2012-01-01" }, AS_OF)).toThrow(/18 or older/);
  });

  it("blocks a selfie that does not match the card (a parent's Aadhaar) and a face that looks like a child", () => {
    expect(decideFace({ ...ADULT_FACE, similarity: 0.12, sameFace: false }, 45)).toMatchObject({ decision: "FAIL" });
    expect(decideFace(child, 45).decision).toBe("FAIL");
    expect(decideFace(teen, 19).decision).toBe("REVIEW");
    expect(decideFace(ADULT_FACE, 31).decision).toBe("PASS");
  });

  it("will not complete KYC until the face check passes or a reviewer approves it", () => {
    const db = createTestDb();
    const w = did("w_meera");
    const sessionId = verifiedSession(db, w, teen);
    const final = { walletId: w, sessionId, pan: "ABCDE1234F", tier: "BASIC" as const, answers: answersAt(32, "bold") };
    expect(() => submitKyc(db, final)).toThrow(/waiting for a reviewer/);
    reviewKyc(db, { sessionId, decision: "APPROVE", reviewer: "compliance-officer", note: "DOB and face consistent" });
    expect(submitKyc(db, final)).toMatchObject({ status: "VERIFIED" });
    const stored = db.prepare("SELECT aadhaar_masked, aadhaar_hash FROM kyc_sessions WHERE id = ?").get(sessionId) as { aadhaar_masked: string; aadhaar_hash: string };
    expect(stored.aadhaar_masked).toMatch(/^XXXX XXXX \d{4}$/);
    expect(stored.aadhaar_hash).toHaveLength(64);
  });

  it("locks the OTP after repeated wrong attempts", () => {
    const db = createTestDb();
    const { sessionId } = startKyc(db, { walletId: did("w_meera"), consentAadhaar: true, consentFace: true, declareSynthetic: true });
    const { demoOtp } = requestAadhaarOtp(db, { sessionId, aadhaarNumber: demoAadhaarNumber(), fullName: "Demo", dob: "1990-01-01" });
    const wrong = String((Number(demoOtp) + 1) % 1_000_000).padStart(6, "1");
    for (let i = 0; i < 5; i++) expect(() => verifyAadhaarOtp(db, { sessionId, otp: wrong })).toThrow(/Wrong OTP/);
    expect(() => verifyAadhaarOtp(db, { sessionId, otp: demoOtp })).toThrow(/Too many/);
  });
});

describe("age-aware questionnaire model", () => {
  it("asks different, age-relevant questions and turns answers into a 1–5 risk score", () => {
    const young = questionsFor(21).questions.map((q) => q.id), senior = questionsFor(67).questions.map((q) => q.id);
    expect(young).toContain("experience");
    expect(young).toEqual(expect.arrayContaining(["emergency_fund", "debt"]));
    expect(senior).toEqual(expect.arrayContaining(["pension", "withdrawals"]));
    expect(senior).not.toContain("study");
    expect(scoreRisk(30, answersAt(30, "bold")).riskScore).toBeGreaterThanOrEqual(4);
    expect(scoreRisk(70, answersAt(70, "cautious")).riskScore).toBe(1);
    expect(() => scoreRisk(30, {})).toThrow(/Answer the question/);
  });
});

describe("liquidity reserve", () => {
  it("sets aside 5% of every purchase and buys back instantly at market value − 2%", () => {
    const db = createTestDb();
    const ravi = did("w_ravi"), kga = did("ts_g1"); // KGA NAV ₹78
    const before = reserveBalance(db);
    expect(before).toBeGreaterThan(0); // opening reserve = 5% of existing holdings
    const b = buy(db, { walletId: ravi, seriesId: kga, units: 100, acknowledgeRisk: true });
    expect(b.split).toEqual({ reserve: 390, market: 7410 });
    expect(reserveBalance(db)).toBeCloseTo(before + 390, 2);
    const s = sell(db, { walletId: ravi, seriesId: kga, units: 50, acknowledgeRisk: true });
    expect(s).toMatchObject({ marketValue: 3900, net: 3822, spread: 78 });
    expect(reserveBalance(db)).toBeCloseTo(before + 390 - 3822, 2);
    expect(() => db.prepare("DELETE FROM reserve_ledger").run()).toThrow(/append-only/);
  });

  it("caps sell-backs per investor per day at 10% of the reserve (max ₹50,000)", () => {
    const db = createTestDb();
    const ravi = did("w_ravi"), kga = did("ts_g1");
    const lim = sellbackLimit(db, ravi);
    expect(lim.cap).toBe(Math.min(50_000, Math.round(reserveBalance(db) * 0.1 * 100) / 100));
    const unitsAtCap = Math.floor(lim.left / (78 * 0.98));
    expect(() => sell(db, { walletId: ravi, seriesId: kga, units: unitsAtCap + 5, acknowledgeRisk: true })).toThrow(/Sell-back limit reached/);
    sell(db, { walletId: ravi, seriesId: kga, units: unitsAtCap, acknowledgeRisk: true });
    expect(sellbackLimit(db, ravi).left).toBeLessThan(78); // used up for today
    expect(() => sell(db, { walletId: ravi, seriesId: kga, units: 2, acknowledgeRisk: true })).toThrow(/Sell-back limit reached/);
    expect(sellbackLimit(db, did("w_asha")).left).toBeGreaterThan(0); // another investor's limit is separate
  });

  it("stops buy-backs before the reserve drops below its floor", () => {
    const db = createTestDb();
    db.prepare("INSERT INTO reserve_ledger (id, kind, amount_inr, created_at) VALUES ('drain', 'BUYBACK_PAYOUT', ?, '2026-10-30')").run(-reserveBalance(db) + 10_050);
    expect(sellbackLimit(db, did("w_ravi")).left).toBeCloseTo(50, 2);
    expect(() => sell(db, { walletId: did("w_ravi"), seriesId: did("ts_g1"), units: 1, acknowledgeRisk: true })).toThrow(/Sell-back limit reached/);
  });

  it("limits bank/UPI withdrawals to ₹1,00,000 a day", () => {
    const db = createTestDb();
    const ravi = did("w_ravi");
    withdraw(db, ravi, { method: "UPI", amount: 90_000, upiId: "ravi@okhdfc" });
    expect(withdrawLimit(db, ravi)).toMatchObject({ used: 90_000, left: 10_000 });
    expect(() => withdraw(db, ravi, { method: "UPI", amount: 20_000, upiId: "ravi@okhdfc" })).toThrow(/Daily withdrawal limit/);
  });
});

describe("accounts", () => {
  /** Captures the code instead of emailing it. */
  const inbox: Record<string, string> = {};
  const mailer: Mailer = async (to, _name, code) => { inbox[to] = code; return "email"; };
  const cookieOf = (userId: string, pending: string) => `${userId}.${pending}`;

  it("needs the emailed code before any session exists, then signs in normally", async () => {
    const db = createTestDb();
    const up = signUp(db, { name: "Priya", email: "priya@gmail.com", password: "s3curePass" });
    expect(signIn(db, { email: "priya@gmail.com", password: "s3curePass" }).token).toBeUndefined(); // unverified → no session
    const sent = await issueEmailCode(db, up.userId, mailer);
    const wrong = inbox["priya@gmail.com"] === "000000" ? "111111" : "000000";
    expect(() => verifyEmailCode(db, cookieOf(up.userId, sent.pending), wrong)).toThrow(/4 tries left/);
    expect(() => verifyEmailCode(db, cookieOf(up.userId, "someone-elses-browser"), inbox["priya@gmail.com"])).toThrow(/isn't right/);
    const ok = verifyEmailCode(db, cookieOf(up.userId, sent.pending), inbox["priya@gmail.com"]);
    expect(userForToken(db, ok.token)).toMatchObject({ email: "priya@gmail.com", kycStatus: "NONE" });
    expect(() => verifyEmailCode(db, cookieOf(up.userId, sent.pending), inbox["priya@gmail.com"])).toThrow(/expired/); // single use
    expect(() => signUp(db, { name: "Dup", email: "priya@gmail.com", password: "s3curePass" })).toThrow(/already exists/);
    expect(() => signIn(db, { email: "priya@gmail.com", password: "wrong-pass1" })).toThrow(/incorrect/);
    expect(userForToken(db, signIn(db, { email: "priya@gmail.com", password: "s3curePass" }).token)?.name).toBe("Priya");
    expect(userForToken(db, "forged-token")).toBeNull();
  });

  it("locks a code after 5 wrong tries, rate-limits resends, and lets the real owner reclaim an unverified email", async () => {
    const db = createTestDb();
    const { userId } = signUp(db, { name: "Squatter", email: "kiran@gmail.com", password: "squat1234" });
    const sent = await issueEmailCode(db, userId, mailer);
    await expect(issueEmailCode(db, userId, mailer)).rejects.toThrow(/wait/);
    const wrong = inbox["kiran@gmail.com"] === "000000" ? "111111" : "000000";
    for (let i = 0; i < 4; i++) expect(() => verifyEmailCode(db, cookieOf(userId, sent.pending), wrong)).toThrow(/left/);
    expect(() => verifyEmailCode(db, cookieOf(userId, sent.pending), wrong)).toThrow(/Too many/);
    expect(() => verifyEmailCode(db, cookieOf(userId, sent.pending), inbox["kiran@gmail.com"])).toThrow(/expired/);
    // Never verified → signing up again replaces the squatter's password.
    expect(signUp(db, { name: "Kiran", email: "kiran@gmail.com", password: "real-owner1" }).userId).toBe(userId);
    expect(() => signIn(db, { email: "kiran@gmail.com", password: "squat1234" })).toThrow(/incorrect/);
  });

  it("rejects malformed addresses at sign-in too", () => {
    expect(signinSchema.safeParse({ email: "not-an-email", password: "x" }).success).toBe(false);
    expect(signinSchema.safeParse({ email: '"odd"@gmail.com', password: "x" }).success).toBe(false);
    expect(signinSchema.safeParse({ email: " Asha@Demo.in ", password: "x" }).data?.email).toBe("asha@demo.in");
  });
});

describe("sign-up email validation", () => {
  const fakeDns: MxResolver = async (domain) => {
    if (domain === "gmail.com") return [{ exchange: "gmail-smtp-in.l.google.com", priority: 5 }];
    if (domain === "example.com") return [{ exchange: "", priority: 0 }]; // RFC 7505 null MX
    throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  };
  const reject = (email: string, re: RegExp) => expect(assertDeliverableEmail(email, fakeDns)).rejects.toThrow(re);

  it("accepts a real mail domain and rejects fake, typo'd and throwaway addresses", async () => {
    await expect(assertDeliverableEmail("Priya.Sharma@Gmail.com", fakeDns)).resolves.toBeUndefined();
    await reject("asdf", /valid email/);
    await reject("a@b", /valid email/);
    await reject("name..x@gmail.com", /valid email/);
    await reject("priya@gmial.com", /Did you mean priya@gmail.com/);
    await reject("x@mailinator.com", /throwaway/);
    await reject("x@qwertyzxcv123.com", /accept email/);
    await reject("x@example.com", /accept email/);
    // Domains the live disposable-email API flags are refused too.
    await expect(assertDeliverableEmail("x@fresh-throwaway.net", fakeDns, 6000, async (d) => d === "fresh-throwaway.net")).rejects.toThrow(/throwaway/);
  });

  it("does not lock everyone out when DNS itself is unreachable", async () => {
    const offline: MxResolver = async () => { throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" }); };
    await expect(assertDeliverableEmail("someone@gmail.com", offline)).resolves.toBeUndefined();
  });
});

describe("payments & receipts", () => {
  it("demo top-up credits the wallet only after confirmation and issues a verifiable receipt", async () => {
    const db = createTestDb();
    const asha = did("w_asha");
    const before = (db.prepare("SELECT tinr_balance b FROM wallets WHERE id = ?").get(asha) as { b: number }).b;
    const order = await createTopup(db, asha, { amount: 2500 });
    expect(order.provider).toBe("DEMO");
    expect((db.prepare("SELECT tinr_balance b FROM wallets WHERE id = ?").get(asha) as { b: number }).b).toBe(before); // not yet paid
    expect(() => confirmDemo(db, asha, { paymentId: order.paymentId, method: "UPI" })).toThrow(/UPI ID/);
    expect(() => confirmDemo(db, did("w_ravi"), { paymentId: order.paymentId, method: "UPI", upiId: "ravi@okhdfc" })).toThrow(/not found/); // someone else's payment
    const paid = confirmDemo(db, asha, { paymentId: order.paymentId, method: "UPI", upiId: "asha@okhdfc" });
    expect((db.prepare("SELECT tinr_balance b FROM wallets WHERE id = ?").get(asha) as { b: number }).b).toBe(before + 2500);
    expect(() => confirmDemo(db, asha, { paymentId: order.paymentId, method: "UPI", upiId: "asha@okhdfc" })).toThrow(/already paid/); // no double credit
    const r = getReceipt(db, paid.receiptId, asha);
    expect(r.payload).toMatchObject({ kind: "DEPOSIT", total: { amount: 2500 }, payment: { method: "UPI (asha@okhdfc)" } });
    expect(verifyReceipt(db, paid.receiptId, asha).valid).toBe(true);
    expect(() => getReceipt(db, paid.receiptId, did("w_ravi"))).toThrow(/not found/);
    expect(() => db.prepare("UPDATE receipts SET payload_json = '{}' WHERE id = ?").run(paid.receiptId)).toThrow(/append-only/);
    expect(verifyAuditChain(db).intact).toBe(true);
  });

  it("a sale names Nivara's reserve as the buyer and its receipt shows the 2% discount", () => {
    const db = createTestDb();
    const s = sell(db, { walletId: did("w_ravi"), seriesId: did("ts_g1"), units: 10, acknowledgeRisk: true });
    expect(s.buyer).toBe("Nivara Liquidity Reserve");
    const r = getReceipt(db, s.receiptId, did("w_ravi")).payload;
    expect(r.counterparty.role).toMatch(/buy-back/);
    expect(r.lines.reduce((t, l) => t + l.amount, 0)).toBeCloseTo(r.total.amount, 2);
    expect(r.total.amount).toBe(s.net);
    expect(listReceipts(db, did("w_ravi"))[0].number).toBe(r.number);
  });

  it("withdrawals validate the destination and can't exceed the balance", () => {
    const db = createTestDb();
    const ravi = did("w_ravi");
    const bal = (db.prepare("SELECT tinr_balance b FROM wallets WHERE id = ?").get(ravi) as { b: number }).b;
    expect(() => withdrawSchema.parse({ method: "BANK", amount: 100, account: "12", ifsc: "HDFC0001234" })).toThrow(/9–18 digits/);
    expect(() => withdraw(db, ravi, { method: "UPI", amount: bal + 1, upiId: "ravi@okhdfc" })).toThrow(/wallet has/);
    const w = withdraw(db, ravi, { method: "BANK", amount: 500, account: "123456789012", ifsc: "HDFC0001234" });
    expect(w.destination).toBe("Bank a/c ••••9012 (HDFC0001234)");
    expect(getReceipt(db, w.receiptId, ravi).payload.payment?.paymentId).toBe(w.utr);
  });

  it("Razorpay: a forged signature never credits; a valid one is re-checked against the API", async () => {
    const db = createTestDb();
    const asha = did("w_asha");
    process.env.RAZORPAY_KEY_ID = "rzp_test_abc"; process.env.RAZORPAY_KEY_SECRET = "s3cret";
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      calls.push(url);
      if (url.endsWith("/orders")) return new Response(JSON.stringify({ id: "order_T1" }), { status: 200 });
      return new Response(JSON.stringify({ status: "captured", amount: 100000, order_id: "order_T1", method: "upi" }), { status: 200 });
    });
    try {
      const o = await createTopup(db, asha, { amount: 1000 });
      expect(o).toMatchObject({ provider: "RAZORPAY_TEST", orderId: "order_T1", keyId: "rzp_test_abc" });
      const bad = { paymentId: o.paymentId, razorpay_order_id: "order_T1", razorpay_payment_id: "pay_X", razorpay_signature: "0".repeat(64) };
      await expect(confirmRazorpay(db, asha, bad)).rejects.toThrow(/signature/);
      const o2 = await createTopup(db, asha, { amount: 1000 });
      const sig = createHmac("sha256", "s3cret").update("order_T1|pay_Y").digest("hex");
      const ok = await confirmRazorpay(db, asha, { paymentId: o2.paymentId, razorpay_order_id: "order_T1", razorpay_payment_id: "pay_Y", razorpay_signature: sig });
      expect(ok.credited).toBe(1000);
      expect(calls.some((u) => u.endsWith("/payments/pay_Y"))).toBe(true);
      expect(getReceipt(db, ok.receiptId, asha).payload.payment).toMatchObject({ gateway: "Razorpay (test mode)", paymentId: "pay_Y", orderId: "order_T1" });
    } finally {
      vi.unstubAllGlobals(); delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET;
    }
  });
});
