/* eslint-disable @typescript-eslint/no-explicit-any */
import type { DB } from "./db";
import { parseJson } from "./util";
import { loadSnapshot, todayIso, type Snapshot, freshness, reconcileSeries, RULES, severityRank, type Severity, hydrateFinding, latestScan, type Finding, type FindingRow } from "./engine";
import { computeHealth, type Health } from "./analysis";
import { verifyAuditChain, type AuditRow } from "./db";
import { assetRiskTier } from "./suitability";

export interface Ctx { snap: Snapshot; findings: Finding[]; latestScanId: string | null; bookSeries: Set<string> }

export function loadCtx(db: DB, asOf = todayIso()): Ctx {
  const snap = loadSnapshot(db, asOf);
  const scan = latestScan(db);
  const rows = db.prepare("SELECT * FROM risk_findings").all() as FindingRow[];
  const findings = rows.map((r) => hydrateFinding(r, scan?.id)).sort((a, b) => severityRank(a.severity as Severity) - severityRank(b.severity as Severity) || a.ruleId.localeCompare(b.ruleId));
  const bookSeries = new Set((db.prepare("SELECT DISTINCT token_series_id id FROM order_book").all() as { id: string }[]).map((r) => r.id));
  return { snap, findings, latestScanId: scan?.id ?? null, bookSeries };
}

const isOpen = (f: Finding) => f.active && !["FALSE_POSITIVE", "RESOLVED"].includes(f.reviewerStatus);

export function findingsForAsset(ctx: Ctx, assetId: string): Finding[] {
  const seriesIds = ctx.snap.series.filter((s) => s.assetId === assetId).map((s) => s.id);
  return ctx.findings.filter((f) => f.affected.some((a) => a.id === assetId || seriesIds.includes(a.id)));
}

export function partyName(ctx: Ctx, id: string | null) {
  return id ? ctx.snap.parties.find((p) => p.id === id)?.name ?? "Unknown" : null;
}

export function dashboardSummary(db: DB) {
  const ctx = loadCtx(db);
  const open = ctx.findings.filter(isOpen);
  const bySeverity: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 };
  for (const f of open) bySeverity[f.severity]++;
  const byType: Record<string, number> = { REAL_ESTATE: 0, DIGITAL_GOLD: 0, BOND: 0 };
  for (const a of ctx.snap.assets) byType[a.type]++;
  const stale = ctx.snap.evidence.filter((e) => e.status === "STALE" || freshness(e, ctx.snap.asOf).stale);
  const exposure = (key: (s: Snapshot["series"][number]) => string | null) => {
    const m = new Map<string, number>();
    for (const s of ctx.snap.series) {
      const k = key(s);
      if (!k) continue;
      m.set(k, (m.get(k) ?? 0) + s.supply * s.nav);
    }
    return [...m.entries()].map(([id, v]) => ({ id, name: partyName(ctx, id) ?? id, exposureInr: Math.round(v) })).sort((a, b) => b.exposureInr - a.exposureInr);
  };
  const assetsById = new Map(ctx.snap.assets.map((a) => [a.id, a]));
  const audit = db.prepare("SELECT * FROM audit_events ORDER BY seq DESC LIMIT 8").all() as AuditRow[];
  const scan = latestScan(db);
  const totalExposure = ctx.snap.series.reduce((t, s) => t + s.supply * s.nav, 0);
  return {
    asOf: ctx.snap.asOf,
    assetsByType: byType,
    assetsTotal: ctx.snap.assets.length,
    seriesTotal: ctx.snap.series.length,
    totalExposureInr: Math.round(totalExposure),
    openFindingsBySeverity: bySeverity,
    openFindingsTotal: open.length,
    topFindings: open.slice(0, 6).map((f) => ({ id: f.id, title: f.title, severity: f.severity, ruleId: f.ruleId, matchKind: f.matchKind })),
    staleEvidence: stale.map((e) => ({ id: e.id, title: e.title, kind: e.kind, assetId: e.assetId, assetName: assetsById.get(e.assetId ?? "")?.name ?? "", reason: freshness(e, ctx.snap.asOf).reason ?? `status ${e.status}` })),
    exposureByIssuer: exposure((s) => s.issuerId),
    exposureByCustodian: exposure((s) => assetsById.get(s.assetId)?.custodianId ?? null),
    recentAudit: audit.map((a) => ({ seq: a.seq, at: a.at, actor: a.actor, action: a.action, entityType: a.entity_type, entityId: a.entity_id })),
    lastScan: scan ?? null,
    pausedSeries: ctx.snap.series.filter((s) => s.status === "PAUSED").map((s) => ({ id: s.id, symbol: s.symbol })),
  };
}

