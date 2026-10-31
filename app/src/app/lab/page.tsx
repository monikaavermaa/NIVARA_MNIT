import { getDb } from "@/lib/db";
import { listScenarioRuns, selectOptions } from "@/lib/queries";
import { ReplayButton, ScenarioRunner } from "@/components/labs";
import { dateTime, Demo, Empty, PageHeader, Section, SeverityBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

export default function LabPage() {
  const db = getDb();
  const o = selectOptions(db);
  const runs = listScenarioRuns(db);
  return (
    <div className="space-y-6">
      <PageHeader title="What-if lab" subtitle={<>Deterministic, repeatable what-if scenarios on an in-memory copy of the data — the database is never changed. Every run stores its inputs and a result hash so it can be replayed. AI may explain results; it never produces the numbers. <Demo /></>} />
      <ScenarioRunner
        series={o.series.map((s: { id: string; symbol: string; name: string; type: string }) => ({ id: s.id, label: `${s.symbol} — ${s.name}`, type: s.type }))}
        parties={o.parties.map((p: { id: string; name: string; kind: string }) => ({ id: p.id, label: `${p.name} (${p.kind.toLowerCase()})`, kind: p.kind }))}
        assets={o.assets.map((a: { id: string; name: string; type: string }) => ({ id: a.id, label: a.name, type: a.type }))}
      />
      <Section title="Saved runs" subtitle="Replay recomputes from stored parameters. Same inputs must give an identical result hash.">
        {runs.length === 0 ? <Empty>No scenario runs yet.</Empty> : (
          <table className="table">
            <thead><tr><th>When</th><th>Scenario</th><th>Parameters</th><th>Severity</th><th>Input / result hash</th><th /></tr></thead>
            <tbody>{runs.map((r) => <tr key={r.id}><td className="text-xs text-slate-600">{dateTime(r.createdAt)}</td><td className="text-sm">{r.type.replace(/_/g, " ")}</td><td className="mono max-w-xs truncate text-slate-600" title={JSON.stringify(r.params)}>{JSON.stringify(r.params)}</td><td>{r.severity && <SeverityBadge s={r.severity} />}</td><td className="mono text-slate-500">{r.inputHash.slice(0, 10)}… / {r.resultHash.slice(0, 10)}…</td><td><ReplayButton id={r.id} /></td></tr>)}</tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
