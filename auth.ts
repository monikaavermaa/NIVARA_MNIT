import crypto from "node:crypto";
import { z } from "zod";
import type { DB } from "./db";
import { appendAudit, getDb } from "./db";
import { ApiError, clean } from "./http";
import { newId, sha256Hex, nowIso } from "./util";
import { cookies } from "next/headers";

// ── from auth.ts ─────────────────────────────────────────────────
// ── auth ────────────────────────────────────────────────────
/* eslint-disable @typescript-eslint/no-explicit-any */
/** Accounts: email + password sign-up/sign-in with server-side sessions in an httpOnly cookie. */
export const SESSION_COOKIE = "nivara_session";
const SESSION_TTL_MS = 7 * 86_400_000;

export interface User { id: string; email: string; name: string; walletId: string; kycStatus: string }

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}
function checkPassword(password: string, stored: string): boolean {
  const [, saltHex, hashHex] = stored.split("$");
  const hash = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 32, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(hash, Buffer.from(hashHex, "hex"));
}

/** Plain addresses only (no quoted local parts, comments or IP literals), checked on sign-up AND sign-in. */
const FORMAT = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const email = z.string().trim().toLowerCase().max(254).refine((e) => FORMAT.test(e) && !e.includes(".."), "Enter a valid email address, e.g. name@gmail.com");
const password = z.string().min(8, "Use at least 8 characters").max(128).regex(/[A-Za-z]/, "Include a letter").regex(/\d/, "Include a number");
export const signupSchema = z.object({ name: z.string().trim().min(2, "Enter your name").max(60), email, password });
export const signinSchema = z.object({ email, password: z.string().min(1, "Enter your password").max(128) });
export const verifyEmailSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from the email") });

function createSession(db: DB, userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_TTL_MS);
  db.prepare("INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)").run(sha256Hex(token), userId, expires.toISOString(), nowIso());
  return { token, expires };
}

/**
 * Creates the user and their (custodial, demo) wallet — but no session: the email must be verified first
 * (see issueEmailCode / verifyEmailCode). An address that was registered but never verified can be signed up
 * again, so nobody can squat an email they don't own; the earlier unverified password is replaced.
 */
export function signUp(db: DB, input: z.infer<typeof signupSchema>) {
  const existing = db.prepare("SELECT id, email_verified_at FROM users WHERE email = ?").get(input.email) as any;
  if (existing?.email_verified_at) throw new ApiError(409, "EMAIL_TAKEN", "An account with this email already exists — sign in instead");
  const name = clean(input.name, 60);
  if (existing) {
    db.prepare("UPDATE users SET name = ?, password_hash = ? WHERE id = ?").run(name, hashPassword(input.password), existing.id);
    return { userId: existing.id as string };
  }
  const userId = newId(), walletId = newId();
  db.transaction(() => {
    db.prepare("INSERT INTO wallets (id,label,address,kyc_status,tinr_balance,is_synthetic,created_at) VALUES (?,?,?,'NONE',10000,1,?)").run(walletId, name, "0x" + sha256Hex("demo-wallet:" + walletId).slice(0, 40), nowIso());
    db.prepare("INSERT INTO users (id, email, name, password_hash, wallet_id, created_at) VALUES (?,?,?,?,?,?)").run(userId, input.email, name, hashPassword(input.password), walletId, nowIso());
    appendAudit(db, { actor: name, action: "USER_SIGNED_UP", entityType: "wallet", entityId: walletId, details: { user: userId, starting_tinr: 10000, note: "Account created; email verification, then KYC, before investing" } });
  })();
  return { userId };
}

/** Checks the password. A verified account gets a session; an unverified one must confirm its email first. */
export function signIn(db: DB, input: z.infer<typeof signinSchema>): { userId: string; token?: string; expires?: Date } {
  const u = db.prepare("SELECT id, password_hash, email_verified_at FROM users WHERE email = ?").get(input.email) as any;
  // Same error and similar work either way, so the form doesn't reveal which emails exist.
  const ok = u ? checkPassword(input.password, u.password_hash) : (checkPassword(input.password, hashPassword("x")), false);
  if (!ok) throw new ApiError(401, "BAD_CREDENTIALS", "Email or password is incorrect");
  return u.email_verified_at ? { userId: u.id, ...createSession(db, u.id) } : { userId: u.id };
}

