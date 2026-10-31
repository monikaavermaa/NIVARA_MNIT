import type { DB } from "./db";
import { parseJson, addressTokens, daysBetween, haversineMetres, jaccard, normaliseRef, rangesOverlap, stableHash, nowIso, newId } from "./util";
import { appendAudit } from "./db";

// ── from snapshot.ts ──────────────────────────────────────
export type AssetType = "REAL_ESTATE" | "DIGITAL_GOLD" | "BOND";

export interface PartyRec { id: string; name: string; kind: string }
export interface AssetRec {
  id: string; type: AssetType; name: string; issuerId: string; platformId: string | null; custodianId: string | null; trusteeId: string | null;
  refType: string; refRaw: string; refNorm: string; rights: string; status: string; details: Record<string, unknown>;
}
export interface SeriesRec {
  id: string; assetId: string; issuerId: string; platformId: string; name: string; symbol: string;
  refType: string; refRaw: string; refNorm: string; supply: number; unitSize: number; unit: string; nav: number;
  scope: string | null; status: string; listed: boolean; origin: string; onchainSeriesId: number | null;
}
export interface ClaimRec {
  id: string; assetId: string | null; seriesId: string | null; claimant: string; legalEntity: string; claimType: string; priority: number;
  refType: string; refRaw: string; refNorm: string; quantity: number | null; unit: string | null; custodianId: string | null; vault: string | null;
  from: string; to: string | null; status: string;
}
export interface EvidenceRec {
  id: string; assetId: string | null; seriesId: string | null; kind: string; title: string; sourceType: string; sourcePartyId: string | null;
  submitter: string; docNumber: string | null; docNumberNorm: string | null; sha256: string | null; issuedAt: string | null; observedAt: string | null;
  validFrom: string | null; validUntil: string | null; scope: string | null; status: string; facts: Record<string, unknown>;
}

export interface Snapshot {
  asOf: string; // YYYY-MM-DD
  parties: PartyRec[];
  assets: AssetRec[];
  series: SeriesRec[];
  claims: ClaimRec[];
  evidence: EvidenceRec[];
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function loadSnapshot(db: DB, asOf: string): Snapshot {
  const parties = (db.prepare("SELECT id, name, kind FROM parties ORDER BY id").all() as any[]).map((p) => ({ id: p.id, name: p.name, kind: p.kind }));
  const assets = (db.prepare("SELECT a.*, d.details_json FROM assets a LEFT JOIN asset_details d ON d.asset_id = a.id ORDER BY a.id").all() as any[]).map((a) => ({
    id: a.id, type: a.type, name: a.name, issuerId: a.issuer_id, platformId: a.platform_id, custodianId: a.custodian_id, trusteeId: a.trustee_id,
    refType: a.primary_ref_type, refRaw: a.primary_ref_raw, refNorm: a.primary_ref_norm, rights: a.rights_summary, status: a.status,
    details: parseJson<Record<string, unknown>>(a.details_json, {}),
  }));
  const series = (db.prepare("SELECT * FROM token_series ORDER BY id").all() as any[]).map((s) => ({
    id: s.id, assetId: s.asset_id, issuerId: s.issuer_id, platformId: s.platform_id, name: s.name, symbol: s.symbol,
    refType: s.collateral_ref_type, refRaw: s.collateral_ref_raw, refNorm: s.collateral_ref_norm, supply: s.total_supply, unitSize: s.unit_size,
    unit: s.unit, nav: s.nav_per_unit_inr, scope: s.backing_scope, status: s.status, listed: !!s.listed_on_marketplace, origin: s.origin,
    onchainSeriesId: s.onchain_series_id,
  }));
  const claims = (db.prepare("SELECT * FROM claims ORDER BY id").all() as any[]).map((c) => ({
    id: c.id, assetId: c.asset_id, seriesId: c.token_series_id, claimant: c.claimant, legalEntity: c.legal_entity, claimType: c.claim_type,
    priority: c.priority, refType: c.ref_type, refRaw: c.ref_raw, refNorm: c.ref_norm, quantity: c.quantity, unit: c.unit,
    custodianId: c.custodian_id, vault: c.vault, from: c.effective_from, to: c.effective_to, status: c.status,
  }));
  const evidence = (db.prepare("SELECT * FROM evidence ORDER BY id").all() as any[]).map((e) => ({
    id: e.id, assetId: e.asset_id, seriesId: e.token_series_id, kind: e.kind, title: e.title, sourceType: e.source_type, sourcePartyId: e.source_party_id,
    submitter: e.submitter, docNumber: e.doc_number, docNumberNorm: e.doc_number_norm, sha256: e.sha256, issuedAt: e.issued_at, observedAt: e.observed_at,
    validFrom: e.valid_from, validUntil: e.valid_until, scope: e.scope, status: e.status, facts: parseJson<Record<string, unknown>>(e.facts_json, {}),
  }));
  return { asOf, parties, assets, series, claims, evidence };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// ── from rules.ts ─────────────────────────────────────────
/**
 * Nivara Multi-Layer Collateral Intelligence — deterministic, explainable rules.
 * Pure functions: same Snapshot (incl. asOf) => same findings. No AI, no randomness, no clock.
 * A match is a POTENTIAL CONFLICT for human review — never an automatic fraud label.
 */
export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
export type MatchKind = "EXACT" | "POSSIBLE" | "CALCULATED" | "COVERAGE_GAP";

export interface Affected { kind: "asset" | "series" | "evidence" | "claim" | "party" | "reference"; id: string; label: string }
export interface MatchedField { field: string; values: { entity: string; entityId: string; value: string }[]; note?: string }

export interface FindingDraft {
  ruleId: string;
  category: string;
  severity: Severity;
  confidence: number; // 0..1, how sure the rule is that its *condition* holds (not that wrongdoing occurred)
  matchKind: MatchKind;
  title: string;
  matchedFields: MatchedField[];
  evidenceIds: string[];
  affected: Affected[];
  calculation?: Record<string, unknown>;
  explanation: string;
  limitations: string;
  nextAction: string;
  fingerprint: string;
}

export interface RuleDef { id: string; name: string; category: string; description: string; run: (s: Snapshot, ctx: Ctx) => FindingDraft[] }

interface Ctx {
  assets: AssetRec[];
  party: (id: string | null) => string;
  asset: (id: string | null) => AssetRec | undefined;
  series: (id: string | null) => SeriesRec | undefined;
  activeSeries: SeriesRec[];
  activeClaims: ClaimRec[];
  usableEvidence: EvidenceRec[];
}

function makeCtx(s: Snapshot): Ctx {
  const parties = new Map(s.parties.map((p) => [p.id, p.name]));
  const assets = new Map(s.assets.map((a) => [a.id, a]));
  const series = new Map(s.series.map((x) => [x.id, x]));
  return {
    assets: s.assets,
    party: (id) => (id ? parties.get(id) ?? "Unknown party" : "—"),
    asset: (id) => (id ? assets.get(id) : undefined),
    series: (id) => (id ? series.get(id) : undefined),
    activeSeries: s.series.filter((x) => x.status !== "REDEEMED"),
    activeClaims: s.claims.filter((c) => c.status === "ACTIVE"),
    usableEvidence: s.evidence.filter((e) => e.status !== "REJECTED" && e.status !== "NOT_PROVIDED"),
  };
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const n = (x: number | null | undefined) => (x === null || x === undefined ? "—" : x.toLocaleString("en-IN"));
const fp = (ruleId: string, ...keys: string[]) => stableHash([ruleId, ...keys.slice().sort()]);
const entitlement = (s: SeriesRec) => r4(s.supply * s.unitSize);

function groupBy<T>(items: T[], key: (t: T) => string | null | undefined): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    if (!k) continue;
    const arr = m.get(k) ?? [];
    arr.push(it);
    m.set(k, arr);
  }
  return m;
}

function seriesAffected(ctx: Ctx, list: SeriesRec[]): Affected[] {
  const out: Affected[] = [];
  for (const s of list) {
    out.push({ kind: "series", id: s.id, label: `${s.symbol} — ${s.name} (${ctx.party(s.platformId)})` });
    const a = ctx.asset(s.assetId);
    if (a) out.push({ kind: "asset", id: a.id, label: a.name });
  }
  return dedupe(out);
}

function dedupe(list: Affected[]): Affected[] {
  const seen = new Set<string>();
  return list.filter((a) => (seen.has(a.kind + a.id) ? false : (seen.add(a.kind + a.id), true)));
}

/** Latest backing/custody evidence that states a quantity for a reference. Custodian/independent sources ranked first. */
export function backingEvidenceFor(evidence: EvidenceRec[], refNorm: string, refType: string, opts: { scope?: string | null; independentOnly?: boolean } = {}) {
  const rank = (e: EvidenceRec) => (e.sourceType === "CUSTODIAN" || e.sourceType === "TRUSTEE" ? 0 : 1);
  return evidence
    .filter((e) => e.kind === "CUSTODY_STATEMENT" || e.kind === "BACKING_STATEMENT")
    .filter((e) => {
      const lot = (e.facts.lot_ref ?? e.facts.instrument) as string | undefined;
      return lot ? normaliseRef(refType, lot) === refNorm : false;
    })
    .filter((e) => (opts.scope ? !e.scope || e.scope === opts.scope : true))
    .filter((e) => (opts.independentOnly ? rank(e) === 0 : true))
    .sort((a, b) => rank(a) - rank(b) || String(b.facts.snapshot_date ?? b.observedAt).localeCompare(String(a.facts.snapshot_date ?? a.observedAt)));
}

function backingQuantity(e: EvidenceRec): { qty: number; unit: string } | null {
  if (typeof e.facts.reserve_grams === "number") return { qty: e.facts.reserve_grams as number, unit: "g" };
  if (typeof e.facts.face_value_held_inr === "number") return { qty: e.facts.face_value_held_inr as number, unit: "INR_FACE" };
  return null;
}

// ------------------------------------------------------------------------------------------------
// R01 Exact reference collision
const R01: RuleDef = {
  id: "R01_REFERENCE_COLLISION", name: "Exact collateral reference collision", category: "COLLATERAL",
  description: "The same normalised parcel / gold-lot / bond reference backs two or more distinct active token series.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    for (const [ref, list] of groupBy(ctx.activeSeries, (x) => x.refNorm)) {
      if (list.length < 2) continue;
      const sameUnit = list.every((x) => x.unit === list[0].unit);
      const combined = sameUnit ? r4(list.reduce((t, x) => t + entitlement(x), 0)) : null;
      let backing: { qty: number; unit: string; evidenceId: string; source: string; snapshot: string } | null = null;
      if (list[0].unit === "OWNERSHIP_FRACTION") backing = { qty: 1, unit: "OWNERSHIP_FRACTION", evidenceId: "", source: "whole asset = 1.0", snapshot: s.asOf };
      else {
        const ev = backingEvidenceFor(ctx.usableEvidence, ref, list[0].refType, { independentOnly: true })[0];
        const q = ev ? backingQuantity(ev) : null;
        if (ev && q) backing = { ...q, evidenceId: ev.id, source: `${ev.title} (${ev.sourceType})`, snapshot: String(ev.facts.snapshot_date ?? ev.observedAt) };
      }
      const exceeds = combined !== null && backing !== null && backing.unit === list[0].unit && combined > backing.qty;
      const identicalRaw = list.every((x) => x.refRaw === list[0].refRaw);
      out.push({
        ruleId: R01.id, category: R01.category,
        severity: exceeds ? "CRITICAL" : "HIGH",
        confidence: identicalRaw ? 0.99 : 0.95,
        matchKind: "EXACT",
        title: `${list.length} token series reference the same collateral ${ref}`,
        matchedFields: [{ field: "collateral_ref (normalised)", values: list.map((x) => ({ entity: `${x.symbol} (${ctx.party(x.platformId)})`, entityId: x.id, value: `${x.refRaw} → ${x.refNorm}` })), note: identicalRaw ? "Raw identifiers identical" : "Raw identifiers differ only in formatting; normalisation strips spaces, dashes and case" }],
        evidenceIds: backing?.evidenceId ? [backing.evidenceId] : [],
        affected: [{ kind: "reference", id: ref, label: ref }, ...seriesAffected(ctx, list)],
        calculation: combined === null ? { note: "Units differ across series; combined entitlement not computed (no unit mixing)." } : {
          formula: "combined_entitlement = Σ (total_supply × unit_size) across series",
          per_series: list.map((x) => ({ series: x.symbol, supply: x.supply, unit_size: x.unitSize, entitlement: entitlement(x), unit: x.unit })),
          combined_entitlement: combined, unit: list[0].unit,
          declared_backing: backing ? backing.qty : "UNKNOWN / NOT PROVIDED", backing_source: backing?.source ?? null, backing_snapshot: backing?.snapshot ?? null,
          excess: backing && combined !== null ? r4(combined - backing.qty) : null,
          excess_pct_of_backing: backing && combined !== null && backing.qty > 0 ? r2(((combined - backing.qty) / backing.qty) * 100) : null,
        },
        explanation: `Distinct token series issued by ${[...new Set(list.map((x) => ctx.party(x.issuerId)))].join(", ")} on ${[...new Set(list.map((x) => ctx.party(x.platformId)))].join(", ")} all point to ${ref}.` +
          (exceeds ? ` Their combined entitlement (${combined} ${list[0].unit}) exceeds the independently declared backing (${backing!.qty} ${backing!.unit}).` : backing ? ` Combined entitlement ${combined} vs declared backing ${backing.qty}.` : " No independent backing statement for this reference was provided, so over-commitment cannot be ruled out.") +
          " This is a POTENTIAL CONFLICT that needs human review — it could be disclosed tranching of one asset or the same collateral pledged twice.",
        limitations: "An identical identifier proves only that the records use the same reference string. It does not prove the same physical asset, the legal validity of either claim, or wrongdoing. Identifiers are as supplied by issuers/platforms (synthetic in this demo).",
        nextAction: "Ask the custodian/registry to confirm the lot or parcel and list every claim on it; review offering documents for disclosed tranching; consider pausing new issuance until resolved.",
        fingerprint: fp(R01.id, ref, ...list.map((x) => x.id)),
      });
    }
    return out;
  },
};

