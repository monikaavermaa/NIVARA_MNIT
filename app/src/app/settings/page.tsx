import Link from "next/link";
import { getDb, DB_PATH } from "@/lib/db";
import { chainStatus } from "@/lib/chain";
import { llmStatus } from "@/lib/ai";
import { ADMIN_DEFAULT, adminPassphrase } from "@/lib/http";
import { HEALTH_FORMULA } from "@/lib/analysis";
import { FRESHNESS_DAYS, REQUIRED_EVIDENCE } from "@/lib/engine";
import { ResetDemoButton } from "@/components/client";
import { KV, Notice, PageHeader, Section } from "@/components/ui";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const db = getDb();
  const meta = Object.fromEntries((db.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
  const c = chainStatus();
  const llm = llmStatus();
  const isDefault = adminPassphrase() === ADMIN_DEFAULT;
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" subtitle="Integration status is reported honestly: anything not configured runs as a clearly labelled demo adapter." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Demo reset" subtitle="Archives the current database (with its audit log) to data/archive and reloads the synthetic seed, then runs an initial scan.">
          <ResetDemoButton />
          <div className="mt-4"><KV items={[["Database file", <span key="db" className="mono">{DB_PATH}</span>], ["Seeded at", meta.seeded_at], ["Seed as-of date", meta.seed_as_of]]} /></div>
        </Section>
        <Section title="Integrations">
          <KV items={[
            ["Blockchain", c.deployed ? `DEPLOYED on ${c.network} (chain ${c.chainId})` : `NOT DEPLOYED${c.chainId ? ` for chain ${c.chainId}` : ""} — trades run SIMULATED`],
            ["Server RPC (tx verification)", c.rpcConfigured ? "configured" : "not configured"],
            ["LLM explainer", llm.configured ? `${llm.provider} · ${llm.model}` : "not configured — deterministic templates"],
            ["IPFS", "not used in this build (files are content-addressed by SHA-256 in the database)"],
            ["External data adapters", "none — all data is synthetic"],
          ]} />
          {isDefault && <div className="mt-3"><Notice tone="warn">Admin passphrase is the demo default (<span className="mono">{ADMIN_DEFAULT}</span>). Set ADMIN_PASSPHRASE in .env before any shared deployment.</Notice></div>}
        </Section>
      </div>
      <Section title="Published rules & formulas">
        <div className="grid gap-4 text-sm md:grid-cols-3">
          <div><div className="label">Evidence Health (prototype)</div><p className="text-xs leading-relaxed text-slate-700">{HEALTH_FORMULA}</p></div>
          <div><div className="label">Freshness windows (days)</div><ul className="text-xs text-slate-700">{Object.entries(FRESHNESS_DAYS).map(([k, v]) => <li key={k}>{k}: {v}</li>)}<li>Any item past its valid_until date is stale.</li></ul></div>
          <div><div className="label">Required evidence by asset type</div><ul className="space-y-1 text-xs text-slate-700">{Object.entries(REQUIRED_EVIDENCE).map(([k, v]) => <li key={k}><strong>{k}</strong>: {v.join(", ")}</li>)}</ul></div>
        </div>
        <p className="mt-4 text-xs text-slate-500">Rule catalogue: <Link className="link" href="/findings">Findings</Link>. Problem-statement traceability: docs/HACKATHON.md in the repository.</p>
      </Section>
    </div>
  );
}