// ── email ownership ─────────────────────────────────────────
/**
 * Proof that the person signing up controls the inbox: a 6-digit code is emailed and must be entered within
 * 10 minutes, at most 5 tries. The code is bound to a random "pending" token kept in an httpOnly cookie on the
 * browser that asked for it, so knowing someone's email (or racing their sign-up) isn't enough to use their code.
 * Both the code and the token are stored only as SHA-256 hashes.
 */
export const PENDING_COOKIE = "nivara_verify";
const CODE_TTL_MS = 10 * 60_000, CODE_MAX_ATTEMPTS = 5, RESEND_COOLDOWN_MS = 30_000;
const codeHash = (userId: string, code: string, pending: string) => sha256Hex(`email-code:${userId}:${code}:${pending}`);

/** Emails a fresh code (replacing any earlier one). Returns the pending token for the cookie. */
export async function issueEmailCode(db: DB, userId: string, send: Mailer = sendVerificationEmail) {
  const u = db.prepare("SELECT email, name FROM users WHERE id = ?").get(userId) as { email: string; name: string };
  const prev = db.prepare("SELECT sent_at FROM email_codes WHERE user_id = ?").get(userId) as { sent_at: string } | undefined;
  const wait = prev ? RESEND_COOLDOWN_MS - (Date.now() - Date.parse(prev.sent_at)) : 0;
  if (wait > 0) throw new ApiError(429, "CODE_COOLDOWN", `Please wait ${Math.ceil(wait / 1000)}s before asking for another code`);
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  const pending = crypto.randomBytes(32).toString("base64url");
  const delivery = await send(u.email, u.name, code);
  db.prepare("INSERT OR REPLACE INTO email_codes (user_id, code_hash, expires_at, attempts, sent_at) VALUES (?,?,?,0,?)")
    .run(userId, codeHash(userId, code, pending), new Date(Date.now() + CODE_TTL_MS).toISOString(), nowIso());
  return { pending, email: u.email, delivery, expires: new Date(Date.now() + CODE_TTL_MS) };
}

/** The user waiting on a code, from the pending cookie value `<userId>.<token>`. */
export function pendingUser(db: DB, cookie: string | undefined) {
  const [userId, pending] = (cookie ?? "").split(".");
  const row = userId && pending ? (db.prepare("SELECT u.email FROM email_codes c JOIN users u ON u.id = c.user_id WHERE c.user_id = ?").get(userId) as { email: string } | undefined) : undefined;
  if (!row) throw new ApiError(400, "VERIFY_EXPIRED", "That verification has expired — sign in again to get a new code");
  return { userId, pending, email: row.email };
}

/** Checks the code; on success marks the email verified and opens a session. */
export function verifyEmailCode(db: DB, cookie: string | undefined, code: string) {
  const { userId, pending } = pendingUser(db, cookie);
  const row = db.prepare("SELECT code_hash, expires_at, attempts FROM email_codes WHERE user_id = ?").get(userId) as any;
  if (Date.parse(row.expires_at) < Date.now()) {
    db.prepare("DELETE FROM email_codes WHERE user_id = ?").run(userId);
    throw new ApiError(400, "CODE_EXPIRED", "This code has expired — ask for a new one");
  }
  const match = crypto.timingSafeEqual(Buffer.from(codeHash(userId, code, pending)), Buffer.from(row.code_hash));
  if (!match) {
    const left = CODE_MAX_ATTEMPTS - row.attempts - 1;
    if (left <= 0) db.prepare("DELETE FROM email_codes WHERE user_id = ?").run(userId);
    else db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE user_id = ?").run(userId);
    throw new ApiError(400, "CODE_WRONG", left > 0 ? `That code isn't right — ${left} ${left === 1 ? "try" : "tries"} left` : "Too many wrong codes — ask for a new one");
  }
  db.transaction(() => {
    db.prepare("DELETE FROM email_codes WHERE user_id = ?").run(userId);
    db.prepare("UPDATE users SET email_verified_at = ? WHERE id = ?").run(nowIso(), userId);
    const u = db.prepare("SELECT name, wallet_id FROM users WHERE id = ?").get(userId) as any;
    appendAudit(db, { actor: u.name, action: "EMAIL_VERIFIED", entityType: "wallet", entityId: u.wallet_id, details: { user: userId, method: "6-digit code sent to the address" } });
  })();
  return { userId, ...createSession(db, userId) };
}

