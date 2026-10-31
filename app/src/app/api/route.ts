/**
 * The whole REST API in one place. Every endpoint is a row in ROUTES: method, path pattern (":id" = parameter)
 * and handler. Responses are { ok, data | error }; errors are thrown as ApiError and serialised by handler().
 * Access control: middleware.ts requires a session (and completed KYC) for everything except /api/auth/*,
 * and the investor endpoints below act only on the signed-in user's own wallet / KYC session.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, resetDatabase, appendAudit } from "@/lib/db";
import { ADMIN_DEFAULT, adminPassphrase, ApiError, body, bodyWith, handler, ok, rateLimit, requireAdmin } from "@/lib/http";
import {
  assertDeliverableEmail, clearCookie, clearPendingCookie, issueEmailCode, pendingCookie, pendingFromRequest, pendingUser, requireUser,
  sessionCookie, signIn, signinSchema, signOut, signUp, signupSchema, tokenFromRequest, userForToken, verifyEmailCode, verifyEmailSchema,
} from "@/lib/auth";
import { assetTemplate, explain, findingTemplate, llmStatus } from "@/lib/ai";
import { chainStatus } from "@/lib/chain";
import { checkFaces, FaceCheckError, aadhaarSchema, assertSessionOwner, demoAadhaarNumber, kycQuestions, kycReviewSchema, kycSessionView, kycStartSchema, otpSchema, recordFaceResult, requestAadhaarOtp, reviewKyc, startKyc, verifyAadhaarOtp } from "@/lib/kyc";
import { buildGraph, traverse, simulateExit, scenarioSchema } from "@/lib/analysis";
import { runScan } from "@/lib/engine";
import {
  confirmDemo, confirmRazorpay, createTopup, demoConfirmSchema, gatewayConfig, getReceipt, listReceipts, razorpayVerifySchema, topupSchema,
  verifyReceipt, withdraw, withdrawSchema,
} from "@/lib/payments";
import {
  assetDetail, dashboardSummary, evidenceDetail, findingDetail, incidentReport, listAssets, listAudit, listEvidence,
  listFindings, listScenarioRuns, listWallets, marketData,
} from "@/lib/queries";
import {
  buy, challengeEvidence, challengeSchema, createAsset, createAssetSchema, createEvidence,
  evidenceSchema, faucet, findingStatusSchema,
  getScenarioRun, injectConflict, injectSchema, kycSchema, MAX_UPLOAD_BYTES, preTradeCheck,
  replayScenarioRun, resolveChallenge, resolveSchema, reviewEvidence, reviewSchema, saveScenarioRun, sell,
  setFindingStatus, submitKyc, tradeSchema, verifyEvidenceFile,
} from "@/lib/services";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { req: Request; url: URL; p: Record<string, string> };
type Route = [method: "GET" | "POST" | "PATCH", pattern: string, fn: (c: Ctx) => Response | Promise<Response>];

const langSchema = z.object({ lang: z.enum(["en", "hinglish"]).default("en") });
const q = (c: Ctx, name: string) => c.url.searchParams.get(name) || undefined;
const required = (c: Ctx, name: string) => { const v = q(c, name); if (!v) throw new ApiError(400, "PARAM_REQUIRED", `${name} required`); return v; };
const notFound = (what: string): never => { throw new ApiError(404, "NOT_FOUND", `${what} not found`); };
const download = (content: BodyInit, type: string, filename: string, extra: Record<string, string> = {}) =>
  new Response(content, { headers: { "content-type": type, "content-disposition": `attachment; filename="${filename.replace(/"/g, "")}"`, ...extra } });
const withCookie = (data: unknown, cookie: string | string[], status = 200) => {
  const r = NextResponse.json({ ok: true, data }, { status });
  for (const ck of [cookie].flat()) r.headers.append("Set-Cookie", ck);
  return r;
};
const user = (c: Ctx) => requireUser(getDb(), c.req);
const emailCodeSent = async (c: Ctx, userId: string, status = 200) => {
  const s = await issueEmailCode(getDb(), userId);
  return withCookie({ next: "verify-email", email: s.email, delivery: s.delivery }, pendingCookie(userId, s.pending, s.expires, c.req), status);
};

const ROUTES: Route[] = [
  // ── Accounts ───────────────────────────────────────────────────────────
  // Sign-up and sign-in of an unverified account end at "verify-email": a 6-digit code goes to the inbox and
  // no session exists until auth/verify-email accepts it.
  ["POST", "auth/signup", async (c) => {
    rateLimit(c.req, "auth", 10, 60_000);
    const input = await body(c.req, signupSchema);
    await assertDeliverableEmail(input.email);
    return emailCodeSent(c, signUp(getDb(), input).userId, 201);
  }],
  ["POST", "auth/signin", async (c) => {
    rateLimit(c.req, "auth", 10, 60_000);
    const db = getDb();
    const r = signIn(db, await body(c.req, signinSchema));
    if (!r.token) return emailCodeSent(c, r.userId);
    return withCookie({ next: userForToken(db, r.token)?.kycStatus === "VERIFIED" ? "/dashboard" : "/kyc" }, [sessionCookie(r.token, r.expires!, c.req), clearPendingCookie]);
  }],
  ["POST", "auth/verify-email", async (c) => {
    rateLimit(c.req, "auth-code", 10, 60_000);
    const db = getDb();
    const r = verifyEmailCode(db, pendingFromRequest(c.req), (await body(c.req, verifyEmailSchema)).code);
    return withCookie({ next: userForToken(db, r.token)?.kycStatus === "VERIFIED" ? "/dashboard" : "/kyc" }, [sessionCookie(r.token, r.expires, c.req), clearPendingCookie]);
  }],
  ["POST", "auth/resend-code", (c) => {
    rateLimit(c.req, "auth-code", 10, 60_000);
    return emailCodeSent(c, pendingUser(getDb(), pendingFromRequest(c.req)).userId);
  }],
  ["POST", "auth/signout", (c) => { signOut(getDb(), tokenFromRequest(c.req)); return withCookie({ next: "/signin" }, clearCookie); }],

  // ── Identity KYC (own session only) ───────────────────────────────────
  ["GET", "kyc/demo-aadhaar", () => ok({ aadhaarNumber: demoAadhaarNumber() })],
  ["POST", "kyc/start", async (c) => ok(startKyc(getDb(), await bodyWith(c.req, kycStartSchema, { walletId: user(c).walletId })), 201)],
  ["POST", "kyc/aadhaar", async (c) => {
    rateLimit(c.req, "kyc-otp", 10, 60_000);
    const input = await body(c.req, aadhaarSchema);
    assertSessionOwner(getDb(), input.sessionId, user(c).walletId);
    return ok(requestAadhaarOtp(getDb(), input));
  }],
  ["POST", "kyc/otp", async (c) => {
    const input = await body(c.req, otpSchema);
    assertSessionOwner(getDb(), input.sessionId, user(c).walletId);
    return ok(verifyAadhaarOtp(getDb(), input));
  }],
  // multipart/form-data: sessionId, selfie (JPEG, live capture), card (JPEG photo of the Aadhaar card)
  ["POST", "kyc/face", async (c) => {
    const MAX_IMAGE = 4 * 1024 * 1024;
    rateLimit(c.req, "kyc-face", 10, 60_000);
    if (Number(c.req.headers.get("content-length") ?? 0) > 2 * MAX_IMAGE + 64 * 1024) throw new ApiError(413, "IMAGE_TOO_LARGE", "Images must be under 4 MB each");
    const form = await c.req.formData();
    const sessionId = String(form.get("sessionId") ?? "");
    assertSessionOwner(getDb(), sessionId, user(c).walletId);
    const read = async (name: string) => {
      const f = form.get(name);
      if (!f || typeof f === "string" || f.size === 0) throw new ApiError(400, "IMAGE_REQUIRED", `Missing ${name} image`);
      if (f.size > MAX_IMAGE) throw new ApiError(413, "IMAGE_TOO_LARGE", "Images must be under 4 MB each");
      if (f.type !== "image/jpeg") throw new ApiError(415, "JPEG_ONLY", "Images must be JPEG");
      return Buffer.from(await f.arrayBuffer());
    };
    const [selfie, card] = [await read("selfie"), await read("card")];
    try {
      return ok(recordFaceResult(getDb(), sessionId, await checkFaces(selfie, card)));
    } catch (e) {
      if (e instanceof FaceCheckError) throw new ApiError(e.code === "MODELS_MISSING" ? 503 : 422, e.code, e.message);
      throw e;
    }
  }],
  ["GET", "kyc/questions", (c) => { const id = required(c, "sessionId"); assertSessionOwner(getDb(), id, user(c).walletId); return ok(kycQuestions(getDb(), id)); }],
  ["GET", "kyc/session", (c) => { const id = required(c, "id"); assertSessionOwner(getDb(), id, user(c).walletId); return ok(kycSessionView(getDb(), id)); }],
  ["POST", "kyc/submit", async (c) => ok(submitKyc(getDb(), await bodyWith(c.req, kycSchema, { walletId: user(c).walletId })))],
  ["POST", "kyc/review", async (c) => {
    const input = await body(c.req, kycReviewSchema.extend({ passphrase: z.string().min(1) }));
    requireAdmin(c.req, input.passphrase);
    return ok(reviewKyc(getDb(), input));
  }],

  // ── Investing (own wallet only) ───────────────────────────────────────
  ["GET", "market", () => ok(marketData(getDb()))],
  ["GET", "market/check", (c) => ok(preTradeCheck(getDb(), required(c, "seriesId"), user(c).walletId, Number(q(c, "units") ?? 0) || undefined))],
  ["POST", "market/buy", async (c) => ok(buy(getDb(), await bodyWith(c.req, tradeSchema, { walletId: user(c).walletId })), 201)],
  ["POST", "market/sell", async (c) => ok(sell(getDb(), await bodyWith(c.req, tradeSchema, { walletId: user(c).walletId })), 201)],
  ["GET", "wallets", (c) => ok(listWallets(getDb()).filter((w) => w.id === user(c).walletId))],
  // ── Payments & receipts (own wallet only) ─────────────────────────────
  ["GET", "payments/config", () => ok(gatewayConfig())],
  ["POST", "payments/topup", async (c) => {
    rateLimit(c.req, "pay", 20, 60_000);
    return ok(await createTopup(getDb(), user(c).walletId, await body(c.req, topupSchema)), 201);
  }],
  ["POST", "payments/razorpay/verify", async (c) => {
    rateLimit(c.req, "pay", 20, 60_000);
    return ok(await confirmRazorpay(getDb(), user(c).walletId, await body(c.req, razorpayVerifySchema)));
  }],
  ["POST", "payments/demo/confirm", async (c) => {
    rateLimit(c.req, "pay", 20, 60_000);
    return ok(confirmDemo(getDb(), user(c).walletId, await body(c.req, demoConfirmSchema)));
  }],
  ["POST", "payments/withdraw", async (c) => {
    rateLimit(c.req, "pay", 20, 60_000);
    return ok(withdraw(getDb(), user(c).walletId, await body(c.req, withdrawSchema)), 201);
  }],
  ["GET", "receipts", (c) => ok(listReceipts(getDb(), user(c).walletId))],
  ["GET", "receipts/:id", (c) => ok(getReceipt(getDb(), c.p.id, user(c).walletId))],
  ["GET", "receipts/:id/verify", (c) => ok(verifyReceipt(getDb(), c.p.id, user(c).walletId))],
  ["POST", "wallets/:id/faucet", (c) => {
    rateLimit(c.req, "faucet", 10, 60_000);
    if (c.p.id !== user(c).walletId) throw new ApiError(403, "WRONG_WALLET", "You can only top up your own wallet");
    return ok(faucet(getDb(), c.p.id));
  }],

  // ── Assets, evidence, findings ────────────────────────────────────────
  ["GET", "dashboard/summary", () => ok(dashboardSummary(getDb()))],
  ["GET", "assets", (c) => ok(listAssets(getDb(), { type: q(c, "type"), search: q(c, "search") }))],
  ["POST", "assets", async (c) => ok(createAsset(getDb(), await body(c.req, createAssetSchema)), 201)],
  ["GET", "assets/:id", (c) => ok(assetDetail(getDb(), c.p.id) ?? notFound("Asset"))],
  ["POST", "assets/:id/explain", async (c) => {
    rateLimit(c.req, "ai", 20, 60_000);
    const { lang } = await body(c.req, langSchema);
    const d = assetDetail(getDb(), c.p.id) ?? notFound("Asset");
    const open = d.findings.filter((f) => f.active && !["FALSE_POSITIVE", "RESOLVED"].includes(f.reviewerStatus));
    const facts = {
      name: d.asset.name, type: d.asset.type, rights: d.asset.rights, healthScore: d.health.score, coveragePct: d.health.coveragePct,
      concerns: d.health.dimensions.filter((x) => x.status === "CONCERN").map((x) => x.label),
      unknowns: d.health.dimensions.filter((x) => x.status === "UNKNOWN").map((x) => x.label),
      findings: open.map((f) => ({ title: f.title, severity: f.severity })), limitations: d.limitations,
    };
    return ok(await explain(facts, assetTemplate(facts), lang));
  }],
  ["GET", "evidence", (c) => ok(listEvidence(getDb(), { assetId: q(c, "assetId"), status: q(c, "status") }))],
  // multipart/form-data: "meta" (JSON matching evidenceSchema) + optional "file"; or application/json (metadata only)
  ["POST", "evidence", async (c) => {
    let meta: unknown;
    let file: { name: string; type: string; bytes: Buffer } | null = null;
    if ((c.req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      if (Number(c.req.headers.get("content-length") ?? 0) > MAX_UPLOAD_BYTES + 64 * 1024) throw new ApiError(413, "FILE_TOO_LARGE", "Max 5 MB");
      const form = await c.req.formData();
      try { meta = JSON.parse(String(form.get("meta") ?? "{}")); } catch { throw new ApiError(400, "BAD_META", "meta must be JSON"); }
      const f = form.get("file");
      if (f && typeof f !== "string" && f.size > 0) file = { name: f.name, type: f.type, bytes: Buffer.from(await f.arrayBuffer()) };
    } else {
      meta = await c.req.json().catch(() => { throw new ApiError(400, "BAD_JSON", "Body must be JSON"); });
    }
    return ok(createEvidence(getDb(), evidenceSchema.parse(meta), file, (meta as { actor?: string }).actor ?? "analyst"), 201);
  }],
  ["GET", "evidence/:id", (c) => ok(evidenceDetail(getDb(), c.p.id) ?? notFound("Evidence"))],
  ["GET", "evidence/:id/verify", (c) => ok(verifyEvidenceFile(getDb(), c.p.id))],
  ["GET", "evidence/:id/file", (c) => {
    const db = getDb();
    const e = db.prepare("SELECT sha256, file_name, mime_type FROM evidence WHERE id = ?").get(c.p.id) as { sha256: string | null; file_name: string | null; mime_type: string | null } | undefined;
    if (!e?.sha256) throw new ApiError(404, "NO_FILE", "No file for this evidence (NOT PROVIDED)");
    const f = db.prepare("SELECT content FROM evidence_files WHERE sha256 = ?").get(e.sha256) as { content: Buffer } | undefined;
    if (!f) throw new ApiError(404, "NO_FILE", "File bytes missing");
    return download(new Uint8Array(f.content), e.mime_type ?? "application/octet-stream", e.file_name ?? "evidence", { "x-sha256": e.sha256 });
  }],
  ["POST", "evidence/:id/review", async (c) => {
    const input = await body(c.req, reviewSchema);
    if (["SOURCE_CHECKED", "INDEPENDENTLY_ATTESTED", "REJECTED"].includes(input.toStatus)) requireAdmin(c.req, input.passphrase);
    return ok(reviewEvidence(getDb(), c.p.id, input));
  }],
  ["POST", "evidence/:id/challenge", async (c) => ok(challengeEvidence(getDb(), c.p.id, await body(c.req, challengeSchema)), 201)],
  ["POST", "challenges/:id/resolve", async (c) => {
    const input = await body(c.req, resolveSchema);
    requireAdmin(c.req, input.passphrase);
    return ok(resolveChallenge(getDb(), c.p.id, input));
  }],
  ["GET", "findings", (c) => ok(listFindings(getDb(), { severity: q(c, "severity"), status: q(c, "status"), ruleId: q(c, "ruleId"), includeInactive: q(c, "all") === "1" }))],
  ["GET", "findings/:id", (c) => ok(findingDetail(getDb(), c.p.id) ?? notFound("Finding"))],
  ["PATCH", "findings/:id", async (c) => ok(setFindingStatus(getDb(), c.p.id, await body(c.req, findingStatusSchema)))],
  ["POST", "findings/:id/explain", async (c) => {
    rateLimit(c.req, "ai", 20, 60_000);
    const { lang } = await body(c.req, langSchema);
    const d = findingDetail(getDb(), c.p.id) ?? notFound("Finding");
    const f = d.finding;
    const facts = { title: f.title, severity: f.severity, matchKind: f.matchKind, ruleName: d.rule?.name ?? f.ruleId, explanation: f.explanation, limitations: f.limitations, nextAction: f.nextAction, calculation: f.calculation, matchedFields: f.matchedFields };
    return ok(await explain(facts, findingTemplate(facts), lang));
  }],
  ["GET", "findings/:id/report", (c) => {
    if (q(c, "format") === "json") {
      const d = findingDetail(getDb(), c.p.id) ?? notFound("Finding");
      return download(JSON.stringify({ disclaimer: "DEMO / SYNTHETIC — prototype output, not an audit or legal opinion", ...d }, null, 2), "application/json", `nivara-incident-${c.p.id}.json`);
    }
    return download(incidentReport(getDb(), c.p.id) ?? notFound("Finding"), "text/markdown; charset=utf-8", `nivara-incident-${c.p.id}.md`);
  }],
  ["POST", "risk/scan", async (c) => {
    const schema = z.object({ asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), actor: z.string().max(80).optional() });
    const input = await body(c.req, schema).catch(() => ({} as z.infer<typeof schema>));
    return ok(runScan(getDb(), { asOf: input.asOf, actor: input.actor ?? "analyst" }));
  }],

  // ── Analysis tools ────────────────────────────────────────────────────
  ["GET", "graph", (c) => {
    const db = getDb();
    const g = buildGraph(db, { includeEvidence: q(c, "evidence") === "1", includeClaims: q(c, "claims") === "1", includeWallets: q(c, "wallets") === "1" });
    let start: string[] = [];
    const findingId = q(c, "findingId"), assetId = q(c, "assetId");
    if (findingId) {
      const d = findingDetail(db, findingId);
      if (d) start = d.finding.affected.map((a) => `${a.kind}:${a.id}`).filter((id) => g.nodes.some((n) => n.id === id));
    } else if (assetId) start = [`asset:${assetId}`];
    return ok({ ...g, start, hits: start.length ? traverse(g, start, Number(q(c, "depth") ?? 3)) : [] });
  }],
  ["GET", "scenarios", () => ok(listScenarioRuns(getDb()))],
  ["POST", "scenarios/run", async (c) => {
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw) throw new ApiError(400, "BAD_JSON", "Body must be JSON");
    const params = scenarioSchema.parse(raw);
    const asOf = typeof raw.asOf === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.asOf) ? raw.asOf : undefined;
    try {
      return ok(saveScenarioRun(getDb(), { ...params, asOf }, typeof raw.actor === "string" ? raw.actor : "analyst"), 201);
    } catch (e) {
      if (e instanceof Error && /Unknown|Choose/.test(e.message)) throw new ApiError(400, "BAD_SCENARIO_INPUT", e.message);
      throw e;
    }
  }],
  ["GET", "scenarios/:id", (c) => ok(getScenarioRun(getDb(), c.p.id) ?? notFound("Scenario run"))],
  ["POST", "scenarios/:id/replay", (c) => ok(replayScenarioRun(getDb(), c.p.id))],
  ["POST", "liquidity/simulate", async (c) => {
    const i = await body(c.req, z.object({ seriesId: z.string().min(1), exitPct: z.number().min(0).max(100), dailyReplenishPct: z.number().min(0).max(100).optional() }));
    const db = getDb();
    const s = (db.prepare("SELECT symbol, total_supply, nav_per_unit_inr FROM token_series WHERE id = ?").get(i.seriesId) as { symbol: string; total_supply: number; nav_per_unit_inr: number } | undefined) ?? notFound("Series");
    const book = db.prepare("SELECT side, price_inr price, units FROM order_book WHERE token_series_id = ?").all(i.seriesId) as { side: string; price: number; units: number }[];
    if (!book.length) throw new ApiError(422, "NO_ORDER_BOOK", "No order book for this series — liquidity is UNKNOWN, not assumed");
    const bids = book.filter((b) => b.side === "BID"), asks = book.filter((b) => b.side === "ASK");
    const res = simulateExit({ seriesSymbol: s.symbol, supply: s.total_supply, nav: s.nav_per_unit_inr, exitPct: i.exitPct, dailyReplenishPct: i.dailyReplenishPct, bids, asks });
    return ok({ ...res, book: { bids: bids.sort((a, b) => b.price - a.price), asks: asks.sort((a, b) => a.price - b.price) }, series: s });
  }],

  // ── Operations ──────────────────────────────────────
  ["GET", "audit", (c) => ok(listAudit(getDb(), Math.min(1000, Number(q(c, "limit") ?? 200))))],
  ["POST", "demo/inject-conflict", async (c) => ok(injectConflict(getDb(), await body(c.req, injectSchema)), 201)],
  // Archives the current database (incl. its append-only audit log) and loads a fresh synthetic seed. Admin only:
  // with real accounts, a reset signs everyone out and removes every account created since the seed.
  ["POST", "demo/reset", async (c) => {
    if (process.env.DEMO_RESET_ENABLED === "false") throw new ApiError(403, "DISABLED", "Demo reset disabled");
    const { passphrase } = await body(c.req, z.object({ passphrase: z.string().optional() })).catch(() => ({ passphrase: undefined }));
    requireAdmin(c.req, passphrase);
    return ok(resetDatabase());
  }],
  ["GET", "chain/status", () => ok({ chain: chainStatus(), llm: llmStatus(), adminPassphraseIsDefault: adminPassphrase() === ADMIN_DEFAULT })],
  ["GET", "health", () => ok({ status: "ok", assets: (getDb().prepare("SELECT COUNT(*) c FROM assets").get() as { c: number }).c })],
];

function match(pattern: string, segs: string[]): Record<string, string> | null {
  const parts = pattern.split("/");
  if (parts.length !== segs.length) return null;
  const p: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith(":")) p[parts[i].slice(1)] = decodeURIComponent(segs[i]);
    else if (parts[i] !== segs[i]) return null;
  }
  return p;
}

const dispatch = (method: Route[0]) => handler(async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  const segs = (await params).path;
  let pathExists = false;
  for (const [m, pattern, fn] of ROUTES) {
    const p = match(pattern, segs);
    if (!p) continue;
    if (m === method) return fn({ req, url: new URL(req.url), p });
    pathExists = true;
  }
  throw pathExists ? new ApiError(405, "METHOD_NOT_ALLOWED", `${method} is not supported here`) : new ApiError(404, "NO_SUCH_ENDPOINT", `No API endpoint /api/${segs.join("/")}`);
});

export const GET = dispatch("GET");
export const POST = dispatch("POST");
export const PATCH = dispatch("PATCH");
