import { DatabaseSync, type StatementSync } from "node:sqlite";
import { newId, sha256Hex, stableStringify, nowIso, did } from "./util";
import fs from "fs";
import path from "path";
import { seedDatabase } from "./seed";
import { runScan } from "./engine";
import { ensureDemoUsers } from "./auth";

// ── from sqlite.ts ───────────────────────────────────────────────
/**
 * Thin synchronous wrapper over Node's built-in `node:sqlite` (Node ≥ 22.13).
 * Exposes the small better-sqlite3-style surface this app uses (prepare/get/all/run, exec,
 * pragma, transaction) so there is NO native npm dependency to compile on install.
 */
type Param = null | number | bigint | string | Uint8Array;

function norm(args: unknown[]): Param[] {
  return args.map((a) => {
    if (a === undefined || a === null) return null;
    if (typeof a === "boolean") return a ? 1 : 0;
    if (typeof a === "number" || typeof a === "bigint" || typeof a === "string") return a;
    if (a instanceof Uint8Array) return a;
    return String(a);
  });
}

export interface Statement {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
}

export class Database {
  private db: DatabaseSync;
  private depth = 0;
  private cache = new Map<string, StatementSync>();

  constructor(file: string) {
    this.db = new DatabaseSync(file);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  pragma(p: string): void {
    this.db.exec(`PRAGMA ${p}`);
  }

  prepare(sql: string): Statement {
    let st = this.cache.get(sql);
    if (!st) {
      st = this.db.prepare(sql);
      this.cache.set(sql, st);
    }
    const s = st;
    return {
      // node:sqlite returns null-prototype rows; copy to plain objects (needed for React server → client props).
      get: (...p) => { const r = s.get(...norm(p)); return r ? { ...r } : r; },
      all: (...p) => s.all(...norm(p)).map((r) => ({ ...r })),
      run: (...p) => s.run(...norm(p)),
    };
  }

  /** Returns a function that runs `fn` atomically (nested calls use savepoints). */
  transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return (...args: A) => {
      const sp = `sp_${this.depth}`;
      this.db.exec(this.depth === 0 ? "BEGIN" : `SAVEPOINT ${sp}`);
      this.depth++;
      try {
        const r = fn(...args);
        this.depth--;
        this.db.exec(this.depth === 0 ? "COMMIT" : `RELEASE ${sp}`);
        return r;
      } catch (e) {
        this.depth--;
        this.db.exec(this.depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
        throw e;
      }
    };
  }

  close(): void {
    this.cache.clear();
    this.db.close();
  }
}

// ── from schema.ts ───────────────────────────────────────────────
export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS parties (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('ISSUER','CUSTODIAN','TRUSTEE','VALUER','AUDITOR','RATING_AGENCY','GUARANTOR','PLATFORM','TENANT','OWNER')),
  details_json TEXT NOT NULL DEFAULT '{}',
  is_synthetic INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('REAL_ESTATE','DIGITAL_GOLD','BOND')),
  name TEXT NOT NULL,
  issuer_id TEXT NOT NULL REFERENCES parties(id),
  platform_id TEXT REFERENCES parties(id),
  custodian_id TEXT REFERENCES parties(id),
  trustee_id TEXT REFERENCES parties(id),
  primary_ref_type TEXT NOT NULL,
  primary_ref_raw TEXT NOT NULL,
  primary_ref_norm TEXT NOT NULL,
  rights_summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  is_synthetic INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_ref ON assets(primary_ref_norm);

