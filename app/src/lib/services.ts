/* eslint-disable @typescript-eslint/no-explicit-any */
import { z } from "zod";
import type { DB } from "./db";
import { nowIso, parseJson, did, newId, sha256Hex, stableHash, normaliseDocNumber, normaliseRef } from "./util";
import { appendAudit, buybackQuote, purchaseSplit, recordBuyback, recordPurchaseAllocation } from "./db";
import { ApiError, clean } from "./http";
import { computeHealth, runScenario, scenarioInputHash, type ScenarioParams } from "./analysis";
import { loadCtx, findingsForAsset } from "./queries";
import { todayIso } from "./engine";
import { completableSession } from "./kyc";
import { scoreRisk } from "./riskModel";
import { issueReceipt } from "./payments";
import { assetRiskTier, type AssetTier } from "./suitability";
import { checkEligibility, type Features } from "./eligibility";

// ------------------------------------------------------------------ assets
export const createAssetSchema = z.object({
  type: z.enum(["REAL_ESTATE", "DIGITAL_GOLD", "BOND"]),
  name: z.string().min(3).max(160),
  issuerId: z.string().min(1),
  refType: z.enum(["PARCEL", "GOLD_LOT", "BOND"]),
  refRaw: z.string().min(2).max(80),
  rights: z.string().min(5).max(600),
  details: z.record(z.string(), z.unknown()).default({}),
  actor: z.string().max(80).default("analyst"),
});

export function createAsset(db: DB, input: z.infer<typeof createAssetSchema>) {
  if (!db.prepare("SELECT 1 FROM parties WHERE id = ?").get(input.issuerId)) throw new ApiError(400, "UNKNOWN_ISSUER", "Issuer not found");
  const id = newId();
  const at = nowIso();
  const name = /\(DEMO\)/.test(input.name) ? clean(input.name, 160) : `${clean(input.name, 150)} (DEMO)`;
  db.transaction(() => {
    db.prepare(`INSERT INTO assets (id,type,name,issuer_id,platform_id,primary_ref_type,primary_ref_raw,primary_ref_norm,rights_summary,status,is_synthetic,created_at) VALUES (?,?,?,?,?,?,?,?,?,'ACTIVE',1,?)`)
      .run(id, input.type, name, input.issuerId, did("p_platform"), input.refType, clean(input.refRaw, 80), normaliseRef(input.refType, input.refRaw), clean(input.rights, 600), at);
    db.prepare("INSERT INTO asset_details (asset_id, details_json) VALUES (?,?)").run(id, JSON.stringify(input.details));
    appendAudit(db, { actor: input.actor, action: "ASSET_CREATED", entityType: "asset", entityId: id, details: { name, ref: normaliseRef(input.refType, input.refRaw) } });
  })();
  return { id };
}

// ------------------------------------------------------------------ evidence
export const EVIDENCE_KINDS = ["TITLE_DEED", "ENCUMBRANCE_CERT", "VALUATION_REPORT", "OFFERING_DOC", "LEASE_DEED", "CUSTODY_STATEMENT", "ASSAY_CERT", "INSURANCE_CERT", "REDEMPTION_TERMS", "OFFER_DOC", "TRUSTEE_CERT", "RATING_LETTER", "PAYMENT_HISTORY", "BACKING_STATEMENT", "OTHER"] as const;
export const SOURCE_TYPES = ["ISSUER", "CUSTODIAN", "TRUSTEE", "VALUER", "AUDITOR", "RATING_AGENCY", "REGISTRY_EXTRACT", "OTHER"] as const;
const ALLOWED_MIME = new Set(["application/pdf", "image/png", "image/jpeg", "text/plain", "application/json", "text/csv"]);
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional().or(z.literal("").transform(() => undefined));

export const evidenceSchema = z.object({
  assetId: z.string().min(1),
  kind: z.enum(EVIDENCE_KINDS),
  title: z.string().min(3).max(160),
  sourceType: z.enum(SOURCE_TYPES),
  submitter: z.string().min(2).max(120),
  docNumber: z.string().max(80).optional(),
  issuedAt: dateStr, observedAt: dateStr, validFrom: dateStr, validUntil: dateStr,
  scope: z.string().max(80).optional(),
  facts: z.record(z.string(), z.unknown()).default({}),
  notes: z.string().max(1000).optional(),
});

