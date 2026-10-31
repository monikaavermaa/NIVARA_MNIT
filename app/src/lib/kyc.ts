import crypto from "node:crypto";
import { z } from "zod";
import type { DB } from "./db";
import { appendAudit } from "./db";
import { ApiError, clean } from "./http";
import { newId, sha256Hex, nowIso } from "./util";
import { modelInfo, questionsFor } from "./riskModel";
import fs from "node:fs";
import path from "node:path";
import jpeg from "jpeg-js";

// ── from kyc.ts ──────────────────────────────────────────────────
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Identity KYC, in four steps the investor authorises themselves:
 *   1. Consent — explicit authorisation to use Aadhaar eKYC and a live selfie.
 *   2. Aadhaar — number (Verhoeff-checked), name and date of birth, confirmed with a one-time password.
 *      SIMULATED: real Aadhaar eKYC needs a UIDAI-licensed KUA, so the OTP is generated here and shown on screen.
 *   3. Face — the live selfie must match the photo on the Aadhaar card (stops someone using a parent's card)
 *      and must not look like a minor (OpenCV age estimate). See faceKyc.ts.
 *   4. Profile — PAN, limit tier and the risk questionnaire (submitKyc in services.ts).
 * Nothing identifying is stored in clear: Aadhaar is masked + salted-hashed, name hashed, DOB reduced to an age.
 */
export const MIN_AGE = 18;
const OTP_TTL_MS = 10 * 60_000;
const OTP_MAX_ATTEMPTS = 5;
const SALT = process.env.KYC_HASH_SALT || "nivara-demo-salt"; // set a real secret outside the demo

// ------------------------------------------------------------------ Aadhaar number checksum (Verhoeff)
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const INV = [0,4,3,2,1,5,6,7,8,9];

export function verhoeffValid(num: string): boolean {
  let c = 0;
  [...num].reverse().forEach((ch, i) => { c = D[c][P[i % 8][Number(ch)]]; });
  return c === 0;
}
function verhoeffDigit(num: string): number {
  let c = 0;
  [...num].reverse().forEach((ch, i) => { c = D[c][P[(i + 1) % 8][Number(ch)]]; });
  return INV[c];
}
/** A made-up, checksum-valid Aadhaar-format number for demos (never starts with 0 or 1). */
export function demoAadhaarNumber(): string {
  const body = String(2 + crypto.randomInt(8)) + Array.from({ length: 10 }, () => crypto.randomInt(10)).join("");
  return body + verhoeffDigit(body);
}
export function isValidAadhaar(num: string): boolean {
  return /^[2-9]\d{11}$/.test(num) && verhoeffValid(num);
}

export function ageOn(dobIso: string, todayIso: string): number {
  const [by, bm, bd] = dobIso.split("-").map(Number), [ty, tm, td] = todayIso.split("-").map(Number);
  return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
}

// ------------------------------------------------------------------ face decision policy (pure)
export interface FaceDecision { decision: "PASS" | "REVIEW" | "FAIL"; reasons: string[] }

/**
 * The age model predicts coarse buckets (0-2, 4-6, 8-12, 15-20, 25-32 …) and is only a signal, so it can
 * block clear minors but sends anything near 18 to a human reviewer instead of deciding alone.
 */
export function decideFace(r: Pick<FaceCheckResult, "similarity" | "sameFace" | "age">, ageOnAadhaar: number): FaceDecision {
  const fail: string[] = [], review: string[] = [];
  if (!r.sameFace) fail.push(`The selfie does not match the photo on the Aadhaar card (similarity ${r.similarity.toFixed(2)}, needs ≥ 0.36). The card must belong to the person verifying.`);
  if (r.age.pMinorBucket >= 0.5) fail.push(`The face looks under 15 (age model: ${r.age.bucket}, ${Math.round(r.age.pMinorBucket * 100)}% likely). Investors must be ${MIN_AGE}+.`);
  else if (r.age.pMinorBucket >= 0.25 || r.age.pTeenBucket >= 0.4 || r.age.expectedAge < MIN_AGE) review.push(`The face may be under ${MIN_AGE} (age model: ${r.age.bucket}, estimated ~${Math.round(r.age.expectedAge)}). A reviewer will compare it with the Aadhaar date of birth.`);
  if (r.sameFace && r.age.expectedAge < 25 && ageOnAadhaar >= 35) review.push(`The face looks much younger (~${Math.round(r.age.expectedAge)}) than the Aadhaar age (${ageOnAadhaar}).`);
  if (fail.length) return { decision: "FAIL", reasons: [...fail, ...review] };
  if (review.length) return { decision: "REVIEW", reasons: review };
  return { decision: "PASS", reasons: [`Selfie matches the Aadhaar photo (similarity ${r.similarity.toFixed(2)}) and looks adult (age model: ${r.age.bucket}).`] };
}

// ------------------------------------------------------------------ session steps
function getSession(db: DB, id: string) {
  const s = db.prepare("SELECT * FROM kyc_sessions WHERE id = ?").get(id) as any;
  if (!s) throw new ApiError(404, "NOT_FOUND", "KYC session not found — start again");
  return s;
}
function walletLabel(db: DB, walletId: string): string {
  const w = db.prepare("SELECT label, kyc_status FROM wallets WHERE id = ?").get(walletId) as any;
  if (!w) throw new ApiError(404, "NOT_FOUND", "Wallet not found");
  if (w.kyc_status === "FROZEN") throw new ApiError(409, "FROZEN", "Wallet is frozen");
  return w.label;
}

export const kycStartSchema = z.object({
  walletId: z.string().min(1),
  consentAadhaar: z.literal(true, { message: "Please authorise Aadhaar verification" }),
  consentFace: z.literal(true, { message: "Please authorise the face and age check" }),
  declareSynthetic: z.literal(true, { message: "Confirm you are using made-up demo details" }),
});
export function startKyc(db: DB, input: z.infer<typeof kycStartSchema>) {
  const label = walletLabel(db, input.walletId);
  const id = newId();
  db.transaction(() => {
    db.prepare("INSERT INTO kyc_sessions (id, wallet_id, consent_at, created_at) VALUES (?,?,?,?)").run(id, input.walletId, nowIso(), nowIso());
    appendAudit(db, { actor: label, action: "KYC_CONSENT_GIVEN", entityType: "wallet", entityId: input.walletId, details: { session: id, consents: ["AADHAAR_EKYC", "FACE_MATCH_AND_AGE_ESTIMATE"], note: "Investor authorised identity verification" } });
  })();
  return { sessionId: id };
}

export const aadhaarSchema = z.object({
  sessionId: z.string().min(1),
  aadhaarNumber: z.string().transform((s) => s.replace(/\s/g, "")).refine(isValidAadhaar, "Enter a valid 12-digit Aadhaar number (use the demo button for a made-up one)"),
  fullName: z.string().min(2).max(80),
  dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date of birth must be YYYY-MM-DD"),
});
/** Records the Aadhaar details and issues a SIMULATED OTP (returned to the caller because no SMS is sent). */
export function requestAadhaarOtp(db: DB, input: z.infer<typeof aadhaarSchema>, today = nowIso().slice(0, 10)) {
  const s = getSession(db, input.sessionId);
  if (s.status !== "STARTED") throw new ApiError(409, "WRONG_STEP", "Aadhaar is already verified for this session");
  const age = ageOn(input.dob, today);
  if (age < 0 || age > 120) throw new ApiError(400, "BAD_DOB", "Check the date of birth");
  if (age < MIN_AGE) {
    db.prepare("UPDATE kyc_sessions SET status = 'REJECTED', age_on_aadhaar = ? WHERE id = ?").run(age, s.id);
    appendAudit(db, { actor: walletLabel(db, s.wallet_id), action: "KYC_REJECTED_UNDERAGE", entityType: "wallet", entityId: s.wallet_id, details: { session: s.id, age_on_aadhaar: age, min_age: MIN_AGE } });
    throw new ApiError(403, "UNDERAGE", `Investors must be ${MIN_AGE} or older. This Aadhaar shows age ${age}.`);
  }
  const otp = String(crypto.randomInt(100000, 1000000));
  db.prepare("UPDATE kyc_sessions SET aadhaar_masked = ?, aadhaar_hash = ?, name_hash = ?, age_on_aadhaar = ?, otp_hash = ?, otp_expires_at = ?, otp_attempts = 0 WHERE id = ?")
    .run(`XXXX XXXX ${input.aadhaarNumber.slice(8)}`, sha256Hex(`${SALT}|aadhaar|${input.aadhaarNumber}`), sha256Hex(`${SALT}|name|${clean(input.fullName, 80).toLowerCase()}`), age, sha256Hex(`${SALT}|otp|${s.id}|${otp}`), new Date(Date.now() + OTP_TTL_MS).toISOString(), s.id);
  return { aadhaarMasked: `XXXX XXXX ${input.aadhaarNumber.slice(8)}`, demoOtp: otp, expiresInSec: OTP_TTL_MS / 1000, note: "SIMULATED: real Aadhaar eKYC sends this OTP to the mobile number linked with Aadhaar via a UIDAI-licensed provider." };
}

export const otpSchema = z.object({ sessionId: z.string().min(1), otp: z.string().regex(/^\d{6}$/, "OTP is 6 digits") });
export function verifyAadhaarOtp(db: DB, input: z.infer<typeof otpSchema>) {
  const s = getSession(db, input.sessionId);
  if (s.status !== "STARTED" || !s.otp_hash) throw new ApiError(409, "WRONG_STEP", "Request an OTP first");
  if (s.otp_attempts >= OTP_MAX_ATTEMPTS) throw new ApiError(429, "OTP_LOCKED", "Too many wrong attempts — start again");
  if (Date.parse(s.otp_expires_at) < Date.now()) throw new ApiError(410, "OTP_EXPIRED", "OTP expired — request a new one");
  const ok = crypto.timingSafeEqual(Buffer.from(sha256Hex(`${SALT}|otp|${s.id}|${input.otp}`)), Buffer.from(s.otp_hash));
  if (!ok) {
    db.prepare("UPDATE kyc_sessions SET otp_attempts = otp_attempts + 1 WHERE id = ?").run(s.id);
    throw new ApiError(401, "OTP_WRONG", `Wrong OTP (${OTP_MAX_ATTEMPTS - s.otp_attempts - 1} attempts left)`);
  }
  db.transaction(() => {
    db.prepare("UPDATE kyc_sessions SET status = 'AADHAAR_VERIFIED', aadhaar_verified_at = ?, otp_hash = NULL WHERE id = ?").run(nowIso(), s.id);
    appendAudit(db, { actor: walletLabel(db, s.wallet_id), action: "KYC_AADHAAR_VERIFIED_SIMULATED", entityType: "wallet", entityId: s.wallet_id, details: { session: s.id, aadhaar: s.aadhaar_masked, age_on_aadhaar: s.age_on_aadhaar } });
  })();
  return { aadhaarMasked: s.aadhaar_masked, verified: true };
}

/** Stores the face-check outcome (scores only — images are never persisted). */
export function recordFaceResult(db: DB, sessionId: string, r: Pick<FaceCheckResult, "similarity" | "sameFace" | "age">) {
  const s = getSession(db, sessionId);
  if (s.status !== "AADHAAR_VERIFIED" && s.status !== "FACE_PASSED") throw new ApiError(409, "WRONG_STEP", "Verify Aadhaar before the face check");
  const d = decideFace(r, s.age_on_aadhaar);
  const status = d.decision === "PASS" ? "FACE_PASSED" : d.decision === "REVIEW" ? "IN_REVIEW" : "AADHAAR_VERIFIED"; // a failed attempt may retry
  db.transaction(() => {
    db.prepare("UPDATE kyc_sessions SET face_similarity = ?, face_age_bucket = ?, face_age_expected = ?, face_p_minor = ?, face_p_teen = ?, face_decision = ?, face_reasons_json = ?, face_checked_at = ?, status = ? WHERE id = ?")
      .run(r.similarity, r.age.bucket, r.age.expectedAge, r.age.pMinorBucket, r.age.pTeenBucket, d.decision, JSON.stringify(d.reasons), nowIso(), status, s.id);
    appendAudit(db, { actor: walletLabel(db, s.wallet_id), action: `KYC_FACE_CHECK_${d.decision}`, entityType: "wallet", entityId: s.wallet_id, details: { session: s.id, similarity: r.similarity, age_bucket: r.age.bucket, expected_age: r.age.expectedAge, p_minor: r.age.pMinorBucket, p_teen: r.age.pTeenBucket, reasons: d.reasons, note: "OpenCV YuNet + SFace + age net; images processed in memory, not stored" } });
  })();
  return { ...d, similarity: r.similarity, age: { bucket: r.age.bucket, expected: r.age.expectedAge }, status };
}

export const kycReviewSchema = z.object({ sessionId: z.string().min(1), decision: z.enum(["APPROVE", "REJECT"]), reviewer: z.string().min(2).max(60), note: z.string().max(300).default("") });
/** Manual review of an IN_REVIEW face check (admin passphrase checked by the route). */
export function reviewKyc(db: DB, input: z.infer<typeof kycReviewSchema>) {
  const s = getSession(db, input.sessionId);
  if (s.status !== "IN_REVIEW") throw new ApiError(409, "NOT_IN_REVIEW", "This session is not waiting for review");
  const status = input.decision === "APPROVE" ? "FACE_PASSED" : "REJECTED";
  db.transaction(() => {
    db.prepare("UPDATE kyc_sessions SET status = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?").run(status, clean(input.reviewer, 60), nowIso(), s.id);
    appendAudit(db, { actor: clean(input.reviewer, 60), action: `KYC_REVIEW_${input.decision === "APPROVE" ? "APPROVED" : "REJECTED"}`, entityType: "wallet", entityId: s.wallet_id, details: { session: s.id, note: clean(input.note, 300), age_bucket: s.face_age_bucket, age_on_aadhaar: s.age_on_aadhaar } });
  })();
  return { status };
}

/** The session that may complete KYC for this wallet (face check passed or approved), if any. */
export function completableSession(db: DB, walletId: string, sessionId: string) {
  const s = getSession(db, sessionId);
  if (s.wallet_id !== walletId) throw new ApiError(403, "WRONG_WALLET", "This KYC session belongs to another wallet");
  if (s.status !== "FACE_PASSED") throw new ApiError(409, "IDENTITY_NOT_VERIFIED", s.status === "IN_REVIEW" ? "Your face check is waiting for a reviewer" : "Verify your Aadhaar and complete the face check first");
  return s;
}

/** Routes call this so a signed-in user can only act on their own KYC session. */
export function assertSessionOwner(db: DB, sessionId: string, walletId: string) {
  if (getSession(db, sessionId).wallet_id !== walletId) throw new ApiError(403, "WRONG_WALLET", "This KYC session belongs to another account");
}

/** Step 4: the questions the trained model picked for this person's age (from their Aadhaar). */
export function kycQuestions(db: DB, sessionId: string) {
  const s = getSession(db, sessionId);
  if (s.age_on_aadhaar == null) throw new ApiError(409, "WRONG_STEP", "Verify your Aadhaar first");
  const { band, questions } = questionsFor(s.age_on_aadhaar);
  return { age: s.age_on_aadhaar, band, questions, model: modelInfo };
}

export function kycSessionView(db: DB, sessionId: string) {
  const s = getSession(db, sessionId);
  return {
    id: s.id, walletId: s.wallet_id, status: s.status, aadhaarMasked: s.aadhaar_masked, ageOnAadhaar: s.age_on_aadhaar,
    face: s.face_decision ? { decision: s.face_decision, similarity: s.face_similarity, ageBucket: s.face_age_bucket, expectedAge: s.face_age_expected, reasons: JSON.parse(s.face_reasons_json ?? "[]") as string[] } : null,
    reviewedBy: s.reviewed_by,
  };
}

// ── from faceKyc.ts ──────────────────────────────────────────────
/**
 * Face checks for KYC, run server-side with OpenCV (WebAssembly build, no native install):
 *   1. YuNet detects exactly one face and its 5 landmarks in each image.
 *   2. SFace compares the live selfie with the photo on the Aadhaar card (is this the card holder?).
 *   3. The Levi & Hassner age network estimates the selfie's age bucket (is this person a minor?).
 * Images are processed in memory and never stored; only scores leave this module.
 * Models: `npm run models:download` (app/models, git-ignored).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type CV = any;

const MODEL_DIR = path.join(process.cwd(), "models");
const FILES = {
  yunet: "face_detection_yunet_2023mar.onnx",
  sface: "face_recognition_sface_2021dec.onnx",
  ageProto: "age_deploy.prototxt",
  ageModel: "age_net.caffemodel",
};
/** Levi & Hassner (2015) age buckets and their midpoints. */
export const AGE_BUCKETS = ["0-2", "4-6", "8-12", "15-20", "25-32", "38-43", "48-53", "60-100"];
const AGE_MID = [1, 5, 10, 17.5, 28.5, 40.5, 50.5, 70];
const AGE_MEAN = [78.4263377603, 87.7689143744, 114.895847746, 0];
const AGE_PADS = [0, 0.1, 0.2];
/** OpenCV's recommended cosine threshold for SFace (same person ≥ 0.363). */
export const FACE_MATCH_THRESHOLD = 0.363;
/** SFace's 112×112 reference landmarks: right eye, left eye, nose tip, right & left mouth corner. */
const SFACE_REF = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

export class FaceCheckError extends Error {
  constructor(public code: "MODELS_MISSING" | "BAD_IMAGE" | "NO_FACE" | "MULTIPLE_FACES", message: string) { super(message); }
}

export function modelsAvailable(): boolean {
  return Object.values(FILES).every((f) => fs.existsSync(path.join(MODEL_DIR, f)));
}

let engine: Promise<{ cv: CV; detector: CV; sface: CV; age: CV }> | null = null;

function loadEngine() {
  engine ??= (async () => {
    if (!modelsAvailable()) throw new FaceCheckError("MODELS_MISSING", "Face-check models are not installed. Run `npm run models:download` in app/.");
    // Webpack rewrites `createRequire` (into an eager dependency, which made Next load OpenCV while preloading
    // routes at startup and block the server). getBuiltinModule (Node ≥ 22.3) is opaque to it, so this stays lazy.
    const { createRequire } = process.getBuiltinModule("node:module");
    const cv: CV = createRequire(path.join(process.cwd(), "package.json"))("@techstark/opencv-js");
    if (!cv.Mat) await new Promise<void>((r) => { cv.onRuntimeInitialized = () => r(); });
    for (const f of Object.values(FILES)) {
      try { cv.FS_createDataFile("/", f, fs.readFileSync(path.join(MODEL_DIR, f)), true, false, false); } catch { /* already mounted */ }
    }
    const detector = new cv.FaceDetectorYN(`/${FILES.yunet}`, "", new cv.Size(320, 320), 0.8, 0.3, 5000);
    const sface = cv.readNetFromONNX(`/${FILES.sface}`);
    const age = cv.readNetFromCaffe(`/${FILES.ageProto}`, `/${FILES.ageModel}`);
    return { cv, detector, sface, age };
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

/** JPEG bytes → BGR Mat (caller deletes). Large images are downscaled so the longest side is ≤ 960px. */
function decode(cv: CV, bytes: Buffer) {
  let img;
  try { img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 256 }); } catch { throw new FaceCheckError("BAD_IMAGE", "Could not read the image — please use a JPEG photo."); }
  const rgba = cv.matFromImageData({ data: img.data, width: img.width, height: img.height });
  const bgr = new cv.Mat();
  cv.cvtColor(rgba, bgr, cv.COLOR_RGBA2BGR);
  rgba.delete();
  const scale = 960 / Math.max(bgr.cols, bgr.rows);
  if (scale < 1) cv.resize(bgr, bgr, new cv.Size(Math.round(bgr.cols * scale), Math.round(bgr.rows * scale)), 0, 0, cv.INTER_AREA);
  return bgr;
}

interface Face { box: [number, number, number, number]; landmarks: number[][]; score: number }

function detectOne(e: Awaited<ReturnType<typeof loadEngine>>, img: CV, what: string): Face {
  const { cv, detector } = e;
  detector.setInputSize(new cv.Size(img.cols, img.rows));
  const out = new cv.Mat();
  detector.detect(img, out);
  const faces: Face[] = [];
  for (let i = 0; i < out.rows; i++) {
    const r = Array.from(out.data32F.slice(i * 15, i * 15 + 15)) as number[];
    faces.push({ box: [r[0], r[1], r[2], r[3]], landmarks: [[r[4], r[5]], [r[6], r[7]], [r[8], r[9]], [r[10], r[11]], [r[12], r[13]]], score: r[14] });
  }
  out.delete();
  if (faces.length === 0) throw new FaceCheckError("NO_FACE", `No face found in the ${what}. Use a clear, well-lit, front-facing photo.`);
  // A card photo or a selfie may catch a background face; insist the main face clearly dominates.
  faces.sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]);
  if (faces.length > 1 && faces[1].box[2] * faces[1].box[3] > 0.5 * faces[0].box[2] * faces[0].box[3]) {
    throw new FaceCheckError("MULTIPLE_FACES", `More than one face in the ${what}. Only the account holder should be in frame.`);
  }
  return faces[0];
}

