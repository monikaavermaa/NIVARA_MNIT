"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode, useMemo } from "react";

// ── charts ──────────────────────────────────────────────────
/* Small, dependency-free chart kit. Specs follow the dataviz rules: thin marks with 4px rounded data ends,
   a 2px surface gap between touching fills, values printed beside marks (tooltips enhance, never gate),
   hover AND keyboard focus show the same tooltip, and text never wears the series colour. */

interface Tip { x: number; y: number; value: string; label: string; detail?: string; color: string }

function useTip() {
  const ref = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const at = (x: number, y: number, t: Omit<Tip, "x" | "y">) => {
    const r = ref.current?.getBoundingClientRect();
    if (r) setTip({ ...t, x: x - r.left, y: y - r.top });
  };
  const onEl = (el: Element, t: Omit<Tip, "x" | "y">) => { const b = el.getBoundingClientRect(); at(b.left + b.width / 2, b.top, t); };
  const node = tip && (
    <div className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-[calc(100%+10px)] whitespace-nowrap rounded-xl border border-ink-700 bg-ink-900 px-3 py-2 text-xs shadow-lift" style={{ left: tip.x, top: tip.y }}>
      <div className="flex items-center gap-2"><span className="h-0.5 w-3 rounded-full" style={{ background: tip.color }} /><span className="text-sm font-semibold text-slate-950">{tip.value}</span></div>
      <div className="mt-0.5 text-slate-600">{tip.label}</div>
      {tip.detail && <div className="text-slate-500">{tip.detail}</div>}
    </div>
  );
  return { ref, node, at, onEl, hide: () => setTip(null) };
}

export interface BarDatum { key: string; label: string; value: number; display: string; href?: string; color?: string; detail?: string; empty?: boolean }

/** Ranked horizontal bars on one baseline. Use `track` for bounded scales (e.g. a score out of 100). */
export function BarList({ data, max, label, track = false, emptyText = "Nothing to show." }: { data: BarDatum[]; max?: number; label: string; track?: boolean; emptyText?: string }) {
  const t = useTip();
  const m = max ?? Math.max(1, ...data.map((d) => d.value));
  if (!data.length) return <p className="py-6 text-center text-sm text-slate-500">{emptyText}</p>;
  return (
    <div ref={t.ref} className="relative" role="list" aria-label={label}>
      {data.map((d, i) => {
        const color = d.color ?? "var(--viz-1)";
        const tip = { value: d.display, label: d.label, detail: d.detail, color };
        const body = (
          <>
            <span className="truncate text-sm text-slate-700" title={d.label}>{d.label}</span>
            <span className={`relative h-3 ${track ? "rounded-full bg-ink-800" : ""}`}>
              {!d.empty && <span className="bar-grow absolute inset-y-0 left-0 rounded-r-[4px] transition-[filter] group-hover:brightness-110" style={{ width: `${Math.max(1.5, (d.value / m) * 100)}%`, background: color, animationDelay: `${i * 60}ms`, borderRadius: track ? "999px" : undefined }} />}
            </span>
            <span className={`text-right text-sm tabular-nums ${d.empty ? "text-slate-400" : "font-semibold text-slate-900"}`}>{d.display}</span>
          </>
        );
        const cls = "group grid grid-cols-[minmax(0,13rem)_1fr_4.5rem] items-center gap-3 rounded-xl px-2 py-2 outline-none transition-colors hover:bg-ink-850 focus-visible:bg-ink-850 focus-visible:ring-2 focus-visible:ring-brand-400";
        const handlers = {
          onPointerMove: (e: React.PointerEvent) => t.at(e.clientX, e.clientY, tip),
          onPointerLeave: t.hide,
          onFocus: (e: React.FocusEvent) => t.onEl(e.currentTarget, tip),
          onBlur: t.hide,
        };
        return d.href
          ? <Link key={d.key} role="listitem" href={d.href} className={cls} aria-label={`${d.label}: ${d.display}${d.detail ? `, ${d.detail}` : ""}`} {...handlers}>{body}</Link>
          : <div key={d.key} role="listitem" tabIndex={0} className={cls} aria-label={`${d.label}: ${d.display}${d.detail ? `, ${d.detail}` : ""}`} {...handlers}>{body}</div>;
      })}
      {t.node}
    </div>
  );
}

export interface Part { key: string; label: string; value: number; display: string; color: string; inkDark?: boolean }

