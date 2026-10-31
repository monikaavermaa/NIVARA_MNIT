import { getDb } from "@/lib/db";
import { listAudit } from "@/lib/queries";
import { dateTime, Notice, PageHeader, Section } from "@/components/ui";

export const dynamic = "force-dynamic";

export default function AuditPage() {
  const { events, chain } = listAudit(getDb(), 300);
  return (
    <div className="space-y-6">
      <PageHeader title="Activity log" subtitle="Append-only (UPDATE/DELETE blocked by database triggers) and hash-chained: each event's hash covers the previous one, so any edit breaks the chain. Demo reset archives the whole database instead of editing it." />
      <Notice tone={chain.intact ? "ok" : "danger"}>{chain.intact ? `Chain intact — ${chain.checked} events re-hashed and verified.` : `Chain BROKEN at event #${chain.brokenAtSeq}.`}</Notice>
      <Section title={`Latest ${events.length} events`}>
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>#</th><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Details</th><th>Hash</th></tr></thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="text-xs text-slate-500">{e.seq}</td>
                  <td className="whitespace-nowrap text-xs text-slate-600">{dateTime(e.at)}</td>
                  <td className="text-xs text-slate-700">{e.actor}</td>
                  <td className="mono text-brand-800">{e.action}</td>
                  <td className="text-xs text-slate-600">{e.entity_type}<div className="mono">{e.entity_id?.slice(0, 8) ?? ""}</div></td>
                  <td className="mono max-w-md truncate text-[11px] text-slate-600" title={e.details_json}>{e.details_json}</td>
                  <td className="mono text-[11px] text-slate-500" title={`prev ${e.prev_hash}`}>{e.hash.slice(0, 10)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