// R02 Same file hash reused across distinct assets
const R02: RuleDef = {
  id: "R02_DOCUMENT_HASH_REUSE", name: "Identical evidence file reused", category: "EVIDENCE",
  description: "The same SHA-256 file is used as evidence for two or more different assets / claims.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    for (const [sha, list] of groupBy(ctx.usableEvidence, (e) => e.sha256)) {
      const assetIds = new Set(list.map((e) => e.assetId));
      if (assetIds.size < 2) continue;
      out.push({
        ruleId: R02.id, category: R02.category, severity: "HIGH", confidence: 0.99, matchKind: "EXACT",
        title: `Same document file (SHA-256 ${sha.slice(0, 12)}…) used for ${assetIds.size} different assets`,
        matchedFields: [{ field: "sha256", values: list.map((e) => ({ entity: `${e.title} — ${ctx.asset(e.assetId)?.name ?? "?"}`, entityId: e.id, value: sha })) }],
        evidenceIds: list.map((e) => e.id),
        affected: dedupe([...list.map((e) => ({ kind: "evidence" as const, id: e.id, label: e.title })), ...list.flatMap((e) => (ctx.asset(e.assetId) ? [{ kind: "asset" as const, id: e.assetId!, label: ctx.asset(e.assetId)!.name }] : []))]),
        explanation: `Byte-identical files were submitted as evidence for ${[...assetIds].map((id) => ctx.asset(id)?.name).join(" and ")}. If each asset claims its own collateral, one certificate should not support both.`,
        limitations: "A matching hash proves the files are identical, not which submitter is entitled to rely on it or whether the document is genuine. Some documents (e.g. a pooled custodian report) can legitimately cover several products.",
        nextAction: "Ask both submitters for the original issuer of the document and confirm with that issuer which product it covers; mark one record DISPUTED if unresolved.",
        fingerprint: fp(R02.id, sha, ...list.map((e) => e.id)),
      });
    }
    return out;
  },
};

// R03 Same certificate / document number across distinct assets
const R03: RuleDef = {
  id: "R03_DOCUMENT_NUMBER_REUSE", name: "Certificate / document number reused", category: "EVIDENCE",
  description: "The same normalised certificate or document number appears in evidence for different assets.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    for (const [no, list] of groupBy(ctx.usableEvidence, (e) => e.docNumberNorm)) {
      const assetIds = new Set(list.map((e) => e.assetId));
      if (assetIds.size < 2) continue;
      const sameKind = list.every((e) => e.kind === list[0].kind);
      const sameFile = list.every((e) => e.sha256 && e.sha256 === list[0].sha256);
      out.push({
        ruleId: R03.id, category: R03.category, severity: sameKind ? "HIGH" : "MEDIUM", confidence: sameKind ? 0.9 : 0.75, matchKind: "EXACT",
        title: `Document number ${no} appears on evidence for ${assetIds.size} different assets`,
        matchedFields: [{ field: "doc_number (normalised)", values: list.map((e) => ({ entity: `${e.kind} — ${ctx.asset(e.assetId)?.name ?? "?"}`, entityId: e.id, value: `${e.docNumber} → ${no}` })), note: sameFile ? "Files are also byte-identical (see R02)" : "Files differ (different hash) but carry the same number" }],
        evidenceIds: list.map((e) => e.id),
        affected: dedupe([...list.map((e) => ({ kind: "evidence" as const, id: e.id, label: e.title })), ...list.flatMap((e) => (ctx.asset(e.assetId) ? [{ kind: "asset" as const, id: e.assetId!, label: ctx.asset(e.assetId)!.name }] : []))]),
        explanation: `The same ${sameKind ? list[0].kind.replace(/_/g, " ").toLowerCase() : "document"} number is relied on by ${[...assetIds].map((id) => ctx.asset(id)?.name).join(" and ")}.` + (sameFile ? "" : " The files themselves differ, so at least one copy may be re-typed, edited or a different scan of the same document."),
        limitations: "Matching numbers can be coincidental across different issuing authorities or formats. Normalisation removes punctuation and case only.",
        nextAction: "Verify the document number with the issuing authority (registry / assay lab) and confirm which asset it belongs to.",
        fingerprint: fp(R03.id, no, ...list.map((e) => e.id)),
      });
    }
    return out;
  },
};

