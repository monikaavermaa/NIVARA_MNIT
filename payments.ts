/**
 * Payments and receipts — the money trail an investor can show as proof.
 *   • Add money: Razorpay Checkout in TEST mode when RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET hold rzp_test_ keys (live keys are
 *     refused — this is a prototype), otherwise Nivara's built-in demo checkout. Either way the wallet is credited only
 *     after the server has verified the payment (Razorpay: HMAC signature + the payment fetched back from the API).
 *   • Withdraw: a SIMULATED bank / UPI payout (real payouts need a RazorpayX account), labelled as such.
 *   • Every buy, sell, deposit and withdrawal issues a numbered receipt. Its SHA-256 covers every printed field and is also
 *     written into the hash-chained audit log, so an edited receipt fails verification.
 */
import crypto from "node:crypto";
import { z } from "zod";
import { appendAudit, withdrawLimit, type DB } from "./db";
import { ApiError } from "./http";
import { newId, nowIso, sha256Hex, stableStringify } from "./util";

/* eslint-disable @typescript-eslint/no-explicit-any */
const r2 = (x: number) => Math.round(x * 100) / 100;
export const MIN_TOPUP = 100, MAX_TOPUP = 100_000, WALLET_CAP = 500_000;
const RAZORPAY_API = "https://api.razorpay.com/v1";

export function gatewayConfig() {
  const keyId = process.env.RAZORPAY_KEY_ID ?? "", secret = process.env.RAZORPAY_KEY_SECRET ?? "";
  const razorpay = keyId.startsWith("rzp_test_") && !!secret;
  return { provider: razorpay ? ("RAZORPAY_TEST" as const) : ("DEMO" as const), keyId: razorpay ? keyId : null, minTopup: MIN_TOPUP, maxTopup: MAX_TOPUP };
}

// ── receipts ────────────────────────────────────────────────
export type ReceiptKind = "BUY" | "SELL" | "DEPOSIT" | "WITHDRAWAL";
export interface ReceiptLine { label: string; amount: number; note?: string }
export interface ReceiptPayload {
  number: string; kind: ReceiptKind; issuedAt: string; status: string; mode: string;
  investor: { name: string; email: string | null; wallet: string };
  counterparty: { name: string; role: string };
  item?: { symbol: string; name: string; units: number; pricePerUnit: number };
  lines: ReceiptLine[];
  info?: ReceiptLine[];
  total: { label: string; amount: number };
  payment?: { gateway: string; method: string | null; orderId: string | null; paymentId: string | null; destination?: string | null };
  references: { tradeId?: string; paymentId?: string };
}
type Draft = Omit<ReceiptPayload, "number" | "issuedAt" | "investor">;

