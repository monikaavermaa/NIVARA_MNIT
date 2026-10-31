"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { api, Dialog, ErrorText, SuccessText, type ApiErr } from "./client";
import { Meter, SplitBar, type Part } from "./charts";
import { RISK_LABELS, TIER_LABELS } from "@/lib/suitability";

declare global {
  interface Window {
    ethereum?: { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void };
  }
}

// ── Money: add, withdraw, sell, receipts ────────────────────
export interface ReceiptLine { label: string; amount: number }
export interface Receipt {
  id: string; number: string; kind: "BUY" | "SELL" | "DEPOSIT" | "WITHDRAWAL"; sha256: string; createdAt: string;
  payload: {
    number: string; kind: string; issuedAt: string; status: string; mode: string;
    investor: { name: string; email: string | null; wallet: string };
    counterparty: { name: string; role: string };
    item?: { symbol: string; name: string; units: number; pricePerUnit: number };
    lines: ReceiptLine[]; info?: ReceiptLine[]; total: { label: string; amount: number };
    payment?: { gateway: string; method: string | null; orderId: string | null; paymentId: string | null; destination?: string | null };
  };
}
type Done = { text: string; receiptId?: string; receiptNumber?: string };
type Gateway = { provider: "RAZORPAY_TEST" | "DEMO"; minTopup: number; maxTopup: number };
type Limit = { cap: number; used: number; left: number };
export type Limits = { sellback: Limit & { reserveBalance: number; floor: number }; withdraw: Limit };

/** "₹X of ₹Y left today" with a small bar — shown wherever a limit applies. */
function LimitBar({ label, l }: { label: string; l: Limit }) {
  const usedPct = l.cap > 0 ? Math.min(100, Math.round(((l.cap - l.left) / l.cap) * 100)) : 100;
  return (
    <div className="rounded-xl bg-ink-850 px-3 py-2.5">
      <div className="flex items-baseline justify-between text-xs"><span className="text-slate-500">{label}</span><span className="font-semibold text-slate-900">{inr(l.left)} <span className="font-normal text-slate-500">of {inr(l.cap)} left today</span></span></div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-ink-700"><div className={`h-full rounded-full ${l.left <= 0 ? "bg-rose-500" : "bg-brand-500"}`} style={{ width: `${usedPct}%` }} /></div>
    </div>
  );
}

const KIND_TEXT: Record<Receipt["kind"], { verb: string; sign: 1 | -1; icon: string }> = {
  DEPOSIT: { verb: "Added money", sign: 1, icon: "M12 5v14m-7-7h14" },
  WITHDRAWAL: { verb: "Withdrew", sign: -1, icon: "M5 12h14" },
  BUY: { verb: "Bought", sign: -1, icon: "M3 6h18l-2 12H5z" },
  SELL: { verb: "Sold", sign: 1, icon: "M4 17l6-6 4 4 6-6" },
};
const signed = (n: number) => `${n < 0 ? "− " : ""}${inr(Math.abs(n))}`;
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function SuccessBox({ done }: { done: Done | null }) {
  if (!done) return null;
  return (
    <div className="rounded-xl border border-emerald-500/30 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900">
      ✓ {done.text}
      {done.receiptId && <> <Link className="font-semibold underline underline-offset-2" href={`/receipts/${done.receiptId}`}>View receipt {done.receiptNumber}</Link></>}
    </div>
  );
}