// R04 Custody / location overlap
const R04: RuleDef = {
  id: "R04_CUSTODY_OVERLAP", name: "Custody / location overlap", category: "CUSTODY",
  description: "Reserve allocations by different products point to the same custodian, vault and lot with overlapping effective dates.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    const alloc = ctx.activeClaims.filter((c) => c.claimType === "RESERVE_ALLOCATION" && c.custodianId);
    for (const [, list] of groupBy(alloc, (c) => `${c.custodianId}|${(c.vault ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "")}|${c.refNorm}`)) {
      const distinct = [...new Set(list.map((c) => c.seriesId ?? c.assetId))];
      if (distinct.length < 2) continue;
      const overlaps: [ClaimRec, ClaimRec][] = [];
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        if ((list[i].seriesId ?? list[i].assetId) !== (list[j].seriesId ?? list[j].assetId) && rangesOverlap(list[i].from, list[i].to, list[j].from, list[j].to)) overlaps.push([list[i], list[j]]);
      }
      if (!overlaps.length) continue;
      const total = r4(list.reduce((t, c) => t + (c.quantity ?? 0), 0));
      const c0 = list[0];
      const ev = backingEvidenceFor(ctx.usableEvidence, c0.refNorm, c0.refType, { independentOnly: true })[0];
      const reserve = ev ? backingQuantity(ev) : null;
      out.push({
        ruleId: R04.id, category: R04.category, severity: reserve && total > reserve.qty ? "CRITICAL" : "HIGH", confidence: 0.92, matchKind: "EXACT",
        title: `${distinct.length} products allocate grams from the same lot ${c0.refNorm} in ${c0.vault} (${ctx.party(c0.custodianId)})`,
        matchedFields: [
          { field: "custodian", values: list.map((c) => ({ entity: c.claimant, entityId: c.id, value: ctx.party(c.custodianId) })) },
          { field: "vault", values: list.map((c) => ({ entity: c.claimant, entityId: c.id, value: c.vault ?? "—" })) },
          { field: "lot reference", values: list.map((c) => ({ entity: c.claimant, entityId: c.id, value: `${c.refRaw} → ${c.refNorm}` })) },
          { field: "effective period", values: list.map((c) => ({ entity: c.claimant, entityId: c.id, value: `${c.from} → ${c.to ?? "open"}` })), note: "Periods overlap" },
        ],
        evidenceIds: ev ? [ev.id] : [],
        affected: dedupe([{ kind: "reference", id: c0.refNorm, label: c0.refNorm }, ...list.map((c) => ({ kind: "claim" as const, id: c.id, label: `${c.claimant}: ${c.quantity} ${c.unit}` })), ...seriesAffected(ctx, list.map((c) => ctx.series(c.seriesId)).filter(Boolean) as SeriesRec[]), ...(c0.custodianId ? [{ kind: "party" as const, id: c0.custodianId, label: ctx.party(c0.custodianId) }] : [])]),
        calculation: { formula: "Σ allocated quantity vs custodian-declared reserve for the lot (same unit)", allocations: list.map((c) => ({ claimant: c.claimant, quantity: c.quantity, unit: c.unit, from: c.from, to: c.to })), total_allocated: total, unit: c0.unit, custodian_reserve: reserve?.qty ?? "UNKNOWN / NOT PROVIDED", reserve_snapshot: ev ? String(ev.facts.snapshot_date ?? ev.observedAt) : null, gap: reserve ? r4(total - reserve.qty) : null },
        explanation: `Allocations totalling ${total} ${c0.unit} from different products overlap in time on one physical location.` + (reserve ? ` The custodian statement declares ${reserve.qty} ${reserve.unit} for that lot.` : " No custodian statement for this lot was provided.") + " Reserve lots must not be double-counted across operators or product types.",
        limitations: "Allocation records are self-reported by issuers (synthetic here). Overlapping allocation is a potential conflict, not proof of double-counting: the custodian may hold more metal than one statement shows. Do not mix units across different custodian lots.",
        nextAction: "Request a bar-level allocation list from the custodian showing which bars back which product on the same date.",
        fingerprint: fp(R04.id, c0.refNorm, ...list.map((c) => c.id)),
      });
    }
    return out;
  },
};

// R05 Fuzzy identity (address / geo) — POSSIBLE MATCH only
const R05: RuleDef = {
  id: "R05_FUZZY_IDENTITY", name: "Possible same property (fuzzy)", category: "IDENTITY",
  description: "Two real-estate assets with different parcel references have very similar addresses and/or near-identical coordinates.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    const re = ctx.assets.filter((a) => a.type === "REAL_ESTATE");
    for (let i = 0; i < re.length; i++) for (let j = i + 1; j < re.length; j++) {
      const a = re[i], b = re[j];
      if (a.refNorm === b.refNorm) continue; // exact collision handled by R01
      const addrA = String(a.details.address ?? ""), addrB = String(b.details.address ?? "");
      const jac = jaccard(addressTokens(addrA), addressTokens(addrB));
      const hasGeo = [a.details.lat, a.details.lon, b.details.lat, b.details.lon].every((v) => typeof v === "number");
      const dist = hasGeo ? haversineMetres(a.details.lat as number, a.details.lon as number, b.details.lat as number, b.details.lon as number) : null;
      const prox = dist === null ? 0 : Math.max(0, 1 - dist / 150);
      if (!(jac >= 0.6 || (dist !== null && dist <= 75 && jac >= 0.3))) continue;
      const confidence = r2(dist === null ? jac * 0.8 : 0.6 * jac + 0.4 * prox);
      out.push({
        ruleId: R05.id, category: R05.category, severity: "MEDIUM", confidence, matchKind: "POSSIBLE",
        title: `POSSIBLE MATCH: "${a.name}" and "${b.name}" may be the same property`,
        matchedFields: [
          { field: "address", values: [{ entity: a.name, entityId: a.id, value: addrA }, { entity: b.name, entityId: b.id, value: addrB }], note: `Token Jaccard similarity ${r2(jac)}` },
          { field: "parcel reference", values: [{ entity: a.name, entityId: a.id, value: a.refNorm }, { entity: b.name, entityId: b.id, value: b.refNorm }], note: "References DIFFER" },
          ...(dist !== null ? [{ field: "coordinates", values: [{ entity: a.name, entityId: a.id, value: `${a.details.lat}, ${a.details.lon}` }, { entity: b.name, entityId: b.id, value: `${b.details.lat}, ${b.details.lon}` }], note: `${Math.round(dist)} m apart` }] : []),
        ],
        evidenceIds: [],
        affected: [{ kind: "asset", id: a.id, label: a.name }, { kind: "asset", id: b.id, label: b.name }],
        calculation: { formula: "confidence = 0.6 × address_jaccard + 0.4 × max(0, 1 − distance_m / 150)", address_jaccard: r2(jac), distance_m: dist === null ? null : Math.round(dist), threshold: "jaccard ≥ 0.6, or distance ≤ 75 m with jaccard ≥ 0.3" },
        explanation: "The parcel identifiers differ, but address wording and location are close enough that these listings could describe the same shop. Address similarity alone is not proof of the same legal property. Human review is required.",
        limitations: "Address similarity alone is NOT proof of the same legal property: adjacent units, re-numbered shops and shared buildings produce similar addresses. Coordinates are as listed (synthetic).",
        nextAction: "Compare registry extracts / survey numbers for both listings; if they are the same property, link the references and re-run the scan.",
        fingerprint: fp(R05.id, a.id, b.id),
      });
    }
    return out;
  },
};