export function createEvidence(db: DB, input: z.infer<typeof evidenceSchema>, file: { name: string; type: string; bytes: Buffer } | null, actor = "analyst") {
  if (!db.prepare("SELECT 1 FROM assets WHERE id = ?").get(input.assetId)) throw new ApiError(400, "UNKNOWN_ASSET", "Asset not found");
  if (file) {
    if (!ALLOWED_MIME.has(file.type)) throw new ApiError(415, "UNSUPPORTED_TYPE", `File type ${file.type || "unknown"} not allowed (PDF, PNG, JPEG, TXT, JSON, CSV only)`);
    if (file.bytes.length === 0) throw new ApiError(400, "EMPTY_FILE", "File is empty");
    if (file.bytes.length > MAX_UPLOAD_BYTES) throw new ApiError(413, "FILE_TOO_LARGE", "Max 5 MB");
  }
  const id = newId();
  const at = nowIso();
  const sha = file ? sha256Hex(file.bytes) : null;
  // Upload + hash records file identity only. It never upgrades a record to SOURCE_CHECKED or INDEPENDENTLY_ATTESTED.
  const status = file ? "HASH_CHECKED" : "ISSUER_SUBMITTED";
  const safeName = file ? file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) : null;
  db.transaction(() => {
    if (file && sha) db.prepare("INSERT OR IGNORE INTO evidence_files (sha256, content, size_bytes, created_at) VALUES (?,?,?,?)").run(sha, file.bytes, file.bytes.length, at);
    db.prepare(`INSERT INTO evidence (id,asset_id,kind,title,source_type,submitter,doc_number,doc_number_norm,file_name,mime_type,size_bytes,sha256,issued_at,observed_at,valid_from,valid_until,scope,status,facts_json,notes,is_synthetic,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`).run(
      id, input.assetId, input.kind, clean(input.title, 160), input.sourceType, clean(input.submitter, 120), input.docNumber ? clean(input.docNumber, 80) : null, input.docNumber ? normaliseDocNumber(input.docNumber) : null,
      safeName, file?.type ?? null, file?.bytes.length ?? null, sha, input.issuedAt ?? null, input.observedAt ?? todayIso(), input.validFrom ?? null, input.validUntil ?? null, input.scope ? clean(input.scope, 80) : null, status, JSON.stringify(input.facts), input.notes ? clean(input.notes, 1000) : null, at,
    );
    db.prepare("INSERT INTO evidence_history (id, evidence_id, from_status, to_status, actor, reason, at) VALUES (?,?,?,?,?,?,?)").run(newId(), id, null, status, actor, file ? `File uploaded; SHA-256 ${sha} recorded (integrity only, not truth)` : "Metadata submitted without a file", at);
    appendAudit(db, { actor, action: "EVIDENCE_SUBMITTED", entityType: "evidence", entityId: id, details: { asset_id: input.assetId, kind: input.kind, sha256: sha, status } });
  })();
  const dup = sha ? (db.prepare("SELECT id, title, asset_id FROM evidence WHERE sha256 = ? AND id != ?").all(sha, id) as any[]) : [];
  return { id, sha256: sha, status, sameHashElsewhere: dup };
}

const REVIEW_TARGETS = ["ISSUER_SUBMITTED", "HASH_CHECKED", "SOURCE_CHECKED", "INDEPENDENTLY_ATTESTED", "REJECTED"] as const;
export const reviewSchema = z.object({ toStatus: z.enum(REVIEW_TARGETS), reason: z.string().min(5).max(500), actor: z.string().min(2).max(80), attestingParty: z.string().max(120).optional(), passphrase: z.string().optional() });

export function reviewEvidence(db: DB, id: string, input: z.infer<typeof reviewSchema>) {
  const e = db.prepare("SELECT id, status, sha256 FROM evidence WHERE id = ?").get(id) as any;
  if (!e) throw new ApiError(404, "NOT_FOUND", "Evidence not found");
  if (e.status === "DISPUTED") throw new ApiError(409, "DISPUTED", "Resolve the open challenge first");
  if (input.toStatus === "HASH_CHECKED" && !e.sha256) throw new ApiError(400, "NO_FILE", "No file hash recorded for this evidence");
  if (input.toStatus === "INDEPENDENTLY_ATTESTED" && !input.attestingParty) throw new ApiError(400, "ATTESTER_REQUIRED", "Name the independent party that attested this evidence");
  const reason = input.toStatus === "INDEPENDENTLY_ATTESTED" ? `${clean(input.reason, 400)} [attested by: ${clean(input.attestingParty!, 120)}]` : clean(input.reason, 500);
  db.transaction(() => {
    db.prepare("UPDATE evidence SET status = ? WHERE id = ?").run(input.toStatus, id);
    db.prepare("INSERT INTO evidence_history (id, evidence_id, from_status, to_status, actor, reason, at) VALUES (?,?,?,?,?,?,?)").run(newId(), id, e.status, input.toStatus, clean(input.actor, 80), reason, nowIso());
    appendAudit(db, { actor: input.actor, action: "EVIDENCE_STATUS_CHANGED", entityType: "evidence", entityId: id, details: { from: e.status, to: input.toStatus, reason } });
  })();
  return { id, from: e.status, to: input.toStatus };
}

