import Link from "next/link";
import { getDb } from "@/lib/db";
import { listAssets } from "@/lib/queries";
import { Meter } from "@/components/charts";
import { Demo, Empty, inr, PageHeader, SeverityBadge, StatusBadge, TypeBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

const TYPES = [["", "All"], ["REAL_ESTATE", "Real estate"], ["DIGITAL_GOLD", "Digital gold"], ["BOND", "Bonds"]];

export default async function Assets({ searchParams }: { searchParams: Promise<{ type?: string; search?: string }> }) {
  const sp = await searchParams;
  const list = listAssets(getDb(), { type: sp.type || undefined, search: sp.search || undefined });
  return (
    <div className="space-y-6">
      <PageHeader title="Assets" subtitle={<>Every real-world asset behind a token. Open one to see what you&apos;d own and how well it&apos;s backed. <Demo /></>} />

      <form className="flex flex-wrap items-center gap-3" action="/assets">
        <div className="flex gap-1 rounded-full border border-ink-700 bg-ink-900 p-1">
          {TYPES.map(([v, l]) => (
            <Link key={v} href={`/assets?type=${v}${sp.search ? `&search=${encodeURIComponent(sp.search)}` : ""}`} className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${(sp.type ?? "") === v ? "bg-brand-500 text-white" : "text-slate-600 hover:bg-ink-800"}`}>{l}</Link>
          ))}
        </div>
        <input type="hidden" name="type" value={sp.type ?? ""} />
        <input name="search" className="input w-64" defaultValue={sp.search ?? ""} placeholder="Search name, issuer or reference" aria-label="Search assets" />
        <button className="btn-secondary" type="submit">Search</button>
        <span className="ml-auto text-sm text-slate-500">{list.length} asset{list.length === 1 ? "" : "s"}</span>
      </form>

      {list.length === 0 ? <Empty>No assets match.</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((a) => (
            <Link key={a.id} href={`/assets/${a.id}`} className="card-tight group flex flex-col gap-4 p-5 transition duration-200 hover:-translate-y-0.5 hover:shadow-lift">
              <div className="flex items-center justify-between gap-2">
                <TypeBadge t={a.type} />
                {a.openFindings
                  ? <span className="inline-flex items-center gap-1.5 text-xs text-slate-500"><SeverityBadge s={a.worstSeverity!} />{a.openFindings} alert{a.openFindings === 1 ? "" : "s"}</span>
                  : <span className="text-xs font-medium text-emerald-600">No open alerts</span>}
              </div>
              <div>
                <h2 className="font-semibold leading-snug text-slate-950 group-hover:text-brand-600">{a.name}</h2>
                <p className="mt-0.5 text-xs text-slate-500">{a.issuer}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Value of tokens</p>
                <p className="text-xl font-bold tracking-tight text-slate-950">{inr(a.exposureInr)}</p>
              </div>
              <Meter value={a.healthScore} label="Evidence health" />
              <div className="mt-auto flex flex-wrap gap-1.5 border-t border-ink-800 pt-3">
                {a.series.map((s) => <span key={s.id} className="inline-flex items-center gap-1 rounded-full bg-ink-850 px-2 py-0.5 text-[11px] font-medium text-slate-700">{s.symbol}{s.status !== "ACTIVE" && <StatusBadge s={s.status} />}</span>)}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