// R06 Ownership over-claim across series
const R06: RuleDef = {
  id: "R06_CLAIM_OVERLAP", name: "Overlapping ownership claims", category: "CLAIMS",
  description: "Ownership-fraction claims over the same parcel by different parties overlap in time and add up to more than 100%.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    const own = ctx.activeClaims.filter((c) => c.claimType === "OWNERSHIP_FRACTION" && c.unit === "FRACTION");
    for (const [ref, list] of groupBy(own, (c) => c.refNorm)) {
      if (new Set(list.map((c) => c.legalEntity + "|" + c.seriesId)).size < 2) continue;
      const overlapping = list.filter((c) => list.some((d) => d !== c && rangesOverlap(c.from, c.to, d.from, d.to)));
      if (overlapping.length < 2) continue;
      const total = r4(overlapping.reduce((t, c) => t + (c.quantity ?? 0), 0));
      if (total <= 1 + 1e-9) continue;
      out.push({
        ruleId: R06.id, category: R06.category, severity: total >= 1.25 ? "CRITICAL" : "HIGH", confidence: 0.95, matchKind: "CALCULATED",
        title: `Ownership claims on ${ref} add up to ${r2(total * 100)}%`,
        matchedFields: [{ field: "ownership claims (same parcel, overlapping dates)", values: overlapping.map((c) => ({ entity: `${c.claimant} via ${c.legalEntity}`, entityId: c.id, value: `${r2((c.quantity ?? 0) * 100)}% from ${c.from}` })) }],
        evidenceIds: [],
        affected: dedupe([{ kind: "reference", id: ref, label: ref }, ...overlapping.map((c) => ({ kind: "claim" as const, id: c.id, label: `${c.claimant}: ${r2((c.quantity ?? 0) * 100)}%` })), ...seriesAffected(ctx, overlapping.map((c) => ctx.series(c.seriesId)).filter(Boolean) as SeriesRec[])]),
        calculation: { formula: "Σ ownership fractions of active, time-overlapping claims ≤ 1.0", claims: overlapping.map((c) => ({ legal_entity: c.legalEntity, fraction: c.quantity, priority: c.priority, from: c.from, to: c.to })), total_fraction: total, excess_fraction: r4(total - 1) },
        explanation: `Two different legal entities (${[...new Set(overlapping.map((c) => c.legalEntity))].join("; ")}) sell ownership fractions of the same parcel at the same time, totalling ${r2(total * 100)}%. At most 100% can exist; at least one claim cannot be fully honoured as described.`,
        limitations: "Claim data is taken from listings/offering documents (synthetic). Legal priority depends on the title chain and agreements, which Nivara does not adjudicate.",
        nextAction: "Obtain registry title search for the parcel; ask both issuers for their chain of title; freeze secondary trading of the later issuance pending review.",
        fingerprint: fp(R06.id, ref, ...overlapping.map((c) => c.id)),
      });
    }
    return out;
  },
};

// R07 Encumbrance not reflected in latest certificate
const R07: RuleDef = {
  id: "R07_UNDISCLOSED_ENCUMBRANCE", name: "Security interest not reflected in encumbrance evidence", category: "CLAIMS",
  description: "A mortgage / lien / assignment / security interest exists on a parcel, but the property's latest encumbrance certificate shows none.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    const sec = ctx.activeClaims.filter((c) => ["SECURITY_INTEREST", "LIEN", "ASSIGNMENT"].includes(c.claimType) && c.refType === "PARCEL");
    for (const c of sec) {
      for (const a of s.assets.filter((x) => x.refNorm === c.refNorm && x.id !== c.assetId)) {
        const certs = ctx.usableEvidence.filter((e) => e.assetId === a.id && e.kind === "ENCUMBRANCE_CERT").sort((x, y) => String(y.issuedAt).localeCompare(String(x.issuedAt)));
        const cert = certs[0];
        if (!cert) continue; // missing cert is reported by R11
        const listed = Array.isArray(cert.facts.encumbrances) ? (cert.facts.encumbrances as unknown[]) : [];
        if (listed.length > 0) continue;
        const predates = String(cert.issuedAt) < c.from;
        out.push({
          ruleId: R07.id, category: R07.category, severity: predates ? "MEDIUM" : "HIGH", confidence: predates ? 0.85 : 0.9, matchKind: "CALCULATED",
          title: `${a.name}: encumbrance certificate shows no charges, but a ${c.claimType.replace("_", " ").toLowerCase()} exists from ${c.from}`,
          matchedFields: [
            { field: "parcel reference", values: [{ entity: a.name, entityId: a.id, value: a.refNorm }, { entity: c.claimant, entityId: c.id, value: c.refNorm }] },
            { field: "encumbrance certificate", values: [{ entity: cert.title, entityId: cert.id, value: `issued ${cert.issuedAt}, encumbrances: none` }] },
            { field: "security interest", values: [{ entity: c.claimant, entityId: c.id, value: `${c.claimType} from ${c.from}` }] },
          ],
          evidenceIds: [cert.id],
          affected: dedupe([{ kind: "asset", id: a.id, label: a.name }, { kind: "claim", id: c.id, label: c.claimant }, ...(c.assetId && ctx.asset(c.assetId) ? [{ kind: "asset" as const, id: c.assetId, label: ctx.asset(c.assetId)!.name }] : [])]),
          calculation: { certificate_issued: cert.issuedAt, security_interest_from: c.from, certificate_predates_charge: predates },
          explanation: predates
            ? `The only encumbrance certificate for this property was issued on ${cert.issuedAt}, before the ${c.claimType.toLowerCase().replace("_", " ")} recorded from ${c.from}. Token holders relying on it may not know the property now secures other debt.`
            : `The encumbrance certificate was issued after the security interest began yet lists no charges — the two sources disagree.`,
          limitations: "Whether the charge is registered, its priority and its effect on token holders depend on registry records and agreements not available in demo mode.",
          nextAction: "Request a fresh encumbrance certificate and the trustee's charge registration; disclose the charge to fractional holders.",
          fingerprint: fp(R07.id, c.id, a.id, cert.id),
        });
      }
    }
    return out;
  },
};

// R08 Backing reconciliation per series
export interface Reconciliation {
  seriesId: string; symbol: string; unit: string; entitlement: number; backing: number | null; backingSource: string | null; backingEvidenceId: string | null;
  backingSourceIndependent: boolean; snapshot: string | null; scope: string | null; difference: number | null; differencePct: number | null;
  status: "OK" | "SHORTFALL" | "UNKNOWN" | "SCOPE_OR_UNIT_MISMATCH" | "NOT_APPLICABLE";
}

export function reconcileSeries(s: Snapshot, series: SeriesRec): Reconciliation {
  const base = { seriesId: series.id, symbol: series.symbol, unit: series.unit, entitlement: entitlement(series), scope: series.scope };
  if (series.unit === "OWNERSHIP_FRACTION") {
    const diff = r4(entitlement(series) - 1);
    return { ...base, backing: 1, backingSource: "Whole asset = 1.0 (fractions cannot exceed 100% within a series)", backingEvidenceId: null, backingSourceIndependent: true, snapshot: null, difference: diff, differencePct: r2(diff * 100), status: diff > 1e-9 ? "SHORTFALL" : "OK" };
  }
  const usable = s.evidence.filter((e) => e.status !== "REJECTED" && e.status !== "NOT_PROVIDED");
  const candidates = backingEvidenceFor(usable, series.refNorm, series.refType).filter((e) => e.assetId === series.assetId || e.seriesId === series.id);
  const ev = candidates.find((e) => !series.scope || !e.scope || e.scope === series.scope);
  if (!ev) {
    const mismatch = candidates.length > 0;
    return { ...base, backing: null, backingSource: mismatch ? `Backing evidence exists but for a different scope (${candidates[0].scope})` : null, backingEvidenceId: mismatch ? candidates[0].id : null, backingSourceIndependent: false, snapshot: null, difference: null, differencePct: null, status: mismatch ? "SCOPE_OR_UNIT_MISMATCH" : "UNKNOWN" };
  }
  const q = backingQuantity(ev);
  const independent = ev.sourceType === "CUSTODIAN" || ev.sourceType === "TRUSTEE";
  const snapshot = String(ev.facts.snapshot_date ?? ev.observedAt);
  if (!q || q.unit !== series.unit) {
    return { ...base, backing: null, backingSource: `${ev.title} states ${q ? q.unit : "no quantity"}; series unit is ${series.unit}`, backingEvidenceId: ev.id, backingSourceIndependent: independent, snapshot, difference: null, differencePct: null, status: "SCOPE_OR_UNIT_MISMATCH" };
  }
  const diff = r4(entitlement(series) - q.qty);
  return { ...base, backing: q.qty, backingSource: `${ev.title} (${ev.sourceType})`, backingEvidenceId: ev.id, backingSourceIndependent: independent, snapshot, difference: diff, differencePct: q.qty > 0 ? r2((diff / q.qty) * 100) : null, status: diff > 1e-9 ? "SHORTFALL" : "OK" };
}

