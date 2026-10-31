import Link from "next/link";
import { getDb } from "@/lib/db";
import { listEvidence, selectOptions } from "@/lib/queries";
import { EvidenceActions, EvidenceUpload } from "@/components/panels";
import { date, Demo, Empty, PageHeader, Section, short, StatusBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

const STATUSES = ["", "NOT_PROVIDED", "ISSUER_SUBMITTED", "HASH_CHECKED", "SOURCE_CHECKED", "INDEPENDENTLY_ATTESTED", "STALE", "DISPUTED", "REJECTED"];

export default async function EvidencePage({ searchParams }: { searchParams: Promise<{ assetId?: string; status?: string }> }) {
  const sp = await searchParams;
  const db = getDb();
  const list = listEvidence(db, { assetId: sp.assetId || undefined, status: sp.status || undefined });
  const opts = selectOptions(db);
  return (
    <div className="space-y-6">
      <PageHeader title="Documents" subtitle={<>File identity (SHA-256), source, submitter, timestamps, validity, scope and status for every document. A hash proves the file is unchanged — not that it is true. <Demo /></>} />

      <Section title="Status ladder" subtitle="Each step must be earned by a recorded action; uploading alone never reaches the top.">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {["NOT_PROVIDED", "ISSUER_SUBMITTED", "HASH_CHECKED", "SOURCE_CHECKED", "INDEPENDENTLY_ATTESTED"].map((s, i) => <span key={s} className="flex items-center gap-2">{i > 0 && <span className="text-slate-400">→</span>}<StatusBadge s={s} /></span>)}
          <span className="ml-4 text-slate-500">Side states:</span><StatusBadge s="STALE" /><StatusBadge s="DISPUTED" /><StatusBadge s="REJECTED" />
        </div>
      </Section>

      <form className="flex flex-wrap items-end gap-3" action="/evidence">
        <div className="w-80"><label className="label" htmlFor="f-asset">Asset</label><select id="f-asset" name="assetId" className="input" defaultValue={sp.assetId ?? ""}><option value="">All assets</option>{opts.assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
        <div className="w-56"><label className="label" htmlFor="f-status">Status</label><select id="f-status" name="status" className="input" defaultValue={sp.status ?? ""}>{STATUSES.map((s) => <option key={s} value={s}>{s || "All statuses"}</option>)}</select></div>
        <button className="btn-secondary">Filter</button>
        {(sp.assetId || sp.status) && <Link href="/evidence" className="btn-ghost">Clear</Link>}
      </form>

      <Section title={`Records (${list.length})`}>
        {list.length === 0 ? <Empty>No evidence matches this filter.</Empty> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Asset / evidence</th><th>Source &amp; submitter</th><th>Issued · observed · valid until</th><th>Scope</th><th>Status</th><th>SHA-256</th><th>Workflow</th></tr></thead>
              <tbody>
                {list.map((e) => {
                  const openCh = e.challenges.find((c: { status: string }) => c.status === "OPEN") as { id: string; reason: string; raised_by: string } | undefined;
                  return (
                    <tr key={e.id}>
                      <td className="max-w-[18rem]"><Link className="text-xs text-brand-800 hover:underline" href={`/assets/${e.assetId}`}>{e.assetName}</Link><div className="text-slate-900">{e.title}</div><div className="text-xs text-slate-500">{e.kind}{e.docNumber ? ` · no. ${e.docNumber}` : ""}</div></td>
                      <td className="text-xs text-slate-700">{e.sourceType}<div className="text-slate-500">{e.submitter}</div></td>
                      <td className="text-xs text-slate-700">{date(e.issuedAt)} · {date(e.observedAt)} · {date(e.validUntil)}{e.freshness.stale && <div className="mt-1 text-amber-800">{e.freshness.reason}</div>}</td>
                      <td className="mono text-slate-600">{e.scope ?? "—"}</td>
                      <td><StatusBadge s={e.status} />{openCh && <div className="mt-1 max-w-[12rem] text-[11px] text-orange-800">Challenge by {openCh.raised_by}: {openCh.reason}</div>}</td>
                      <td className="mono text-slate-600" title={e.sha256 ?? "NOT PROVIDED"}>{short(e.sha256, 8)}</td>
                      <td className="min-w-[14rem]"><EvidenceActions id={e.id} hasFile={!!e.sha256} status={e.status} openChallengeId={openCh?.id ?? null} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Submit evidence" subtitle="Server-side SHA-256; upload type/size validated; append-only history. Use synthetic documents only." id="upload">
        <EvidenceUpload assets={opts.assets} defaultAssetId={sp.assetId} />
      </Section>
    </div>
  );
}