/** Call inside the caller's transaction so the receipt exists exactly when the trade or payment does. */
export function issueReceipt(db: DB, walletId: string, draft: Draft) {
  const w = db.prepare("SELECT w.label, w.address, u.email, u.name FROM wallets w LEFT JOIN users u ON u.wallet_id = w.id WHERE w.id = ?").get(walletId) as any;
  const issuedAt = nowIso();
  const seq = (db.prepare("SELECT COUNT(*) n FROM receipts").get() as { n: number }).n + 1;
  const payload: ReceiptPayload = { number: `NIV-${issuedAt.slice(0, 4)}-${String(seq).padStart(6, "0")}`, issuedAt, investor: { name: w.name ?? w.label, email: w.email ?? null, wallet: w.address }, ...draft };
  const id = newId();
  const sha256 = sha256Hex(stableStringify(payload));
  db.prepare("INSERT INTO receipts (id, number, kind, wallet_id, trade_id, payment_id, payload_json, sha256, created_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run(id, payload.number, payload.kind, walletId, draft.references.tradeId ?? null, draft.references.paymentId ?? null, JSON.stringify(payload), sha256, issuedAt);
  appendAudit(db, { actor: payload.investor.name, action: "RECEIPT_ISSUED", entityType: "receipt", entityId: id, details: { number: payload.number, kind: payload.kind, amount: payload.total.amount, receipt_sha256: sha256 } });
  return { id, number: payload.number, sha256 };
}

const rowToReceipt = (r: any) => ({ id: r.id as string, number: r.number as string, kind: r.kind as ReceiptKind, sha256: r.sha256 as string, createdAt: r.created_at as string, payload: JSON.parse(r.payload_json) as ReceiptPayload });

export function listReceipts(db: DB, walletId: string, limit = 100) {
  return (db.prepare("SELECT * FROM receipts WHERE wallet_id = ? ORDER BY created_at DESC, number DESC LIMIT ?").all(walletId, limit) as any[]).map(rowToReceipt);
}

/** A receipt, only for the wallet that owns it (anyone else gets "not found", not "forbidden"). */
export function getReceipt(db: DB, id: string, walletId: string) {
  const r = db.prepare("SELECT * FROM receipts WHERE id = ? AND wallet_id = ?").get(id, walletId) as any;
  if (!r) throw new ApiError(404, "NOT_FOUND", "Receipt not found");
  return rowToReceipt(r);
}

/** Recomputes the fingerprint from the stored fields and checks it matches the one sealed into the audit log. */
export function verifyReceipt(db: DB, id: string, walletId: string) {
  const r = getReceipt(db, id, walletId);
  const recomputed = sha256Hex(stableStringify(r.payload));
  const audit = db.prepare("SELECT details_json FROM audit_events WHERE action = 'RECEIPT_ISSUED' AND entity_id = ?").get(id) as { details_json: string } | undefined;
  const sealed = audit ? (JSON.parse(audit.details_json).receipt_sha256 as string) : null;
  const valid = recomputed === r.sha256 && sealed === r.sha256;
  return { valid, number: r.number, stored: r.sha256, recomputed, sealedInAuditLog: sealed, note: valid ? "Every field matches the fingerprint recorded in the tamper-evident audit log." : "MISMATCH — this receipt does not match what was recorded." };
}

// ── add money ───────────────────────────────────────────────
export const topupSchema = z.object({ amount: z.number().int(`Whole rupees only`).min(MIN_TOPUP, `Minimum ₹${MIN_TOPUP}`).max(MAX_TOPUP, `Maximum ₹${MAX_TOPUP.toLocaleString("en-IN")} per payment`) });

function wallet(db: DB, walletId: string) {
  const w = db.prepare("SELECT * FROM wallets WHERE id = ?").get(walletId) as any;
  if (!w) throw new ApiError(404, "NOT_FOUND", "Wallet not found");
  if (w.kyc_status !== "VERIFIED") throw new ApiError(403, "KYC_REQUIRED", "Verify your identity before moving money");
  return w;
}

const razorpayAuth = () => "Basic " + Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString("base64");

/** Step 1: create the payment (and, with Razorpay, the gateway order the checkout pays). */
export async function createTopup(db: DB, walletId: string, input: z.infer<typeof topupSchema>) {
  const w = wallet(db, walletId);
  if (w.tinr_balance + input.amount > WALLET_CAP) throw new ApiError(409, "WALLET_CAP", `A demo wallet can hold up to ₹${WALLET_CAP.toLocaleString("en-IN")}`);
  const cfg = gatewayConfig();
  const id = newId();
  let orderId: string | null = null;
  if (cfg.provider === "RAZORPAY_TEST") {
    const res = await fetch(`${RAZORPAY_API}/orders`, {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { authorization: razorpayAuth(), "content-type": "application/json" },
      body: JSON.stringify({ amount: input.amount * 100, currency: "INR", receipt: id, notes: { wallet: w.address, purpose: "Nivara wallet top-up (test mode)" } }),
    }).catch(() => null);
    if (!res?.ok) throw new ApiError(502, "GATEWAY_ERROR", "Razorpay didn't accept the order — check the test keys and try again");
    orderId = ((await res.json()) as { id: string }).id;
  }
  db.prepare("INSERT INTO payments (id, wallet_id, direction, amount_inr, provider, provider_order_id, status, created_at) VALUES (?,?, 'IN', ?,?,?, 'CREATED', ?)")
    .run(id, walletId, input.amount, cfg.provider, orderId, nowIso());
  return { paymentId: id, provider: cfg.provider, keyId: cfg.keyId, orderId, amount: input.amount };
}

function pendingPayment(db: DB, walletId: string, paymentId: string) {
  const p = db.prepare("SELECT * FROM payments WHERE id = ? AND wallet_id = ? AND direction = 'IN'").get(paymentId, walletId) as any;
  if (!p) throw new ApiError(404, "NOT_FOUND", "Payment not found");
  if (p.status !== "CREATED") throw new ApiError(409, "ALREADY_PROCESSED", `This payment is already ${p.status.toLowerCase()}`);
  return p;
}

/** Step 2 (shared): mark paid, credit the wallet, issue the receipt — one transaction. */
function settleTopup(db: DB, p: any, method: string, providerPaymentId: string) {
  const w = wallet(db, p.wallet_id);
  const gateway = p.provider === "RAZORPAY_TEST" ? "Razorpay (test mode)" : "Nivara demo checkout";
  let receipt!: ReturnType<typeof issueReceipt>;
  db.transaction(() => {
    db.prepare("UPDATE payments SET status = 'PAID', method = ?, provider_payment_id = ?, completed_at = ? WHERE id = ?").run(method, providerPaymentId, nowIso(), p.id);
    db.prepare("UPDATE wallets SET tinr_balance = tinr_balance + ? WHERE id = ?").run(p.amount_inr, w.id);
    receipt = issueReceipt(db, w.id, {
      kind: "DEPOSIT", status: "PAID", mode: p.provider === "RAZORPAY_TEST" ? "TEST GATEWAY — no real money" : "SIMULATED — no real money",
      counterparty: { name: gateway, role: "Payment gateway" },
      lines: [{ label: `Payment by ${method}`, amount: p.amount_inr }],
      total: { label: "Added to your Nivara wallet", amount: p.amount_inr },
      payment: { gateway, method, orderId: p.provider_order_id, paymentId: providerPaymentId },
      references: { paymentId: p.id },
    });
    appendAudit(db, { actor: w.label, action: "WALLET_TOPUP", entityType: "wallet", entityId: w.id, details: { amount: p.amount_inr, gateway, method, provider_payment_id: providerPaymentId, receipt: receipt.number } });
  })();
  return { credited: p.amount_inr, receiptId: receipt.id, receiptNumber: receipt.number };
}

export const razorpayVerifySchema = z.object({ paymentId: z.string().min(1), razorpay_order_id: z.string().min(1), razorpay_payment_id: z.string().min(1), razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/i) });