const R08: RuleDef = {
  id: "R08_BACKING_RECONCILIATION", name: "Token supply vs declared backing", category: "BACKING",
  description: "Compares in-scope token entitlement (supply × unit size) with declared backing for the same unit, scope and snapshot.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    for (const series of ctx.activeSeries) {
      const r = reconcileSeries(s, series);
      if (r.status === "OK" && r.backingSourceIndependent) continue;
      if (r.status === "NOT_APPLICABLE") continue;
      const a = ctx.asset(series.assetId);
      const affected = seriesAffected(ctx, [series]);
      const calc = { formula: "difference = total_supply × unit_size − declared_backing (same unit, scope, latest snapshot)", total_supply: series.supply, unit_size: series.unitSize, entitlement: r.entitlement, unit: r.unit, declared_backing: r.backing ?? "UNKNOWN / NOT PROVIDED", backing_source: r.backingSource, snapshot: r.snapshot, scope: r.scope, difference: r.difference, difference_pct_of_backing: r.differencePct };
      if (r.status === "SHORTFALL") {
        const pct = r.differencePct ?? 0;
        out.push({
          ruleId: R08.id, category: R08.category, severity: pct > 25 ? "CRITICAL" : pct > 5 ? "HIGH" : "MEDIUM", confidence: r.backingSourceIndependent ? 0.95 : 0.8, matchKind: "CALCULATED",
          title: `${series.symbol}: tokens entitle holders to ${n(r.entitlement)} ${r.unit} but declared backing is ${n(r.backing)} (${n(r.difference)} short, ${pct}%)`,
          matchedFields: [{ field: "entitlement vs backing", values: [{ entity: series.symbol, entityId: series.id, value: `${r.entitlement} ${r.unit}` }, { entity: r.backingSource ?? "backing", entityId: r.backingEvidenceId ?? "", value: `${r.backing} ${r.unit} @ ${r.snapshot}` }] }],
          evidenceIds: r.backingEvidenceId ? [r.backingEvidenceId] : [], affected, calculation: calc,
          explanation: `For ${a?.name}, outstanding tokens exceed the backing stated in the latest in-scope evidence by ${r.difference} ${r.unit}. If every holder redeemed, the stated backing would not cover all claims.`,
          limitations: "Uses the latest provided statement only; backing may have changed since the snapshot. A statement is a claim by its source — Nivara does not count physical metal or bonds.",
          nextAction: "Request a same-day custodian/depository statement; pause new minting of this series until supply ≤ backing.",
          fingerprint: fp(R08.id, series.id, "SHORTFALL"),
        });
      } else if (r.status === "OK" && !r.backingSourceIndependent) {
        out.push({
          ruleId: R08.id, category: R08.category, severity: "LOW", confidence: 0.9, matchKind: "COVERAGE_GAP",
          title: `${series.symbol}: backing reconciles only against issuer-submitted evidence`,
          matchedFields: [{ field: "backing source", values: [{ entity: r.backingSource ?? "", entityId: r.backingEvidenceId ?? "", value: "ISSUER (not custodian/trustee)" }] }],
          evidenceIds: r.backingEvidenceId ? [r.backingEvidenceId] : [], affected, calculation: calc,
          explanation: "The numbers match, but the only backing statement comes from the issuer itself. A self-declared figure is weaker than a custodian statement.",
          limitations: "Absence of an independent statement is a coverage gap, not evidence of a shortfall.",
          nextAction: "Request a custodian-issued statement for this allocation.",
          fingerprint: fp(R08.id, series.id, "NOT_INDEPENDENT"),
        });
      } else {
        out.push({
          ruleId: R08.id, category: R08.category, severity: "MEDIUM", confidence: 1, matchKind: "COVERAGE_GAP",
          title: `${series.symbol}: backing cannot be reconciled (${r.status === "UNKNOWN" ? "no backing statement provided" : "scope/unit mismatch"})`,
          matchedFields: [{ field: "backing evidence", values: [{ entity: series.symbol, entityId: series.id, value: r.backingSource ?? "NOT PROVIDED" }] }],
          evidenceIds: r.backingEvidenceId ? [r.backingEvidenceId] : [], affected, calculation: calc,
          explanation: "Nivara cannot compare supply with backing for this series. This is UNKNOWN — it must not be read as safe." + (r.status === "SCOPE_OR_UNIT_MISMATCH" ? " Do not mix reserve lots or units across operators." : ""),
          limitations: "Units are never converted or mixed implicitly; scopes must match.",
          nextAction: "Provide a backing statement in the series' unit and scope.",
          fingerprint: fp(R08.id, series.id, r.status),
        });
      }
    }
    return out;
  },
};

// R09 Cross-asset dependency (property token + bond security over same parcel)
const R09: RuleDef = {
  id: "R09_CROSS_ASSET_DEPENDENCY", name: "Cross-asset dependency", category: "DEPENDENCY",
  description: "A parcel backing fractional property tokens is also security for a bond (or other debt), linking the two investor groups.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    const sec = ctx.activeClaims.filter((c) => ["SECURITY_INTEREST", "LIEN"].includes(c.claimType));
    for (const c of sec) {
      const propSeries = ctx.activeSeries.filter((x) => x.refNorm === c.refNorm && x.assetId !== c.assetId);
      if (!propSeries.length) continue;
      const debtAsset = ctx.asset(c.assetId);
      const debtSeries = ctx.activeSeries.filter((x) => x.assetId === c.assetId);
      const val = ctx.usableEvidence.filter((e) => e.kind === "VALUATION_REPORT" && propSeries.some((p) => p.assetId === e.assetId)).sort((x, y) => String(y.issuedAt).localeCompare(String(x.issuedAt)))[0];
      const propExposure = r2(propSeries.reduce((t, x) => t + x.supply * x.nav, 0));
      const debtExposure = r2(debtSeries.reduce((t, x) => t + x.supply * x.nav, 0));
      out.push({
        ruleId: R09.id, category: R09.category, severity: "MEDIUM", confidence: 0.95, matchKind: "EXACT",
        title: `${c.refNorm} backs ${propSeries.length} property token series AND secures ${debtAsset?.name ?? "a debt instrument"}`,
        matchedFields: [{ field: "reference", values: [...propSeries.map((x) => ({ entity: `${x.symbol} (ownership tokens)`, entityId: x.id, value: x.refNorm })), { entity: `${c.claimant} (${c.claimType})`, entityId: c.id, value: c.refNorm }] }],
        evidenceIds: val ? [val.id] : [],
        affected: dedupe([{ kind: "reference", id: c.refNorm, label: c.refNorm }, ...seriesAffected(ctx, propSeries), ...(debtAsset ? [{ kind: "asset" as const, id: debtAsset.id, label: debtAsset.name }] : []), ...seriesAffected(ctx, debtSeries), { kind: "claim", id: c.id, label: c.claimant }]),
        calculation: { property_token_exposure_inr: propExposure, debt_wrapper_exposure_inr: debtExposure, latest_property_valuation_inr: val ? val.facts.value_inr : "UNKNOWN / NOT PROVIDED", valuation_date: val?.issuedAt ?? null, debt_issue_size_inr: debtAsset?.details.issue_size_inr ?? null },
        explanation: "If the bond issuer defaults, the trustee may enforce on the property that fractional token holders believe they own an interest in; if the property loses value, bond security cover falls. The two products share one point of failure.",
        limitations: "Priority between ownership-token holders and secured creditors depends on legal structure and registration. Exposure uses NAV × supply (synthetic NAVs).",
        nextAction: "Disclose the link to both investor groups; include the property in bond stress scenarios and vice versa.",
        fingerprint: fp(R09.id, c.id, ...propSeries.map((x) => x.id)),
      });
    }
    void s;
    return out;
  },
};

// R10 Stale evidence
export const FRESHNESS_DAYS: Record<string, number> = {
  VALUATION_REPORT: 365, CUSTODY_STATEMENT: 90, BACKING_STATEMENT: 90, ASSAY_CERT: 365, ENCUMBRANCE_CERT: 180, RATING_LETTER: 365, PAYMENT_HISTORY: 120, TRUSTEE_CERT: 365,
  INSURANCE_CERT: 365, LEASE_DEED: 730,
};

export function freshness(e: EvidenceRec, asOf: string): { stale: boolean; reason: string | null; ageDays: number | null; maxAgeDays: number | null } {
  const ref = e.observedAt ?? e.issuedAt;
  const ageDays = ref ? daysBetween(ref, asOf) : null;
  const maxAge = FRESHNESS_DAYS[e.kind] ?? null;
  if (e.validUntil && e.validUntil < asOf) return { stale: true, reason: `valid_until ${e.validUntil} is before ${asOf}`, ageDays, maxAgeDays: maxAge };
  if (maxAge !== null && ageDays !== null && ageDays > maxAge) return { stale: true, reason: `${ageDays} days old > ${maxAge}-day freshness rule for ${e.kind}`, ageDays, maxAgeDays: maxAge };
  return { stale: false, reason: null, ageDays, maxAgeDays: maxAge };
}

const R10: RuleDef = {
  id: "R10_STALE_EVIDENCE", name: "Stale evidence", category: "FRESHNESS",
  description: "Evidence past its valid_until date or older than the freshness rule for its kind.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    for (const e of ctx.usableEvidence) {
      const f = freshness(e, s.asOf);
      if (!f.stale) continue;
      const a = ctx.asset(e.assetId);
      const important = ["VALUATION_REPORT", "CUSTODY_STATEMENT", "BACKING_STATEMENT", "RATING_LETTER", "PAYMENT_HISTORY", "INSURANCE_CERT"].includes(e.kind);
      out.push({
        ruleId: R10.id, category: R10.category, severity: important ? "MEDIUM" : "LOW", confidence: 1, matchKind: "CALCULATED",
        title: `${a?.name ?? "Asset"}: ${e.kind.replace(/_/g, " ").toLowerCase()} is stale`,
        matchedFields: [{ field: "timestamps", values: [{ entity: e.title, entityId: e.id, value: `issued ${e.issuedAt ?? "—"}, observed ${e.observedAt ?? "—"}, valid until ${e.validUntil ?? "—"}` }], note: f.reason ?? undefined }],
        evidenceIds: [e.id],
        affected: dedupe([{ kind: "evidence", id: e.id, label: e.title }, ...(a ? [{ kind: "asset" as const, id: a.id, label: a.name }] : [])]),
        calculation: { as_of: s.asOf, age_days: f.ageDays, freshness_rule_days: f.maxAgeDays, valid_until: e.validUntil, reason: f.reason },
        explanation: `This evidence no longer describes the asset's current state: ${f.reason}. Figures that depend on it should be treated as out of date.`,
        limitations: "Freshness windows are prototype defaults, not regulatory requirements. Stale evidence is not necessarily wrong.",
        nextAction: `Request an updated ${e.kind.replace(/_/g, " ").toLowerCase()} from ${e.submitter}.`,
        fingerprint: fp(R10.id, e.id),
      });
    }
    return out;
  },
};