export const challengeSchema = z.object({ raisedBy: z.string().min(2).max(80), reason: z.string().min(10).max(1000) });
export function challengeEvidence(db: DB, id: string, input: z.infer<typeof challengeSchema>) {
  const e = db.prepare("SELECT id, status FROM evidence WHERE id = ?").get(id) as any;
  if (!e) throw new ApiError(404, "NOT_FOUND", "Evidence not found");
  if (e.status === "DISPUTED") throw new ApiError(409, "ALREADY_DISPUTED", "This evidence already has an open challenge");
  const cid = newId();
  const at = nowIso();
  db.transaction(() => {
    db.prepare("INSERT INTO evidence_challenges (id, evidence_id, raised_by, reason, status, created_at) VALUES (?,?,?,?, 'OPEN', ?)").run(cid, id, clean(input.raisedBy, 80), clean(input.reason, 1000), at);
    db.prepare("UPDATE evidence SET status = 'DISPUTED' WHERE id = ?").run(id);
    db.prepare("INSERT INTO evidence_history (id, evidence_id, from_status, to_status, actor, reason, at) VALUES (?,?,?,?,?,?,?)").run(newId(), id, e.status, "DISPUTED", clean(input.raisedBy, 80), `Challenge opened: ${clean(input.reason, 300)}`, at);
    appendAudit(db, { actor: input.raisedBy, action: "EVIDENCE_CHALLENGED", entityType: "evidence", entityId: id, details: { challenge_id: cid, reason: input.reason } });
  })();
  return { challengeId: cid };
}

export const resolveSchema = z.object({ outcome: z.enum(["UPHELD", "DISMISSED"]), resolution: z.string().min(5).max(800), actor: z.string().min(2).max(80), passphrase: z.string().optional() });
export function resolveChallenge(db: DB, challengeId: string, input: z.infer<typeof resolveSchema>) {
  const c = db.prepare("SELECT * FROM evidence_challenges WHERE id = ?").get(challengeId) as any;
  if (!c) throw new ApiError(404, "NOT_FOUND", "Challenge not found");
  if (c.status !== "OPEN") throw new ApiError(409, "CLOSED", "Challenge already resolved");
  const before = db.prepare("SELECT from_status FROM evidence_history WHERE evidence_id = ? AND to_status = 'DISPUTED' ORDER BY at DESC LIMIT 1").get(c.evidence_id) as any;
  const to = input.outcome === "UPHELD" ? "REJECTED" : (before?.from_status ?? "ISSUER_SUBMITTED");
  const at = nowIso();
  db.transaction(() => {
    db.prepare("UPDATE evidence_challenges SET status = ?, resolution = ?, resolved_at = ? WHERE id = ?").run(input.outcome, clean(input.resolution, 800), at, challengeId);
    db.prepare("UPDATE evidence SET status = ? WHERE id = ?").run(to, c.evidence_id);
    db.prepare("INSERT INTO evidence_history (id, evidence_id, from_status, to_status, actor, reason, at) VALUES (?,?,?,?,?,?,?)").run(newId(), c.evidence_id, "DISPUTED", to, clean(input.actor, 80), `Challenge ${input.outcome}: ${clean(input.resolution, 300)}`, at);
    appendAudit(db, { actor: input.actor, action: "EVIDENCE_CHALLENGE_RESOLVED", entityType: "evidence", entityId: c.evidence_id, details: { challenge_id: challengeId, outcome: input.outcome, new_status: to } });
  })();
  return { evidenceId: c.evidence_id, status: to };
}

export function verifyEvidenceFile(db: DB, id: string) {
  const e = db.prepare("SELECT sha256 FROM evidence WHERE id = ?").get(id) as any;
  if (!e) throw new ApiError(404, "NOT_FOUND", "Evidence not found");
  if (!e.sha256) return { hasFile: false, matches: false, recorded: null, recomputed: null, note: "NOT PROVIDED — no file was uploaded for this evidence" };
  const f = db.prepare("SELECT content FROM evidence_files WHERE sha256 = ?").get(e.sha256) as any;
  if (!f) return { hasFile: false, matches: false, recorded: e.sha256, recomputed: null, note: "File bytes missing from store" };
  const recomputed = sha256Hex(f.content as Uint8Array);
  return { hasFile: true, matches: recomputed === e.sha256, recorded: e.sha256, recomputed, note: "Hash match proves the stored file is unchanged since it was recorded. It does not prove the document is true." };
}

