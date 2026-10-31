"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, useEffect, useMemo } from "react";
import { api, ErrorText, SuccessText } from "./client";
import "@xyflow/react/dist/style.css";
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";

// ── from labs.tsx ─────────────────────────────────────────
// ── Lab ─────────────────────────────────────────────────────
interface Opt { id: string; label: string; type?: string; kind?: string }
interface Result {
  type: string; title: string; asOf: string; inputs: Record<string, unknown>; assumptions: string[];
  triggeredRules: { ruleId: string; severity: string; title: string; isNew: boolean }[];
  impact: Record<string, unknown>; affected: { kind: string; id: string; label: string }[]; severity: string; confidence: number; mitigations: string[]; disclaimer: string;
}

const SCEN: { type: string; title: string; desc: string }[] = [
  { type: "DUPLICATE_COLLATERAL", title: "Duplicate collateral reference", desc: "Another platform issues a series citing the same collateral." },
  { type: "SUPPLY_EXCEEDS_BACKING", title: "Supply exceeds backing", desc: "Extra tokens minted with no new backing." },
  { type: "STALE_EVIDENCE", title: "Evidence goes stale", desc: "Move the clock forward." },
  { type: "CUSTODIAN_OUTAGE", title: "Custodian / issuer outage", desc: "Trace every series that depends on a party." },
  { type: "ORACLE_DEVIATION", title: "Oracle deviation / staleness", desc: "Gold price feed deviates or stops." },
  { type: "LIQUIDITY_SHOCK", title: "Liquidity shock", desc: "Holders exit through the simulated book." },
  { type: "ISSUER_STRESS", title: "Bond issuer stress", desc: "Coupon delay + mark-down; collateral links." },
  { type: "PROPERTY_SHOCK", title: "Property vacancy / valuation shock", desc: "Rent falls, valuation drops, security cover." },
];

const SEVC: Record<string, string> = { CRITICAL: "text-rose-800", HIGH: "text-orange-800", MEDIUM: "text-amber-800", LOW: "text-sky-800", INFO: "text-slate-700" };

function Val({ v }: { v: unknown }) {
  if (v === null || v === undefined) return <span className="text-slate-500">—</span>;
  if (typeof v === "number") return <span>{v.toLocaleString("en-IN", { maximumFractionDigits: 4 })}</span>;
  if (typeof v === "string") return <span>{v}</span>;
  if (Array.isArray(v)) {
    if (v.length && typeof v[0] === "object") {
      const cols = Object.keys(v[0] as object);
      return <table className="table"><thead><tr>{cols.map((c) => <th key={c}>{c.replace(/_/g, " ")}</th>)}</tr></thead><tbody>{v.map((row, i) => <tr key={i}>{cols.map((c) => <td key={c} className="text-xs"><Val v={(row as Record<string, unknown>)[c]} /></td>)}</tr>)}</tbody></table>;
    }
    return <ul className="list-disc pl-4 text-xs">{v.map((x, i) => <li key={i}><Val v={x} /></li>)}</ul>;
  }
  return <pre className="text-xs">{JSON.stringify(v, null, 2)}</pre>;
}