// R11 Missing evidence
export const REQUIRED_EVIDENCE: Record<string, string[]> = {
  REAL_ESTATE: ["TITLE_DEED", "ENCUMBRANCE_CERT", "VALUATION_REPORT", "OFFERING_DOC"],
  DIGITAL_GOLD: ["CUSTODY_STATEMENT", "ASSAY_CERT", "INSURANCE_CERT", "REDEMPTION_TERMS"],
  BOND: ["OFFER_DOC", "TRUSTEE_CERT", "RATING_LETTER", "PAYMENT_HISTORY", "BACKING_STATEMENT"],
};
const CRITICAL_KINDS = new Set(["TITLE_DEED", "CUSTODY_STATEMENT", "BACKING_STATEMENT", "ENCUMBRANCE_CERT"]);

const R11: RuleDef = {
  id: "R11_MISSING_EVIDENCE", name: "Required evidence not provided", category: "COVERAGE",
  description: "Evidence kinds expected for the asset type are NOT PROVIDED. Missing evidence lowers coverage; it is never treated as safe.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    for (const a of s.assets) {
      const have = new Set(ctx.usableEvidence.filter((e) => e.assetId === a.id).map((e) => e.kind));
      const missing = (REQUIRED_EVIDENCE[a.type] ?? []).filter((k) => !have.has(k));
      if (!missing.length) continue;
      const critical = missing.some((k) => CRITICAL_KINDS.has(k));
      out.push({
        ruleId: R11.id, category: R11.category, severity: critical ? "MEDIUM" : "LOW", confidence: 1, matchKind: "COVERAGE_GAP",
        title: `${a.name}: ${missing.length} required evidence item(s) NOT PROVIDED`,
        matchedFields: [{ field: "missing evidence kinds", values: missing.map((k) => ({ entity: a.name, entityId: a.id, value: k })) }],
        evidenceIds: [],
        affected: [{ kind: "asset", id: a.id, label: a.name }],
        calculation: { required: REQUIRED_EVIDENCE[a.type], provided: [...have].sort(), missing },
        explanation: `Nivara expects ${REQUIRED_EVIDENCE[a.type].join(", ")} for ${a.type.replace("_", " ").toLowerCase()} assets. The missing items are UNKNOWN, not safe.`,
        limitations: "The required list is a prototype checklist, not a legal requirement for any jurisdiction.",
        nextAction: `Request ${missing.join(", ")} from the issuer or the relevant independent party.`,
        fingerprint: fp(R11.id, a.id),
      });
    }
    return out;
  },
};

// R12 Bond coupon delay / default record
const R12: RuleDef = {
  id: "R12_BOND_PAYMENT_DELAY", name: "Delayed or missed bond payment", category: "BOND",
  description: "A payment record shows a coupon/principal paid late or not paid.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    for (const e of ctx.usableEvidence.filter((x) => x.kind === "PAYMENT_HISTORY")) {
      const pays = (Array.isArray(e.facts.payments) ? e.facts.payments : []) as { due: string; paid?: string | null; status: string }[];
      const bad = pays.filter((p) => p.status === "DELAYED" || p.status === "MISSED");
      if (!bad.length) continue;
      const a = ctx.asset(e.assetId);
      const missed = bad.some((p) => p.status === "MISSED");
      out.push({
        ruleId: R12.id, category: R12.category, severity: missed ? "CRITICAL" : "HIGH", confidence: 0.95, matchKind: "EXACT",
        title: `${a?.name ?? "Bond"}: ${bad.length} ${missed ? "missed" : "delayed"} payment(s) on record`,
        matchedFields: [{ field: "payment record", values: bad.map((p) => ({ entity: e.title, entityId: e.id, value: `due ${p.due}, ${p.paid ? `paid ${p.paid} (${daysBetween(p.due, p.paid)} days late)` : "not paid"}` })) }],
        evidenceIds: [e.id],
        affected: dedupe([{ kind: "asset", id: e.assetId!, label: a?.name ?? "" }, ...seriesAffected(ctx, ctx.activeSeries.filter((x) => x.assetId === e.assetId)), ...(a ? [{ kind: "party" as const, id: a.issuerId, label: ctx.party(a.issuerId) }] : [])]),
        calculation: { payments: bad.map((p) => ({ due: p.due, paid: p.paid ?? null, days_late: p.paid ? daysBetween(p.due, p.paid) : daysBetween(p.due, s.asOf), status: p.status })) },
        explanation: "The issuer has a recorded payment delay. This is an observed event, not a prediction or credit rating.",
        limitations: `Source: ${e.submitter} (${e.sourceType}). Issuer-submitted records may be incomplete; Nivara does not compute default probability.`,
        nextAction: "Confirm with the trustee; check other instruments of the same issuer (see concentration findings).",
        fingerprint: fp(R12.id, e.id),
      });
    }
    return out;
  },
};

// R13 Counterparty concentration (issuer for bonds, custodian for gold)
const R13: RuleDef = {
  id: "R13_CONCENTRATION", name: "Issuer / custodian concentration", category: "CONCENTRATION",
  description: "A single issuer (bonds) or custodian (gold) accounts for a large share of exposure in that asset class (threshold 50%).",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    const check = (type: string, keyOf: (x: SeriesRec) => string | null, threshold: number, label: string) => {
      const list = ctx.activeSeries.filter((x) => ctx.asset(x.assetId)?.type === type);
      const total = list.reduce((t, x) => t + x.supply * x.nav, 0);
      if (total <= 0 || list.length < 2) return;
      for (const [k, group] of groupBy(list, keyOf)) {
        const exp = group.reduce((t, x) => t + x.supply * x.nav, 0);
        const share = exp / total;
        if (share <= threshold || group.length === list.length) continue;
        out.push({
          ruleId: R13.id, category: R13.category, severity: "LOW", confidence: 1, matchKind: "CALCULATED",
          title: `${ctx.party(k)} accounts for ${r2(share * 100)}% of ${type.replace("_", " ").toLowerCase()} exposure`,
          matchedFields: [{ field: label, values: group.map((x) => ({ entity: x.symbol, entityId: x.id, value: ctx.party(k) })) }],
          evidenceIds: [],
          affected: dedupe([{ kind: "party", id: k, label: ctx.party(k) }, ...seriesAffected(ctx, group)]),
          calculation: { formula: "share = Σ(supply × NAV) for counterparty / Σ(supply × NAV) for asset class", counterparty_exposure_inr: r2(exp), class_exposure_inr: r2(total), share_pct: r2(share * 100), threshold_pct: threshold * 100 },
          explanation: `A problem at ${ctx.party(k)} would affect several token series at once.`,
          limitations: "Exposure uses synthetic NAV × total supply; thresholds are prototype defaults.",
          nextAction: "Include this counterparty in outage / stress scenarios; consider exposure limits.",
          fingerprint: fp(R13.id, type, k),
        });
      }
    };
    check("BOND", (x) => x.issuerId, 0.5, "issuer");
    check("DIGITAL_GOLD", (x) => ctx.asset(x.assetId)?.custodianId ?? null, 0.5, "custodian");
    void s;
    return out;
  },
};

// R14 Maturity wall
const R14: RuleDef = {
  id: "R14_MATURITY_WALL", name: "Maturity wall", category: "BOND",
  description: "More than 20% of bond-wrapper face value matures within 12 months.",
  run: (s, ctx) => {
    const bonds = ctx.activeSeries.filter((x) => ctx.asset(x.assetId)?.type === "BOND");
    const total = bonds.reduce((t, x) => t + x.supply * x.unitSize, 0);
    const soon = bonds.filter((x) => {
      const m = ctx.asset(x.assetId)?.details.maturity as string | undefined;
      return m ? daysBetween(s.asOf, m) <= 365 && daysBetween(s.asOf, m) >= 0 : false;
    });
    const near = soon.reduce((t, x) => t + x.supply * x.unitSize, 0);
    if (!total || near / total <= 0.2) return [];
    return [{
      ruleId: R14.id, category: R14.category, severity: "LOW", confidence: 1, matchKind: "CALCULATED",
      title: `${r2((near / total) * 100)}% of bond-wrapper face value matures within 12 months`,
      matchedFields: [{ field: "maturity", values: soon.map((x) => ({ entity: x.symbol, entityId: x.id, value: String(ctx.asset(x.assetId)?.details.maturity) })) }],
      evidenceIds: [], affected: seriesAffected(ctx, soon),
      calculation: { maturing_face_inr: near, total_face_inr: total, share_pct: r2((near / total) * 100), threshold_pct: 20, as_of: s.asOf },
      explanation: "A cluster of maturities means issuers must refinance or repay at the same time, which concentrates refinancing risk.",
      limitations: "This is a schedule observation, not a default prediction.",
      nextAction: "Check issuers' refinancing disclosures; run the issuer-stress scenario.",
      fingerprint: fp(R14.id, ...soon.map((x) => x.id)),
    }];
  },
};

