import Link from "next/link";
import { getDb } from "@/lib/db";
import { assetDetail, listFindings } from "@/lib/queries";
import { RULES, latestScan } from "@/lib/engine";
import { ActionButton } from "@/components/client";
import { dateTime, Empty, PageHeader, Section, SeverityBadge, StatusBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

const SEV_CHIPS: [string, string][] = [["", "All"], ["CRITICAL", "Critical"], ["HIGH", "High"], ["MEDIUM", "Medium"], ["LOW", "Low"]];

export default async function Findings({ searchParams }: { searchParams: Promise<{ severity?: string; status?: string; ruleId?: string; all?: string; asset?: string }> }) {
  const sp = await searchParams;
  const db = getDb();
  const base = { status: sp.status || undefined, ruleId: sp.ruleId || undefined, includeInactive: sp.all === "1", assetId: sp.asset || undefined };
  const unfiltered = listFindings(db, base);
  const list = sp.severity ? unfiltered.filter((f) => f.severity === sp.severity) : unfiltered;
  const assetName = sp.asset ? assetDetail(db, sp.asset)?.asset.name : null;
  const href = (severity: string) => `/findings?${new URLSearchParams(Object.entries({ ...sp, severity }).filter(([, v]) => v) as [string, string][])}`;
  const scan = latestScan(db);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts"
        subtitle={<>Possible problems Nivara found in its last check{scan ? ` (${dateTime(scan.finished_at)})` : ""}. Each is a lead for review, never a fraud verdict. Exact = the same identifier; Possible = a near match; Calculated = the numbers don&apos;t add up; Coverage gap = a document is missing.</>}
        actions={<ActionButton path="/api/risk/scan" label="Check everything now" busyLabel="Checking…" className="btn-primary" successText="{findingsCount} alerts, {newFindings} new." />}
      />
      <div className="flex flex-wrap items-center gap-2">
        {SEV_CHIPS.map(([v, l]) => {
          const n = v ? unfiltered.filter((f) => f.severity === v).length : unfiltered.length;
          return <Link key={v} href={href(v)} className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${(sp.severity ?? "") === v ? "bg-brand-500 text-white" : "border border-ink-700 bg-ink-900 text-slate-600 hover:bg-ink-800"}`}>{l} <span className="opacity-70">{n}</span></Link>;
        })}
        {assetName && <Link href={`/findings${sp.severity ? `?severity=${sp.severity}` : ""}`} className="chip ml-1">Asset: {assetName} ✕</Link>}
      </div>
      <details className="rounded-2xl border border-ink-700 bg-ink-900 px-4 py-3" open={!!(sp.status || sp.ruleId || sp.all)}>
        <summary className="cursor-pointer text-sm font-medium text-slate-600">More filters</summary>
        <form className="mt-3 flex flex-wrap items-end gap-3" action="/findings">
          {sp.severity && <input type="hidden" name="severity" value={sp.severity} />}
          {sp.asset && <input type="hidden" name="asset" value={sp.asset} />}
          <div className="w-48"><label className="label" htmlFor="st">Review status</label><select id="st" name="status" className="input" defaultValue={sp.status ?? ""}>{["", "OPEN", "ACKNOWLEDGED", "CONFIRMED_ISSUE", "FALSE_POSITIVE", "RESOLVED"].map((s) => <option key={s} value={s}>{s ? s.replace(/_/g, " ").toLowerCase() : "Any"}</option>)}</select></div>
          <div className="w-72"><label className="label" htmlFor="rule">Rule</label><select id="rule" name="ruleId" className="input" defaultValue={sp.ruleId ?? ""}><option value="">All rules</option>{RULES.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
          <label className="flex items-center gap-2 pb-2.5 text-sm text-slate-700"><input type="checkbox" name="all" value="1" defaultChecked={sp.all === "1"} /> include alerts from older checks</label>
          <button className="btn-secondary">Apply</button>
        </form>
      </details>
      <Section title={`${list.length} alert${list.length === 1 ? "" : "s"}`}>
        {list.length === 0 ? <Empty>No findings match. Try clearing filters or running a scan.</Empty> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Severity</th><th>Finding</th><th>Rule</th><th>Match</th><th>Confidence</th><th>Reviewer</th></tr></thead>
              <tbody>
                {list.map((f) => (
                  <tr key={f.id} className={f.active ? "" : "opacity-50"}>
                    <td><SeverityBadge s={f.severity} /></td>
                    <td className="max-w-xl"><Link href={`/findings/${f.id}`} className="text-slate-900 hover:text-brand-800">{f.title}</Link><div className="mt-0.5 text-xs text-slate-500">{f.affected.filter((a) => a.kind === "series" || a.kind === "asset").slice(0, 4).map((a) => a.label).join(" · ")}</div></td>
                    <td className="mono text-slate-600">{f.ruleId}</td>
                    <td><StatusBadge s={f.matchKind} /></td>
                    <td className="text-sm">{Math.round(f.confidence * 100)}%</td>
                    <td><StatusBadge s={f.reviewerStatus} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section title="Rule catalogue" subtitle="All rules are deterministic code — no AI in detection.">
        <div className="grid gap-2 md:grid-cols-2">{RULES.map((r) => <div key={r.id} className="rounded-lg border border-ink-800 p-3"><div className="mono text-xs text-brand-800">{r.id}</div><div className="text-sm text-slate-900">{r.name}</div><div className="text-xs text-slate-600">{r.description}</div></div>)}</div>
      </Section>
    </div>
  );
}