export function ScenarioRunner({ series, parties, assets }: { series: Opt[]; parties: Opt[]; assets: Opt[] }) {
  const router = useRouter();
  const [type, setType] = useState("DUPLICATE_COLLATERAL");
  const [p, setP] = useState<Record<string, string>>({ seriesId: series.find((s) => s.label.startsWith("KGA"))?.id ?? series[0]?.id ?? "", duplicateSupplyPct: "50", extraMintPct: "20", daysForward: "90", partyId: parties.find((x) => x.kind === "CUSTODIAN")?.id ?? "", deviationPct: "-8", staleHours: "30", maxDeviationPct: "2", maxStaleHours: "24", exitPct: "25", issuerId: parties.find((x) => x.label.includes("Thar"))?.id ?? "", haircutPct: "30", couponDelayDays: "60", assetId: assets.find((a) => a.type === "REAL_ESTATE")?.id ?? "", vacancyPct: "40", valuationShockPct: "20" });
  const [res, setRes] = useState<{ id: string; inputHash: string; resultHash: string; result: Result } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const n = (k: string) => Number(p[k]);
  const field = (k: string, label: string, el: React.ReactNode) => <div key={k}><label className="label" htmlFor={`sc-${k}`}>{label}</label>{el}</div>;
  const numIn = (k: string, label: string, step = "1") => field(k, label, <input id={`sc-${k}`} type="number" step={step} className="input" value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })} required />);
  const sel = (k: string, label: string, list: Opt[]) => field(k, label, <select id={`sc-${k}`} className="input" value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })}>{list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>);

  const body = (): Record<string, unknown> => {
    switch (type) {
      case "DUPLICATE_COLLATERAL": return { type, seriesId: p.seriesId, duplicateSupplyPct: n("duplicateSupplyPct") };
      case "SUPPLY_EXCEEDS_BACKING": return { type, seriesId: p.seriesId, extraMintPct: n("extraMintPct") };
      case "STALE_EVIDENCE": return { type, daysForward: n("daysForward") };
      case "CUSTODIAN_OUTAGE": return { type, partyId: p.partyId };
      case "ORACLE_DEVIATION": return { type, deviationPct: n("deviationPct"), staleHours: n("staleHours"), maxDeviationPct: n("maxDeviationPct"), maxStaleHours: n("maxStaleHours") };
      case "LIQUIDITY_SHOCK": return { type, seriesId: p.seriesId, exitPct: n("exitPct") };
      case "ISSUER_STRESS": return { type, issuerId: p.issuerId, haircutPct: n("haircutPct"), couponDelayDays: n("couponDelayDays") };
      default: return { type, assetId: p.assetId, vacancyPct: n("vacancyPct"), valuationShockPct: n("valuationShockPct") };
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {SCEN.map((s) => (
          <button key={s.type} onClick={() => { setType(s.type); setRes(null); }} className={`rounded-lg border p-3 text-left transition ${type === s.type ? "border-brand-600/60 bg-brand-500/10" : "border-ink-700 hover:border-ink-600"}`}>
            <div className="text-sm font-medium text-slate-900">{s.title}</div><div className="text-xs text-slate-600">{s.desc}</div>
          </button>
        ))}
      </div>
      <form className="card grid gap-3 md:grid-cols-4" onSubmit={(e) => { e.preventDefault(); start(async () => { setErr(null); try { setRes(await api("/api/scenarios/run", { body: body() })); router.refresh(); } catch (er) { setErr((er as Error).message); } }); }}>
        {(type === "DUPLICATE_COLLATERAL" || type === "SUPPLY_EXCEEDS_BACKING" || type === "LIQUIDITY_SHOCK") && sel("seriesId", "Token series", series)}
        {type === "DUPLICATE_COLLATERAL" && numIn("duplicateSupplyPct", "Duplicate supply (% of original)")}
        {type === "SUPPLY_EXCEEDS_BACKING" && numIn("extraMintPct", "Extra mint (%)")}
        {type === "STALE_EVIDENCE" && numIn("daysForward", "Days forward")}
        {type === "CUSTODIAN_OUTAGE" && sel("partyId", "Custodian / issuer", parties.filter((x) => ["CUSTODIAN", "ISSUER", "TRUSTEE"].includes(x.kind ?? "")))}
        {type === "ORACLE_DEVIATION" && <>{numIn("deviationPct", "Price deviation (%)", "0.1")}{numIn("staleHours", "Feed age (hours)")}{numIn("maxDeviationPct", "Allowed band ± (%)", "0.1")}{numIn("maxStaleHours", "Max feed age (hours)")}</>}
        {type === "LIQUIDITY_SHOCK" && numIn("exitPct", "Holders exiting (% of supply)")}
        {type === "ISSUER_STRESS" && <>{sel("issuerId", "Bond issuer", parties.filter((x) => x.kind === "ISSUER"))}{numIn("haircutPct", "Mark-down (%)")}{numIn("couponDelayDays", "Coupon delay (days)")}</>}
        {type === "PROPERTY_SHOCK" && <>{sel("assetId", "Property", assets.filter((a) => a.type === "REAL_ESTATE"))}{numIn("vacancyPct", "Vacancy (%)")}{numIn("valuationShockPct", "Valuation drop (%)")}</>}
        <div className="flex items-end"><button className="btn-primary w-full" disabled={busy}>{busy ? "Running…" : "Run scenario"}</button></div>
        <div className="md:col-span-4"><ErrorText error={err} /></div>
      </form>

      {res && (
        <div className="card space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-xs uppercase tracking-wide text-slate-600">Scenario result · as of {res.result.asOf}</div>
              <h2 className="text-lg font-semibold text-slate-950">{res.result.title}</h2>
              <p className="text-xs text-slate-500">{res.result.disclaimer}</p>
            </div>
            <div className="text-right">
              <div className={`text-lg font-semibold ${SEVC[res.result.severity]}`}>{res.result.severity}</div>
              <div className="text-xs text-slate-600">confidence {Math.round(res.result.confidence * 100)}%</div>
              <div className="mono mt-1 text-[11px] text-slate-500">run {res.id.slice(0, 8)} · result {res.resultHash.slice(0, 12)}…</div>
            </div>
          </div>
          <div className="grid gap-5 md:grid-cols-2">
            <div><div className="label">Inputs</div><table className="table"><tbody>{Object.entries(res.result.inputs).map(([k, v]) => <tr key={k}><td className="text-xs text-slate-600">{k.replace(/_/g, " ")}</td><td><Val v={v} /></td></tr>)}</tbody></table></div>
            <div><div className="label">Assumptions</div><ul className="list-disc space-y-1 pl-4 text-sm text-slate-700">{res.result.assumptions.map((a) => <li key={a}>{a}</li>)}</ul></div>
          </div>
          <div><div className="label">Triggered rules</div>{res.result.triggeredRules.length ? <ul className="space-y-1 text-sm">{res.result.triggeredRules.map((t, i) => <li key={i}><span className={`mr-2 font-semibold ${SEVC[t.severity]}`}>{t.severity}</span><span className="mono mr-2 text-xs text-brand-800">{t.ruleId}</span>{t.title}{t.isNew && <span className="ml-2 text-xs text-fuchsia-800">new under scenario</span>}</li>)}</ul> : <p className="text-sm text-slate-600">No rule newly triggered (impact shown below).</p>}</div>
          <div><div className="label">Calculated impact</div><table className="table"><tbody>{Object.entries(res.result.impact).filter(([, v]) => v !== undefined).map(([k, v]) => <tr key={k}><td className="w-56 text-xs text-slate-600">{k.replace(/_/g, " ")}</td><td className="text-sm text-slate-800"><Val v={v} /></td></tr>)}</tbody></table></div>
          <div className="grid gap-5 md:grid-cols-2">
            <div><div className="label">Affected assets / series</div><ul className="space-y-1 text-sm">{res.result.affected.map((a) => <li key={a.kind + a.id}><span className="mr-2 text-xs uppercase text-slate-500">{a.kind}</span>{a.label}</li>)}</ul></div>
            <div><div className="label">Mitigations</div><ul className="list-disc space-y-1 pl-4 text-sm text-slate-700">{res.result.mitigations.map((m) => <li key={m}>{m}</li>)}</ul></div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ReplayButton({ id }: { id: string }) {
  const [res, setRes] = useState<{ reproduced: boolean; sameInputs: boolean; note: string; replayResultHash: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <div>
      <button className="btn-ghost px-2 py-1 text-xs" disabled={busy} onClick={() => start(async () => { setErr(null); try { setRes(await api(`/api/scenarios/${id}/replay`, { body: {} })); } catch (e) { setErr((e as Error).message); } })}>{busy ? "Replaying…" : "Replay"}</button>
      {res && (res.reproduced ? <SuccessText text={`✓ Reproduced: identical result hash ${res.replayResultHash.slice(0, 12)}…`} /> : <p className="mt-1 text-xs text-amber-800">{res.note}</p>)}
      <ErrorText error={err} />
    </div>
  );
}

// ── Liquidity ───────────────────────────────────────────────
interface Level { price: number; units: number }
interface Res {
  assumptions: string[]; exitUnits: number; filledUnits: number; unfilledUnits: number; filledPct: number; proceedsInr: number; avgPrice: number | null; worstPrice: number | null;
  mid: number | null; bestBid: number | null; bestAsk: number | null; spreadPct: number | null; slippagePct: number | null; navDiscountPct: number | null;
  levelsConsumed: { price: number; units: number; available: number }[]; depthWithin2Pct: number; depthWithin5Pct: number; totalBidDepth: number; queueDays: number | null; label: string;
  book: { bids: Level[]; asks: Level[] }; series: { symbol: string; total_supply: number; nav_per_unit_inr: number };
}
const f = (x: number | null | undefined, d = 2) => (x === null || x === undefined ? "—" : x.toLocaleString("en-IN", { maximumFractionDigits: d }));

function DepthChart({ r }: { r: Res }) {
  const levels: (Level & { side: "ASK" | "BID" })[] = [...[...r.book.asks].reverse().map((l) => ({ ...l, side: "ASK" as const })), ...r.book.bids.map((l) => ({ ...l, side: "BID" as const }))];
  const max = Math.max(...levels.map((l) => l.units), 1);
  const consumed = new Map(r.levelsConsumed.map((c) => [c.price, c.units]));
  const W = 560, rowH = 26, labelW = 110;
  return (
    <svg viewBox={`0 0 ${W + 160} ${levels.length * rowH + 30}`} className="w-full" role="img" aria-label="Simulated order book depth">
      <text x={labelW} y={14} fill="#64748b" fontSize={11}>Units resting at each price level (SIMULATED book) — red = consumed by the exit</text>
      {levels.map((l, i) => {
        const y = 24 + i * rowH;
        const w = (l.units / max) * W;
        const used = l.side === "BID" ? ((consumed.get(l.price) ?? 0) / max) * W : 0;
        return (
          <g key={`${l.side}${l.price}`}>
            <text x={labelW - 8} y={y + 15} textAnchor="end" style={{ fill: l.side === "BID" ? "var(--chart-bid)" : "#e11d48" }} fontSize={11}>{l.side} ₹{f(l.price)}</text>
            <rect x={labelW} y={y + 3} width={w} height={rowH - 8} rx={3} style={{ fill: l.side === "BID" ? "var(--chart-bid-fill)" : "rgba(244,63,94,.12)" }} />
            {used > 0 && <rect x={labelW} y={y + 3} width={used} height={rowH - 8} rx={3} fill="rgba(244,63,94,.6)" />}
            <text x={labelW + w + 6} y={y + 15} style={{ fill: "var(--chart-label)" }} fontSize={11}>{f(l.units, 0)}{used > 0 ? ` (sold ${f(consumed.get(l.price), 0)})` : ""}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function LiquidityLab({ series }: { series: { id: string; label: string }[] }) {
  const [seriesId, setSeriesId] = useState(series[0]?.id ?? "");
  const [pct, setPct] = useState(25);
  const [custom, setCustom] = useState("");
  const [replenish, setReplenish] = useState(1);
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const run = (p = pct) => start(async () => { setErr(null); try { setRes(await api<Res>("/api/liquidity/simulate", { body: { seriesId, exitPct: p, dailyReplenishPct: replenish } })); } catch (e) { setErr((e as Error).message); } });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (seriesId) run(); }, [seriesId]);
  if (!series.length) return <p className="muted">No series has an order book — liquidity is UNKNOWN.</p>;
  return (
    <div className="space-y-5">
      <div className="card flex flex-wrap items-end gap-3">
        <div className="min-w-[18rem] flex-1"><label className="label" htmlFor="lq-s">Token series (with simulated book)</label><select id="lq-s" className="input" value={seriesId} onChange={(e) => setSeriesId(e.target.value)}>{series.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></div>
        <div><span className="label">Holders trying to exit</span><div className="flex gap-1">{[10, 25, 40].map((p) => <button key={p} className={pct === p && !custom ? "btn-primary" : "btn-secondary"} onClick={() => { setPct(p); setCustom(""); run(p); }}>{p}%</button>)}</div></div>
        <div className="w-28"><label className="label" htmlFor="lq-c">Custom %</label><input id="lq-c" type="number" min={0} max={100} className="input" value={custom} onChange={(e) => setCustom(e.target.value)} /></div>
        <div className="w-36"><label className="label" htmlFor="lq-r">New bids / day (% supply)</label><input id="lq-r" type="number" min={0} max={100} step={0.1} className="input" value={replenish} onChange={(e) => setReplenish(Number(e.target.value))} /></div>
        <button className="btn-secondary" disabled={busy || (custom !== "" && (Number(custom) < 0 || Number(custom) > 100))} onClick={() => { const p = custom === "" ? pct : Number(custom); setPct(p); run(p); }}>{busy ? "Simulating…" : "Simulate"}</button>
      </div>
      <ErrorText error={err} />
      {res && (
        <>
          <div className="rounded-lg border border-sky-600/30 bg-sky-500/5 px-3.5 py-2 text-sm text-sky-900">{res.label}</div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            {[
              ["Exit order", `${f(res.exitUnits, 0)} units`],
              ["Filled", `${f(res.filledUnits, 0)} (${f(res.filledPct)}%)`],
              ["Unfilled", f(res.unfilledUnits, 0)],
              ["Proceeds", `₹${f(res.proceedsInr, 0)}`],
              ["Avg price", res.avgPrice ? `₹${f(res.avgPrice)}` : "—"],
              ["Slippage vs mid", res.slippagePct === null ? "—" : `${f(res.slippagePct)}%`],
              ["Spread", res.spreadPct === null ? "—" : `${f(res.spreadPct)}%`],
              ["Queue to clear", res.queueDays === null ? "UNKNOWN" : res.queueDays === 0 ? "none" : `~${res.queueDays} days`],
            ].map(([k, v]) => <div key={k} className="card-tight"><div className="text-[11px] uppercase text-slate-600">{k}</div><div className="mt-1 text-lg font-semibold text-slate-950">{v}</div></div>)}
          </div>
          <div className="grid gap-5 xl:grid-cols-3">
            <div className="card xl:col-span-2"><h2 className="h2 mb-2">Order-book depth ({res.series.symbol}, NAV ₹{f(res.series.nav_per_unit_inr)})</h2><DepthChart r={res} /><p className="mt-2 text-xs text-slate-500">Depth within 2% of mid: {f(res.depthWithin2Pct, 0)} units · within 5%: {f(res.depthWithin5Pct, 0)} · total bids {f(res.totalBidDepth, 0)} of {f(res.series.total_supply, 0)} supply. Units: tokens. Source: SYNTHETIC order_book table.</p></div>
            <div className="card"><h2 className="h2 mb-2">Assumptions</h2><ul className="list-disc space-y-1.5 pl-4 text-sm text-slate-700">{res.assumptions.map((a) => <li key={a}>{a}</li>)}</ul><p className="mt-3 text-xs text-slate-500">Tokenisation does not create buyers. This is a stress scenario, not a forecast or promise of liquidity.</p></div>
          </div>
        </>
      )}
    </div>
  );
}

// ── Risk map ────────────────────────────────────────────────
interface GNode { id: string; kind: string; entityId: string; label: string; sub: string; assetType?: string }
interface GEdge { id: string; source: string; target: string; rel: string; origin: string }
interface Hit { nodeId: string; depth: number; path: string[]; explanation: string }
interface GraphResp { nodes: GNode[]; edges: GEdge[]; start: string[]; hits: Hit[] }

/** Columns read left → right the way a problem spreads: from the people holding a token to the companies and papers behind it. */
const KINDS = [
  { kind: "wallet", title: "Investors", one: "Investor", many: "investors", color: "var(--viz-5)" },
  { kind: "series", title: "Tokens", one: "Token", many: "tokens", color: "var(--viz-1)" },
  { kind: "asset", title: "Assets", one: "Asset", many: "assets", color: "var(--viz-2)" },
  { kind: "reference", title: "Collateral IDs", one: "Collateral ID", many: "collateral IDs", color: "var(--viz-3)" },
  { kind: "claim", title: "Claims & pledges", one: "Claim", many: "claims", color: "var(--viz-4)" },
  { kind: "party", title: "Companies", one: "Company", many: "companies", color: "var(--viz-other)" },
  { kind: "evidence", title: "Documents", one: "Document", many: "documents", color: "var(--viz-6)" },
];
const KIND = new Map(KINDS.map((k) => [k.kind, k]));
const REL_WORDS: Record<string, string> = {
  BACKED_BY: "is backed by", ISSUED_BY: "is issued by", LISTED_ON: "is listed on", CUSTODIED_BY: "is kept by", HELD_BY: "is held by",
  SECURED_BY: "is pledged against", DEPENDS_ON: "depends on", CLAIMS_RIGHT_TO: "claims", EVIDENCED_BY: "is proven by", HELD_IN: "owns",
  GUARANTEED_BY: "is guaranteed by", TRUSTEE_FOR: "is trustee for",
};
const relWord = (r: string) => REL_WORDS[r] ?? r.toLowerCase().replace(/_/g, " ");
const titleCase = (s: string) => s.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Database labels → words a first-time investor can read ("GOLD_LOT:GL20260001" → "Gold Lot GL20260001"). */
function friendly(n: GNode): { label: string; sub: string } {
  if (n.kind === "reference") {
    const i = n.label.indexOf(":");
    return { label: i > 0 ? `${titleCase(n.label.slice(0, i))} ${n.label.slice(i + 1)}` : n.label, sub: "What the token says backs it" };
  }
  if (n.kind === "party") return { label: n.label, sub: titleCase(n.sub) };
  if (n.kind === "claim") return { label: titleCase(n.label), sub: `Claimed by ${n.sub}` };
  if (n.kind === "wallet") return { label: n.label, sub: "Holds this token (demo)" };
  if (n.kind === "evidence" || n.kind === "asset") return { label: titleCase(n.label), sub: n.kind === "asset" ? titleCase(n.sub) : n.sub };
  return { label: n.label, sub: n.sub };
}

type CardData = { kind: string; label: string; sub: string; start: boolean; picked: boolean };

function CardNode({ data }: NodeProps<Node<CardData, "card">>) {
  const k = KIND.get(data.kind);
  const edge = data.start ? "border-rose-500 ring-4 ring-rose-500/20" : data.picked ? "border-brand-500 ring-4 ring-brand-500/25" : "border-ink-700 hover:border-ink-600";
  return (
    <div title={`${data.label} — ${data.sub}`} className={`w-[230px] cursor-pointer rounded-2xl border bg-ink-900 px-3.5 py-2.5 text-left shadow-soft transition ${edge}`}>
      <Handle type="target" position={Position.Left} isConnectable={false} className="!h-1 !w-1 !min-w-0 !border-0 !bg-transparent" />
      <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500"><span className="h-2 w-2 rounded-full" style={{ background: k?.color }} />{k?.one ?? data.kind}</span>
      <div className="mt-1 truncate text-[13px] font-semibold text-slate-950">{data.label}</div>
      <div className="truncate text-[11px] text-slate-500">{data.sub}</div>
      <Handle type="source" position={Position.Right} isConnectable={false} className="!h-1 !w-1 !min-w-0 !border-0 !bg-transparent" />
    </div>
  );
}

function HeadingNode({ data }: NodeProps<Node<{ title: string; hint: string; danger: boolean }, "heading">>) {
  return (
    <div className={`w-[230px] border-b-2 pb-1.5 text-left ${data.danger ? "border-rose-500" : "border-ink-600"}`}>
      <div className={`text-sm font-bold ${data.danger ? "text-rose-600" : "text-slate-900"}`}>{data.title}</div>
      <div className="text-[11px] text-slate-500">{data.hint}</div>
    </div>
  );
}

const NODE_TYPES = { card: CardNode, heading: HeadingNode };
const COL_W = 300, ROW_H = 92;
const SEV_RANK: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const RINGS = [
  { title: "The problem", hint: "Named in the alert" },
  { title: "Directly affected", hint: "One link away" },
  { title: "Next in line", hint: "Two links away" },
  { title: "Further out", hint: "Three links away" },
];

/**
 * The risk map as a ripple: the problem on the left, then everything it reaches, one column per step away.
 * Each item has a single line — from the item that connects it — so the picture reads as a tree, left to right.
 */
export function GraphView({ findings, initialFindingId, initialAssetId }: { findings: { id: string; title: string; severity: string }[]; initialFindingId?: string; initialAssetId?: string }) {
  const sorted = useMemo(() => [...findings].sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9)), [findings]);
  const [findingId, setFindingId] = useState(initialFindingId ?? (initialAssetId ? "" : sorted[0]?.id ?? ""));
  const [assetId] = useState(initialAssetId ?? "");
  const [picked, setPicked] = useState<string | null>(null);
  const [data, setData] = useState<GraphResp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!findingId && !assetId) { setData(null); setLoading(false); return; }
    const q = new URLSearchParams(findingId ? { findingId } : { assetId });
    q.set("claims", "1"); q.set("wallets", "1");
    setLoading(true);
    api<GraphResp>(`/api/graph?${q}`).then((d) => { setData(d); setErr(null); }).catch((e) => setErr((e as Error).message)).finally(() => setLoading(false));
  }, [findingId, assetId]);
  useEffect(() => setPicked(null), [findingId]);

  const view = useMemo(() => {
    if (!data || !data.hits.length) return null;
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const edgeById = new Map(data.edges.map((e) => [e.id, e]));
    const hits = new Map(data.hits.map((h) => [h.nodeId, h]));
    const parent = (h: Hit) => (h.path.length >= 3 ? h.path[h.path.length - 3] : null);
    // Rows follow the parent's row so lines stay short and rarely cross.
    const row = new Map<string, number>();
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const depths = [...new Set(data.hits.map((h) => h.depth))].sort();
    for (const d of depths) {
      const ring = data.hits.filter((h) => h.depth === d && byId.has(h.nodeId))
        .sort((a, b) => (row.get(parent(a) ?? "") ?? 0) - (row.get(parent(b) ?? "") ?? 0) || (KINDS.findIndex((k) => k.kind === byId.get(a.nodeId)!.kind) - KINDS.findIndex((k) => k.kind === byId.get(b.nodeId)!.kind)));
      nodes.push({ id: `heading:${d}`, type: "heading", position: { x: d * COL_W, y: -70 }, data: { ...RINGS[d], hint: `${RINGS[d].hint} · ${ring.length}`, danger: d === 0 }, selectable: false });
      ring.forEach((h, i) => {
        row.set(h.nodeId, i);
        const n = byId.get(h.nodeId)!;
        nodes.push({ id: n.id, type: "card", position: { x: d * COL_W, y: i * ROW_H }, data: { kind: n.kind, ...friendly(n), start: d === 0, picked: picked === n.id } satisfies CardData });
        const p = parent(h);
        if (p) {
          const on = picked != null && (picked === n.id || hits.get(picked)?.path.includes(n.id));
          edges.push({ id: `${p}->${n.id}`, source: p, target: n.id, animated: on, style: { stroke: on ? "rgb(var(--c-rose-500))" : "var(--graph-edge)", strokeWidth: on ? 2.5 : 1.5 }, markerEnd: { type: MarkerType.ArrowClosed, color: on ? "rgb(var(--c-rose-500))" : "var(--graph-edge)" } });
        }
      });
    }
    const reached = data.hits.filter((h) => h.depth > 0).map((h) => byId.get(h.nodeId)).filter(Boolean) as GNode[];
    const touched = KINDS.map((k) => ({ ...k, n: reached.filter((x) => x.kind === k.kind).length })).filter((k) => k.n > 0);
    const rows = Math.max(...depths.map((d) => data.hits.filter((h) => h.depth === d).length));
    return { nodes, edges, touched, byId, edgeById, hits, height: Math.min(680, Math.max(360, rows * ROW_H + 140)) };
  }, [data, picked]);

  /** The picked item's chain of links back to the problem, one plain sentence per link. */
  const chain = useMemo(() => {
    const h = picked ? view?.hits.get(picked) : undefined;
    if (!h || !view) return null;
    const out: string[] = [];
    for (let i = 1; i < h.path.length; i += 2) {
      const e = view.edgeById.get(h.path[i]);
      if (e) out.push(`${friendly(view.byId.get(e.source)!).label} ${relWord(e.rel)} ${friendly(view.byId.get(e.target)!).label}`);
    }
    return { node: view.byId.get(picked!)!, depth: h.depth, sentences: out };
  }, [picked, view]);

  const selected = sorted.find((f) => f.id === findingId);
  const list = (items: string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-4">
        <div className="min-w-[16rem] flex-1">
          <label className="label" htmlFor="g-f">Pick an alert</label>
          <select id="g-f" className="input" value={findingId} onChange={(e) => setFindingId(e.target.value)}>
            {assetId && <option value="">Everything linked to this asset</option>}
            {sorted.map((f) => <option key={f.id} value={f.id}>{titleCase(f.severity)} · {f.title}</option>)}
          </select>
        </div>
        <p className="max-w-md text-xs leading-relaxed text-slate-500">Read it left to right: the <span className="font-semibold text-rose-600">problem</span>, then what it directly affects, then what those affect. <span className="font-semibold text-slate-700">Click any card</span> to see how it&apos;s linked.</p>
      </div>

      {view && view.touched.length > 0 && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-50 px-4 py-3 text-sm text-rose-900">
          <span className="font-semibold">{selected ? selected.title : "This asset"}</span> — this can affect {list(view.touched.map((k) => `${k.n} ${k.n === 1 ? k.one.toLowerCase() : k.many}`))}.
        </div>
      )}

      <ErrorText error={err} />
      {!sorted.length && !assetId ? <div className="card text-sm text-slate-500">No open alerts — nothing to trace right now.</div> : (
        <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
          <div className="relative overflow-hidden rounded-3xl border border-ink-700 bg-ink-850" style={{ height: view?.height ?? 420 }}>
            {!view ? <div className="grid h-full place-items-center text-sm text-slate-600">{loading ? "Building the map…" : "Nothing linked to this alert."}</div> : (
              <ReactFlow
                key={findingId || assetId}
                nodes={view.nodes} edges={view.edges} nodeTypes={NODE_TYPES}
                onNodeClick={(_, n) => n.type === "card" && setPicked(n.id === picked ? null : n.id)}
                fitView fitViewOptions={{ padding: 0.12, maxZoom: 1 }} minZoom={0.2}
                nodesDraggable={false} nodesConnectable={false} proOptions={{ hideAttribution: true }}
              >
                <Background color="var(--graph-grid)" gap={24} />
                <Controls showInteractive={false} />
              </ReactFlow>
            )}
            {loading && view && <span className="absolute right-4 top-4 rounded-full bg-ink-900 px-3 py-1 text-xs text-slate-500 shadow-soft">Updating…</span>}
          </div>
          <section className="card">
            <h2 className="h2">How is it linked?</h2>
            {!chain ? <p className="mt-3 text-sm text-slate-500">Click a card on the map.</p> : (
              <div className="mt-3">
                <p className="font-semibold text-slate-900">{friendly(chain.node).label}</p>
                <p className="text-xs text-slate-500">{KIND.get(chain.node.kind)?.one} · {chain.depth === 0 ? "named in the alert" : `${chain.depth} link${chain.depth > 1 ? "s" : ""} from the problem`}</p>
                {chain.sentences.length === 0 ? <p className="mt-3 text-sm text-slate-600">This is where the problem was found.</p> : (
                  <ol className="mt-4 space-y-3">
                    {chain.sentences.map((s, i) => (
                      <li key={i} className="flex gap-3 text-sm text-slate-700"><span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-rose-500 text-[10px] font-bold text-white">{i + 1}</span>{s}</li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}