// R15 Real-estate stale valuation (no validUntil, older than 1 year)
const R15: RuleDef = {
  id: "R15_RE_STALE_VALUATION", name: "Real-estate valuation older than 1 year", category: "FRESHNESS",
  description: "A real-estate asset's latest VALUATION_REPORT (by issuedAt) has no validUntil and is older than 365 days from asOf — a common gap in the field not caught by the generic R10.",
  run: (s, ctx) => {
    const out: FindingDraft[] = [];
    const reAssets = s.assets.filter((a) => a.type === "REAL_ESTATE");
    for (const asset of reAssets) {
      const vals = ctx.usableEvidence
        .filter((e) => e.assetId === asset.id && e.kind === "VALUATION_REPORT" && !e.validUntil)
        .sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
      const ev = vals[0];
      if (!ev || !ev.issuedAt) continue;
      const ageDays = daysBetween(ev.issuedAt, s.asOf);
      if (ageDays <= 365) continue;
      const severity: Severity = ageDays > 730 ? "HIGH" : "MEDIUM";
      const valuer = ctx.party(ev.sourcePartyId);
      out.push({
        ruleId: R15.id, category: R15.category, severity, confidence: 1, matchKind: "CALCULATED",
        title: `${asset.name}: latest valuation report is ${ageDays} days old (no validUntil set)`,
        matchedFields: [{ field: "valuation_report", values: [{ entity: asset.name, entityId: ev.id, value: `issued ${ev.issuedAt}, age ${ageDays} days` }], note: "No validUntil date; age exceeds 365-day freshness threshold" }],
        evidenceIds: [ev.id],
        affected: [{ kind: "asset", id: asset.id, label: asset.name }, { kind: "evidence", id: ev.id, label: ev.title }],
        calculation: { valuation_date: ev.issuedAt, age_days: ageDays, value_inr: ev.facts.value_inr ?? null, valuer, as_of: s.asOf, threshold_days: 365 },
        explanation: `The most recent independent valuation for ${asset.name} was issued on ${ev.issuedAt} (${ageDays} days before ${s.asOf}). It has no validUntil date, so the generic freshness rule (R10) does not flag it — but a ${ageDays}-day-old valuation may not reflect current market conditions.`,
        limitations: "Freshness window is a prototype default. Some jurisdictions accept older valuations if no material change has occurred.",
        nextAction: "Commission a fresh independent valuation and update the evidence record.",
        fingerprint: fp(R15.id, asset.id),
      });
    }
    return out;
  },
};

// R16 Real-estate missing title deed or encumbrance certificate on active series
const R16: RuleDef = {
  id: "R16_RE_MISSING_TITLE_OR_ENCUMBRANCE", name: "Real-estate missing title deed or encumbrance certificate", category: "COVERAGE",
  description: "A real-estate asset with at least one active token series is missing TITLE_DEED or ENCUMBRANCE_CERT (or both). More targeted than R11's full required-list check.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    const reAssets = ctx.assets.filter((a) => a.type === "REAL_ESTATE");
    for (const asset of reAssets) {
      const hasSeries = ctx.activeSeries.some((s) => s.assetId === asset.id);
      if (!hasSeries) continue;
      const have = new Set(ctx.usableEvidence.filter((e) => e.assetId === asset.id).map((e) => e.kind));
      const missingTitle = !have.has("TITLE_DEED");
      const missingEnc = !have.has("ENCUMBRANCE_CERT");
      if (!missingTitle && !missingEnc) continue;
      const missing: string[] = [];
      if (missingTitle) missing.push("TITLE_DEED");
      if (missingEnc) missing.push("ENCUMBRANCE_CERT");
      const severity: Severity = missingTitle ? "HIGH" : "MEDIUM";
      out.push({
        ruleId: R16.id, category: R16.category, severity, confidence: 1, matchKind: "COVERAGE_GAP",
        title: `${asset.name}: missing ${missing.join(" and ")} despite having active token series`,
        matchedFields: [{ field: "missing document kinds", values: missing.map((k) => ({ entity: asset.name, entityId: asset.id, value: k })), note: missingTitle ? "TITLE_DEED is critical — no ownership evidence" : "ENCUMBRANCE_CERT missing — encumbrances cannot be verified" }],
        evidenceIds: [],
        affected: [{ kind: "asset", id: asset.id, label: asset.name }, ...ctx.activeSeries.filter((s) => s.assetId === asset.id).map((s) => ({ kind: "series" as const, id: s.id, label: `${s.symbol} — ${s.name}` }))],
        calculation: { required: ["TITLE_DEED", "ENCUMBRANCE_CERT"], missing, have: [...have].sort() },
        explanation: `${asset.name} has active token series but is missing ${missing.join(" and ")}. Investors in these tokens cannot verify ownership chain or existing charges.`,
        limitations: "Title and encumbrance evidence may exist but not yet submitted to Nivara.",
        nextAction: "Request title deed (registry extract) and an encumbrance certificate from the issuer.",
        fingerprint: fp(R16.id, asset.id),
      });
    }
    return out;
  },
};

// R17 Digital-gold product-type isolation (same lot, different product types)
const R17: RuleDef = {
  id: "R17_DG_PRODUCT_TYPE_ISOLATION", name: "Digital-gold series share a lot across different product types", category: "IDENTITY",
  description: "Two or more DIGITAL_GOLD token series reference the same lot/bar (refNorm) but their parent assets declare different product_type values. Different products should not share reserve lots without explicit disclosure.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    const dgSeries = ctx.activeSeries.filter((s) => ctx.asset(s.assetId)?.type === "DIGITAL_GOLD");
    for (const [ref, list] of groupBy(dgSeries, (s) => s.refNorm)) {
      if (list.length < 2) continue;
      const withType = list.map((s) => ({ series: s, productType: String(ctx.asset(s.assetId)?.details.product_type ?? "UNKNOWN") }));
      const distinctTypes = new Set(withType.map((x) => x.productType));
      if (distinctTypes.size < 2) continue; // same product type — already caught by R01 if needed
      out.push({
        ruleId: R17.id, category: R17.category, severity: "HIGH", confidence: 0.9, matchKind: "EXACT",
        title: `${list.length} DIGITAL_GOLD series share lot ${ref} across ${distinctTypes.size} distinct product types`,
        matchedFields: [
          { field: "collateral_ref (normalised)", values: list.map((s) => ({ entity: `${s.symbol} (${ctx.party(s.platformId)})`, entityId: s.id, value: `${s.refRaw} → ${s.refNorm}` })) },
          { field: "product_type", values: withType.map((x) => ({ entity: x.series.symbol, entityId: x.series.id, value: x.productType })), note: "Product types DIFFER — distinct legal products should not share the same reserve lot without explicit disclosure" },
        ],
        evidenceIds: [],
        affected: dedupe([{ kind: "reference", id: ref, label: ref }, ...seriesAffected(ctx, list)]),
        calculation: { ref_norm: ref, series_count: list.length, product_types: [...distinctTypes], per_series: withType.map((x) => ({ series: x.series.symbol, product_type: x.productType, scope: x.series.scope })) },
        explanation: `Token series ${list.map((s) => s.symbol).join(", ")} all point to lot ${ref} but represent different product types (${[...distinctTypes].join(" vs ")}). Mixing distinct legal products on the same lot conflates investor rights and reserve entitlements.`,
        limitations: "Different product types on the same lot may be intentional (e.g., a segregated tranche of the same bar). Confirm with the operator.",
        nextAction: "Confirm with each operator whether the lot/bar is shared or distinct. If shared, require separate scope identifiers and a custodian confirmation.",
        fingerprint: fp(R17.id, ref, ...list.map((s) => s.id)),
      });
    }
    return out;
  },
};