/** One line per receipt: what happened, with whom, how much, and the proof. */
function Activity({ receipts }: { receipts: Receipt[] }) {
  if (!receipts.length) return <p className="muted">No activity yet.</p>;
  return (
    <ul className="divide-y divide-ink-800">
      {receipts.map((r) => {
        const k = KIND_TEXT[r.kind];
        const what = r.payload.item ? `${k.verb} ${r.payload.item.units} ${r.payload.item.symbol}` : k.verb;
        const who = r.kind === "SELL" ? `to ${r.payload.counterparty.name}` : r.kind === "BUY" ? `from ${r.payload.counterparty.name.replace(" — via Nivara Marketplace", "")}` : r.kind === "DEPOSIT" ? `via ${r.payload.counterparty.name}` : `to ${r.payload.counterparty.name}`;
        return (
          <li key={r.id} className="flex items-center gap-3 py-2.5">
            <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${k.sign > 0 ? "bg-emerald-50 text-emerald-700" : "bg-ink-800 text-slate-600"}`}><svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={k.icon} /></svg></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-slate-900">{what}</span>
              <span className="block truncate text-xs text-slate-500">{who} · {when(r.createdAt)}</span>
            </span>
            <span className="text-right">
              <span className={`block text-sm font-semibold ${k.sign > 0 ? "text-emerald-700" : "text-slate-900"}`}>{k.sign > 0 ? "+" : "−"}{inr(r.payload.total.amount)}</span>
              <Link href={`/receipts/${r.id}`} className="text-xs font-medium text-brand-600 hover:underline">Receipt</Link>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const loadRazorpay = () => new Promise<void>((res, rej) => {
  if (window.Razorpay) return res();
  const s = document.createElement("script");
  s.src = "https://checkout.razorpay.com/v1/checkout.js";
  s.onload = () => res();
  s.onerror = () => rej(new Error("Couldn't load Razorpay Checkout — check your internet connection"));
  document.body.appendChild(s);
});

/** Add money: Razorpay (test mode) when configured, otherwise the built-in demo checkout. */
function AddMoneyDialog({ gateway, onClose, onDone }: { gateway: Gateway; onClose: () => void; onDone: (d: Done) => void }) {
  const [amount, setAmount] = useState("1000");
  const [order, setOrder] = useState<{ paymentId: string; amount: number } | null>(null);
  const [method, setMethod] = useState<"UPI" | "CARD" | "NETBANKING">("UPI");
  const [upiId, setUpiId] = useState("");
  const [card, setCard] = useState("4111 1111 1111 1111");
  const [bank, setBank] = useState("HDFC Bank");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const amt = Math.floor(Number(amount) || 0);
  const settled = (r: { credited: number; receiptId: string; receiptNumber: string }) => { onDone({ text: `${inr(r.credited)} added to your wallet.`, receiptId: r.receiptId, receiptNumber: r.receiptNumber }); onClose(); };

  const pay = () => start(async () => {
    setErr(null);
    try {
      const r = await api<{ paymentId: string; provider: string; keyId: string | null; orderId: string | null; amount: number }>("/api/payments/topup", { body: { amount: amt } });
      if (r.provider !== "RAZORPAY_TEST") { setOrder(r); return; }
      await loadRazorpay();
      new window.Razorpay!({
        key: r.keyId, amount: r.amount * 100, currency: "INR", order_id: r.orderId, name: "Nivara", description: "Wallet top-up (test mode)",
        handler: async (resp: Record<string, string>) => {
          try { settled(await api("/api/payments/razorpay/verify", { body: { paymentId: r.paymentId, ...resp } })); } catch (e) { setErr((e as Error).message); }
        },
        modal: { ondismiss: () => setErr("Payment cancelled — nothing was charged.") },
        theme: { color: "#e8202f" },
      }).open();
    } catch (e) { setErr((e as Error).message); }
  });

  const confirmDemo = () => start(async () => {
    setErr(null);
    try {
      settled(await api("/api/payments/demo/confirm", { body: { paymentId: order!.paymentId, method, upiId: method === "UPI" ? upiId : undefined, cardLast4: method === "CARD" ? card.replace(/\D/g, "").slice(-4) : undefined, bank: method === "NETBANKING" ? bank : undefined } }));
    } catch (e) { setErr((e as Error).message); }
  });

  return (
    <Dialog title="Add money" subtitle={gateway.provider === "RAZORPAY_TEST" ? "Secure checkout by Razorpay · test mode" : "Nivara demo checkout · no real money"} onClose={onClose}>
      {!order ? (
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor="topup">Amount (₹)</label>
            <input id="topup" type="number" inputMode="numeric" min={gateway.minTopup} max={gateway.maxTopup} className="input text-lg font-semibold" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-2">{[500, 1000, 5000, 10000].map((v) => <button key={v} type="button" className="chip hover:border-brand-400" onClick={() => setAmount(String(v))}>{inr(v)}</button>)}</div>
          </div>
          <ErrorText error={err} />
          <button className="btn-primary w-full py-2.5" disabled={busy || amt < gateway.minTopup || amt > gateway.maxTopup} onClick={pay}>{busy ? "Starting checkout…" : `Continue to pay ${inr(amt)}`}</button>
          <p className="text-xs text-slate-500">{gateway.provider === "RAZORPAY_TEST" ? "Razorpay test mode: use a test card (e.g. 4111 1111 1111 1111) or UPI success@razorpay. No real money moves." : "No payment gateway keys are configured, so this demo checkout stands in for Razorpay. Your wallet is credited only after the server confirms the payment, and you get a receipt."}</p>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-2xl bg-ink-850 px-4 py-3"><span className="text-sm text-slate-500">Paying Nivara</span><span className="text-xl font-bold text-slate-950">{inr(order.amount)}</span></div>
          <div className="grid grid-cols-3 gap-2" role="tablist">
            {([["UPI", "UPI"], ["CARD", "Card"], ["NETBANKING", "Net banking"]] as const).map(([m, l]) => (
              <button key={m} type="button" role="tab" aria-selected={method === m} onClick={() => setMethod(m)} className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${method === m ? "border-brand-500 bg-brand-50 text-brand-800" : "border-ink-700 text-slate-600 hover:bg-ink-800"}`}>{l}</button>
            ))}
          </div>
          {method === "UPI" && <div><label className="label" htmlFor="upi">UPI ID</label><input id="upi" className="input" placeholder="yourname@okhdfc" value={upiId} onChange={(e) => setUpiId(e.target.value)} /></div>}
          {method === "CARD" && <div><label className="label" htmlFor="card">Card number</label><input id="card" className="input mono" inputMode="numeric" value={card} onChange={(e) => setCard(e.target.value)} /><p className="mt-1 text-xs text-slate-400">Demo only — the card number is never stored; only the last 4 digits go on the receipt.</p></div>}
          {method === "NETBANKING" && <div><label className="label" htmlFor="bank">Bank</label><select id="bank" className="input" value={bank} onChange={(e) => setBank(e.target.value)}>{["HDFC Bank", "State Bank of India", "ICICI Bank", "Axis Bank", "Kotak Mahindra Bank"].map((b) => <option key={b}>{b}</option>)}</select></div>}
          <ErrorText error={err} />
          <button className="btn-primary w-full py-2.5" disabled={busy || (method === "UPI" && !upiId) || (method === "CARD" && card.replace(/\D/g, "").length < 12)} onClick={confirmDemo}>{busy ? "Processing payment…" : `Pay ${inr(order.amount)}`}</button>
          <p className="text-center text-[11px] text-slate-400">DEMO checkout — simulated, no real money moves</p>
        </div>
      )}
    </Dialog>
  );
}