-- Type-specific fields only (core relationships live in columns / tables)
CREATE TABLE IF NOT EXISTS asset_details (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  details_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS token_series (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  issuer_id TEXT NOT NULL REFERENCES parties(id),
  platform_id TEXT NOT NULL REFERENCES parties(id),
  name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  standard TEXT NOT NULL DEFAULT 'ERC-1155',
  collateral_ref_type TEXT NOT NULL,
  collateral_ref_raw TEXT NOT NULL,
  collateral_ref_norm TEXT NOT NULL,
  total_supply REAL NOT NULL,
  unit_size REAL NOT NULL,
  unit TEXT NOT NULL,
  nav_per_unit_inr REAL NOT NULL,
  backing_scope TEXT,
  onchain_series_id INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','PAUSED','REDEEMED')),
  listed_on_marketplace INTEGER NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'SEED',
  is_synthetic INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_series_ref ON token_series(collateral_ref_norm);

CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
  token_series_id TEXT REFERENCES token_series(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_party_id TEXT REFERENCES parties(id),
  submitter TEXT NOT NULL,
  doc_number TEXT,
  doc_number_norm TEXT,
  file_name TEXT,
  mime_type TEXT,
  size_bytes INTEGER,
  sha256 TEXT,
  issued_at TEXT,
  observed_at TEXT,
  valid_from TEXT,
  valid_until TEXT,
  scope TEXT,
  status TEXT NOT NULL CHECK (status IN ('NOT_PROVIDED','ISSUER_SUBMITTED','HASH_CHECKED','SOURCE_CHECKED','INDEPENDENTLY_ATTESTED','STALE','DISPUTED','REJECTED')),
  facts_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT,
  is_synthetic INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_sha ON evidence(sha256);
CREATE INDEX IF NOT EXISTS idx_evidence_asset ON evidence(asset_id);

-- Content-addressed file store (SHA-256 -> bytes). Lets anyone re-hash and verify integrity.
CREATE TABLE IF NOT EXISTS evidence_files (
  sha256 TEXT PRIMARY KEY,
  content BLOB NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS evidence_history (
  id TEXT PRIMARY KEY,
  evidence_id TEXT NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL,
  reason TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS evidence_challenges (
  id TEXT PRIMARY KEY,
  evidence_id TEXT NOT NULL REFERENCES evidence(id) ON DELETE CASCADE,
  raised_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','UPHELD','DISMISSED')),
  resolution TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
  token_series_id TEXT REFERENCES token_series(id) ON DELETE CASCADE,
  claimant TEXT NOT NULL,
  legal_entity TEXT NOT NULL,
  claim_type TEXT NOT NULL CHECK (claim_type IN ('OWNERSHIP_FRACTION','SECURITY_INTEREST','LIEN','LEASE','ASSIGNMENT','RESERVE_ALLOCATION','COUPON_RIGHT')),
  priority INTEGER NOT NULL DEFAULT 1,
  ref_type TEXT NOT NULL,
  ref_raw TEXT NOT NULL,
  ref_norm TEXT NOT NULL,
  quantity REAL,
  unit TEXT,
  custodian_id TEXT REFERENCES parties(id),
  vault TEXT,
  effective_from TEXT NOT NULL,
  effective_to TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RELEASED')),
  origin TEXT NOT NULL DEFAULT 'SEED',
  is_synthetic INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_claims_ref ON claims(ref_norm);

CREATE TABLE IF NOT EXISTS relationships (
  id TEXT PRIMARY KEY,
  from_kind TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_kind TEXT NOT NULL,
  to_id TEXT NOT NULL,
  rel_type TEXT NOT NULL CHECK (rel_type IN ('BACKED_BY','HELD_BY','CUSTODIED_BY','ISSUED_BY','SECURED_BY','CLAIMS_RIGHT_TO','EVIDENCED_BY','DEPENDS_ON','HELD_IN','GUARANTEED_BY','TRUSTEE_FOR')),
  source TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS wallets (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  address TEXT NOT NULL UNIQUE,
  kyc_status TEXT NOT NULL DEFAULT 'NONE' CHECK (kyc_status IN ('NONE','VERIFIED','REJECTED','FROZEN')),
  kyc_tier TEXT CHECK (kyc_tier IN ('BASIC','FULL')),
  kyc_hash TEXT,
  kyc_expiry TEXT,
  pan_masked TEXT,
  risk_score INTEGER,
  tinr_balance REAL NOT NULL DEFAULT 0,
  is_synthetic INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS holdings (
  id TEXT PRIMARY KEY,
  wallet_id TEXT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  token_series_id TEXT NOT NULL REFERENCES token_series(id) ON DELETE CASCADE,
  units REAL NOT NULL,
  UNIQUE (wallet_id, token_series_id)
);

CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  wallet_id TEXT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  token_series_id TEXT NOT NULL REFERENCES token_series(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('BUY','SELL')),
  units REAL NOT NULL,
  price_inr REAL NOT NULL,
  total_inr REAL NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('SIMULATED','ONCHAIN')),
  tx_hash TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_book (
  id TEXT PRIMARY KEY,
  token_series_id TEXT NOT NULL REFERENCES token_series(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('BID','ASK')),
  price_inr REAL NOT NULL,
  units REAL NOT NULL,
  source TEXT NOT NULL DEFAULT 'SYNTHETIC'
);

CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  as_of TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  findings_count INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS risk_findings (
  id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  rule_id TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MEDIUM','LOW','INFO')),
  confidence REAL NOT NULL,
  match_kind TEXT NOT NULL CHECK (match_kind IN ('EXACT','POSSIBLE','CALCULATED','COVERAGE_GAP')),
  title TEXT NOT NULL,
  matched_fields_json TEXT NOT NULL,
  evidence_ids_json TEXT NOT NULL,
  affected_json TEXT NOT NULL,
  calculation_json TEXT,
  input_snapshot_json TEXT NOT NULL,
  explanation TEXT NOT NULL,
  limitations TEXT NOT NULL,
  next_action TEXT NOT NULL,
  reviewer_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (reviewer_status IN ('OPEN','ACKNOWLEDGED','CONFIRMED_ISSUE','FALSE_POSITIVE','RESOLVED')),
  reviewer_note TEXT,
  first_seen_scan_id TEXT NOT NULL,
  last_seen_scan_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scenario_runs (
  id TEXT PRIMARY KEY,
  scenario_type TEXT NOT NULL,
  params_json TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  result_hash TEXT NOT NULL,
  result_json TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS guardrail_actions (
  id TEXT PRIMARY KEY,
  finding_id TEXT REFERENCES risk_findings(id) ON DELETE SET NULL,
  token_series_id TEXT NOT NULL REFERENCES token_series(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('PAUSE_SERIES','UNPAUSE_SERIES')),
  reason TEXT NOT NULL,
  proposed_by TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PROPOSED','REJECTED','EXECUTED_SIMULATED','EXECUTED_ONCHAIN')),
  decided_by TEXT,
  decision_note TEXT,
  mode TEXT,
  tx_hash TEXT,
  chain_id INTEGER,
  contract_address TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

-- Accounts: one user = one wallet. Passwords are scrypt-hashed; session tokens are stored only as SHA-256.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  wallet_id TEXT NOT NULL UNIQUE REFERENCES wallets(id),
  created_at TEXT NOT NULL,
  email_verified_at TEXT
);
-- One live email-ownership code per user, stored only as a hash; replaced on resend, deleted once used.
CREATE TABLE IF NOT EXISTS email_codes (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Platform liquidity reserve (append-only). The platform sets aside 5% of every purchase from its own side;
-- the reserve funds instant buy-backs at market value − 2%, and that 2% spread stays in the reserve.
CREATE TABLE IF NOT EXISTS reserve_ledger (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('OPENING','PURCHASE_ALLOCATION','BUYBACK_PAYOUT')),
  amount_inr REAL NOT NULL,
  trade_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS reserve_no_update BEFORE UPDATE ON reserve_ledger BEGIN SELECT RAISE(ABORT, 'reserve_ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS reserve_no_delete BEFORE DELETE ON reserve_ledger BEGIN SELECT RAISE(ABORT, 'reserve_ledger is append-only'); END;

-- Money in and out of a wallet through a payment gateway (Razorpay test mode, or the built-in demo checkout).
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  wallet_id TEXT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('IN','OUT')),
  amount_inr REAL NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('RAZORPAY_TEST','DEMO')),
  method TEXT,
  provider_order_id TEXT,
  provider_payment_id TEXT,
  destination TEXT,
  status TEXT NOT NULL CHECK (status IN ('CREATED','PAID','FAILED')),
  created_at TEXT NOT NULL,
  completed_at TEXT
);

-- Receipts: proof that a trade or payment went through. Append-only; the SHA-256 covers every printed field and is
-- also written into the hash-chained audit log, so a receipt can't be edited without the mismatch showing.
CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('BUY','SELL','DEPOSIT','WITHDRAWAL')),
  wallet_id TEXT NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
  trade_id TEXT,
  payment_id TEXT,
  payload_json TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS receipt_no_update BEFORE UPDATE ON receipts BEGIN SELECT RAISE(ABORT, 'receipts are append-only'); END;
CREATE TRIGGER IF NOT EXISTS receipt_no_delete BEFORE DELETE ON receipts BEGIN SELECT RAISE(ABORT, 'receipts are append-only'); END;

-- Identity KYC: consent → Aadhaar (simulated eKYC OTP) → live face match + age check → profile.
-- Privacy: no full Aadhaar number, name, date of birth or image is stored — only a mask, salted hashes,
-- the derived age and the face-check scores.
CREATE TABLE IF NOT EXISTS kyc_sessions (
  id TEXT PRIMARY KEY,
  wallet_id TEXT NOT NULL REFERENCES wallets(id),
  consent_at TEXT NOT NULL,
  aadhaar_masked TEXT,
  aadhaar_hash TEXT,
  name_hash TEXT,
  age_on_aadhaar INTEGER,
  otp_hash TEXT,
  otp_expires_at TEXT,
  otp_attempts INTEGER NOT NULL DEFAULT 0,
  aadhaar_verified_at TEXT,
  face_similarity REAL,
  face_age_bucket TEXT,
  face_age_expected REAL,
  face_p_minor REAL,
  face_p_teen REAL,
  face_decision TEXT CHECK (face_decision IN ('PASS','REVIEW','FAIL')),
  face_reasons_json TEXT,
  face_checked_at TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  status TEXT NOT NULL DEFAULT 'STARTED' CHECK (status IN ('STARTED','AADHAAR_VERIFIED','FACE_PASSED','IN_REVIEW','REJECTED','COMPLETED')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_kyc_sessions_wallet ON kyc_sessions(wallet_id, created_at);


-- Append-only, hash-chained audit log (UPDATE/DELETE blocked by triggers)
CREATE TABLE IF NOT EXISTS audit_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS evhist_no_update BEFORE UPDATE ON evidence_history BEGIN SELECT RAISE(ABORT, 'evidence_history is append-only'); END;
`;

// ── from audit.ts ────────────────────────────────────────────────
export interface AuditInput {
  actor: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  at?: string;
}

/** Append a hash-chained audit event. Each hash covers the previous hash, so edits are detectable. */
export function appendAudit(db: DB, e: AuditInput): string {
  const last = db.prepare("SELECT hash FROM audit_events ORDER BY seq DESC LIMIT 1").get() as { hash: string } | undefined;
  const prev = last?.hash ?? "GENESIS";
  const id = newId();
  const at = e.at ?? new Date().toISOString();
  const details = stableStringify(e.details ?? {});
  const hash = sha256Hex([prev, id, at, e.actor, e.action, e.entityType, e.entityId ?? "", details].join("|"));
  db.prepare(
    "INSERT INTO audit_events (id, at, actor, action, entity_type, entity_id, details_json, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?)",
  ).run(id, at, e.actor, e.action, e.entityType, e.entityId ?? null, details, prev, hash);
  return id;
}

export interface AuditRow {
  seq: number;
  id: string;
  at: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details_json: string;
  prev_hash: string;
  hash: string;
}

/** Recompute the chain; returns the first broken sequence number or null when intact. */
export function verifyAuditChain(db: DB): { intact: boolean; checked: number; brokenAtSeq: number | null } {
  const rows = db.prepare("SELECT * FROM audit_events ORDER BY seq ASC").all() as AuditRow[];
  let prev = "GENESIS";
  for (const r of rows) {
    const expected = sha256Hex([prev, r.id, r.at, r.actor, r.action, r.entity_type, r.entity_id ?? "", r.details_json].join("|"));
    if (r.prev_hash !== prev || r.hash !== expected) return { intact: false, checked: rows.length, brokenAtSeq: r.seq };
    prev = r.hash;
  }
  return { intact: true, checked: rows.length, brokenAtSeq: null };
}

// ── from reserve.ts ──────────────────────────────────────────────
/**
 * Platform liquidity reserve.
 *   • Buy: the investor gets the full value in tokens. The platform sets aside 5% of the purchase from its own
 *     proceeds into the reserve; the other 95% settles at the market rate.
 *   • Sell: the platform buys the units back instantly from the reserve at market value (NAV) − 2%.
 *     The 2% spread stays in the reserve, which keeps it topped up.
 * The ledger is append-only, so the balance is always the sum of its entries.
 */
export const RESERVE_RATE = 0.05;
export const SELL_DISCOUNT = 0.02;
const r2 = (x: number) => Math.round(x * 100) / 100;

export function reserveBalance(db: DB): number {
  return r2((db.prepare("SELECT COALESCE(SUM(amount_inr), 0) b FROM reserve_ledger").get() as { b: number }).b);
}

/** Opening balance = 5% of what investors already hold, as if those purchases had gone through this rule. */
export function ensureOpeningReserve(db: DB) {
  if (db.prepare("SELECT 1 FROM reserve_ledger LIMIT 1").get()) return;
  const held = (db.prepare("SELECT COALESCE(SUM(h.units * s.nav_per_unit_inr), 0) v FROM holdings h JOIN token_series s ON s.id = h.token_series_id").get() as { v: number }).v;
  db.prepare("INSERT INTO reserve_ledger (id, kind, amount_inr, note, created_at) VALUES (?, 'OPENING', ?, ?, ?)").run(newId(), r2(held * RESERVE_RATE), "5% of existing holdings at NAV", nowIso());
}

export function purchaseSplit(cost: number) {
  const reserve = r2(cost * RESERVE_RATE);
  return { reserve, market: r2(cost - reserve) };
}

export function recordPurchaseAllocation(db: DB, tradeId: string, cost: number) {
  const { reserve } = purchaseSplit(cost);
  db.prepare("INSERT INTO reserve_ledger (id, kind, amount_inr, trade_id, note, created_at) VALUES (?, 'PURCHASE_ALLOCATION', ?, ?, ?, ?)").run(newId(), reserve, tradeId, "Platform sets aside 5% of the purchase", nowIso());
  return reserve;
}

/**
 * Sell-back limits, so a run of sales can never drain the reserve:
 *   • each investor can be bought back at most 10% of the reserve's current balance per 24 h, never more than ₹50,000 —
 *     the limit shrinks on its own as the reserve runs low;
 *   • buy-backs stop before the reserve would fall below RESERVE_FLOOR.
 */
export const SELLBACK_RESERVE_SHARE = 0.1, SELLBACK_DAILY_MAX = 50_000, RESERVE_FLOOR = 10_000;

export function sellbackLimit(db: DB, walletId: string) {
  const balance = reserveBalance(db);
  const cap = r2(Math.min(SELLBACK_DAILY_MAX, balance * SELLBACK_RESERVE_SHARE));
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const used = r2((db.prepare("SELECT COALESCE(SUM(total_inr), 0) t FROM trades WHERE wallet_id = ? AND side = 'SELL' AND created_at >= ?").get(walletId, since) as { t: number }).t);
  return { cap, used, left: r2(Math.max(0, Math.min(cap - used, balance - RESERVE_FLOOR))), reserveBalance: balance, floor: RESERVE_FLOOR };
}

export function buybackQuote(db: DB, walletId: string, nav: number, units: number) {
  const marketValue = r2(units * nav);
  const payout = r2(marketValue * (1 - SELL_DISCOUNT));
  const pricePerUnit = r2(nav * (1 - SELL_DISCOUNT));
  const limit = sellbackLimit(db, walletId);
  return { marketValue, payout, spread: r2(marketValue - payout), pricePerUnit, reserveBalance: limit.reserveBalance, limit, covered: payout <= limit.left, maxUnits: Math.floor(limit.left / pricePerUnit) };
}

/** Bank / UPI withdrawals from the wallet: at most ₹1,00,000 per investor per 24 h. */
export const WITHDRAW_DAILY_MAX = 100_000;

export function withdrawLimit(db: DB, walletId: string) {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const used = r2((db.prepare("SELECT COALESCE(SUM(amount_inr), 0) t FROM payments WHERE wallet_id = ? AND direction = 'OUT' AND status = 'PAID' AND created_at >= ?").get(walletId, since) as { t: number }).t);
  return { cap: WITHDRAW_DAILY_MAX, used, left: r2(Math.max(0, WITHDRAW_DAILY_MAX - used)) };
}

export function recordBuyback(db: DB, tradeId: string, payout: number) {
  db.prepare("INSERT INTO reserve_ledger (id, kind, amount_inr, trade_id, note, created_at) VALUES (?, 'BUYBACK_PAYOUT', ?, ?, ?, ?)").run(newId(), -payout, tradeId, "Instant buy-back at market value − 2%", nowIso());
}

// ── from db.ts ───────────────────────────────────────────────────
/** Seeded investors who get demo logins (<name>@demo.in / Demo@1234). */
const DEMO_INVESTORS = [{ key: "w_asha", name: "Asha" }, { key: "w_ravi", name: "Ravi" }, { key: "w_meera", name: "Meera" }];

export type DB = Database;

export const DATA_DIR = process.env.NIVARA_DATA_DIR || path.join(process.cwd(), "data");
export const DB_PATH = path.join(DATA_DIR, process.env.NIVARA_DB_FILE || "nivara.db");
export const EVIDENCE_DIR = path.join(DATA_DIR, "evidence-files");

const g = globalThis as unknown as { __nivaraDb?: DB };

function open(file: string): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_SQL);
  migrate(db);
  return db;
}

/** Columns added after the first release; CREATE TABLE IF NOT EXISTS doesn't touch existing tables. */
function migrate(db: DB) {
  const cols = (db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("email_verified_at")) db.exec("ALTER TABLE users ADD COLUMN email_verified_at TEXT");
}

/** Shared connection. Seeds automatically on first run so the app always boots with demo data. */
export function getDb(): DB {
  if (g.__nivaraDb) return g.__nivaraDb;
  const db = open(DB_PATH);
  g.__nivaraDb = db;
  const seeded = db.prepare("SELECT value FROM meta WHERE key = 'seeded_at'").get() as { value: string } | undefined;
  if (!seeded) {
    seedDatabase(db);
    runScan(db, { actor: "system (initial scan after seed)" });
  }
  ensurePlatformState(db);
  return db;
}

/** Idempotent additions for databases created before accounts and the liquidity reserve existed. */
function ensurePlatformState(db: DB) {
  ensureDemoUsers(db, DEMO_INVESTORS.map((w) => ({ key: w.key.replace(/^w_/, ""), walletId: did(w.key), name: w.name })));
  ensureOpeningReserve(db);
}

/** For tests: fresh in-memory database with schema + seed. */
export function createTestDb(): DB {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_SQL);
  seedDatabase(db);
  ensureOpeningReserve(db);
  return db;
}

/**
 * Demo reset: the current database (including its append-only audit log) is ARCHIVED, not
 * edited, and a fresh seeded database replaces it.
 */
export function resetDatabase(): { archivedTo: string | null } {
  if (g.__nivaraDb) {
    g.__nivaraDb.close();
    g.__nivaraDb = undefined;
  }
  let archivedTo: string | null = null;
  if (fs.existsSync(DB_PATH)) {
    const archiveDir = path.join(DATA_DIR, "archive");
    fs.mkdirSync(archiveDir, { recursive: true });
    archivedTo = path.join(archiveDir, `nivara-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
    fs.renameSync(DB_PATH, archivedTo);
    for (const ext of ["-wal", "-shm"]) if (fs.existsSync(DB_PATH + ext)) fs.rmSync(DB_PATH + ext);
  }
  getDb();
  return { archivedTo };
}

export const schemaVersion = SCHEMA_VERSION;

export { parseJson, nowIso } from "./util";
