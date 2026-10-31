import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { assetDetail } from "@/lib/queries";
import { ActionButton, ExplainBox } from "@/components/client";
import { EvidenceActions } from "@/components/panels";
import { date, dateTime, Demo, Empty, inr, JsonBlock, KV, Notice, num, PageHeader, Section, SeverityBadge, short, StatusBadge, TypeBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = assetDetail(getDb(), id);
  if (!d) notFound();
  const a = d.asset;
  const open = d.findings.filter((f) => f.active && !["FALSE_POSITIVE", "RESOLVED"].includes(f.reviewerStatus));
  const det = a.details as Record<string, unknown>;

  return (
    <div className="space-y-6">
      <div className="text-sm text-slate-600"><Link href="/assets" className="link">Assets</Link> / {a.name}</div>
      <PageHeader
        title={a.name}
        subtitle={<span className="flex flex-wrap items-center gap-2"><TypeBadge t={a.type} /><Demo /><span className="mono text-slate-700">{a.refNorm}</span><span>raw: <span className="mono">{a.refRaw}</span></span></span>}
        actions={<><Link className="btn-secondary" href={`/graph?assetId=${a.id}`}>Trace in graph</Link><Link className="btn-secondary" href={`/evidence?assetId=${a.id}#upload`}>Add evidence</Link></>}
      />

      {d.sameReferenceElsewhere.length > 0 && (
        <Notice tone="danger">
          The same normalised reference <span className="mono">{a.refNorm}</span> is also cited by: {d.sameReferenceElsewhere.map((s, i) => <span key={s.id}>{i > 0 && ", "}<Link className="link" href={`/assets/${s.assetId}`}>{s.symbol}</Link> ({s.platform})</span>)}. See findings below — this is a potential conflict for review, not proof of wrongdoing.
        </Notice>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Section title="For investors: what this token gives you" subtitle="Plain-language summary. Technical detail for judges is at the bottom of the page.">
            <p className="text-sm leading-relaxed text-slate-800">{a.rights}</p>
            <div className="mt-4"><KV items={[["Issuer", a.issuer], ["Listed on", a.platform], ["Custodian", a.custodian], ["Trustee", a.trustee], ["Status", <StatusBadge key="s" s={a.status} />], ["Open findings", open.length ? `${open.length} (worst ${open[0].severity})` : "None open"]]} /></div>
            <div className="mt-4"><ExplainBox path={`/api/assets/${a.id}/explain`} title="AI risk explainer (plain language)" /></div>
          </Section>

          <Section title="Token series" subtitle="Reconciliation compares in-scope entitlement (supply × unit size) with declared backing for the same unit, scope and snapshot.">
            {d.series.length === 0 ? <Empty>No token series reference this asset.</Empty> : (
              <div className="space-y-4">
                {d.series.map((s) => (
                  <div key={s.id} className="rounded-lg border border-ink-700 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2"><span className="mono text-base text-slate-950">{s.symbol}</span><span className="text-sm text-slate-700">{s.name}</span><StatusBadge s={s.status} />{s.origin !== "SEED" && <Demo>{s.origin.replace("_", " ")}</Demo>}</div>
                      <div className="text-xs text-slate-600">ERC-1155 · {s.platform}{s.onchainSeriesId ? ` · on-chain series #${s.onchainSeriesId} (if deployed)` : ""}</div>
                    </div>
                    <div className="mt-3 grid gap-3 text-sm md:grid-cols-4">
                      <div><div className="text-xs text-slate-500">Supply</div>{num(s.supply, 0)} units × {s.unitSize} {s.unit}</div>
                      <div><div className="text-xs text-slate-500">Entitlement</div>{num(s.reconciliation.entitlement, 4)} {s.unit}</div>
                      <div><div className="text-xs text-slate-500">Declared backing</div>{s.reconciliation.backing === null ? <span className="text-slate-600">UNKNOWN / NOT PROVIDED</span> : `${num(s.reconciliation.backing, 4)} ${s.unit}`}</div>
                      <div><div className="text-xs text-slate-500">Result</div><StatusBadge s={s.reconciliation.status} />{s.reconciliation.difference !== null && <span className="ml-1 text-xs text-slate-600">Δ {num(s.reconciliation.difference, 4)} ({num(s.reconciliation.differencePct)}%)</span>}</div>
                    </div>
                    <p className="mt-2 text-xs text-slate-500">Backing source: {s.reconciliation.backingSource ?? "none"}{s.reconciliation.snapshot ? ` · snapshot ${s.reconciliation.snapshot}` : ""}{s.reconciliation.backingSource && !s.reconciliation.backingSourceIndependent ? " · issuer-submitted (not independent)" : ""} · exposure {inr(s.exposureInr)} at DEMO NAV {inr(s.nav, 2)}/unit</p>
                    {s.origin === "SEED" && (
                      <div className="mt-3 border-t border-ink-800 pt-3">
                        <ActionButton path="/api/demo/inject-conflict" body={{ sourceSeriesId: s.id, actor: "demo-judge" }} label="Introduce conflicting series (demo)" busyLabel="Injecting…" className="btn-secondary text-xs" successText={"Injected a NorthStar series citing \"{rawReference}\" (normalises to {normalised}). Now run the Nivara scan from the Overview or Findings page."} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Evidence" subtitle="Status, timestamps, SHA-256 and freshness for every record. Missing items are NOT PROVIDED — never safe." id="evidence">
            {d.evidence.length === 0 ? <Empty>No evidence provided.</Empty> : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead><tr><th>Evidence</th><th>Source</th><th>Dates</th><th>Status</th><th>SHA-256</th><th>Actions</th></tr></thead>
                  <tbody>
                    {d.evidence.map((e) => (
                      <tr key={e.id}>
                        <td className="max-w-[16rem]"><div className="text-slate-900">{e.title}</div><div className="text-xs text-slate-500">{e.kind}{e.docNumber ? ` · no. ${e.docNumber}` : ""}</div>{Object.keys(e.facts).length > 0 && <div className="mono mt-1 text-[11px] text-slate-600">{JSON.stringify(e.facts).slice(0, 140)}</div>}</td>
                        <td className="text-xs text-slate-700">{e.sourceType}<div className="text-slate-500">{e.submitter}</div></td>
                        <td className="whitespace-nowrap text-xs text-slate-700">issued {date(e.issuedAt)}<br />observed {date(e.observedAt)}<br />valid until {date(e.validUntil)}{e.freshness.stale && <div className="mt-1 max-w-[12rem] whitespace-normal text-amber-800">Stale: {e.freshness.reason}</div>}</td>
                        <td><StatusBadge s={e.status} /></td>
                        <td className="mono text-slate-600" title={e.sha256 ?? ""}>{short(e.sha256, 8)}</td>
                        <td><EvidenceActions id={e.id} hasFile={!!e.sha256} status={e.status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Claims and rights" subtitle="Every recorded claim over this asset's reference, including claims made through other assets (e.g. a bond's security interest).">
            {d.claims.length === 0 ? <Empty>No claims recorded.</Empty> : (
              <table className="table">
                <thead><tr><th>Type</th><th>Claimant / legal entity</th><th>Reference</th><th>Quantity</th><th>Effective</th><th>Priority</th></tr></thead>
                <tbody>
                  {d.claims.map((c) => (
                    <tr key={c.id}>
                      <td><StatusBadge s={c.claimType} /></td>
                      <td className="text-xs text-slate-800">{c.claimant}<div className="text-slate-500">{c.legalEntity}</div>{c.assetId !== a.id && c.assetId && <Link href={`/assets/${c.assetId}`} className="link">via another asset</Link>}</td>
                      <td className="mono text-slate-700">{c.refNorm}</td>
                      <td className="text-sm">{c.quantity === null ? "—" : `${num(c.quantity, 4)} ${c.unit ?? ""}`}</td>
                      <td className="text-xs text-slate-700">{c.from} → {c.to ?? "open"}</td>
                      <td>{c.priority}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="Event history" subtitle="Evidence status changes (append-only) and audit events for this asset, its series and evidence.">
            <ul className="space-y-1.5 text-xs">
              {[...d.history.map((h: { id: string; at: string; actor: string; from_status: string | null; to_status: string; reason: string }) => ({ k: h.id, at: h.at, text: <><span className="text-slate-800">{h.from_status ?? "∅"} → {h.to_status}</span> <span className="text-slate-500">— {h.reason} ({h.actor})</span></> })),
                ...d.audit.map((x) => ({ k: x.id, at: x.at, text: <><span className="mono text-brand-800">{x.action}</span> <span className="text-slate-500">by {x.actor}</span></> }))]
                .sort((p, q) => q.at.localeCompare(p.at)).slice(0, 40)
                .map((ev) => <li key={ev.k} className="flex gap-3 border-b border-ink-800 pb-1.5"><span className="w-40 shrink-0 text-slate-500">{dateTime(ev.at)}</span><span>{ev.text}</span></li>)}
            </ul>
          </Section>
        </div>

        <div className="space-y-6">
          <Section title="Nivara Evidence Health (prototype)" subtitle="Separate dimensions. UNKNOWN lowers coverage and is excluded from the score — never counted as safe. Not a credit rating.">
            <div className="flex items-end gap-4">
              <div><div className="text-4xl font-semibold text-slate-950">{d.health.score ?? "—"}</div><div className="text-xs text-slate-500">score /100</div></div>
              <div><div className="text-2xl font-semibold text-slate-800">{d.health.coveragePct}%</div><div className="text-xs text-slate-500">coverage</div></div>
            </div>
            <ul className="mt-4 space-y-2">
              {d.health.dimensions.map((x) => (
                <li key={x.key} className="rounded-lg border border-ink-800 p-2.5">
                  <div className="flex items-center justify-between gap-2"><span className="text-sm text-slate-800">{x.label}</span><StatusBadge s={x.status} /></div>
                  <div className="mt-1 text-xs text-slate-600">{x.reason}{x.lastObserved ? ` · latest ${x.lastObserved}` : ""} · weight {x.weight}</div>
                </li>
              ))}
            </ul>
            <details className="mt-3 text-xs text-slate-600"><summary className="cursor-pointer text-slate-700">Formula and weights</summary><p className="mt-2 leading-relaxed">{d.health.formula}</p></details>
          </Section>

          <Section title="Risk findings" subtitle="From the latest scan." actions={<Link href="/findings" className="btn-ghost text-xs">All →</Link>}>
            {d.findings.length === 0 ? <Empty>No findings for this asset in the latest scan.</Empty> : (
              <ul className="space-y-2">
                {d.findings.map((f) => (
                  <li key={f.id} className={`rounded-lg border border-ink-800 p-2.5 ${f.active ? "" : "opacity-50"}`}>
                    <div className="flex items-center gap-2"><SeverityBadge s={f.severity} /><StatusBadge s={f.reviewerStatus} />{!f.active && <span className="text-xs text-slate-500">not in latest scan</span>}</div>
                    <Link href={`/findings/${f.id}`} className="mt-1 block text-sm text-slate-900 hover:text-brand-800">{f.title}</Link>
                    <div className="mono mt-0.5 text-[11px] text-slate-500">{f.ruleId} · confidence {Math.round(f.confidence * 100)}%</div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Limitations" subtitle="What Nivara cannot prove for this asset.">
            <ul className="list-disc space-y-1.5 pl-4 text-xs text-slate-700">{d.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          </Section>
        </div>
      </div>

      <details className="card">
        <summary className="cursor-pointer text-sm font-semibold text-slate-800">Technical detail for judges (asset-specific fields, IDs)</summary>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div><div className="label">Type-specific fields (asset_details)</div><JsonBlock value={det} /></div>
          <div><div className="label">Identifiers</div><JsonBlock value={{ asset_id: a.id, primary_ref_type: a.refType, primary_ref_raw: a.refRaw, primary_ref_norm: a.refNorm, series: d.series.map((s) => ({ id: s.id, symbol: s.symbol, collateral_ref_norm: s.refNorm, scope: s.scope })) }} /></div>
        </div>
      </details>
    </div>
  );
}