/** Razorpay: the checkout's signature must be HMAC-SHA256(order_id|payment_id) under our secret, and the API must agree it's paid. */
export async function confirmRazorpay(db: DB, walletId: string, input: z.infer<typeof razorpayVerifySchema>) {
  const p = pendingPayment(db, walletId, input.paymentId);
  if (p.provider !== "RAZORPAY_TEST" || p.provider_order_id !== input.razorpay_order_id) throw new ApiError(409, "ORDER_MISMATCH", "This payment doesn't belong to that Razorpay order");
  const expected = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET ?? "").update(`${input.razorpay_order_id}|${input.razorpay_payment_id}`).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(input.razorpay_signature.toLowerCase()))) {
    db.prepare("UPDATE payments SET status = 'FAILED', completed_at = ? WHERE id = ?").run(nowIso(), p.id);
    throw new ApiError(400, "BAD_SIGNATURE", "Payment signature check failed — the wallet was not credited");
  }
  const res = await fetch(`${RAZORPAY_API}/payments/${encodeURIComponent(input.razorpay_payment_id)}`, { headers: { authorization: razorpayAuth() }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const pay = res?.ok ? ((await res.json()) as { status: string; amount: number; order_id: string; method?: string }) : null;
  if (!pay || !["authorized", "captured"].includes(pay.status) || pay.amount !== Math.round(p.amount_inr * 100) || pay.order_id !== p.provider_order_id) {
    throw new ApiError(402, "NOT_PAID", "Razorpay doesn't show this payment as completed yet — the wallet was not credited");
  }
  return settleTopup(db, p, (pay.method ?? "razorpay").toUpperCase(), input.razorpay_payment_id);
}

export const demoConfirmSchema = z.object({
  paymentId: z.string().min(1),
  method: z.enum(["UPI", "CARD", "NETBANKING"]),
  upiId: z.string().trim().regex(/^[\w.-]{2,64}@[a-zA-Z]{2,32}$/, "Enter a UPI ID like name@okhdfc").optional(),
  cardLast4: z.string().regex(/^\d{4}$/).optional(),
  bank: z.string().max(40).optional(),
});

/** Built-in demo checkout (no gateway keys configured): no money moves, and every record says SIMULATED. */
export function confirmDemo(db: DB, walletId: string, input: z.infer<typeof demoConfirmSchema>) {
  const p = pendingPayment(db, walletId, input.paymentId);
  if (p.provider !== "DEMO") throw new ApiError(409, "WRONG_GATEWAY", "This payment must be completed in Razorpay");
  if (input.method === "UPI" && !input.upiId) throw new ApiError(400, "UPI_REQUIRED", "Enter your UPI ID");
  const method = input.method === "UPI" ? `UPI (${input.upiId})` : input.method === "CARD" ? `Card ending ${input.cardLast4 ?? "••••"}` : `Net banking (${input.bank ?? "bank"})`;
  return settleTopup(db, p, method, `demo_pay_${crypto.randomBytes(7).toString("hex")}`);
}

// ── withdraw ────────────────────────────────────────────────
export const withdrawSchema = z.discriminatedUnion("method", [
  z.object({ method: z.literal("UPI"), amount: z.number().positive().max(MAX_TOPUP), upiId: z.string().trim().regex(/^[\w.-]{2,64}@[a-zA-Z]{2,32}$/, "Enter a UPI ID like name@okhdfc") }),
  z.object({ method: z.literal("BANK"), amount: z.number().positive().max(MAX_TOPUP), account: z.string().regex(/^\d{9,18}$/, "Account number is 9–18 digits"), ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC looks like HDFC0001234") }),
]);

/** SIMULATED payout from the wallet to the investor's own bank / UPI, with a receipt carrying a demo UTR. */
export function withdraw(db: DB, walletId: string, input: z.infer<typeof withdrawSchema>) {
  const w = wallet(db, walletId);
  const amount = r2(input.amount);
  if (amount > w.tinr_balance) throw new ApiError(402, "INSUFFICIENT_BALANCE", `Your wallet has ₹${w.tinr_balance.toLocaleString("en-IN")}`);
  const limit = withdrawLimit(db, walletId);
  if (amount > limit.left) throw new ApiError(409, "WITHDRAW_LIMIT", `Daily withdrawal limit is ₹${limit.cap.toLocaleString("en-IN")}; you can withdraw ₹${limit.left.toLocaleString("en-IN")} more today`, limit);
  const destination = input.method === "UPI" ? `UPI ${input.upiId}` : `Bank a/c ••••${input.account.slice(-4)} (${input.ifsc})`;
  const utr = `NIVUTR${Date.now().toString().slice(-8)}${crypto.randomInt(100, 999)}`;
  const id = newId();
  let receipt!: ReturnType<typeof issueReceipt>;
  db.transaction(() => {
    db.prepare("UPDATE wallets SET tinr_balance = tinr_balance - ? WHERE id = ?").run(amount, w.id);
    db.prepare("INSERT INTO payments (id, wallet_id, direction, amount_inr, provider, method, provider_payment_id, destination, status, created_at, completed_at) VALUES (?,?, 'OUT', ?, 'DEMO', ?,?,?, 'PAID', ?, ?)")
      .run(id, w.id, amount, input.method, utr, destination, nowIso(), nowIso());
    receipt = issueReceipt(db, w.id, {
      kind: "WITHDRAWAL", status: "PAID OUT", mode: "SIMULATED payout — no real money",
      counterparty: { name: destination, role: "Paid out to (your account)" },
      lines: [{ label: "Withdrawal from your Nivara wallet", amount }, { label: "Payout fee", amount: 0 }],
      total: { label: `Sent to ${destination}`, amount },
      payment: { gateway: "Nivara demo payouts", method: input.method, orderId: null, paymentId: utr, destination },
      references: { paymentId: id },
    });
    appendAudit(db, { actor: w.label, action: "WALLET_WITHDRAWAL_SIMULATED", entityType: "wallet", entityId: w.id, details: { amount, destination, utr, receipt: receipt.number } });
  })();
  return { paidOut: amount, utr, destination, receiptId: receipt.id, receiptNumber: receipt.number };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
