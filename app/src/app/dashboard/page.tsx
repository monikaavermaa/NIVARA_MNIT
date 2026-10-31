import Link from "next/link";
import { getDb } from "@/lib/db";
import { dashboardSummary, listAssets } from "@/lib/queries";
import { currentUser } from "@/lib/auth";
import { ActionButton } from "@/components/client";
import { HomeCharts } from "@/components/charts";
import { Demo, Empty, inr, Notice, PageHeader, Section, SeverityBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

const QUICK: [string, string, string][] = [
  ["/market", "Invest", "M3 6h18l-2 12H5zM8 6V4h8v2"],
  ["/assets", "Assets", "M4 7h16M4 12h16M4 17h10"],
  ["/findings", "Alerts", "M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"],
  ["/graph", "Risk map", "M6 6a2 2 0 100-4 2 2 0 000 4zm12 8a2 2 0 100-4 2 2 0 000 4zM6 22a2 2 0 100-4 2 2 0 000 4zM6 6v12m0-6l12 0"],
];

const STEPS: [string, string, string][] = [
  ["Browse assets", "See what each token really gives you and how well it's backed.", "/assets"],
  ["Check alerts", "Nivara flags possible problems — double pledges, stale papers, shortfalls.", "/findings"],
  ["Invest safely", "Buy small fractions; Nivara checks every order against your risk profile.", "/market"],
];

export default async function Overview() {
  const user = await currentUser();
  const db = getDb();
  const d = dashboardSummary(db);
  const assets = listAssets(db).map((a) => ({ id: a.id, name: a.name, type: a.type, issuer: a.issuer, exposure: a.exposureInr, health: a.healthScore, alerts: a.alerts }));
  return (
    <div className="space-y-6">
      <PageHeader title={`Good to see you, ${user?.name.split(" ")[0] ?? "Investor"}`} subtitle={<>Nivara checks the evidence behind every token before you trust it. Data as of {d.asOf}. <Demo /></>} />

      {d.pausedSeries.length > 0 && <Notice tone="danger">Trading is paused for {d.pausedSeries.map((s) => s.symbol).join(", ")} while an issue is reviewed. <Link className="link" href="/findings">See alerts</Link></Notice>}

      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <div className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-brand-500 via-brand-600 to-brand-800 p-7 text-white shadow-lift sm:p-8 dark:from-[#e8202f] dark:via-[#a3101d] dark:to-[#3f040a]">
          <div aria-hidden className="absolute -right-16 -top-20 h-64 w-64 rounded-full bg-white/10" />
          <div aria-hidden className="absolute -bottom-24 right-24 h-56 w-56 rounded-full bg-[#ff9a62]/25 blur-2xl" />
          <div className="relative">
            <p className="text-sm font-medium text-white/70">Total value under watch</p>
            <p className="mt-2 text-4xl font-bold tracking-tight sm:text-5xl">{inr(d.totalExposureInr)}</p>
            <p className="mt-2 text-sm text-white/70">{d.assetsTotal} assets · {d.seriesTotal} tokens</p>
            <div className="mt-8 grid max-w-md grid-cols-4 gap-3">
              {QUICK.map(([href, label, path]) => (
                <Link key={href} href={href} className="group flex flex-col items-center gap-2 text-xs font-medium text-white/85">
                  <span className="grid h-12 w-12 place-items-center rounded-full bg-white/15 ring-1 ring-white/25 backdrop-blur transition group-hover:-translate-y-0.5 group-hover:bg-white group-hover:text-brand-600">
                    <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
                  </span>
                  {label}
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className="card flex flex-col">
          <h2 className="h2">Start here</h2>
          <ol className="mt-4 space-y-3">
            {STEPS.map(([t, b, href], i) => (
              <li key={t}>
                <Link href={href} className="group flex gap-3 rounded-2xl p-2 transition hover:bg-ink-850">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-500/10 text-xs font-bold text-brand-600">{i + 1}</span>
                  <span><span className="block text-sm font-semibold text-slate-900 group-hover:text-brand-600">{t}</span><span className="block text-xs text-slate-500">{b}</span></span>
                </Link>
              </li>
            ))}
          </ol>
          <div className="mt-auto pt-4 [&>div]:w-full [&_button]:w-full">
            <ActionButton path="/api/risk/scan" label="Check everything now" busyLabel="Checking…" className="btn-primary" successText="Done: {findingsCount} alerts ({newFindings} new)." />
          </div>
        </div>
      </div>

      <HomeCharts assets={assets} />

      <div className="grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Section title="Top alerts" subtitle="Possible problems for review — never an automatic fraud label." actions={<Link href="/findings" className="btn-ghost">See all →</Link>}>
          {d.topFindings.length === 0 ? <Empty>No open alerts.</Empty> : (
            <ul className="divide-y divide-ink-800">
              {d.topFindings.slice(0, 5).map((f) => (
                <li key={f.id}>
                  <Link href={`/findings/${f.id}`} className="flex items-start gap-3 rounded-xl px-1 py-3 transition hover:bg-ink-850">
                    <SeverityBadge s={f.severity} />
                    <span className="text-sm text-slate-800">{f.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Needs fresh documents" subtitle="Evidence that has expired or is too old to rely on.">
          {d.staleEvidence.length === 0 ? <Empty>Everything is up to date.</Empty> : (
            <ul className="space-y-2 text-sm">
              {d.staleEvidence.slice(0, 5).map((e) => (
                <li key={e.id}>
                  <Link href={`/assets/${e.assetId}`} className="block rounded-xl border border-ink-800 p-3 transition hover:bg-ink-850">
                    <span className="font-medium text-slate-900">{e.assetName}</span>
                    <span className="block text-xs text-slate-500">{e.kind.replace(/_/g, " ").toLowerCase()} — {e.reason}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <details className="mt-4 text-xs text-slate-500">
            <summary className="cursor-pointer font-medium text-slate-600">Judge demo walkthrough</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              <li>Open <Link className="link" href="/assets">Kanak Digital Gold — Pool A</Link> and inspect custody evidence.</li>
              <li>Click <em>Introduce conflicting series</em>, then <em>Check everything now</em>.</li>
              <li>Open the new CRITICAL alert, then trace it on the <Link className="link" href="/graph">Risk map</Link>.</li>
              <li>Try a scenario in the <Link className="link" href="/lab">What-if lab</Link>.</li>
            </ol>
          </details>
        </Section>
      </div>
    </div>
  );
}