export function pendingCookie(userId: string, pending: string, expires: Date, req: Request) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${PENDING_COOKIE}=${userId}.${pending}; Path=/api/auth; HttpOnly; SameSite=Strict; Expires=${expires.toUTCString()}${secure}`;
}
export const clearPendingCookie = `${PENDING_COOKIE}=; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=0`;
export function pendingFromRequest(req: Request): string | undefined {
  return (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${PENDING_COOKIE}=([^;]+)`))?.[1];
}

/** How the code reached the user: a real email provider, or (no provider configured) the server terminal. */
export type Delivery = "email" | "server-log";
export type Mailer = (to: string, name: string, code: string) => Promise<Delivery>;

/**
 * Sends the code through an email HTTP API — Brevo (BREVO_API_KEY) or Resend (RESEND_API_KEY), from MAIL_FROM.
 * With neither configured (local demo) the code is printed in the server terminal, never sent to the browser.
 */
export async function sendVerificationEmail(to: string, name: string, code: string): Promise<Delivery> {
  const from = process.env.MAIL_FROM;
  const subject = `${code} is your Nivara verification code`;
  const text = `Hi ${name},\n\nYour Nivara verification code is ${code}. It expires in 10 minutes.\n\nIf you didn't try to sign up or sign in, ignore this email.`;
  const html = `<p>Hi ${name.replace(/[<>&"]/g, "")},</p><p>Your Nivara verification code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>It expires in 10 minutes. If you didn't try to sign up or sign in, ignore this email.</p>`;
  let res: Response | undefined;
  if (process.env.BREVO_API_KEY || process.env.RESEND_API_KEY) {
    if (!from) throw new ApiError(500, "EMAIL_NOT_CONFIGURED", "MAIL_FROM is not set on the server");
    try {
      res = process.env.BREVO_API_KEY
        ? await fetch("https://api.brevo.com/v3/smtp/email", {
            method: "POST", signal: AbortSignal.timeout(10_000),
            headers: { "api-key": process.env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
            body: JSON.stringify({ sender: { name: "Nivara", email: from }, to: [{ email: to, name }], subject, textContent: text, htmlContent: html }),
          })
        : await fetch("https://api.resend.com/emails", {
            method: "POST", signal: AbortSignal.timeout(10_000),
            headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
            body: JSON.stringify({ from: `Nivara <${from}>`, to: [to], subject, text, html }),
          });
    } catch (e) {
      console.error("[email] provider unreachable:", (e as Error).message);
    }
    if (!res?.ok) {
      if (res) console.error(`[email] provider rejected the message (HTTP ${res.status}):`, (await res.text()).slice(0, 300));
      throw new ApiError(502, "EMAIL_SEND_FAILED", "We couldn't send the verification email — try again in a minute");
    }
    return "email";
  }
  console.log(`\n[email] No email provider configured (BREVO_API_KEY / RESEND_API_KEY). Verification code for ${to}: ${code}\n`);
  return "server-log";
}

export function signOut(db: DB, token: string | undefined) {
  if (token) db.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").run(sha256Hex(token));
}

export function userForToken(db: DB, token: string | undefined): User | null {
  if (!token) return null;
  // A session only counts for a verified email (covers sessions created before verification existed).
  const r = db.prepare(`SELECT u.id, u.email, u.name, u.wallet_id, w.kyc_status, s.expires_at FROM auth_sessions s JOIN users u ON u.id = s.user_id JOIN wallets w ON w.id = u.wallet_id WHERE s.token_hash = ? AND u.email_verified_at IS NOT NULL`).get(sha256Hex(token)) as any;
  if (!r || Date.parse(r.expires_at) < Date.now()) return null;
  return { id: r.id, email: r.email, name: r.name, walletId: r.wallet_id, kycStatus: r.kyc_status };
}

export function tokenFromRequest(req: Request): string | undefined {
  const m = (req.headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`));
  return m?.[1];
}

/** For API routes: the signed-in user, or a 401. */
export function requireUser(db: DB, req: Request): User {
  const u = userForToken(db, tokenFromRequest(req));
  if (!u) throw new ApiError(401, "SIGN_IN_REQUIRED", "Please sign in");
  return u;
}

export function sessionCookie(token: string, expires: Date, req: Request) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}${secure}`;
}
export const clearCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/** Demo logins for the seeded investors (password Demo@1234), so the judge demo still works. Idempotent. */
export const DEMO_PASSWORD = "Demo@1234";
export function ensureDemoUsers(db: DB, wallets: { key: string; walletId: string; name: string }[]) {
  const ins = db.prepare("INSERT OR IGNORE INTO users (id, email, name, password_hash, wallet_id, created_at) VALUES (?,?,?,?,?,?)");
  for (const w of wallets) {
    if (!db.prepare("SELECT 1 FROM wallets WHERE id = ?").get(w.walletId) || db.prepare("SELECT 1 FROM users WHERE wallet_id = ?").get(w.walletId)) continue;
    ins.run(newId(), `${w.key}@demo.in`, w.name, hashPassword(DEMO_PASSWORD), w.walletId, nowIso());
  }
  // Demo inboxes don't exist, so the seeded investors count as verified.
  db.prepare("UPDATE users SET email_verified_at = created_at WHERE email LIKE '%@demo.in' AND email_verified_at IS NULL").run();
}

// ── session ─────────────────────────────────────────────────
/** The signed-in user for server components (middleware guarantees one on protected pages). */
export async function currentUser(): Promise<User | null> {
  return userForToken(getDb(), (await cookies()).get(SESSION_COOKIE)?.value);
}

// ── from emailCheck.ts ───────────────────────────────────────────
/**
 * Sign-up email validation beyond format:
 *   1. Format + local-part sanity checks.
 *   2. Typo correction for common mis-spellings (gmail.co → gmail.com, etc.).
 *   3. Disposable-inbox block: a built-in list, then the live Kickbox Open API
 *      (https://open.kickbox.com/v1/disposable/<domain>, no key) for the thousands of throwaway domains not listed.
 *   4. MX check via Google Public DNS-over-HTTPS (https://dns.google/resolve) — uses Google's DNS
 *      infrastructure rather than the Node.js system resolver, so it works even when the OS resolver
 *      is restricted.  Falls back silently if the network is unreachable (offline demo, sandbox).
 *
 * This proves the domain can receive mail, not that the individual mailbox exists — that part is proven by
 * the 6-digit code emailed to the address (issueEmailCode / verifyEmailCode above).
 * Google API used: Google Public DNS-over-HTTPS JSON API (https://developers.google.com/speed/public-dns/docs/doh/json)
 * No API key is required for either API.
 */

const DISPOSABLE = new Set([
  "mailinator.com", "10minutemail.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com",
  "tempmail.com", "temp-mail.org", "tempmailo.com", "yopmail.com", "trashmail.com", "getnada.com",
  "dispostable.com", "throwawaymail.com", "maildrop.cc", "fakeinbox.com", "mintemail.com", "mohmal.com",
  "emailondeck.com", "burnermail.io", "mailnesia.com", "spamgourmet.com", "tempinbox.com", "moakt.com",
  "mailnull.com", "spamhereplease.com", "zetmail.com", "crazymailing.com", "meltmail.com",
]);

const TYPOS: Record<string, string> = {
  "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gamil.com": "gmail.com", "gmali.com": "gmail.com",
  "gmail.co": "gmail.com", "gmail.con": "gmail.com", "gmail.in": "gmail.com", "gnail.com": "gmail.com",
  "gmail.net": "gmail.com", "gmail.org": "gmail.com",
  "yahooo.com": "yahoo.com", "yaho.com": "yahoo.com", "yahoo.con": "yahoo.com", "yahoo.co": "yahoo.com",
  "hotmial.com": "hotmail.com", "hotmail.con": "hotmail.com", "hotmail.co": "hotmail.com",
  "outlok.com": "outlook.com", "outlook.con": "outlook.com", "outllok.com": "outlook.com",
  "rediffmail.con": "rediffmail.com", "iclod.com": "icloud.com", "icoud.com": "icloud.com",
};

/** Google Public DNS-over-HTTPS endpoint. No key needed. */
const GOOGLE_DNS_URL = "https://dns.google/resolve";

interface GoogleDnsAnswer { name: string; type: number; TTL: number; data: string }
interface GoogleDnsResponse { Status: number; TC: boolean; Answer?: GoogleDnsAnswer[]; Authority?: GoogleDnsAnswer[] }

/**
 * Pluggable resolver type — accepts either the Google DNS format (string[]) or the old
 * node:dns format ({ exchange, priority }[]) for backward compatibility with tests.
 * In production the Google DNS-over-HTTPS resolver is always used.
 */
export type MxResolver = (domain: string) => Promise<{ exchange: string; priority?: number }[] | string[]>;

/**
 * Looks up MX records for `domain` using the Google Public DNS-over-HTTPS JSON API.
 * Returns the exchange hostnames; empty array if the domain has no MX records.
 * Reference: https://developers.google.com/speed/public-dns/docs/doh/json
 */
async function googleMxLookup(domain: string): Promise<string[]> {
  const url = `${GOOGLE_DNS_URL}?name=${encodeURIComponent(domain)}&type=MX`;
  const res = await fetch(url, {
    headers: { Accept: "application/dns-json" },
    cache: "no-store",
  });
  if (!res.ok) {
    throw Object.assign(new Error(`Google DNS HTTP ${res.status}`), { code: "GDNS_HTTP" });
  }
  const json = (await res.json()) as GoogleDnsResponse;
  // Status codes: 0 = NOERROR, 3 = NXDOMAIN (domain doesn't exist), others = errors
  if (json.Status === 3) {
    throw Object.assign(new Error("NXDOMAIN"), { code: "NXDOMAIN" });
  }
  if (json.Status !== 0) {
    throw Object.assign(new Error(`DNS error status ${json.Status}`), { code: "ENODATA" });
  }
  // MX records are DNS type 15. Each Answer.data is like "10 smtp.google.com."
  return (json.Answer ?? [])
    .filter((a) => a.type === 15)
    .map((a) => {
      // data format: "<priority> <exchange>" — we only need the exchange hostname
      const parts = a.data.trim().split(/\s+/);
      return (parts[1] ?? "").replace(/\.$/, "").toLowerCase();
    })
    .filter(Boolean);
}

/** System resolver (node:dns), in the same shape as googleMxLookup. NXDOMAIN-style errors keep their codes. */
async function systemMxLookup(domain: string): Promise<string[]> {
  const dns = await import("node:dns");
  return (await dns.promises.resolveMx(domain)).map((r) => r.exchange.replace(/\.$/, "").toLowerCase());
}

const UNREACHABLE = (code: string) => !["NXDOMAIN", "ENODATA", "ENOTFOUND"].includes(code);

/**
 * Google DNS-over-HTTPS first; if it can't be reached (some networks block dns.google), the system resolver.
 * Only when BOTH are unreachable does the check fail open.
 */
async function defaultMxLookup(domain: string): Promise<string[]> {
  try {
    return await withTimeout(googleMxLookup(domain), 3000);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "";
    if (!UNREACHABLE(code)) throw err;
    console.warn(`[emailCheck] Google DNS unavailable for ${domain} (${code || (err as Error).message}); using the system resolver`);
    return systemMxLookup(domain);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(Object.assign(new Error("timeout"), { code: "ETIMEOUT" })), ms))]);
}