/** Least-squares similarity transform (Umeyama, no reflection) mapping src points onto dst. */
function similarity(src: number[][], dst: number[][]): number[] {
  const n = src.length;
  const mean = (p: number[][]) => [p.reduce((s, q) => s + q[0], 0) / n, p.reduce((s, q) => s + q[1], 0) / n];
  const [sx, sy] = mean(src), [dx, dy] = mean(dst);
  let a = 0, b = 0, varSrc = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx, py = src[i][1] - sy, qx = dst[i][0] - dx, qy = dst[i][1] - dy;
    a += px * qx + py * qy;
    b += px * qy - py * qx;
    varSrc += px * px + py * py;
  }
  const c = a / varSrc, s = b / varSrc; // scale·cos, scale·sin
  return [c, -s, dx - (c * sx - s * sy), s, c, dy - (s * sx + c * sy)];
}

function embedding(e: Awaited<ReturnType<typeof loadEngine>>, img: CV, face: Face): Float32Array {
  const { cv, sface } = e;
  const m = cv.matFromArray(2, 3, cv.CV_64F, similarity(face.landmarks, SFACE_REF));
  const aligned = new cv.Mat();
  cv.warpAffine(img, aligned, m, new cv.Size(112, 112));
  const blob = cv.blobFromImage(aligned, 1, new cv.Size(112, 112), new cv.Scalar(0, 0, 0, 0), true, false);
  sface.setInput(blob);
  const out = sface.forward();
  const v = Float32Array.from(out.data32F);
  [m, aligned, blob, out].forEach((x) => x.delete());
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

function estimateAge(e: Awaited<ReturnType<typeof loadEngine>>, img: CV, face: Face) {
  const { cv, age } = e;
  const [x, y, w, h] = face.box;
  // The network is sensitive to framing (wide crops drift toward child buckets), so average tight crops
  // at three paddings and their mirror images (test-time augmentation).
  const probs = new Array(AGE_BUCKETS.length).fill(0);
  const runs = AGE_PADS.length * 2;
  for (const padFrac of AGE_PADS) {
    const pad = padFrac * Math.max(w, h);
    const x0 = Math.max(0, Math.round(x - pad)), y0 = Math.max(0, Math.round(y - pad));
    const rect = new cv.Rect(x0, y0, Math.min(img.cols - x0, Math.round(w + 2 * pad)), Math.min(img.rows - y0, Math.round(h + 2 * pad)));
    const crop = img.roi(rect);
    const flipped = new cv.Mat();
    cv.flip(crop, flipped, 1);
    for (const view of [crop, flipped]) {
      const blob = cv.blobFromImage(view, 1, new cv.Size(227, 227), new cv.Scalar(...AGE_MEAN), false, false);
      age.setInput(blob);
      const out = age.forward();
      out.data32F.forEach((p: number, i: number) => { probs[i] += p / runs; });
      [blob, out].forEach((v) => v.delete());
    }
    [crop, flipped].forEach((v) => v.delete());
  }
  const best = probs.indexOf(Math.max(...probs));
  return {
    bucket: AGE_BUCKETS[best],
    bucketConfidence: Math.round(probs[best] * 100) / 100,
    expectedAge: Math.round(probs.reduce((s, p, i) => s + p * AGE_MID[i], 0) * 10) / 10,
    pMinorBucket: Math.round((probs[0] + probs[1] + probs[2]) * 100) / 100, // clearly under 15
    pTeenBucket: Math.round(probs[3] * 100) / 100, // 15–20: could be either side of 18
    probabilities: Object.fromEntries(AGE_BUCKETS.map((b, i) => [b, Math.round(probs[i] * 1000) / 1000])),
  };
}

export type AgeEstimate = ReturnType<typeof estimateAge>;
export interface FaceCheckResult { similarity: number; sameFace: boolean; age: AgeEstimate; selfieFaceScore: number; cardFaceScore: number }

/** Compare a live selfie with the Aadhaar card photo and estimate the selfie's age. */
export async function checkFaces(selfieJpeg: Buffer, cardJpeg: Buffer): Promise<FaceCheckResult> {
  const e = await loadEngine();
  const selfie = decode(e.cv, selfieJpeg);
  const card = decode(e.cv, cardJpeg);
  try {
    const fs1 = detectOne(e, selfie, "selfie");
    const fs2 = detectOne(e, card, "Aadhaar card photo");
    const a = embedding(e, selfie, fs1), b = embedding(e, card, fs2);
    const similarity = Math.round(a.reduce((s, x, i) => s + x * b[i], 0) * 1000) / 1000;
    return { similarity, sameFace: similarity >= FACE_MATCH_THRESHOLD, age: estimateAge(e, selfie, fs1), selfieFaceScore: Math.round(fs1.score * 100) / 100, cardFaceScore: Math.round(fs2.score * 100) / 100 };
  } finally {
    selfie.delete();
    card.delete();
  }
}