// R18 Digital-gold reused lot/assay certificate document number across different operators
const R18: RuleDef = {
  id: "R18_DG_REUSED_LOT_CERTIFICATE", name: "Digital-gold custody/assay certificate reused across operators", category: "EVIDENCE",
  description: "Two or more DIGITAL_GOLD assets from different operators reference the same CUSTODY_STATEMENT or ASSAY_CERT document number. Specialised version of R03 scoped to gold lot/assay certificates.",
  run: (_s, ctx) => {
    const out: FindingDraft[] = [];
    const goldEv = ctx.usableEvidence.filter((e) => {
      if (!e.docNumberNorm || !e.assetId) return false;
      if (!["CUSTODY_STATEMENT", "ASSAY_CERT"].includes(e.kind)) return false;
      return ctx.asset(e.assetId)?.type === "DIGITAL_GOLD";
    });
    for (const [docNorm, list] of groupBy(goldEv, (e) => e.docNumberNorm)) {
      const assetIds = new Set(list.map((e) => e.assetId));
      if (assetIds.size < 2) continue;
      // Require at least 2 distinct operators
      const operators = new Set(
        [...assetIds].map((id) => {
          const a = ctx.asset(id);
          return String(a?.details.operator ?? a?.issuerId ?? id);
        }),
      );
      if (operators.size < 2) continue;
      const allCustody = list.every((e) => e.kind === "CUSTODY_STATEMENT");
      const severity: Severity = allCustody ? "HIGH" : "MEDIUM";
      out.push({
        ruleId: R18.id, category: R18.category, severity, confidence: 0.92, matchKind: "EXACT",
        title: `Digital-gold document number ${docNorm} appears in evidence for ${assetIds.size} different operators`,
        matchedFields: [{ field: "doc_number (normalised)", values: list.map((e) => ({ entity: `${e.kind} — ${ctx.asset(e.assetId)?.name ?? "?"}`, entityId: e.id, value: `${e.docNumber} → ${docNorm}` })), note: `${list.every((e) => e.sha256 && e.sha256 === list[0].sha256) ? "Files are also byte-identical" : "Files differ (different hash)"} — ${allCustody ? "all are CUSTODY_STATEMENTs" : "mixed kinds"}` }],
        evidenceIds: list.map((e) => e.id),
        affected: dedupe([...list.map((e) => ({ kind: "evidence" as const, id: e.id, label: e.title })), ...list.flatMap((e) => (ctx.asset(e.assetId) ? [{ kind: "asset" as const, id: e.assetId!, label: ctx.asset(e.assetId)!.name }] : []))]),
        calculation: { doc_number_norm: docNorm, kinds: list.map((e) => e.kind), operators: [...operators], assets: [...assetIds].map((id) => ctx.asset(id)?.name ?? id) },
        explanation: `The same ${allCustody ? "custody statement" : "certificate"} number (${docNorm}) is relied on by ${[...assetIds].map((id) => ctx.asset(id)?.name).join(" and ")} — operated by distinct parties (${[...operators].join(", ")}). One certificate should not support multiple distinct products.`,
        limitations: "A shared custodian may legitimately issue one pooled statement covering multiple products. Confirm with the custodian that lot allocations are separately itemised.",
        nextAction: "Request separate, product-specific custody statements from each operator's custodian.",
        fingerprint: fp(R18.id, docNorm, ...list.map((e) => e.id)),
      });
    }
    return out;
  },
};

export const RULES: RuleDef[] = [R01, R02, R03, R04, R05, R06, R07, R08, R09, R10, R11, R12, R13, R14, R15, R16, R17, R18];

const SEV_ORDER: Record<Severity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };

/** Run every rule on a snapshot. Deterministic: output sorted by severity, rule, fingerprint. */
export function evaluate(s: Snapshot): FindingDraft[] {
  const ctx = makeCtx(s);
  const all = RULES.flatMap((r) => r.run(s, ctx));
  return all.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.ruleId.localeCompare(b.ruleId) || a.fingerprint.localeCompare(b.fingerprint));
}

export const severityRank = (s: Severity) => SEV_ORDER[s];

// ── from scan.ts ──────────────────────────────────────────
export interface ScanResult {
  scanId: string;
  asOf: string;
  inputHash: string;
  findingsCount: number;
  bySeverity: Record<string, number>;
  newFindings: number;
  staleTransitions: number;
}

/** Run all rules against current data, upsert findings by fingerprint (reviewer status preserved), audit it. */
export function runScan(db: DB, opts: { asOf?: string; actor?: string } = {}): ScanResult {
  const asOf = opts.asOf ?? todayIso();
  const actor = opts.actor ?? "analyst";
  const started = nowIso();
  const snap = loadSnapshot(db, asOf);
  const inputHash = stableHash(snap);
  const drafts = evaluate(snap);
  const scanId = newId();

  let newFindings = 0;
  let staleTransitions = 0;
  const tx = db.transaction(() => {
    const finished = nowIso();
    db.prepare("INSERT INTO scans (id, as_of, input_hash, rules_json, findings_count, started_at, finished_at) VALUES (?,?,?,?,?,?,?)").run(
      scanId, asOf, inputHash, JSON.stringify(RULES.map((r) => r.id)), drafts.length, started, finished,
    );
    const get = db.prepare("SELECT id, reviewer_status FROM risk_findings WHERE fingerprint = ?");
    const ins = db.prepare(`INSERT INTO risk_findings (id,fingerprint,rule_id,category,severity,confidence,match_kind,title,matched_fields_json,evidence_ids_json,affected_json,calculation_json,input_snapshot_json,explanation,limitations,next_action,reviewer_status,first_seen_scan_id,last_seen_scan_id,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'OPEN',?,?,?,?)`);
    const upd = db.prepare(`UPDATE risk_findings SET severity=?, confidence=?, match_kind=?, title=?, matched_fields_json=?, evidence_ids_json=?, affected_json=?, calculation_json=?, input_snapshot_json=?, explanation=?, limitations=?, next_action=?, last_seen_scan_id=?, updated_at=?, reviewer_status=? WHERE id=?`);
    for (const d of drafts) {
      const snapshotInfo = JSON.stringify({ scan_id: scanId, as_of: asOf, input_hash: inputHash, rule: d.ruleId });
      const existing = get.get(d.fingerprint) as { id: string; reviewer_status: string } | undefined;
      if (existing) {
        const status = existing.reviewer_status === "RESOLVED" ? "OPEN" : existing.reviewer_status; // re-opened if it re-triggers
        upd.run(d.severity, d.confidence, d.matchKind, d.title, JSON.stringify(d.matchedFields), JSON.stringify(d.evidenceIds), JSON.stringify(d.affected), JSON.stringify(d.calculation ?? null), snapshotInfo, d.explanation, d.limitations, d.nextAction, scanId, finished, status, existing.id);
      } else {
        newFindings++;
        ins.run(newId(), d.fingerprint, d.ruleId, d.category, d.severity, d.confidence, d.matchKind, d.title, JSON.stringify(d.matchedFields), JSON.stringify(d.evidenceIds), JSON.stringify(d.affected), JSON.stringify(d.calculation ?? null), snapshotInfo, d.explanation, d.limitations, d.nextAction, scanId, scanId, finished, finished);
      }
    }
    // Deterministic freshness transition: past-window evidence becomes STALE (recorded in append-only history).
    const setStatus = db.prepare("UPDATE evidence SET status = 'STALE' WHERE id = ?");
    const hist = db.prepare("INSERT INTO evidence_history (id, evidence_id, from_status, to_status, actor, reason, at) VALUES (?,?,?,?,?,?,?)");
    for (const e of snap.evidence) {
      if (["STALE", "REJECTED", "DISPUTED", "NOT_PROVIDED"].includes(e.status)) continue;
      const f = freshness(e, asOf);
      if (f.stale) {
        setStatus.run(e.id);
        hist.run(newId(), e.id, e.status, "STALE", "nivara-scan", `Freshness rule (as of ${asOf}): ${f.reason}`, finished);
        staleTransitions++;
      }
    }
    appendAudit(db, { actor, action: "RISK_SCAN_COMPLETED", entityType: "scan", entityId: scanId, details: { as_of: asOf, input_hash: inputHash, findings: drafts.length, new_findings: newFindings, stale_transitions: staleTransitions } });
  });
  tx();

  const bySeverity: Record<string, number> = {};
  for (const d of drafts) bySeverity[d.severity] = (bySeverity[d.severity] ?? 0) + 1;
  return { scanId, asOf, inputHash, findingsCount: drafts.length, bySeverity, newFindings, staleTransitions };
}

export function latestScan(db: DB): { id: string; as_of: string; input_hash: string; findings_count: number; finished_at: string } | undefined {
  return db.prepare("SELECT id, as_of, input_hash, findings_count, finished_at FROM scans ORDER BY finished_at DESC LIMIT 1").get() as never;
}

export interface FindingRow {
  id: string; fingerprint: string; rule_id: string; category: string; severity: string; confidence: number; match_kind: string; title: string;
  matched_fields_json: string; evidence_ids_json: string; affected_json: string; calculation_json: string | null; input_snapshot_json: string;
  explanation: string; limitations: string; next_action: string; reviewer_status: string; reviewer_note: string | null;
  first_seen_scan_id: string; last_seen_scan_id: string; created_at: string; updated_at: string;
}

export function hydrateFinding(r: FindingRow, latestScanId?: string) {
  return {
    id: r.id, fingerprint: r.fingerprint, ruleId: r.rule_id, category: r.category, severity: r.severity, confidence: r.confidence, matchKind: r.match_kind,
    title: r.title, matchedFields: parseJson(r.matched_fields_json, [] as FindingDraft["matchedFields"]), evidenceIds: parseJson(r.evidence_ids_json, [] as string[]),
    affected: parseJson(r.affected_json, [] as FindingDraft["affected"]), calculation: parseJson<Record<string, unknown> | null>(r.calculation_json, null),
    inputSnapshot: parseJson<Record<string, unknown>>(r.input_snapshot_json, {}), explanation: r.explanation, limitations: r.limitations, nextAction: r.next_action,
    reviewerStatus: r.reviewer_status, reviewerNote: r.reviewer_note, createdAt: r.created_at, updatedAt: r.updated_at,
    active: latestScanId ? r.last_seen_scan_id === latestScanId : true,
  };
}
export type Finding = ReturnType<typeof hydrateFinding>;