// ------------------------------------------------------------------ demo: inject a conflicting series
export const injectSchema = z.object({ sourceSeriesId: z.string().min(1), actor: z.string().max(80).default("demo-judge") });
export function injectConflict(db: DB, input: z.infer<typeof injectSchema>) {
  const s = db.prepare("SELECT s.*, a.type, a.custodian_id, d.details_json FROM token_series s JOIN assets a ON a.id = s.asset_id LEFT JOIN asset_details d ON d.asset_id = a.id WHERE s.id = ?").get(input.sourceSeriesId) as any;
  if (!s) throw new ApiError(404, "NOT_FOUND", "Series not found");
  const at = nowIso();
  const platformId = did("p_injected_platform");
  const issuerId = did("p_injected_issuer");
  const assetId = newId();
  const seriesId = newId();
  const raw = s.collateral_ref_raw.toLowerCase().replace(/-/g, " "); // same reference, different formatting
  const details = parseJson<Record<string, any>>(s.details_json, {});
  const isGold = s.unit === "g";
  const supply = isGold ? Math.round((4000 / s.unit_size)) : s.unit === "OWNERSHIP_FRACTION" ? Math.round(0.5 / s.unit_size) : Math.round(s.total_supply * 0.4);
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO parties (id,name,kind,details_json,is_synthetic,created_at) VALUES (?,?,?,?,1,?)").run(platformId, "NorthStar Tokens (DEMO platform, injected)", "PLATFORM", "{}", at);
    db.prepare("INSERT OR IGNORE INTO parties (id,name,kind,details_json,is_synthetic,created_at) VALUES (?,?,?,?,1,?)").run(issuerId, "NorthStar Issuer Pvt Ltd (DEMO, injected)", "ISSUER", "{}", at);
    db.prepare(`INSERT INTO assets (id,type,name,issuer_id,platform_id,custodian_id,primary_ref_type,primary_ref_raw,primary_ref_norm,rights_summary,status,is_synthetic,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,'ACTIVE',1,?)`)
      .run(assetId, s.type, `NorthStar listing citing ${raw} (DEMO, injected)`, issuerId, platformId, s.custodian_id, s.collateral_ref_type, raw, normaliseRef(s.collateral_ref_type, raw), "Injected by the demo to show a conflicting claim on existing collateral.", at);
    db.prepare("INSERT INTO asset_details (asset_id, details_json) VALUES (?,?)").run(assetId, JSON.stringify({ ...details, injected: true }));
    db.prepare(`INSERT INTO token_series (id,asset_id,issuer_id,platform_id,name,symbol,standard,collateral_ref_type,collateral_ref_raw,collateral_ref_norm,total_supply,unit_size,unit,nav_per_unit_inr,backing_scope,status,listed_on_marketplace,origin,is_synthetic,created_at)
      VALUES (?,?,?,?,?,?,'ERC-1155',?,?,?,?,?,?,?,?,'ACTIVE',0,'DEMO_INJECTED',1,?)`).run(seriesId, assetId, issuerId, platformId, `NorthStar ${s.symbol}-X`, `${s.symbol}X`, s.collateral_ref_type, raw, normaliseRef(s.collateral_ref_type, raw), supply, s.unit_size, s.unit, s.nav_per_unit_inr, "NORTHSTAR", at);
    const claimType = isGold ? "RESERVE_ALLOCATION" : s.unit === "OWNERSHIP_FRACTION" ? "OWNERSHIP_FRACTION" : "COUPON_RIGHT";
    const qty = isGold ? 4000 : s.unit === "OWNERSHIP_FRACTION" ? 0.5 : supply * s.unit_size;
    const unit = isGold ? "g" : s.unit === "OWNERSHIP_FRACTION" ? "FRACTION" : s.unit;
    db.prepare(`INSERT INTO claims (id,asset_id,token_series_id,claimant,legal_entity,claim_type,priority,ref_type,ref_raw,ref_norm,quantity,unit,custodian_id,vault,effective_from,effective_to,status,origin,is_synthetic,created_at)
      VALUES (?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,NULL,'ACTIVE','DEMO_INJECTED',1,?)`).run(newId(), assetId, seriesId, `${s.symbol}X token holders`, "NorthStar Issuer Pvt Ltd (DEMO, injected)", claimType, s.collateral_ref_type, raw, normaliseRef(s.collateral_ref_type, raw), qty, unit, isGold ? s.custodian_id : null, isGold ? details.vault ?? null : null, todayIso(), at);
    appendAudit(db, { actor: input.actor, action: "DEMO_CONFLICT_INJECTED", entityType: "token_series", entityId: seriesId, details: { copies_reference_of: s.symbol, raw_reference: raw, supply, note: "Synthetic conflicting series for the live demo" } });
  })();
  return { assetId, seriesId, rawReference: raw, normalised: normaliseRef(s.collateral_ref_type, raw) };
}

// ------------------------------------------------------------------ findings
export const findingStatusSchema = z.object({ status: z.enum(["OPEN", "ACKNOWLEDGED", "CONFIRMED_ISSUE", "FALSE_POSITIVE", "RESOLVED"]), note: z.string().max(800).optional(), actor: z.string().min(2).max(80) });
export function setFindingStatus(db: DB, id: string, input: z.infer<typeof findingStatusSchema>) {
  const f = db.prepare("SELECT reviewer_status FROM risk_findings WHERE id = ?").get(id) as any;
  if (!f) throw new ApiError(404, "NOT_FOUND", "Finding not found");
  db.transaction(() => {
    db.prepare("UPDATE risk_findings SET reviewer_status = ?, reviewer_note = ?, updated_at = ? WHERE id = ?").run(input.status, input.note ? clean(input.note, 800) : null, nowIso(), id);
    appendAudit(db, { actor: input.actor, action: "FINDING_REVIEWED", entityType: "finding", entityId: id, details: { from: f.reviewer_status, to: input.status, note: input.note ?? null } });
  })();
  return { id, status: input.status };
}