export function listAssets(db: DB, filter: { type?: string; search?: string } = {}) {
  const ctx = loadCtx(db);
  const q = (filter.search ?? "").toLowerCase();
  return ctx.snap.assets
    .filter((a) => !filter.type || a.type === filter.type)
    .filter((a) => !q || [a.name, a.refRaw, a.refNorm, partyName(ctx, a.issuerId) ?? ""].some((x) => x.toLowerCase().includes(q)))
    .map((a) => {
      const series = ctx.snap.series.filter((s) => s.assetId === a.id);
      const fs = findingsForAsset(ctx, a.id).filter(isOpen);
      const h = computeHealth(ctx.snap, a, ctx.findings, ctx.bookSeries);
      const worst = fs.length ? fs.map((f) => f.severity).sort((x, y) => severityRank(x as Severity) - severityRank(y as Severity))[0] : null;
      return {
        id: a.id, type: a.type, name: a.name, issuer: partyName(ctx, a.issuerId), platform: partyName(ctx, a.platformId), ref: a.refNorm,
        series: series.map((s) => ({ id: s.id, symbol: s.symbol, status: s.status })), exposureInr: Math.round(series.reduce((t, s) => t + s.supply * s.nav, 0)),
        openFindings: fs.length, worstSeverity: worst, healthScore: h.score, coveragePct: h.coveragePct,
        alerts: fs.reduce((m, f) => ({ ...m, [f.severity]: (m[f.severity] ?? 0) + 1 }), {} as Record<string, number>),
      };
    });
}

export function assetDetail(db: DB, id: string) {
  const ctx = loadCtx(db);
  const a = ctx.snap.assets.find((x) => x.id === id);
  if (!a) return null;
  const series = ctx.snap.series.filter((s) => s.assetId === id);
  const seriesIds = series.map((s) => s.id);
  const evidence = ctx.snap.evidence.filter((e) => e.assetId === id).map((e) => ({ ...e, freshness: freshness(e, ctx.snap.asOf) }));
  const claims = ctx.snap.claims.filter((c) => c.assetId === id || c.refNorm === a.refNorm || (c.seriesId && seriesIds.includes(c.seriesId)));
  const findings = findingsForAsset(ctx, id);
  const health = computeHealth(ctx.snap, a, ctx.findings, ctx.bookSeries);
  const entityIds = [id, ...seriesIds, ...evidence.map((e) => e.id)];
  const audit = db.prepare(`SELECT * FROM audit_events WHERE entity_id IN (${entityIds.map(() => "?").join(",")}) ORDER BY seq DESC LIMIT 50`).all(...entityIds) as AuditRow[];
  const history = evidence.length ? (db.prepare(`SELECT * FROM evidence_history WHERE evidence_id IN (${evidence.map(() => "?").join(",")}) ORDER BY at DESC`).all(...evidence.map((e) => e.id)) as any[]) : [];
  const sameRefSeries = ctx.snap.series.filter((s) => s.refNorm === a.refNorm && s.assetId !== id);
  return {
    asOf: ctx.snap.asOf,
    asset: { ...a, issuer: partyName(ctx, a.issuerId), platform: partyName(ctx, a.platformId), custodian: partyName(ctx, a.custodianId), trustee: partyName(ctx, a.trusteeId) },
    series: series.map((s) => ({ ...s, platform: partyName(ctx, s.platformId), issuer: partyName(ctx, s.issuerId), exposureInr: Math.round(s.supply * s.nav), reconciliation: reconcileSeries(ctx.snap, s) })),
    sameReferenceElsewhere: sameRefSeries.map((s) => ({ id: s.id, symbol: s.symbol, platform: partyName(ctx, s.platformId), assetId: s.assetId })),
    evidence, claims, findings, health, audit, history,
    limitations: limitationsFor(a.type),
  };
}

export function limitationsFor(type: string): string[] {
  const common = [
    "All data on this page is DEMO / SYNTHETIC.",
    "A SHA-256 hash proves a file has not changed since it was recorded — not that its contents are true.",
    "The blockchain records token ownership; it cannot prove the physical asset exists or that the legal right is valid.",
  ];
  if (type === "REAL_ESTATE") return [...common, "A property token is not automatic legal ownership of the property: rights depend on the SPV/LLP structure, offering documents and applicable law.", "Address similarity is not proof of the same legal property."];
  if (type === "DIGITAL_GOLD") return [...common, "App-based digital gold, Gold ETFs, Electronic Gold Receipts and vaulted tokenised gold are different products with different legal frameworks.", "Custodian statements are claims by the custodian; Nivara does not count bars."];
  return [...common, "Payment records are observations, not a credit rating or default prediction.", "Wrapper tokens give economic interest via an SPV, not direct bond ownership."];
}

