import Link from "next/link";
import type { ReactNode } from "react";

export const inr = (x: number | null | undefined, digits = 0) =>
  x === null || x === undefined || Number.isNaN(x) ? "—" : `₹${x.toLocaleString("en-IN", { maximumFractionDigits: digits })}`;
export const num = (x: number | null | undefined, digits = 2) => (x === null || x === undefined ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: digits }));
export const short = (s: string | null | undefined, n = 10) => (!s ? "—" : s.length > n * 2 ? `${s.slice(0, n)}…${s.slice(-4)}` : s);
export const date = (s: string | null | undefined) => (s ? s.slice(0, 10) : "—");
export const dateTime = (s: string | null | undefined) => (s ? s.replace("T", " ").slice(0, 19) + " UTC" : "—");

const SEV: Record<string, string> = {
  CRITICAL: "bg-rose-500/15 text-rose-800 ring-rose-600/40",
  HIGH: "bg-orange-500/15 text-orange-800 ring-orange-600/40",
  MEDIUM: "bg-amber-600/10 text-amber-800 ring-amber-700/30",
  LOW: "bg-sky-600/10 text-sky-800 ring-sky-700/30",
  INFO: "bg-slate-600/10 text-slate-700 ring-slate-700/20",
};

export function SeverityBadge({ s }: { s: string }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${SEV[s] ?? SEV.INFO}`}>{s}</span>;
}

const STATUS: Record<string, string> = {
  NOT_PROVIDED: "text-slate-700 ring-slate-500/40",
  ISSUER_SUBMITTED: "text-slate-800 ring-slate-600/40",
  HASH_CHECKED: "text-sky-800 ring-sky-600/40",
  SOURCE_CHECKED: "text-brand-800 ring-brand-600/40",
  INDEPENDENTLY_ATTESTED: "text-emerald-800 ring-emerald-600/50",
  STALE: "text-amber-800 ring-amber-600/50",
  DISPUTED: "text-orange-800 ring-orange-600/50",
  REJECTED: "text-rose-800 ring-rose-600/50",
  OPEN: "text-amber-800 ring-amber-600/40",
  ACKNOWLEDGED: "text-sky-800 ring-sky-600/40",
  CONFIRMED_ISSUE: "text-rose-800 ring-rose-600/50",
  FALSE_POSITIVE: "text-slate-700 ring-slate-500/40",
  RESOLVED: "text-emerald-800 ring-emerald-600/40",
  ACTIVE: "text-emerald-800 ring-emerald-600/40",
  PAUSED: "text-rose-800 ring-rose-600/50",
  PROPOSED: "text-amber-800 ring-amber-600/40",
  EXECUTED_SIMULATED: "text-sky-800 ring-sky-600/40",
  EXECUTED_ONCHAIN: "text-emerald-800 ring-emerald-600/50",
  VERIFIED: "text-emerald-800 ring-emerald-600/40",
  NONE: "text-slate-700 ring-slate-500/40",
  FROZEN: "text-rose-800 ring-rose-600/50",
  OK: "text-emerald-800 ring-emerald-600/40",
  WATCH: "text-amber-800 ring-amber-600/40",
  CONCERN: "text-rose-800 ring-rose-600/50",
  UNKNOWN: "text-slate-700 ring-slate-600/40 border-dashed",
  NOT_APPLICABLE: "text-slate-500 ring-slate-300",
  SHORTFALL: "text-rose-800 ring-rose-600/50",
  SCOPE_OR_UNIT_MISMATCH: "text-amber-800 ring-amber-600/40",
  EXACT: "text-brand-800 ring-brand-600/40",
  POSSIBLE: "text-amber-800 ring-amber-600/40",
  CALCULATED: "text-sky-800 ring-sky-600/40",
  COVERAGE_GAP: "text-slate-800 ring-slate-600/40",
};

export function StatusBadge({ s, title }: { s: string; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center whitespace-nowrap rounded-full bg-ink-850 px-2.5 py-0.5 text-[11px] font-medium ring-1 ${STATUS[s] ?? "text-slate-700 ring-slate-400"}`}>
      {s.replace(/_/g, " ")}
    </span>
  );
}

export function Demo({ children = "DEMO / SYNTHETIC" }: { children?: ReactNode }) {
  return <span className="inline-flex items-center rounded border border-fuchsia-600/40 bg-fuchsia-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-fuchsia-800">{children}</span>;
}

export function Simulated() {
  return <span className="inline-flex items-center rounded border border-sky-600/40 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sky-800">Simulated</span>;
}