// ------------------------------------------------------------------ scenarios
export function saveScenarioRun(db: DB, params: ScenarioParams, actor = "analyst") {
  const p = { ...params, asOf: params.asOf ?? todayIso() };
  const result = runScenario(db, p);
  const id = newId();
  const inputHash = scenarioInputHash(db, p);
  const resultHash = stableHash(result);
  db.transaction(() => {
    db.prepare("INSERT INTO scenario_runs (id, scenario_type, params_json, input_hash, result_hash, result_json, actor, created_at) VALUES (?,?,?,?,?,?,?,?)").run(id, p.type, JSON.stringify(p), inputHash, resultHash, JSON.stringify(result), clean(actor, 80), nowIso());
    appendAudit(db, { actor, action: "SCENARIO_RUN", entityType: "scenario_run", entityId: id, details: { type: p.type, params: p, input_hash: inputHash, result_hash: resultHash, severity: result.severity } });
  })();
  return { id, inputHash, resultHash, result };
}

export function getScenarioRun(db: DB, id: string) {
  const r = db.prepare("SELECT * FROM scenario_runs WHERE id = ?").get(id) as any;
  if (!r) return null;
  return { id: r.id, type: r.scenario_type, params: parseJson(r.params_json, {}), inputHash: r.input_hash, resultHash: r.result_hash, result: parseJson(r.result_json, {}), actor: r.actor, createdAt: r.created_at };
}

export function replayScenarioRun(db: DB, id: string) {
  const run = getScenarioRun(db, id);
  if (!run) throw new ApiError(404, "NOT_FOUND", "Scenario run not found");
  const params = run.params as ScenarioParams;
  const inputHash = scenarioInputHash(db, params);
  const result = runScenario(db, params);
  const resultHash = stableHash(result);
  const sameInputs = inputHash === run.inputHash;
  return {
    runId: id, sameInputs, reproduced: sameInputs && resultHash === run.resultHash, storedResultHash: run.resultHash, replayResultHash: resultHash,
    note: sameInputs ? (resultHash === run.resultHash ? "Same inputs → identical result (deterministic)." : "Same inputs but different result — investigate (should not happen).") : "Underlying data changed since the original run, so the result may legitimately differ.",
    result,
  };
}

// ------------------------------------------------------------------ PS 3.5: wallets, simulated KYC, marketplace
export const TIER_LIMITS_INR: Record<string, number> = { BASIC: 50_000, FULL: 1_000_000 };

export const walletSchema = z.object({ label: z.string().min(2).max(60) });
export function createWallet(db: DB, input: z.infer<typeof walletSchema>) {
  const id = newId();
  const address = "0x" + sha256Hex("demo-wallet:" + id).slice(0, 40);
  db.transaction(() => {
    db.prepare("INSERT INTO wallets (id,label,address,kyc_status,tinr_balance,is_synthetic,created_at) VALUES (?,?,?,'NONE',0,1,?)").run(id, `${clean(input.label, 60)} (DEMO)`, address, nowIso());
    appendAudit(db, { actor: input.label, action: "WALLET_CREATED", entityType: "wallet", entityId: id, details: { address, note: "Simulated custodial demo wallet" } });
  })();
  return { id, address };
}

export const kycSchema = z.object({
  walletId: z.string().min(1),
  sessionId: z.string().min(1),
  pan: z.string().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN format must be AAAAA9999A (use a made-up value)"),
  tier: z.enum(["BASIC", "FULL"]),
  /** Answers to the age-specific questions from GET /api/kyc/questions: question id → option value. */
  answers: z.record(z.string(), z.number().int().min(0).max(10)),
});

/** Final KYC step: needs an identity session whose Aadhaar and face checks passed (see kyc.ts). */
export function submitKyc(db: DB, input: z.infer<typeof kycSchema>) {
  const w = db.prepare("SELECT * FROM wallets WHERE id = ?").get(input.walletId) as any;
  if (!w) throw new ApiError(404, "NOT_FOUND", "Wallet not found");
  if (w.kyc_status === "FROZEN") throw new ApiError(409, "FROZEN", "Wallet is frozen");
  const session = completableSession(db, input.walletId, input.sessionId);
  let scored;
  try { scored = scoreRisk(session.age_on_aadhaar, input.answers); } catch (e) { throw new ApiError(400, "ANSWERS_INCOMPLETE", (e as Error).message); }
  const risk = scored.riskScore;
  if (input.tier === "FULL" && input.answers.experience === 0) throw new ApiError(400, "FULL_TIER_NEEDS_EXPERIENCE", "FULL tier (₹10,00,000/yr) needs at least some investing experience in this demo policy");
  const hash = sha256Hex(`${input.walletId}|${session.aadhaar_hash}|${session.name_hash}|${input.pan}|${input.tier}`);
  const masked = `${input.pan.slice(0, 3)}XX${input.pan.slice(5, 9)}X`;
  const expiry = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  db.transaction(() => {
    db.prepare("UPDATE wallets SET kyc_status = 'VERIFIED', kyc_tier = ?, kyc_hash = ?, kyc_expiry = ?, pan_masked = ?, risk_score = ? WHERE id = ?").run(input.tier, hash, expiry, masked, risk, input.walletId);
    db.prepare("UPDATE kyc_sessions SET status = 'COMPLETED' WHERE id = ?").run(session.id);
    appendAudit(db, { actor: w.label, action: "KYC_SIMULATED_VERIFIED", entityType: "wallet", entityId: input.walletId, details: { session: session.id, aadhaar: session.aadhaar_masked, face_similarity: session.face_similarity, face_age_bucket: session.face_age_bucket, tier: input.tier, risk_score: risk, risk_model: { age_band: scored.band, probabilities: scored.probabilities }, kyc_hash: hash, pan_masked: masked, note: "Aadhaar eKYC is SIMULATED; face match + age check ran with OpenCV; only hashes and scores are kept" } });
  })();
  return { status: "VERIFIED", tier: input.tier, riskScore: risk, kycHash: hash, expiry, limitInr: TIER_LIMITS_INR[input.tier] };
}

