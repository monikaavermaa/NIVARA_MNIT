import { createHash, randomUUID } from "crypto";

// ── util ────────────────────────────────────────────────────
export function parseJson<T>(s: string | null | undefined, fallback: T): T {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
}

export const nowIso = () => new Date().toISOString();

// ── ids ─────────────────────────────────────────────────────
/** Deterministic UUID (v5-style, SHA-1 based) so demo links survive a reset. */
export function did(key: string): string {
  const h = createHash("sha1").update("nivara-demo:" + key).digest("hex");
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function newId(): string {
  return randomUUID();
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/** Stable hash of any JSON-serialisable value (keys sorted) — used for reproducibility checks. */
export function stableHash(value: unknown): string {
  return sha256Hex(stableStringify(value));
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableStringify).join(",") + "]";
  const obj = value as Record<string, unknown>;
  return "{" + Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",") + "}";
}

// ── normalise ───────────────────────────────────────────────
export type RefType = "PARCEL" | "GOLD_LOT" | "BOND" | "BOND_COLLATERAL" | "RECEIVABLES_POOL" | "CERT";

/**
 * Normalise a stable reference (parcel id, gold lot/bar id, ISIN, collateral id).
 * Upper-case, strip everything except A–Z and 0–9, prefix with the reference type.
 * "BBC-LOT-5520" and "bbc lot 5520" both become "GOLD_LOT:BBCLOT5520".
 * MUST stay in sync with contracts/scripts/deploy.js.
 */
export function normaliseRef(type: RefType | string, raw: string): string {
  return `${type}:${raw.toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
}

export function normaliseDocNumber(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

const STOP = new Set(["NO", "NUMBER", "THE", "OF", "AND", "ROAD", "RD", "MARG", "STREET", "ST", "NEAR", "OPP", "DEMO"]);
const ABBREV: Record<string, string> = { MKT: "MARKET", APT: "APARTMENT", BLDG: "BUILDING", NGR: "NAGAR" };

/** Tokenise an address for fuzzy comparison. */
export function addressTokens(address: string): Set<string> {
  const tokens = address
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => ABBREV[t] ?? t)
    .map((t) => t.replace(/^0+(\d)/, "$1"))
    .filter((t) => !STOP.has(t));
  return new Set(tokens);
}

/** Jaccard similarity of two token sets, 0..1 (deterministic). */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Great-circle distance in metres. */
export function haversineMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.floor((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

export function rangesOverlap(aFrom: string, aTo: string | null, bFrom: string, bTo: string | null): boolean {
  const aEnd = aTo ? Date.parse(aTo) : Number.POSITIVE_INFINITY;
  const bEnd = bTo ? Date.parse(bTo) : Number.POSITIVE_INFINITY;
  return Date.parse(aFrom) <= bEnd && Date.parse(bFrom) <= aEnd;
}