/** One whole split into ≤ 6 parts (tall segmented bar). Clicking a part or its legend entry selects it. */
export function SplitBar({ parts, label, selected, onSelect, hint }: { parts: Part[]; label: string; selected?: string | null; onSelect?: (key: string | null) => void; hint?: ReactNode }) {
  const t = useTip();
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const visible = parts.filter((p) => p.value > 0);
  const toggle = (k: string) => onSelect?.(selected === k ? null : k);
  return (
    <div>
      <div ref={t.ref} className="relative flex h-7 gap-[2px]" role="group" aria-label={label}>
        {visible.map((p) => {
          const share = Math.round((p.value / total) * 100);
          const dim = selected && selected !== p.key;
          const tip = { value: p.display, label: p.label, detail: `${share}% of the total`, color: p.color };
          return (
            <button
              key={p.key}
              type="button"
              aria-pressed={selected === p.key}
              aria-label={`${p.label}: ${p.display}, ${share}%`}
              disabled={!onSelect}
              onClick={() => toggle(p.key)}
              onPointerMove={(e) => t.at(e.clientX, e.clientY, tip)}
              onPointerLeave={t.hide}
              onFocus={(e) => t.onEl(e.currentTarget, tip)}
              onBlur={t.hide}
              className="bar-grow relative h-full min-w-[6px] rounded-[4px] outline-none transition-[opacity,filter] duration-200 hover:brightness-110 focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 disabled:cursor-default"
              style={{ flexGrow: p.value, flexBasis: 0, background: p.color, opacity: dim ? 0.3 : 1 }}
            >
              {share >= 12 && <span className="absolute inset-y-0 left-2 flex items-center text-xs font-semibold" style={{ color: p.inkDark ? "#0b0b0b" : "#ffffff" }}>{share}%</span>}
            </button>
          );
        })}
        {t.node}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        {visible.map((p) => (
          <button key={p.key} type="button" disabled={!onSelect} onClick={() => toggle(p.key)} aria-pressed={selected === p.key}
            className={`flex items-center gap-2 rounded-full px-1.5 py-0.5 transition disabled:cursor-default ${selected && selected !== p.key ? "opacity-50" : ""} ${onSelect ? "hover:bg-ink-850" : ""}`}>
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: p.color }} />
            <span className="text-slate-700">{p.label}</span>
            <span className="font-semibold text-slate-900">{p.display}</span>
          </button>
        ))}
        {selected && onSelect && <button type="button" className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => onSelect(null)}>Show all</button>}
        {hint && !selected && <span className="text-xs text-slate-400">{hint}</span>}
      </div>
    </div>
  );
}

/** Thin 0–100 meter for a score; the track is a lighter step so the state reads across the whole bar. */
export function Meter({ value, label }: { value: number | null; label: string }) {
  // Status colours (the score means good / watch / poor); the printed value is the label, so colour never stands alone.
  const color = value === null ? "var(--viz-other)" : value >= 70 ? "var(--st-good)" : value >= 45 ? "var(--st-warning)" : "var(--st-critical)";
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs"><span className="text-slate-500">{label}</span><span className="font-semibold text-slate-900">{value === null ? "Not enough data" : `${value}/100`}</span></div>
      <div className="mt-1.5 h-2 rounded-full bg-ink-800" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined} aria-label={label}>
        {value !== null && <div className="bar-grow h-full rounded-full" style={{ width: `${Math.max(3, value)}%`, background: color }} />}
      </div>
    </div>
  );
}

// ── HomeCharts ──────────────────────────────────────────────
export interface AssetRow { id: string; name: string; type: string; issuer: string | null; exposure: number; health: number | null; alerts: Record<string, number> }

const TYPES: { key: string; label: string; color: string; inkDark?: boolean }[] = [
  { key: "REAL_ESTATE", label: "Real estate", color: "var(--viz-1)" },
  { key: "DIGITAL_GOLD", label: "Digital gold", color: "var(--viz-2)" },
  { key: "BOND", label: "Bonds", color: "var(--viz-3)" },
];
const SEVERITIES = [
  { key: "CRITICAL", label: "Critical", color: "var(--st-critical)" },
  { key: "HIGH", label: "High", color: "var(--st-serious)" },
  { key: "MEDIUM", label: "Medium", color: "var(--st-warning)" },
  { key: "LOW", label: "Low", color: "var(--st-neutral)" },
];