function WithdrawDialog({ balance, limit, onClose, onDone }: { balance: number; limit: Limit; onClose: () => void; onDone: (d: Done) => void }) {
  const [f, setF] = useState({ method: "UPI" as "UPI" | "BANK", amount: String(Math.min(1000, Math.floor(balance))), upiId: "", account: "", ifsc: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const amt = Number(f.amount) || 0;
  const submit = () => start(async () => {
    setErr(null);
    try {
      const r = await api<{ paidOut: number; destination: string; utr: string; receiptId: string; receiptNumber: string }>("/api/payments/withdraw", { body: f.method === "UPI" ? { method: "UPI", amount: amt, upiId: f.upiId } : { method: "BANK", amount: amt, account: f.account, ifsc: f.ifsc } });
      onDone({ text: `${inr(r.paidOut)} sent to ${r.destination} (UTR ${r.utr}).`, receiptId: r.receiptId, receiptNumber: r.receiptNumber });
      onClose();
    } catch (e) { setErr((e as Error).message); }
  });
  return (
    <Dialog title="Withdraw to your bank" subtitle={`Available: ${inr(balance)}`} onClose={onClose}>
      <div className="space-y-4">
        <div><label className="label" htmlFor="wd-amt">Amount (₹)</label><input id="wd-amt" type="number" min={1} max={balance} className="input text-lg font-semibold" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></div>
        <LimitBar label="Daily withdrawal limit" l={limit} />
        <div className="grid grid-cols-2 gap-2">
          {([["UPI", "UPI ID"], ["BANK", "Bank account"]] as const).map(([m, l]) => <button key={m} type="button" onClick={() => setF({ ...f, method: m })} className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${f.method === m ? "border-brand-500 bg-brand-50 text-brand-800" : "border-ink-700 text-slate-600 hover:bg-ink-800"}`}>{l}</button>)}
        </div>
        {f.method === "UPI"
          ? <div><label className="label" htmlFor="wd-upi">Your UPI ID</label><input id="wd-upi" className="input" placeholder="yourname@okhdfc" value={f.upiId} onChange={(e) => setF({ ...f, upiId: e.target.value })} /></div>
          : <div className="grid gap-3 sm:grid-cols-2"><div><label className="label" htmlFor="wd-acc">Account number</label><input id="wd-acc" className="input mono" inputMode="numeric" value={f.account} onChange={(e) => setF({ ...f, account: e.target.value.replace(/\D/g, "") })} /></div><div><label className="label" htmlFor="wd-ifsc">IFSC</label><input id="wd-ifsc" className="input mono uppercase" placeholder="HDFC0001234" value={f.ifsc} onChange={(e) => setF({ ...f, ifsc: e.target.value.toUpperCase() })} /></div></div>}
        <ErrorText error={err} />
        <button className="btn-primary w-full py-2.5" disabled={busy || amt <= 0 || amt > balance || amt > limit.left} onClick={submit}>{busy ? "Sending…" : amt > limit.left ? `Over today's limit (${inr(limit.left)} left)` : `Withdraw ${inr(amt)}`}</button>
        <p className="text-xs text-slate-500">Payouts are SIMULATED in this prototype (real ones need a RazorpayX account). You still get a receipt with a reference number.</p>
      </div>
    </Dialog>
  );
}

/** Sell confirmation: says plainly who is buying, what you get, and where the money goes — before you commit. */
function SellDialog({ h, limit, onClose, onDone }: { h: Wallet["holdings"][number]; limit: Limits["sellback"]; onClose: () => void; onDone: (d: Done) => void }) {
  const [units, setUnits] = useState(String(h.units));
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const u = Math.max(0, Math.min(h.units, Math.floor(Number(units) || 0)));
  const value = Math.round(u * (h.valueInr / h.units) * 100) / 100;
  const discount = Math.round(value * 0.02 * 100) / 100;
  const payout = Math.round((value - discount) * 100) / 100;
  const maxUnits = Math.floor(limit.left / ((h.valueInr / h.units) * 0.98));
  const submit = () => start(async () => {
    setErr(null);
    try {
      const r = await api<{ net: number; buyer: string; receiptId: string; receiptNumber: string }>("/api/market/sell", { body: { seriesId: h.seriesId, units: u, acknowledgeRisk: true } });
      onDone({ text: `Sold ${u} ${h.symbol} to ${r.buyer}. ${inr(r.net)} credited to your wallet.`, receiptId: r.receiptId, receiptNumber: r.receiptNumber });
      onClose();
    } catch (e) { setErr((e as Error).message); }
  });
  return (
    <Dialog title={`Sell ${h.symbol}`} subtitle={`You hold ${h.units.toLocaleString("en-IN")} units`} onClose={onClose}>
      <div className="space-y-4">
        <div><label className="label" htmlFor="sell-u">Units to sell</label><input id="sell-u" type="number" min={1} max={h.units} className="input text-lg font-semibold" value={units} onChange={(e) => setUnits(e.target.value)} /></div>
        <div className="rounded-2xl border border-ink-700 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Who is buying</p>
          <p className="mt-1 font-semibold text-slate-950">Nivara Liquidity Reserve</p>
          <p className="text-xs text-slate-500">The platform buys your units back instantly from its reserve fund — you don&apos;t have to wait for another investor.</p>
        </div>
        <LimitBar label="Your sell-back limit" l={limit} />
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between"><dt className="text-slate-500">Market value ({u} × {inr(h.valueInr / h.units)})</dt><dd className="text-slate-900">{inr(value)}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Instant buy-back discount (2%)</dt><dd className="text-slate-900">− {inr(discount)}</dd></div>
          <div className="flex justify-between border-t border-ink-800 pt-2 text-base font-bold"><dt className="text-slate-950">You receive</dt><dd className="text-emerald-700">{inr(payout)}</dd></div>
        </dl>
        <p className="text-xs text-slate-500">The money goes to your Nivara wallet right away; withdraw it to your bank any time. You&apos;ll get a receipt.</p>
        <ErrorText error={err} />
        {payout > limit.left && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">That&apos;s over today&apos;s sell-back limit — you can sell up to <button type="button" className="font-semibold underline" onClick={() => setUnits(String(maxUnits))}>{maxUnits} units</button> now. The limit (10% of the reserve, max ₹50,000 a day) keeps money available for every investor.</p>}
        <button className="btn-primary w-full py-2.5" disabled={busy || u < 1 || payout > limit.left} onClick={submit}>{busy ? "Selling…" : `Sell ${u} ${h.symbol} to Nivara`}</button>
      </div>
    </Dialog>
  );
}

/** The printable receipt. Print hides everything else on the page (see globals.css). */
export function ReceiptView({ r }: { r: Receipt }) {
  const p = r.payload;
  const [check, setCheck] = useState<{ valid: boolean; note: string } | null>(null);
  const [busy, start] = useTransition();
  const k = KIND_TEXT[r.kind];
  const title = r.kind === "BUY" ? "Purchase confirmation" : r.kind === "SELL" ? "Sale confirmation" : r.kind === "DEPOSIT" ? "Payment receipt" : "Payout receipt";
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Link href="/receipts" className="text-sm font-medium text-slate-500 hover:text-slate-900">← All receipts</Link>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => start(async () => { try { setCheck(await api(`/api/receipts/${r.id}/verify`)); } catch (e) { setCheck({ valid: false, note: (e as Error).message }); } })}>{busy ? "Checking…" : "Verify receipt"}</button>
          <button type="button" className="btn-primary" onClick={() => window.print()}>Download / print</button>
        </div>
      </div>
      {check && <div className={`no-print rounded-xl px-3 py-2.5 text-sm ${check.valid ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>{check.valid ? "✓ Genuine — " : "✗ "}{check.note}</div>}
      <article id="receipt" className="card space-y-6 p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-800 pb-5">
          <div>
            <p className="text-xl font-extrabold tracking-tight text-slate-950">NIVARA</p>
            <p className="text-xs text-slate-500">RWA trust layer · hackathon prototype</p>
          </div>
          <div className="text-right">
            <p className="text-sm font-bold text-slate-950">{title}</p>
            <p className="mono text-xs text-slate-600">{p.number}</p>
            <p className="text-xs text-slate-500">{when(p.issuedAt)}</p>
            <span className="mt-1.5 inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">{p.status}</span>
          </div>
        </header>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Investor</p><p className="mt-1 font-semibold text-slate-900">{p.investor.name}</p>{p.investor.email && <p className="text-xs text-slate-500">{p.investor.email}</p>}<p className="mono break-all text-[11px] text-slate-400">{p.investor.wallet}</p></div>
          <div><p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{p.counterparty.role}</p><p className="mt-1 font-semibold text-slate-900">{p.counterparty.name}</p></div>
        </div>
        {p.item && <p className="rounded-xl bg-ink-850 px-4 py-3 text-sm text-slate-700"><strong className="text-slate-950">{k.verb} {p.item.units} {p.item.symbol}</strong> — {p.item.name}</p>}
        <table className="w-full text-sm">
          <tbody>
            {p.lines.map((l, i) => <tr key={i} className="border-b border-ink-800"><td className="py-2 pr-4 text-slate-700">{l.label}</td><td className="py-2 text-right tabular-nums text-slate-900">{signed(l.amount)}</td></tr>)}
            <tr><td className="pt-3 pr-4 font-bold text-slate-950">{p.total.label}</td><td className="pt-3 text-right text-lg font-extrabold tabular-nums text-slate-950">{inr(p.total.amount)}</td></tr>
          </tbody>
        </table>
        {p.info?.map((l, i) => <p key={i} className="text-xs text-slate-500">ⓘ {l.label}: {inr(l.amount)}</p>)}
        {p.payment && (
          <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
            <div><dt className="inline text-slate-400">Gateway: </dt><dd className="inline text-slate-700">{p.payment.gateway}</dd></div>
            {p.payment.method && <div><dt className="inline text-slate-400">Method: </dt><dd className="inline text-slate-700">{p.payment.method}</dd></div>}
            {p.payment.orderId && <div><dt className="inline text-slate-400">Order ID: </dt><dd className="mono inline text-slate-700">{p.payment.orderId}</dd></div>}
            {p.payment.paymentId && <div><dt className="inline text-slate-400">{r.kind === "WITHDRAWAL" ? "UTR" : "Payment ID"}: </dt><dd className="mono inline text-slate-700">{p.payment.paymentId}</dd></div>}
          </dl>
        )}
        <footer className="space-y-1 border-t border-ink-800 pt-4 text-[11px] text-slate-400">
          <p>Fingerprint (SHA-256): <span className="mono break-all text-slate-500">{r.sha256}</span></p>
          <p>Sealed in Nivara&apos;s tamper-evident audit log — use “Verify receipt” to check it. {p.mode}.</p>
        </footer>
      </article>
    </div>
  );
}

// ── from Market.tsx ───────────────────────────────────────
interface Wallet { id: string; label: string; address: string; kycStatus: string; kycTier: string | null; kycExpiry: string | null; panMasked: string | null; riskScore: number | null; tinr: number; holdings: { seriesId: string; symbol: string; units: number; valueInr: number; status: string }[]; trades: { id: string; side: string; units: number; total_inr: number; symbol: string; created_at: string; mode: string }[] }
interface Listing { id: string; symbol: string; name: string; assetId: string; assetName: string; assetType: string; status: string; nav: number; unit: string; unitSize: number; supply: number; available: number; rights: string; openFindings: { id: string; title: string; severity: string }[]; healthScore: number | null; coveragePct: number; bestBid: number | null; onchainSeriesId: number | null; riskTier: number }
interface Finding { id: string; title: string; severity: string }

const inr = (x: number) => `₹${x.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const unitLabel = (size: number, unit: string) => (unit === "INR_FACE" ? `₹${size.toLocaleString("en-IN")} face` : unit === "OWNERSHIP_FRACTION" ? `${size} ownership fraction` : `${size} ${unit}`);
const LIMITS: Record<string, number> = { BASIC: 50000, FULL: 1000000 };
const SEVC: Record<string, string> = { CRITICAL: "text-rose-800", HIGH: "text-orange-800", MEDIUM: "text-amber-800", LOW: "text-sky-800" };
const TIERC = (t: number) => (t >= 5 ? "bg-rose-500/15 text-rose-800 ring-rose-600/40" : t === 4 ? "bg-orange-500/15 text-orange-800 ring-orange-600/40" : t === 3 ? "bg-amber-500/15 text-amber-800 ring-amber-600/40" : "bg-emerald-500/15 text-emerald-800 ring-emerald-600/40");

export function TierBadge({ tier }: { tier: number }) {
  return <span title={`Risk level ${tier} of 5, from how hard it is to exit and how much the price can swing`} className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${TIERC(tier)}`}>{TIER_LABELS[tier]} risk · {tier}/5</span>;
}

const countUrgent = (fs: Finding[]) => fs.filter((f) => f.severity === "CRITICAL" || f.severity === "HIGH").length;

const SLOTS = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)", "var(--viz-5)", "var(--viz-6)"];

/** Total value plus a segmented bar of how it splits; ≤ 6 parts, the tail folds into "Other". */
function PortfolioSplit({ holdings }: { holdings: Wallet["holdings"] }) {
  const sorted = [...holdings].sort((a, b) => b.valueInr - a.valueInr);
  const head = sorted.length > 6 ? sorted.slice(0, 5) : sorted;
  const tail = sorted.slice(head.length);
  const parts: Part[] = head.map((h, i) => ({ key: h.seriesId, label: h.symbol, value: h.valueInr, display: inr(h.valueInr), color: SLOTS[i], inkDark: i === 3 }));
  if (tail.length) parts.push({ key: "other", label: "Other", value: tail.reduce((s, h) => s + h.valueInr, 0), display: inr(tail.reduce((s, h) => s + h.valueInr, 0)), color: "var(--viz-other)" });
  return (
    <div className="mb-5">
      <p className="text-xs text-slate-500">Total value</p>
      <p className="text-2xl font-bold tracking-tight text-slate-950">{inr(holdings.reduce((s, h) => s + h.valueInr, 0))}</p>
      <div className="mt-3"><SplitBar parts={parts} label="Portfolio split by token" /></div>
    </div>
  );
}

interface Eligibility { eligible: boolean; probability: number; reasons: string[]; model: { kind: string; trees: number; accuracy: number } }
interface Check { findings: Finding[]; requiresAcknowledgement: boolean; order: { units: number; cost: number } | null; eligibility: Eligibility | null }

/** The random forest's verdict for one order, with the reasons behind it. */
function EligibilityPanel({ e }: { e: Eligibility }) {
  return (
    <div className={`rounded-2xl border p-4 ${e.eligible ? "border-emerald-500/30 bg-emerald-50" : "border-rose-500/30 bg-rose-50"}`}>
      <div className="flex items-center justify-between gap-3">
        <p className={`text-base font-bold ${e.eligible ? "text-emerald-800" : "text-rose-800"}`}>{e.eligible ? "✓ You're eligible for this order" : "✗ Not eligible for this order"}</p>
        <span className="text-xs text-slate-500">{Math.round(e.probability * 100)}% eligible</span>
      </div>
      {e.reasons.length > 0 && <ul className="mt-2 space-y-1 text-sm text-slate-700">{e.reasons.map((r) => <li key={r}>{e.eligible ? "•" : "⚠"} {r}</li>)}</ul>}
      <p className="mt-3 text-[11px] text-slate-500">Checked by a {e.model.kind.toLowerCase()} ({e.model.trees} trees, {Math.round(e.model.accuracy * 100)}% accurate on held-out test data) from your age, risk profile, the asset&apos;s risk and alerts, and the order size.</p>
    </div>
  );
}

function BuyBox({ l, wallet, onDone }: { l: Listing; wallet: Wallet | undefined; onDone: (d: Done) => void }) {
  const [units, setUnits] = useState("1");
  const [check, setCheck] = useState<Check | null>(null);
  const [ack, setAck] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const u = Math.max(0, Math.floor(Number(units) || 0));
  const disabledReason = !wallet ? "Select a wallet" : wallet.kycStatus !== "VERIFIED" ? "Complete KYC first" : l.status === "PAUSED" ? "Trading paused while an issue is reviewed" : null;
  const run = (fn: () => Promise<void>) => start(async () => { setErr(null); try { await fn(); } catch (e) { setErr((e as Error).message); } });

  const open = () => run(async () => { setAck(false); setCheck(await api<Check>(`/api/market/check?seriesId=${encodeURIComponent(l.id)}&units=${u}`)); });
  const buy = () => run(async () => {
    try {
      const r = await api<{ units: number; cost: number; seller: string; receiptId: string; receiptNumber: string }>("/api/market/buy", { body: { seriesId: l.id, units: u, acknowledgeRisk: ack } });
      setCheck(null);
      onDone({ text: `Bought ${r.units} ${l.symbol} for ${inr(r.cost)} from ${r.seller}.`, receiptId: r.receiptId, receiptNumber: r.receiptNumber });
    } catch (e) {
      const a = (e as Error & { api?: ApiErr }).api;
      if (a?.code === "NOT_ELIGIBLE" && check) { setCheck({ ...check, eligibility: a.details as Eligibility }); return; }
      throw e;
    }
  });
  const serious = check?.findings.filter((f) => f.severity === "CRITICAL" || f.severity === "HIGH") ?? [];

  return (
    <div className="mt-4 border-t border-ink-800 pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <input type="number" min={1} className="input w-24" value={units} onChange={(e) => setUnits(e.target.value)} aria-label={`Units of ${l.symbol}`} />
        <span className="text-sm text-slate-500">units = <strong className="text-slate-900">{inr(u * l.nav)}</strong></span>
        <button className="btn-primary ml-auto" disabled={busy || !!disabledReason || u < 1} title={disabledReason ?? ""} onClick={open}>{busy && !check ? "Checking…" : `Buy ${l.symbol}`}</button>
      </div>
      {disabledReason && <p className="mt-2 text-xs text-slate-500">{disabledReason}</p>}
      {!check && <ErrorText error={err} />}

      {check?.eligibility && (
        <Dialog title={`Buy ${u} ${l.symbol}`} subtitle={`${inr(check.order?.cost ?? u * l.nav)} from your Nivara wallet`} onClose={() => setCheck(null)}>
          <div className="space-y-4">
            <EligibilityPanel e={check.eligibility} />
            {check.eligibility.eligible && serious.length > 0 && (
              <div className="rounded-2xl border border-ink-700 p-4">
                <p className="text-sm font-semibold text-slate-900">Open alerts on this asset</p>
                <ul className="mt-2 space-y-1.5 text-sm">{serious.map((f) => <li key={f.id} className="flex gap-2"><span className={`shrink-0 text-xs font-bold ${SEVC[f.severity] ?? ""}`}>{f.severity}</span><Link className="text-slate-700 hover:underline" href={`/findings/${f.id}`}>{f.title}</Link></li>)}</ul>
                <label className="mt-3 flex items-start gap-2 text-sm text-slate-700"><input type="checkbox" className="mt-1" checked={ack} onChange={(e) => setAck(e.target.checked)} />I&apos;ve read these alerts — they&apos;re potential issues under review, not verdicts.</label>
              </div>
            )}
            <ErrorText error={err} />
            {check.eligibility.eligible
              ? <button className="btn-primary w-full py-2.5" disabled={busy || (serious.length > 0 && !ack)} onClick={buy}>{busy ? "Buying…" : `Confirm — buy for ${inr(check.order?.cost ?? 0)}`}</button>
              : <button className="btn-secondary w-full py-2.5" onClick={() => setCheck(null)}>OK — I&apos;ll pick something else</button>}
            {!check.eligibility.eligible && <p className="text-center text-xs text-slate-500">Try fewer units, or an asset that matches your risk profile.</p>}
          </div>
        </Dialog>
      )}
    </div>
  );
}
export function Market({ wallet: w, listings, reserve, receipts, gateway, limits }: { wallet: Wallet; listings: Listing[]; reserve: { balance: number }; receipts: Receipt[]; gateway: Gateway; limits: Limits }) {
  const router = useRouter();
  const [msg, setMsg] = useState<Done | null>(null);
  const [dialog, setDialog] = useState<null | "add" | "withdraw" | { sell: Wallet["holdings"][number] }>(null);
  const spentYear = w ? w.trades.filter((t) => t.side === "BUY").reduce((s, t) => s + t.total_inr, 0) : 0;
  const done = (d: Done) => { setMsg(d); router.refresh(); };

  return (
    <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
      {dialog === "add" && <AddMoneyDialog gateway={gateway} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "withdraw" && <WithdrawDialog balance={w.tinr} limit={limits.withdraw} onClose={() => setDialog(null)} onDone={done} />}
      {dialog && typeof dialog === "object" && <SellDialog h={dialog.sell} limit={limits.sellback} onClose={() => setDialog(null)} onDone={done} />}
      <div className="space-y-4">
        <SuccessBox done={msg} />
        <div className="card space-y-3">
          <div className="flex items-center justify-between"><h2 className="h2">My wallet</h2><span className="text-[10px] uppercase tracking-wider text-sky-800">Simulated custodial</span></div>
          {w && (
            <div className="space-y-2 text-sm">
              <div className="mono break-all text-xs text-slate-600">{w.address}</div>
              <div className="flex flex-wrap items-center gap-2"><span className={`rounded px-2 py-0.5 text-xs ring-1 ${w.kycStatus === "VERIFIED" ? "text-emerald-800 ring-emerald-600/40" : "text-slate-700 ring-slate-500/40"}`}>KYC {w.kycStatus}</span>{w.kycTier && <span className="text-xs text-slate-600">{w.kycTier} · limit {inr(LIMITS[w.kycTier])}/yr · used {inr(spentYear)}</span>}</div>
              {w.panMasked && <div className="text-xs text-slate-500">PAN {w.panMasked} · risk profile <strong className="text-slate-700">{w.riskScore}/5 {w.riskScore ? `(${RISK_LABELS[w.riskScore]})` : ""}</strong> · expires {w.kycExpiry}</div>}
              <div className="flex items-center justify-between rounded-lg bg-ink-850 px-3 py-2"><span className="text-slate-600">Wallet balance <span className="text-[10px]">(demo ₹)</span></span><span className="text-lg font-semibold text-slate-950">{inr(w.tinr)}</span></div>
              <div className="grid grid-cols-2 gap-2">
                <button className="btn-primary" onClick={() => setDialog("add")}>+ Add money</button>
                <button className="btn-secondary" disabled={w.tinr <= 0} onClick={() => setDialog("withdraw")}>Withdraw</button>
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <div className="flex items-center justify-between"><h2 className="h2">Instant sell-back</h2><span className="text-xs font-semibold text-emerald-600">Available</span></div>
          <p className="mt-1 text-sm text-slate-500">When you sell, <strong className="text-slate-800">you sell to Nivara</strong>: its liquidity reserve buys your units back instantly at <strong className="text-slate-800">market value − 2%</strong> and the money lands in your wallet.</p>
          <div className="mt-3 flex items-baseline justify-between rounded-xl bg-ink-850 px-3 py-2"><span className="text-xs text-slate-500">Liquidity reserve</span><span className="font-semibold text-slate-950">{inr(reserve.balance)}</span></div>
          <div className="mt-2"><LimitBar label="Your sell-back limit" l={limits.sellback} /></div>
          <p className="mt-2 text-xs text-slate-400">Nivara adds 5% of every purchase to the reserve from its own side. To keep it from running dry, each investor can sell back up to 10% of the reserve a day (max ₹50,000), and buy-backs pause before it drops below {inr(limits.sellback.floor)}.</p>
        </div>

        {w && (
          <div className="card">
            <h2 className="h2 mb-3">Your portfolio</h2>
            {w.holdings.length > 0 && <PortfolioSplit holdings={w.holdings} />}
            {w.holdings.length === 0 ? <p className="muted">No holdings yet — pick an asset on the right to start.</p> : (
              <ul className="space-y-3 text-sm">
                {w.holdings.map((h) => (
                  <li key={h.seriesId} className="flex items-center justify-between gap-3 rounded-lg border border-ink-800 p-2.5">
                    <span><span className="mono font-semibold text-slate-900">{h.symbol}</span><span className="block text-xs text-slate-500">{h.units.toLocaleString("en-IN")} units · {inr(h.valueInr)}</span></span>
                    <button className="btn-secondary py-1.5 text-xs" disabled={h.status === "PAUSED"} title={h.status === "PAUSED" ? "Trading paused while an issue is reviewed" : "Nivara buys it back instantly at market value − 2%"} onClick={() => setDialog({ sell: h })}>Sell</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="card">
          <div className="mb-2 flex items-center justify-between"><h2 className="h2">Activity &amp; receipts</h2><Link href="/receipts" className="text-xs font-semibold text-brand-600 hover:underline">See all</Link></div>
          <Activity receipts={receipts.slice(0, 6)} />
        </div>
      </div>

      <div className="space-y-4">
        {listings.map((l) => (
          <div key={l.id} className="card">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-lg font-bold text-slate-950">{l.symbol}</span><TierBadge tier={l.riskTier} />
                  {l.status === "PAUSED" && <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 ring-1 ring-rose-600/40">Trading paused</span>}
                </div>
                <Link href={`/assets/${l.assetId}`} className="text-sm font-medium text-slate-600 hover:text-brand-600 hover:underline">{l.assetName}</Link>
                <p className="mt-1.5 line-clamp-2 max-w-2xl text-xs text-slate-500" title={l.rights}>{l.rights}</p>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-xl font-bold tracking-tight text-slate-950">{inr(l.nav)}</div>
                <div className="text-xs text-slate-500">per unit · {unitLabel(l.unitSize, l.unit)}</div>
              </div>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Meter value={l.healthScore} label="Evidence health" />
              <div className="text-xs">
                <div className="text-slate-500">Alerts</div>
                {l.openFindings.length === 0
                  ? <div className="mt-1 font-semibold text-emerald-600">None open</div>
                  : <Link href={`/findings?asset=${l.assetId}`} className="mt-1 inline-flex items-center gap-1.5 font-semibold text-slate-900 hover:text-brand-600">
                      <span className={SEVC[l.openFindings[0].severity] ?? ""}>{l.openFindings.length} open</span>
                      <span className="font-normal text-slate-500">· {countUrgent(l.openFindings)} urgent · view</span>
                    </Link>}
              </div>
            </div>
            <BuyBox l={l} wallet={w} onDone={done} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── from Onchain.tsx ──────────────────────────────────────
interface Props { chainId: number; explorer: string | null; addresses: { KYCRegistry: string; TestINR: string; NivaraAssetToken: string; FractionalMarket: string }; abis: Record<string, unknown[]>; series: { id: number; name: string }[] }

/** Real testnet path (MetaMask). Shown only when a deployment file exists for the configured chain. */
export function Onchain(p: Props) {
  const [addr, setAddr] = useState<string | null>(null);
  const [state, setState] = useState<{ kyc: boolean; tinr: string; holdings: Record<number, string> } | null>(null);
  const [seriesId, setSeriesId] = useState(p.series[0]?.id ?? 1);
  const [units, setUnits] = useState("1");
  const [tx, setTx] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();

  const contracts = async () => {
    const { BrowserProvider, Contract } = await import("ethers");
    if (!window.ethereum) throw new Error("MetaMask not detected");
    const provider = new BrowserProvider(window.ethereum as never);
    await provider.send("eth_requestAccounts", []);
    const net = await provider.getNetwork();
    if (Number(net.chainId) !== p.chainId) {
      try { await provider.send("wallet_switchEthereumChain", [{ chainId: "0x" + p.chainId.toString(16) }]); } catch { throw new Error(`Switch MetaMask to chain ${p.chainId}`); }
    }
    const signer = await provider.getSigner();
    const c = (name: keyof Props["addresses"]) => new Contract(p.addresses[name], p.abis[name] as never, signer);
    return { signer, kyc: c("KYCRegistry"), tinr: c("TestINR"), token: c("NivaraAssetToken"), market: c("FractionalMarket") };
  };

  const refresh = () => start(async () => {
    setErr(null);
    try {
      const { signer, kyc, tinr, token } = await contracts();
      const a = await signer.getAddress();
      setAddr(a);
      const { formatEther } = await import("ethers");
      const holdings: Record<number, string> = {};
      for (const s of p.series) holdings[s.id] = String(await token.balanceOf(a, s.id));
      setState({ kyc: await kyc.isAllowed(a), tinr: formatEther(await tinr.balanceOf(a)), holdings });
    } catch (e) { setErr((e as Error).message); }
  });

  const send = (fn: (c: Awaited<ReturnType<typeof contracts>>) => Promise<{ hash: string; wait: () => Promise<unknown> }>) => start(async () => {
    setErr(null); setTx(null);
    try { const c = await contracts(); const t = await fn(c); setTx(`${t.hash} (pending)`); await t.wait(); setTx(t.hash); refresh(); } catch (e) { setErr((e as Error).message); }
  });

  const buy = () => send(async (c) => {
    const price: bigint = await c.token.priceOf(seriesId);
    const cost = price * BigInt(Math.floor(Number(units)));
    const allowance: bigint = await c.tinr.allowance(addr, p.addresses.FractionalMarket);
    if (allowance < cost) { const a = await c.tinr.approve(p.addresses.FractionalMarket, cost); await a.wait(); }
    return c.market.buyPrimary(seriesId, Math.floor(Number(units)));
  });

  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="h2">Testnet mode (MetaMask)</h2><span className="text-xs text-emerald-800">Contracts deployed on chain {p.chainId}</span></div>
      <p className="text-xs text-slate-600">Real testnet transactions — tINR has no value. KYC is enforced by the contract: your address must be verified by the KYC admin (<span className="mono">KYCRegistry.setVerified</span>) before buying.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" disabled={busy} onClick={refresh}>{addr ? "Refresh" : "Connect MetaMask"}</button>
        <button className="btn-secondary" disabled={busy || !addr} onClick={() => send(async (c) => c.tinr.faucet())}>Faucet 10,000 tINR</button>
      </div>
      {addr && state && (
        <div className="text-xs text-slate-700">
          <div className="mono break-all">{addr}</div>
          KYC on-chain: <strong className={state.kyc ? "text-emerald-800" : "text-rose-800"}>{state.kyc ? "allowed" : "NOT verified"}</strong>
          {" "}· tINR {Number(state.tinr).toLocaleString("en-IN")} · holdings {p.series.map((s) => `#${s.id}: ${state.holdings[s.id]}`).join(", ")}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <select className="input w-auto" value={seriesId} onChange={(e) => setSeriesId(Number(e.target.value))} aria-label="On-chain series">{p.series.map((s) => <option key={s.id} value={s.id}>#{s.id} {s.name}</option>)}</select>
        <input type="number" min={1} className="input w-24" value={units} onChange={(e) => setUnits(e.target.value)} aria-label="Units" />
        <button className="btn-primary" disabled={busy || !addr || !state?.kyc} title={!state?.kyc ? "Address not KYC-verified on-chain" : ""} onClick={buy}>Buy on-chain</button>
      </div>
      {tx && <SuccessText text={`Transaction ${tx}`} />}
      {tx && p.explorer && !tx.includes("pending") && <a className="link text-xs" href={`${p.explorer}/tx/${tx}`} target="_blank" rel="noreferrer">View on explorer</a>}
      <ErrorText error={err} />
    </div>
  );
}