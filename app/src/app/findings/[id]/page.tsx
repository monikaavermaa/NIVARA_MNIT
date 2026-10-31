import Link from "next/link";
import { notFound } from "next/navigation";
import { getDb } from "@/lib/db";
import { findingDetail } from "@/lib/queries";
import { ExplainBox } from "@/components/client";
import { ReviewFinding } from "@/components/panels";
import { CalcTable, date, dateTime, Demo, Empty, Notice, PageHeader, Section, SeverityBadge, short, StatusBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

const KIND_LINK: Record<string, (id: string) => string | null> = {
  asset: (id) => `/assets/${id}`,
  evidence: () => `/evidence`,
  series: () => null,
  claim: () => null,
  party: () => null,
  reference: () => null,
};

export default async function FindingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const d = findingDetail(getDb(), id);
  if (!d) notFound();
  const f = d.finding;
  return (
    <div className="space-y-6">
      <div className="text-sm text-slate-600"><Link href="/findings" className="link">Findings</Link> / {f.id.slice(0, 8)}</div>
      <PageHeader
        title={f.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><SeverityBadge s={f.severity} /><StatusBadge s={f.matchKind} /><StatusBadge s={f.reviewerStatus} /><span className="mono">{f.ruleId}</span><span>confidence {Math.round(f.confidence * 100)}%</span><Demo /></span>}
        actions={<>
          <Link className="btn-secondary" href={`/graph?findingId=${f.id}`}>Trace affected entities</Link>
          <a className="btn-secondary" href={`/api/findings/${f.id}/report?format=md`}>Export report (.md)</a>
          <a className="btn-ghost" href={`/api/findings/${f.id}/report?format=json`}>JSON</a>
        </>}
      />
      {f.matchKind === "POSSIBLE" && <Notice tone="warn">POSSIBLE MATCH — fuzzy similarity only. Human review is required before treating these as the same asset.</Notice>}
      {!f.active && <Notice tone="info">This finding did not re-trigger in the latest scan (data changed or rule no longer matches).</Notice>}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Section title="What the rule found" subtitle={d.rule ? `${d.rule.name} — ${d.rule.description}` : undefined}>
            <p className="text-sm leading-relaxed text-slate-800">{f.explanation}</p>
          </Section>

          <Section title="Exact matched fields" subtitle="The values that made the rule fire, per entity.">
            <div className="space-y-4">
              {f.matchedFields.map((m) => (
                <div key={m.field}>
                  <div className="mb-1 flex flex-wrap items-baseline gap-2"><span className="text-sm font-medium text-slate-900">{m.field}</span>{m.note && <span className="text-xs text-slate-600">— {m.note}</span>}</div>
                  <table className="table"><tbody>{m.values.map((v, i) => <tr key={i}><td className="w-1/2 text-xs text-slate-700">{v.entity}</td><td className="mono text-brand-900">{v.value}</td></tr>)}</tbody></table>
                </div>
              ))}
            </div>
          </Section>

          <Section title="Calculation and inputs" subtitle={`Deterministic. Scan ${String(f.inputSnapshot.scan_id ?? "").slice(0, 8)} as of ${String(f.inputSnapshot.as_of ?? "")} · input hash ${String(f.inputSnapshot.input_hash ?? "").slice(0, 16)}…`}>
            <CalcTable calc={f.calculation} />
          </Section>

          <Section title="Evidence used" subtitle="Source, timestamps and hash for each record the rule relied on.">
            {d.evidence.length === 0 ? <Empty>No single evidence record — the rule matched on token-series or claim fields (shown above).</Empty> : (
              <table className="table">
                <thead><tr><th>Evidence</th><th>Source</th><th>Observed</th><th>Status</th><th>SHA-256</th></tr></thead>
                <tbody>{d.evidence.map((e) => <tr key={e.id}><td className="text-slate-900">{e.title}<div className="text-xs text-slate-500">{e.kind}{e.docNumber ? ` · ${e.docNumber}` : ""}</div></td><td className="text-xs">{e.sourceType}<div className="text-slate-500">{e.submitter}</div></td><td className="text-xs">{date(e.observedAt)}{e.freshness.stale && <div className="text-amber-800">stale</div>}</td><td><StatusBadge s={e.status} /></td><td className="mono text-slate-600">{short(e.sha256, 8)}</td></tr>)}</tbody>
              </table>
            )}
          </Section>

          <Section title="Affected entities">
            <ul className="grid gap-2 md:grid-cols-2">
              {f.affected.map((a) => {
                const href = KIND_LINK[a.kind]?.(a.id);
                return <li key={a.kind + a.id} className="rounded-lg border border-ink-800 px-3 py-2 text-sm"><span className="mr-2 text-xs uppercase text-slate-500">{a.kind}</span>{href ? <Link href={href} className="link">{a.label}</Link> : <span className="text-slate-800">{a.label}</span>}</li>;
              })}
            </ul>
          </Section>

          <div className="grid gap-6 md:grid-cols-2">
            <Section title="Unknowns & limitations"><p className="text-sm leading-relaxed text-slate-700">{f.limitations}</p></Section>
            <Section title="Recommended next action"><p className="text-sm leading-relaxed text-slate-700">{f.nextAction}</p></Section>
          </div>
        </div>

        <div className="space-y-6">
          <Section title="Explain for an investor"><ExplainBox path={`/api/findings/${f.id}/explain`} title="Plain-language explanation" /></Section>
          <Section title="Reviewer decision" subtitle={f.reviewerNote ? `Last note: ${f.reviewerNote}` : "No review yet."}><ReviewFinding id={f.id} current={f.reviewerStatus} /></Section>
        </div>
      </div>
    </div>
  );
}