export function listEvidence(db: DB, filter: { assetId?: string; status?: string } = {}) {
  const ctx = loadCtx(db);
  const assets = new Map(ctx.snap.assets.map((a) => [a.id, a.name]));
  const challenges = db.prepare("SELECT * FROM evidence_challenges ORDER BY created_at DESC").all() as any[];
  return ctx.snap.evidence
    .filter((e) => !filter.assetId || e.assetId === filter.assetId)
    .filter((e) => !filter.status || e.status === filter.status)
    .map((e) => ({ ...e, assetName: assets.get(e.assetId ?? "") ?? "—", freshness: freshness(e, ctx.snap.asOf), challenges: challenges.filter((c) => c.evidence_id === e.id) }))
    .sort((a, b) => a.assetName.localeCompare(b.assetName) || a.kind.localeCompare(b.kind));
}

export function evidenceDetail(db: DB, id: string) {
  const e = db.prepare("SELECT * FROM evidence WHERE id = ?").get(id) as any;
  if (!e) return null;
  const history = db.prepare("SELECT * FROM evidence_history WHERE evidence_id = ? ORDER BY at ASC").all(id);
  const challenges = db.prepare("SELECT * FROM evidence_challenges WHERE evidence_id = ? ORDER BY created_at DESC").all(id);
  const sameHash = e.sha256 ? db.prepare("SELECT id, title, asset_id FROM evidence WHERE sha256 = ? AND id != ?").all(e.sha256, id) : [];
  return { evidence: { ...e, facts: parseJson(e.facts_json, {}) }, history, challenges, sameHash };
}

export function listFindings(db: DB, filter: { severity?: string; status?: string; ruleId?: string; includeInactive?: boolean; assetId?: string } = {}) {
  const ctx = loadCtx(db);
  const forAsset = filter.assetId ? new Set(findingsForAsset(ctx, filter.assetId).map((f) => f.id)) : null;
  return ctx.findings
    .filter((f) => !forAsset || forAsset.has(f.id))
    .filter((f) => filter.includeInactive || f.active)
    .filter((f) => !filter.severity || f.severity === filter.severity)
    .filter((f) => !filter.status || f.reviewerStatus === filter.status)
    .filter((f) => !filter.ruleId || f.ruleId === filter.ruleId);
}

export function findingDetail(db: DB, id: string) {
  const ctx = loadCtx(db);
  const f = ctx.findings.find((x) => x.id === id);
  if (!f) return null;
  const evidence = ctx.snap.evidence.filter((e) => f.evidenceIds.includes(e.id)).map((e) => ({ ...e, freshness: freshness(e, ctx.snap.asOf) }));
  const rule = RULES.find((r) => r.id === f.ruleId);
  const seriesOptions = ctx.snap.series.filter((s) => f.affected.some((a) => a.id === s.id || a.id === s.assetId)).map((s) => ({ id: s.id, symbol: s.symbol, status: s.status, platform: partyName(ctx, s.platformId), onchainSeriesId: s.onchainSeriesId }));
  return { finding: f, evidence, rule: rule ? { id: rule.id, name: rule.name, description: rule.description, category: rule.category } : null, seriesOptions };
}

export function incidentReport(db: DB, id: string): string | null {
  const d = findingDetail(db, id);
  if (!d) return null;
  const f = d.finding;
  const lines = [
    `# Nivara incident report — ${f.id}`,
    "",
    "> DEMO / SYNTHETIC DATA. Prototype output — not an audit opinion, legal opinion, credit rating or investment advice.",
    "",
    `- **Finding ID:** ${f.id}`,
    `- **Rule:** ${f.ruleId} — ${d.rule?.name ?? ""}`,
    `- **Severity / confidence:** ${f.severity} / ${Math.round(f.confidence * 100)}%  (match kind: ${f.matchKind})`,
    `- **Reviewer status:** ${f.reviewerStatus}${f.reviewerNote ? ` — ${f.reviewerNote}` : ""}`,
    `- **Scan:** ${String(f.inputSnapshot.scan_id ?? "")} as of ${String(f.inputSnapshot.as_of ?? "")} (input hash ${String(f.inputSnapshot.input_hash ?? "").slice(0, 16)}…)`,
    "",
    `## ${f.title}`,
    "",
    f.explanation,
    "",
    "## Matched fields",
    ...f.matchedFields.flatMap((m) => [`**${m.field}**${m.note ? ` — ${m.note}` : ""}`, ...m.values.map((v) => `- ${v.entity}: \`${v.value}\``), ""]),
    "## Calculation / assumptions",
    "```json",
    JSON.stringify(f.calculation, null, 2),
    "```",
    "",
    "## Evidence",
    ...(d.evidence.length ? d.evidence.map((e) => `- ${e.title} (${e.kind}) — source ${e.sourceType}, submitter ${e.submitter}, status ${e.status}, issued ${e.issuedAt ?? "—"}, observed ${e.observedAt ?? "—"}, sha256 \`${e.sha256}\``) : ["- None directly attached (see matched fields)."]),
    "",
    "## Affected entities",
    ...f.affected.map((a) => `- ${a.kind}: ${a.label}`),
    "",
    "## Limitations",
    f.limitations,
    "",
    "## Recommended next action",
    f.nextAction,
    "",
    `_Generated ${new Date().toISOString()}_`,
  ];
  return lines.join("\n");
}