export function TypeBadge({ t }: { t: string }) {
  const m: Record<string, string> = { REAL_ESTATE: "Real estate", DIGITAL_GOLD: "Digital gold", BOND: "Bond" };
  const c: Record<string, string> = { REAL_ESTATE: "text-violet-800 bg-violet-500/10", DIGITAL_GOLD: "text-yellow-800 bg-yellow-500/10", BOND: "text-cyan-800 bg-cyan-500/10" };
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-medium ${c[t] ?? ""}`}>{m[t] ?? t}</span>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="h1">{title}</h1>
        {subtitle && <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, hint, href, tone }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: "danger" | "warn" | "ok" }) {
  const toneCls = tone === "danger" ? "text-rose-600" : tone === "warn" ? "text-amber-600" : tone === "ok" ? "text-emerald-600" : "text-slate-950";
  const dot = tone === "danger" ? "bg-rose-500" : tone === "warn" ? "bg-amber-500" : tone === "ok" ? "bg-emerald-500" : "bg-brand-500";
  const inner = (
    <div className="card-tight h-full transition duration-200 hover:-translate-y-0.5 hover:shadow-lift">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-500"><span className={`h-1.5 w-1.5 rounded-full ${dot}`} />{label}</div>
      <div className={`mt-2 text-[1.75rem] font-semibold leading-none tracking-tight ${toneCls}`}>{value}</div>
      {hint && <div className="mt-2 text-xs leading-snug text-slate-500">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{inner}</Link> : inner;
}

export function Section({ title, subtitle, actions, children, id }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="card">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="h2">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-600">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-ink-600 bg-ink-850 p-6 text-center text-sm text-slate-500">{children}</div>;
}

export function Notice({ tone = "info", children }: { tone?: "info" | "warn" | "danger" | "ok"; children: ReactNode }) {
  const c = { info: "border-sky-600/30 bg-sky-500/5 text-sky-900", warn: "border-amber-600/30 bg-amber-500/5 text-amber-900", danger: "border-rose-600/40 bg-rose-500/10 text-rose-900", ok: "border-emerald-600/30 bg-emerald-500/5 text-emerald-900" }[tone];
  return <div className={`rounded-2xl border px-4 py-3 text-sm ${c}`}>{children}</div>;
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="flex flex-col border-b border-ink-800 pb-1.5">
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="text-slate-800">{v ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Bar({ value, max, label, sub }: { value: number; max: number; label: string; sub?: string }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="text-sm">
      <div className="mb-1 flex justify-between gap-2"><span className="truncate text-slate-700">{label}</span><span className="shrink-0 text-slate-600">{sub}</span></div>
      <div className="h-2 rounded-full bg-ink-800"><div className="h-2 rounded-full bg-gradient-to-r from-brand-400 to-brand-600" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function JsonBlock({ value }: { value: unknown }) {
  return <pre className="max-h-96 overflow-auto rounded-xl border border-ink-700 bg-ink-850 p-3 text-xs leading-relaxed text-slate-700">{JSON.stringify(value, null, 2)}</pre>;
}

export function CalcTable({ calc }: { calc: Record<string, unknown> | null }) {
  if (!calc) return <p className="muted">No calculation attached.</p>;
  const rows = Object.entries(calc);
  return (
    <table className="table">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <td className="w-56 text-xs text-slate-600">{k.replace(/_/g, " ")}</td>
            <td className="text-slate-800"><CalcValue v={v} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CalcValue({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-slate-500">—</span>;
  if (typeof v === "number") return <>{num(v, 4)}</>;
  if (typeof v === "string" || typeof v === "boolean") return <>{String(v)}</>;
  if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
    const cols = [...new Set(v.flatMap((x) => Object.keys(x as object)))];
    return (
      <table className="w-full text-xs">
        <thead><tr>{cols.map((c) => <th key={c} className="border-b border-ink-700 px-2 py-1 text-left font-medium text-slate-600">{c.replace(/_/g, " ")}</th>)}</tr></thead>
        <tbody>{v.map((row, i) => <tr key={i}>{cols.map((c) => <td key={c} className="border-b border-ink-800 px-2 py-1"><CalcValue v={(row as Record<string, unknown>)[c]} /></td>)}</tr>)}</tbody>
      </table>
    );
  }
  if (Array.isArray(v)) return <>{v.map((x) => String(x)).join(", ")}</>;
  return <JsonBlock value={v} />;
}