export function faucet(db: DB, walletId: string) {
  const w = db.prepare("SELECT * FROM wallets WHERE id = ?").get(walletId) as any;
  if (!w) throw new ApiError(404, "NOT_FOUND", "Wallet not found");
  if (w.tinr_balance >= 200_000) throw new ApiError(409, "FAUCET_CAP", "Faucet only tops up wallets below 2,00,000 tINR");
  db.transaction(() => {
    db.prepare("UPDATE wallets SET tinr_balance = tinr_balance + 10000 WHERE id = ?").run(walletId);
    appendAudit(db, { actor: w.label, action: "FAUCET_TINR", entityType: "wallet", entityId: walletId, details: { amount: 10000, note: "tINR is a DEMO token with no value" } });
  })();
  return { added: 10000 };
}

export const tradeSchema = z.object({ walletId: z.string().min(1), seriesId: z.string().min(1), units: z.number().int().positive().max(10_000_000), acknowledgeRisk: z.boolean().default(false) });

/** Investor's age from their completed KYC (Aadhaar date of birth); seeded demo investors without one count as 35. */
function investorAge(db: DB, walletId: string): number {
  const r = db.prepare("SELECT age_on_aadhaar a FROM kyc_sessions WHERE wallet_id = ? AND status = 'COMPLETED' AND age_on_aadhaar IS NOT NULL ORDER BY consent_at DESC LIMIT 1").get(walletId) as { a: number } | undefined;
  return r?.a ?? 35;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

/** The random forest's inputs for this investor buying `units` of this series right now. */
function eligibilityFeatures(db: DB, w: any, s: any, units: number, tier: AssetTier, serious: number, health: number | null): Features {
  const cost = units * s.nav_per_unit_inr;
  const holdings = db.prepare("SELECT h.token_series_id id, h.units * t.nav_per_unit_inr v FROM holdings h JOIN token_series t ON t.id = h.token_series_id WHERE h.wallet_id = ? AND h.units > 0").all(w.id) as { id: string; v: number }[];
  const portfolio = holdings.reduce((sum, h) => sum + h.v, 0);
  const inThis = holdings.find((h) => h.id === s.id)?.v ?? 0;
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const spent = (db.prepare("SELECT COALESCE(SUM(total_inr),0) t FROM trades WHERE wallet_id = ? AND side = 'BUY' AND created_at >= ?").get(w.id, yearAgo) as any).t as number;
  return {
    age: investorAge(db, w.id), risk_score: w.risk_score, asset_tier: tier.tier, tier_gap: tier.tier - w.risk_score, lock_in: tier.lockIn.score,
    order_share: r3(Math.min(1, cost / Math.max(1, w.tinr_balance))),
    // Share of everything the investor has here (holdings + wallet cash) that would sit in this one asset.
    concentration: r3(Math.min(1, (inThis + cost) / Math.max(1, portfolio + w.tinr_balance))),
    limit_used: r3((spent + cost) / TIER_LIMITS_INR[w.kyc_tier ?? "BASIC"]),
    serious_alerts: serious, evidence_health: health ?? 50, full_kyc: w.kyc_tier === "FULL" ? 1 : 0,
  };
}

/** Everything the buy screen needs before an order: open alerts, the asset's risk tier and — given units — the eligibility decision. */
export function preTradeCheck(db: DB, seriesId: string, walletId?: string, units?: number) {
  const ctx = loadCtx(db);
  const s = ctx.snap.series.find((x) => x.id === seriesId);
  if (!s) throw new ApiError(404, "NOT_FOUND", "Series not found");
  const a = ctx.snap.assets.find((x) => x.id === s.assetId)!;
  const fs = findingsForAsset(ctx, s.assetId).filter((f) => f.active && !["FALSE_POSITIVE", "RESOLVED"].includes(f.reviewerStatus));
  const serious = fs.filter((f) => f.severity === "CRITICAL" || f.severity === "HIGH");
  const t = assetRiskTier(a.type, a.details, ctx.snap.asOf);
  const w = walletId ? (db.prepare("SELECT * FROM wallets WHERE id = ?").get(walletId) as any) : undefined;
  const row = db.prepare("SELECT * FROM token_series WHERE id = ?").get(seriesId) as any;
  const eligibility = w && w.risk_score !== null && units && units > 0
    ? checkEligibility(eligibilityFeatures(db, w, row, units, t, serious.length, computeHealth(ctx.snap, a, ctx.findings, ctx.bookSeries).score))
    : null;
  return {
    paused: s.status === "PAUSED",
    findings: fs.map((f) => ({ id: f.id, title: f.title, severity: f.severity })),
    requiresAcknowledgement: serious.length > 0,
    assetTier: t,
    order: units ? { units, cost: Math.round(units * row.nav_per_unit_inr * 100) / 100 } : null,
    eligibility,
  };
}
export function buy(db: DB, input: z.infer<typeof tradeSchema>) {
  const w = db.prepare("SELECT * FROM wallets WHERE id = ?").get(input.walletId) as any;
  const s = db.prepare("SELECT * FROM token_series WHERE id = ?").get(input.seriesId) as any;
  if (!w || !s) throw new ApiError(404, "NOT_FOUND", "Wallet or series not found");
  if (w.kyc_status !== "VERIFIED") throw new ApiError(403, "KYC_REQUIRED", "Complete (simulated) KYC before buying — same rule the smart contract enforces on-chain");
  if (w.kyc_expiry && w.kyc_expiry < todayIso()) throw new ApiError(403, "KYC_EXPIRED", "KYC expired");
  if (!s.listed_on_marketplace) throw new ApiError(400, "NOT_LISTED", "This series is not sold on the Nivara demo marketplace");
  if (s.status === "PAUSED") throw new ApiError(423, "SERIES_PAUSED", "Trading in this series is paused while an issue is reviewed");
  if (w.risk_score === null) throw new ApiError(403, "RISK_PROFILE_MISSING", "No risk profile on file — complete the KYC questionnaire first");
  const held = (db.prepare("SELECT COALESCE(SUM(units),0) u FROM holdings WHERE token_series_id = ?").get(s.id) as any).u as number;
  if (input.units > s.total_supply - held) throw new ApiError(409, "INSUFFICIENT_INVENTORY", `Only ${s.total_supply - held} units available`);
  const cost = Math.round(input.units * s.nav_per_unit_inr * 100) / 100;
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const spent = (db.prepare("SELECT COALESCE(SUM(total_inr),0) t FROM trades WHERE wallet_id = ? AND side = 'BUY' AND created_at >= ?").get(w.id, yearAgo) as any).t as number;
  const limit = TIER_LIMITS_INR[w.kyc_tier ?? "BASIC"];
  if (spent + cost > limit) throw new ApiError(403, "TIER_LIMIT", `${w.kyc_tier} tier limit ₹${limit.toLocaleString("en-IN")}/yr would be exceeded (spent ₹${spent.toLocaleString("en-IN")}, this order ₹${cost.toLocaleString("en-IN")})`);
  if (w.tinr_balance < cost) throw new ApiError(402, "INSUFFICIENT_TINR", `Needs ₹${cost.toLocaleString("en-IN")}, your wallet has ₹${w.tinr_balance.toLocaleString("en-IN")} — add money first`);
  // Eligibility: the random forest decides whether this investor may place this order. No override.
  const check = preTradeCheck(db, s.id, w.id, input.units);
  const elig = check.eligibility!;
  if (!elig.eligible) throw new ApiError(403, "NOT_ELIGIBLE", `Not eligible for this order: ${elig.reasons.join("; ")}.`, elig);
  if (check.requiresAcknowledgement && !input.acknowledgeRisk) throw new ApiError(428, "RISK_ACK_REQUIRED", "Open HIGH/CRITICAL alerts on this asset — review and acknowledge before buying", check);
  const id = newId();
  const seller = buyCounterparty(db, s);
  let receipt!: ReturnType<typeof issueReceipt>;
  db.transaction(() => {
    db.prepare("UPDATE wallets SET tinr_balance = tinr_balance - ? WHERE id = ?").run(cost, w.id);
    db.prepare("INSERT INTO holdings (id, wallet_id, token_series_id, units) VALUES (?,?,?,?) ON CONFLICT(wallet_id, token_series_id) DO UPDATE SET units = units + excluded.units").run(newId(), w.id, s.id, input.units);
    db.prepare("INSERT INTO trades (id, wallet_id, token_series_id, side, units, price_inr, total_inr, mode, created_at) VALUES (?,?,?,?,?,?,?, 'SIMULATED', ?)").run(id, w.id, s.id, "BUY", input.units, s.nav_per_unit_inr, cost, nowIso());
    const reserve = recordPurchaseAllocation(db, id, cost);
    receipt = issueReceipt(db, w.id, {
      kind: "BUY", status: "SETTLED", mode: "SIMULATED — demo money (tINR)",
      counterparty: seller,
      item: { symbol: s.symbol, name: s.name, units: input.units, pricePerUnit: s.nav_per_unit_inr },
      lines: [{ label: `${input.units} × ${s.symbol} at ₹${s.nav_per_unit_inr.toLocaleString("en-IN")} (market value)`, amount: cost }, { label: "Platform fee", amount: 0 }],
      info: [{ label: "Liquidity reserve contribution (5%) — paid by Nivara from its side, not charged to you", amount: reserve }],
      total: { label: "Paid from your Nivara wallet", amount: cost },
      references: { tradeId: id },
    });
    appendAudit(db, { actor: w.label, action: "TRADE_SIMULATED_BUY", entityType: "token_series", entityId: s.id, details: { wallet: w.address, seller: seller.name, units: input.units, cost_tinr: cost, reserve_allocation: reserve, market_settlement: purchaseSplit(cost).market, acknowledged_findings: check.findings.map((f) => f.id), eligibility: { probability: elig.probability, model: `${elig.model.kind} (${elig.model.trees} trees)` }, receipt: receipt.number } });
  })();
  return { tradeId: id, units: input.units, cost, split: purchaseSplit(cost), mode: "SIMULATED", seller: seller.name, receiptId: receipt.id, receiptNumber: receipt.number };
}

/** Who you buy from: the issuer's primary inventory, sold through the Nivara marketplace. */
function buyCounterparty(db: DB, s: any) {
  const issuer = db.prepare("SELECT name FROM parties WHERE id = ?").get(s.issuer_id) as { name: string } | undefined;
  return { name: `${issuer?.name ?? "Issuer"} — via Nivara Marketplace`, role: "Seller (new units from the issuer)" };
}

/** Who you sell to: always the platform's liquidity reserve (instant buy-back), never another investor. */
export const SELL_COUNTERPARTY = { name: "Nivara Liquidity Reserve", role: "Buyer (instant platform buy-back)" };

/** Instant sell-back to the platform at market value (NAV) − 2%, paid from the liquidity reserve. */
export function sell(db: DB, input: z.infer<typeof tradeSchema>) {
  const w = db.prepare("SELECT * FROM wallets WHERE id = ?").get(input.walletId) as any;
  const s = db.prepare("SELECT * FROM token_series WHERE id = ?").get(input.seriesId) as any;
  if (!w || !s) throw new ApiError(404, "NOT_FOUND", "Wallet or series not found");
  if (w.kyc_status !== "VERIFIED") throw new ApiError(403, "KYC_REQUIRED", "KYC required");
  if (s.status === "PAUSED") throw new ApiError(423, "SERIES_PAUSED", "Trading in this series is paused while an issue is reviewed");
  const h = db.prepare("SELECT units FROM holdings WHERE wallet_id = ? AND token_series_id = ?").get(w.id, s.id) as any;
  if (!h || h.units < input.units) throw new ApiError(409, "INSUFFICIENT_UNITS", "You do not hold that many units");
  const q = buybackQuote(db, w.id, s.nav_per_unit_inr, input.units);
  if (!q.covered) throw new ApiError(409, "SELLBACK_LIMIT", `Sell-back limit reached: Nivara can buy back up to ₹${q.limit.left.toLocaleString("en-IN")} more from you today (${q.maxUnits} ${s.symbol} units). The daily limit is 10% of the liquidity reserve, max ₹50,000, so the reserve is never drained — try fewer units or again tomorrow.`, q);
  const id = newId();
  let receipt!: ReturnType<typeof issueReceipt>;
  db.transaction(() => {
    // Units return to platform inventory (holdings shrink, so "available" grows) and can be sold again.
    db.prepare("UPDATE holdings SET units = units - ? WHERE wallet_id = ? AND token_series_id = ?").run(input.units, w.id, s.id);
    db.prepare("UPDATE wallets SET tinr_balance = tinr_balance + ? WHERE id = ?").run(q.payout, w.id);
    db.prepare("INSERT INTO trades (id, wallet_id, token_series_id, side, units, price_inr, total_inr, mode, created_at) VALUES (?,?,?,?,?,?,?, 'SIMULATED', ?)").run(id, w.id, s.id, "SELL", input.units, q.pricePerUnit, q.payout, nowIso());
    recordBuyback(db, id, q.payout);
    receipt = issueReceipt(db, w.id, {
      kind: "SELL", status: "SETTLED", mode: "SIMULATED — demo money (tINR)",
      counterparty: SELL_COUNTERPARTY,
      item: { symbol: s.symbol, name: s.name, units: input.units, pricePerUnit: q.pricePerUnit },
      lines: [
        { label: `${input.units} × ${s.symbol} at ₹${s.nav_per_unit_inr.toLocaleString("en-IN")} (market value)`, amount: q.marketValue },
        { label: "Instant buy-back discount (2%) — stays in the liquidity reserve", amount: -q.spread },
      ],
      total: { label: "Credited to your Nivara wallet", amount: q.payout },
      references: { tradeId: id },
    });
    appendAudit(db, { actor: w.label, action: "TRADE_SIMULATED_SELL_BUYBACK", entityType: "token_series", entityId: s.id, details: { wallet: w.address, buyer: SELL_COUNTERPARTY.name, units: input.units, market_value: q.marketValue, payout_tinr: q.payout, spread_kept_in_reserve: q.spread, reserve_after: Math.round((q.reserveBalance - q.payout) * 100) / 100, receipt: receipt.number } });
  })();
  return { tradeId: id, units: input.units, net: q.payout, marketValue: q.marketValue, spread: q.spread, mode: "SIMULATED", buyer: SELL_COUNTERPARTY.name, receiptId: receipt.id, receiptNumber: receipt.number };
}