export function listAudit(db: DB, limit = 200) {
  const rows = db.prepare("SELECT * FROM audit_events ORDER BY seq DESC LIMIT ?").all(limit) as AuditRow[];
  return { events: rows.map((r) => ({ ...r, details: parseJson(r.details_json, {}) })), chain: verifyAuditChain(db) };
}

export function listScenarioRuns(db: DB) {
  return (db.prepare("SELECT id, scenario_type, params_json, input_hash, result_hash, actor, created_at, result_json FROM scenario_runs ORDER BY created_at DESC LIMIT 50").all() as any[]).map((r) => ({
    id: r.id, type: r.scenario_type, params: parseJson(r.params_json, {}), inputHash: r.input_hash, resultHash: r.result_hash, actor: r.actor, createdAt: r.created_at,
    severity: parseJson<{ severity?: string }>(r.result_json, {}).severity ?? null,
  }));
}

export function marketData(db: DB) {
  const ctx = loadCtx(db);
  const holdings = db.prepare("SELECT token_series_id id, SUM(units) units FROM holdings GROUP BY token_series_id").all() as { id: string; units: number }[];
  const held = new Map(holdings.map((h) => [h.id, h.units]));
  return ctx.snap.series.filter((s) => s.listed).map((s) => {
    const a = ctx.snap.assets.find((x) => x.id === s.assetId)!;
    const fs = findingsForAsset(ctx, a.id).filter(isOpen);
    const h = computeHealth(ctx.snap, a, ctx.findings, ctx.bookSeries);
    const book = db.prepare("SELECT side, price_inr, units FROM order_book WHERE token_series_id = ? ORDER BY price_inr DESC").all(s.id) as any[];
    return {
      id: s.id, symbol: s.symbol, name: s.name, assetId: a.id, assetName: a.name, assetType: a.type, status: s.status, nav: s.nav, unit: s.unit, unitSize: s.unitSize,
      supply: s.supply, available: Math.max(0, s.supply - (held.get(s.id) ?? 0)), rights: a.rights,
      openFindings: fs.map((f) => ({ id: f.id, title: f.title, severity: f.severity })), healthScore: h.score, coveragePct: h.coveragePct,
      bestBid: book.filter((b) => b.side === "BID")[0]?.price_inr ?? null, onchainSeriesId: s.onchainSeriesId,
      riskTier: assetRiskTier(a.type, a.details, ctx.snap.asOf).tier,
    };
  });
}

export function listWallets(db: DB) {
  const wallets = db.prepare("SELECT * FROM wallets ORDER BY created_at, label").all() as any[];
  const holdings = db.prepare("SELECT h.wallet_id, h.units, s.id series_id, s.symbol, s.nav_per_unit_inr nav, s.status FROM holdings h JOIN token_series s ON s.id = h.token_series_id WHERE h.units > 0").all() as any[];
  const trades = db.prepare("SELECT t.*, s.symbol FROM trades t JOIN token_series s ON s.id = t.token_series_id ORDER BY t.created_at DESC LIMIT 100").all() as any[];
  return wallets.map((w) => ({
    id: w.id, label: w.label, address: w.address, kycStatus: w.kyc_status, kycTier: w.kyc_tier, kycExpiry: w.kyc_expiry, panMasked: w.pan_masked, riskScore: w.risk_score, tinr: w.tinr_balance,
    holdings: holdings.filter((h) => h.wallet_id === w.id).map((h) => ({ seriesId: h.series_id, symbol: h.symbol, units: h.units, valueInr: Math.round(h.units * h.nav), status: h.status })),
    trades: trades.filter((t) => t.wallet_id === w.id),
  }));
}

export function selectOptions(db: DB) {
  return {
    series: db.prepare("SELECT s.id, s.symbol, s.name, a.type FROM token_series s JOIN assets a ON a.id = s.asset_id ORDER BY a.type, s.symbol").all() as any[],
    assets: db.prepare("SELECT id, name, type FROM assets ORDER BY type, name").all() as any[],
    parties: db.prepare("SELECT id, name, kind FROM parties ORDER BY kind, name").all() as any[],
  };
}