/** Live disposable-domain lookup (Kickbox Open API). Unreachable → false; the built-in list still applies. */
async function kickboxDisposable(domain: string): Promise<boolean> {
  try {
    const res = await fetch(`https://open.kickbox.com/v1/disposable/${encodeURIComponent(domain)}`, { cache: "no-store", signal: AbortSignal.timeout(3000) });
    return res.ok ? ((await res.json()) as { disposable?: boolean }).disposable === true : false;
  } catch (err) {
    console.warn(`[emailCheck] Kickbox disposable check skipped for ${domain}: ${(err as Error).message}`);
    return false;
  }
}

/** Throws an ApiError explaining why the address can't be used for a new account. */
export async function assertDeliverableEmail(
  email: string,
  /** Override the MX resolver — used in tests to avoid real network calls. Defaults to Google DNS-over-HTTPS. */
  resolverOverride?: MxResolver,
  timeoutMs = 6000,
  /** Override the live disposable lookup; when the resolver is overridden (tests) it defaults to "not disposable". */
  isDisposable: (domain: string) => Promise<boolean> = resolverOverride ? async () => false : kickboxDisposable,
): Promise<void> {
  const e = email.trim().toLowerCase();

  // 1. RFC 5321 / 5322 format check
  if (!FORMAT.test(e) || e.includes("..")) {
    throw new ApiError(400, "EMAIL_INVALID", "Enter a valid email address, e.g. name@gmail.com");
  }

  const atIdx = e.indexOf("@");
  const localPart = e.slice(0, atIdx);
  const domain = e.slice(atIdx + 1);

  // 2. Common typo → helpful suggestion
  if (TYPOS[domain]) {
    throw new ApiError(400, "EMAIL_TYPO", `Did you mean ${localPart}@${TYPOS[domain]}?`);
  }

  // 3. Disposable inbox block (built-in list, then the live API)
  if (DISPOSABLE.has(domain) || (await isDisposable(domain))) {
    throw new ApiError(
      400,
      "EMAIL_DISPOSABLE",
      "Temporary or throwaway email addresses can't be used — please use your real email",
    );
  }

  // 4. MX validation — use override (for tests) or Google DNS-over-HTTPS (production)
  const resolve = resolverOverride
    ? async (d: string): Promise<string[]> => {
        const raw = await resolverOverride(d);
        // Normalise: both string[] and {exchange,priority}[] are accepted
        return (raw as Array<string | { exchange: string }>).map((r) =>
          typeof r === "string" ? r : r.exchange ?? "",
        );
      }
    : defaultMxLookup;

  let exchanges: string[];
  try {
    exchanges = await Promise.race([
      resolve(domain),
      new Promise<never>((_, rej) =>
        setTimeout(
          () => rej(Object.assign(new Error("Google DNS timeout"), { code: "ETIMEOUT" })),
          timeoutMs,
        ),
      ),
    ]);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "";
    if (code === "NXDOMAIN" || code === "ENODATA" || code === "ENOTFOUND") {
      throw new ApiError(
        400,
        "EMAIL_DOMAIN_NO_MAIL",
        `"${domain}" doesn't appear to accept email — double-check the address`,
      );
    }
    // Network unreachable (offline / sandbox / firewall): allow through — format + lists already applied.
    console.warn(`[emailCheck] Google DNS MX lookup skipped for ${domain}: ${code || (err as Error).message}`);
    return;
  }

  // RFC 7505 null-MX: a single record with exchange "." means the domain explicitly rejects all mail.
  if (exchanges.length === 0 || exchanges.every((ex) => ex === "" || ex === ".")) {
    throw new ApiError(
      400,
      "EMAIL_DOMAIN_NO_MAIL",
      `"${domain}" doesn't accept email — check the address`,
    );
  }
}