const crore = (x: number) => (x >= 1e7 ? `₹${(x / 1e7).toFixed(1)} Cr` : `₹${(x / 1e5).toFixed(1)} L`);
const short = (s: string) => s.replace(/\s*\(DEMO\)\s*/g, "").replace(/ — .*/, "");

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint: string; tone?: "danger" }) {
  return (
    <div className="card-tight">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-2 text-[1.75rem] font-bold leading-none tracking-tight ${tone === "danger" ? "text-rose-600" : "text-slate-950"}`}>{value}</p>
      <p className="mt-2 text-xs text-slate-500">{hint}</p>
    </div>
  );
}

/** Interactive overview: pick an asset type in the split bar and every number and chart below follows. */
export function HomeCharts({ assets }: { assets: AssetRow[] }) {
  const [type, setType] = useState<string | null>(null);
  const rows = useMemo(() => assets.filter((a) => !type || a.type === type), [assets, type]);

  const split: Part[] = TYPES.map((t) => {
    const v = assets.filter((a) => a.type === t.key).reduce((s, a) => s + a.exposure, 0);
    return { key: t.key, label: t.label, value: v, display: crore(v), color: t.color, inkDark: t.inkDark };
  });
  const exposure = rows.reduce((s, a) => s + a.exposure, 0);
  const count = (k: string) => rows.reduce((s, a) => s + (a.alerts[k] ?? 0), 0);
  const urgent = count("CRITICAL") + count("HIGH");
  const scored = rows.filter((a) => a.health !== null);
  const avgHealth = scored.length ? Math.round(scored.reduce((s, a) => s + a.health!, 0) / scored.length) : null;
  const typeLabel = TYPES.find((t) => t.key === type)?.label;

  return (
    <div className="space-y-6">
      <section className="card">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="h2">Where the money is</h2>
            <p className="mt-0.5 text-xs text-slate-500">Value of all tokens by asset type (supply × demo price).</p>
          </div>
          {typeLabel && <span className="chip">Showing {typeLabel} only</span>}
        </div>
        <div className="mt-5"><SplitBar parts={split} label="Value by asset type" selected={type} onSelect={setType} hint="Click a type to focus everything below" /></div>
      </section>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Kpi label="Value under watch" value={crore(exposure)} hint={typeLabel ?? "All asset types"} />
        <Kpi label="Assets" value={String(rows.length)} hint={`${rows.filter((a) => Object.keys(a.alerts).length === 0).length} with no open alerts`} />
        <Kpi label="Need attention now" value={String(urgent)} hint="Critical + high alerts" tone={urgent ? "danger" : undefined} />
        <Kpi label="Average evidence health" value={avgHealth === null ? "—" : `${avgHealth}/100`} hint="How well the claims are backed by documents" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card">
          <h2 className="h2">Alerts by severity</h2>
          <p className="mt-0.5 text-xs text-slate-500">Click a row to see those alerts.</p>
          <div className="mt-4">
            <BarList
              label="Open alerts by severity"
              data={SEVERITIES.map((s) => ({ key: s.key, label: s.label, value: count(s.key), display: String(count(s.key)), color: s.color, href: `/findings?severity=${s.key}`, detail: "open alerts" }))}
            />
          </div>
        </section>

        <section className="card">
          <h2 className="h2">Biggest holdings</h2>
          <p className="mt-0.5 text-xs text-slate-500">Top assets by value. Click to open one.</p>
          <div className="mt-4">
            <BarList
              label="Assets by value"
              emptyText="No assets of this type."
              data={[...rows].sort((a, b) => b.exposure - a.exposure).slice(0, 6).map((a) => ({
                key: a.id, label: short(a.name), value: a.exposure, display: crore(a.exposure), href: `/assets/${a.id}`,
                detail: `${a.issuer ?? ""}${a.alerts.CRITICAL || a.alerts.HIGH ? ` · ${(a.alerts.CRITICAL ?? 0) + (a.alerts.HIGH ?? 0)} urgent alerts` : ""}`,
              }))}
            />
          </div>
        </section>
      </div>

      <section className="card">
        <h2 className="h2">Evidence health by asset</h2>
        <p className="mt-0.5 text-xs text-slate-500">0–100: how well each asset&apos;s claims are backed by documents. Weakest first.</p>
        <div className="mt-4">
          <BarList
            label="Evidence health by asset"
            track
            max={100}
            emptyText="No assets of this type."
            data={[...rows].sort((a, b) => (a.health ?? -1) - (b.health ?? -1)).map((a) => ({
              key: a.id, label: short(a.name), value: a.health ?? 0, empty: a.health === null,
              display: a.health === null ? "No data" : `${a.health}`, href: `/assets/${a.id}`,
              color: a.health === null ? undefined : a.health >= 70 ? "var(--st-good)" : a.health >= 45 ? "var(--st-warning)" : "var(--st-critical)",
              detail: a.health === null ? "Not enough evidence to score" : a.health >= 70 ? "Good" : a.health >= 45 ? "Watch" : "Poor",
            }))}
          />
        </div>
      </section>
    </div>
  );
}
