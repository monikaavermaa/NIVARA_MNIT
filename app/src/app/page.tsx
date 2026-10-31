import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { getDb } from "@/lib/db";
import { dashboardSummary } from "@/lib/queries";
import { Coin, CountUp, LandingFx, PhoneMockup, ShieldMark } from "@/components/landing";
import { ThemeToggle } from "@/components/chrome";

export const dynamic = "force-dynamic";

// Runs during HTML parsing, before first paint, so scroll-reveal sections start hidden without a flash.
const BOOT = `document.documentElement.classList.add("js");`;

const RULES = [
  "Exact collateral collision", "Document hash reuse", "Document number reuse", "Custody overlap", "Fuzzy identity match",
  "Claim overlap", "Undisclosed encumbrance", "Supply vs backing", "Cross-asset dependency", "Stale evidence",
  "Missing evidence", "Coupon delay", "Concentration", "Maturity wall",
];

const TILES = ["tile-sky", "tile-peach", "tile-mint", "tile-lilac"];
const ICON_TONE = ["text-brand-600", "text-[#e8743b]", "text-emerald-600", "text-violet-600"];

const FEATURES: { href: string; title: string; body: string; icon: string; wide?: boolean }[] = [
  { href: "/findings", wide: true, title: "Collateral intelligence engine", body: "14 deterministic, explainable rules catch double-pledged collateral, reused documents, backing shortfalls and maturity walls — every finding shows the exact matched fields and the calculation.", icon: "M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z" },
  { href: "/evidence", title: "Evidence registry", body: "SHA-256 fingerprints, provenance and validity windows on an 8-state status ladder.", icon: "M7 3h7l5 5v13H7zM14 3v5h5" },
  { href: "/graph", title: "Collateral graph", body: "Trace one incident across issuers, custodians and token series, hop by hop.", icon: "M6 6a2 2 0 100-4 2 2 0 000 4zm12 8a2 2 0 100-4 2 2 0 000 4zM6 22a2 2 0 100-4 2 2 0 000 4zM6 6v12m0-6l12 0" },
  { href: "/lab", title: "Adversarial lab", body: "8 attack scenarios on an in-memory copy — saved, hashed and replayable.", icon: "M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3" },
  { href: "/liquidity", title: "Liquidity lab", body: "Walk a simulated order book: depth, spread, slippage and unfilled quantity.", icon: "M3 17l6-6 4 4 8-8M14 7h7v7" },
  { href: "/audit", title: "Hash-chained audit", body: "Append-only at the database level. Export any incident as Markdown or JSON.", icon: "M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01" },
  { href: "/market", title: "Invest with a pre-trade check", body: "Simulated KYC, demo wallets and a marketplace where Nivara checks every buy.", icon: "M3 6h18l-2 12H5zM8 6V4h8v2" },
];

const STEPS = [
  ["Ingest", "Issuers submit title deeds, vault receipts and trustee letters for every token series."],
  ["Fingerprint", "Each file is SHA-256 hashed, dated and placed on the evidence status ladder."],
  ["Challenge", "Deterministic rules scan every series against every claim. Matches become findings, never verdicts."],
  ["Guard", "A random-forest model checks every order against the investor, the asset and the order size — and says why if it refuses."],
];

const PRINCIPLES = [
  ["A match is a potential conflict", "No finding is ever labelled fraud — that call belongs to a human reviewer."],
  ["Missing is UNKNOWN, never safe", "Absent evidence lowers coverage. It is never counted in an asset's favour."],
  ["A hash proves identity, not truth", "Fingerprints show a file is unchanged — not that what it says is true."],
  ["Same input, same answer", "Scans store an input hash; scenarios store input and result hashes, so they replay exactly."],
];

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

function Icon({ path, className = "h-5 w-5" }: { path: string; className?: string }) {
  return <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>;
}

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-sm font-semibold text-brand-600">{children}</p>;
}

function FloatCard({ className, children }: { className: string; children: ReactNode }) {
  return <div className={`absolute z-20 rounded-2xl border border-ink-700/60 bg-ink-900/90 p-3.5 shadow-lift backdrop-blur-xl ${className}`}>{children}</div>;
}

export default function Landing() {
  const s = dashboardSummary(getDb());
  const sev = s.openFindingsBySeverity;
  const crore = s.totalExposureInr >= 1e7;
  const exposureShort = `₹${(s.totalExposureInr / (crore ? 1e7 : 1e5)).toLocaleString("en-IN", { maximumFractionDigits: 1 })} ${crore ? "Cr" : "L"}`;
  return (
    <div className="relative overflow-hidden">
      <script dangerouslySetInnerHTML={{ __html: BOOT }} />
      <LandingFx />
      <div aria-hidden className="landing-blobs" />

      {/* ── Nav ─────────────────────────────────────────── */}
      <header className="hero-in relative z-30 mx-auto mt-4 flex max-w-7xl items-center justify-between px-5 sm:px-8" style={d(100)}>
        <div className="flex w-full items-center justify-between rounded-full border border-ink-700/60 bg-ink-900/70 py-2 pl-3 pr-2 shadow-soft backdrop-blur-xl">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-brand-400 to-brand-600 text-white"><ShieldMark className="h-[18px] w-[18px]" /></span>
            <span className="text-[15px] font-bold tracking-tight text-slate-950">NIVARA</span>
          </Link>
          <nav className="hidden items-center gap-8 text-sm font-medium text-slate-500 md:flex">
            <a href="#platform" className="transition hover:text-slate-950">Platform</a>
            <a href="#how" className="transition hover:text-slate-950">How it works</a>
            <a href="#principles" className="transition hover:text-slate-950">Principles</a>
          </nav>
          <div className="flex items-center gap-2"><ThemeToggle /><Link href="/signin" className="rounded-full bg-slate-950 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-600 dark:bg-brand-500">Sign in</Link></div>
        </div>
      </header>

      {/* ── Hero ────────────────────────────────────────── */}
      <section className="relative z-10 mx-auto grid max-w-7xl items-center gap-12 px-5 pb-20 pt-14 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:pt-20">
        <div>
          <div className="hero-in chip" style={d(250)}><span className="pulse-dot" /> Trust &amp; risk layer for tokenised real-world assets</div>
          <h1 className="hero-in mt-6 text-[clamp(2.7rem,6vw,4.9rem)] font-extrabold leading-[1.02] tracking-[-0.04em] text-slate-950" style={d(380)}>
            Challenge the <span className="text-brand-grad">evidence</span> before you trust the token.
          </h1>
          <p className="hero-in mt-6 max-w-xl text-lg leading-relaxed text-slate-500" style={d(520)}>
            Tokenisation digitises claims — it doesn&apos;t prove the asset, the rights or the liquidity. Nivara fingerprints the documents behind every
            real-estate, gold and bond token, then hunts for double pledges, reused paperwork and backing shortfalls before anyone buys.
          </p>
          <div className="hero-in mt-9 flex flex-wrap items-center gap-3" style={d(660)}>
            <Link href="/signup" className="btn-dark group">
              Get started — it&apos;s free
              <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4 transition-transform group-hover:translate-x-1" fill="none" stroke="currentColor" strokeWidth={2}><path d="M4 10h12m-5-5l5 5-5 5" /></svg>
            </Link>
            <a href="#how" className="btn-light">See how it works</a>
          </div>
          <dl className="hero-in mt-12 flex max-w-lg flex-wrap gap-x-10 gap-y-4" style={d(800)}>
            {[["14", "deterministic rules"], ["8", "evidence states"], ["0", "fraud labels"]].map(([n, l]) => (
              <div key={l}><dt className="text-3xl font-extrabold tracking-tight text-slate-950">{n}</dt><dd className="mt-0.5 text-xs font-medium text-slate-400">{l}</dd></div>
            ))}
          </dl>
        </div>

        <div className="hero-in relative mx-auto flex h-[640px] w-full max-w-[540px] items-center justify-center" style={d(450)}>
          <div aria-hidden className="absolute inset-x-6 top-10 bottom-6 rounded-[3rem] bg-gradient-to-br from-brand-200/80 via-brand-100/50 to-[#ffd9c2]/70 dark:to-[#2a0c10]/70" />
          <div aria-hidden className="absolute right-4 top-2 h-20 w-20 float-b"><Coin id="hero" className="h-full w-full drop-shadow-[0_14px_24px_rgba(180,110,10,0.35)]" /></div>
          <div className="relative float-slow">
            <div className="phone-tilt">
              <PhoneMockup exposure={exposureShort} alerts={sev.CRITICAL + sev.HIGH} findings={s.topFindings.slice(0, 3)} />
            </div>
          </div>

          <FloatCard className="float-a left-0 top-[10%] w-52 lg:-left-20">
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600"><span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-50"><Icon path="M5 13l4 4L19 7" className="h-3.5 w-3.5" /></span> Hash verified</div>
            <p className="mono mt-2 truncate text-slate-400">sha256 · a3f9c1…7be2</p>
            <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-ink-800"><div className="h-full w-4/5 rounded-full bg-gradient-to-r from-brand-400 to-emerald-400" /></div>
          </FloatCard>
          <FloatCard className="float-c bottom-[10%] right-0 w-56 sm:-right-4">
            <div className="flex items-center gap-2"><span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-600">CRITICAL</span><span className="text-[11px] text-slate-400">EXACT match</span></div>
            <p className="mt-2 text-sm font-bold text-slate-900">Collateral collision</p>
            <p className="mt-0.5 text-xs text-slate-500">13,000 g pledged vs 10,000 g held</p>
          </FloatCard>
        </div>
      </section>

      {/* ── Rule marquee ───────────────────────────────── */}
      <div className="marquee relative z-10 py-3" aria-label="Detection rules">
        <div className="marquee-track gap-3">
          {[...RULES, ...RULES].map((r, i) => (
            <span key={i} className="chip shrink-0 text-sm"><span className="h-1.5 w-1.5 rounded-full bg-brand-400" />{r}</span>
          ))}
        </div>
      </div>

      {/* ── Live numbers ───────────────────────────────── */}
      <section className="relative z-10 mx-auto max-w-7xl px-5 py-24 sm:px-8">
        <div data-reveal className="flex flex-wrap items-end justify-between gap-4">
          <div><Eyebrow>Live from the demo ledger</Eyebrow><h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-[2.6rem]">What Nivara is watching right now</h2></div>
          <p className="text-sm text-slate-400">As of {s.asOf} · synthetic data</p>
        </div>
        <div className="mt-10 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: "Tokenised assets", node: <CountUp value={s.assetsTotal} />, hint: `${s.assetsByType.REAL_ESTATE} real estate · ${s.assetsByType.DIGITAL_GOLD} gold · ${s.assetsByType.BOND} bonds` },
            { label: "Token series", node: <CountUp value={s.seriesTotal} />, hint: "Each checked against every claim" },
            { label: "Exposure under watch", node: <CountUp value={s.totalExposureInr / (crore ? 1e7 : 1e5)} decimals={1} prefix="₹" suffix={crore ? " Cr" : " L"} />, hint: "Supply × demo NAV" },
            { label: "Critical + high findings", node: <CountUp value={sev.CRITICAL + sev.HIGH} />, hint: `${s.staleEvidence.length} stale evidence item(s)`, danger: sev.CRITICAL + sev.HIGH > 0 },
          ].map((x, i) => (
            <div key={x.label} data-reveal style={d(i * 90)} className="rounded-3xl border border-ink-700/70 bg-ink-900 p-6 shadow-soft sm:p-7">
              <p className="text-sm font-medium text-slate-500">{x.label}</p>
              <p className={`mt-4 text-4xl font-extrabold tracking-tight sm:text-5xl ${x.danger ? "text-rose-500" : "text-slate-950"}`}>{x.node}</p>
              <p className="mt-2 text-xs text-slate-400">{x.hint}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Platform tiles ─────────────────────────────── */}
      <section id="platform" className="relative z-10 mx-auto max-w-7xl scroll-mt-10 px-5 pb-24 sm:px-8">
        <div data-reveal className="max-w-2xl">
          <Eyebrow>The platform</Eyebrow>
          <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-[2.6rem]">One layer between the token and the trust.</h2>
          <p className="mt-4 text-slate-500">Every module is deterministic, explainable and audited — built so a reviewer can see exactly why something was flagged.</p>
        </div>
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <div key={f.href} data-reveal style={d((i % 3) * 80)} className={f.wide ? "lg:col-span-2" : ""}>
              <Link href={f.href} className={`spotlight group relative flex h-full flex-col overflow-hidden rounded-[2rem] border border-white p-7 shadow-soft dark:border-ink-700/60 transition duration-300 hover:-translate-y-1 hover:shadow-lift ${TILES[i % 4]}`}>
                <span className={`relative grid h-12 w-12 place-items-center rounded-2xl bg-ink-900 shadow-sm transition group-hover:scale-110 ${ICON_TONE[i % 4]}`}><Icon path={f.icon} /></span>
                <h3 className="relative mt-6 text-lg font-bold text-slate-950">{f.title}</h3>
                <p className="relative mt-2 text-sm leading-relaxed text-slate-500">{f.body}</p>
                {f.wide && (
                  <div className="relative mt-6 flex flex-wrap gap-2">
                    {RULES.slice(0, 7).map((r) => <span key={r} className="rounded-full bg-ink-900/80 px-3 py-1 text-xs font-medium text-slate-600 shadow-sm">{r}</span>)}
                    <span className="rounded-full bg-brand-500 px-3 py-1 text-xs font-semibold text-white">+7 more</span>
                  </div>
                )}
                <span className="relative mt-auto inline-flex items-center gap-1.5 pt-6 text-sm font-semibold text-slate-900">Open <span aria-hidden className="transition group-hover:translate-x-1">→</span></span>
              </Link>
            </div>
          ))}
        </div>
      </section>

      {/* ── How it works ───────────────────────────────── */}
      <section id="how" className="relative z-10 scroll-mt-10">
        <div className="mx-auto max-w-7xl px-5 py-24 sm:px-8">
          <div data-reveal className="max-w-2xl"><Eyebrow>How it works</Eyebrow><h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-[2.6rem]">From a PDF to a paused token in four steps.</h2></div>
          <div className="relative mt-14">
            <div aria-hidden className="steps-line absolute left-0 right-0 top-7 hidden h-px md:block" />
            <ol className="relative grid gap-5 md:grid-cols-4">
              {STEPS.map(([t, b], i) => (
                <li key={t} data-reveal style={d(i * 120)} className="rounded-3xl border border-ink-700/70 bg-ink-900 p-6 shadow-soft">
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-500 text-sm font-bold text-white shadow-[0_8px_18px_-6px_rgb(var(--c-brand-500)/0.7)]">{i + 1}</span>
                  <h3 className="mt-5 text-lg font-bold text-slate-950">{t}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-500">{b}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ── Principles ─────────────────────────────────── */}
      <section id="principles" className="relative z-10 mx-auto max-w-7xl scroll-mt-10 px-5 pb-24 sm:px-8">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.4fr]">
          <div data-reveal>
            <Eyebrow>Truth rules</Eyebrow>
            <h2 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-950 sm:text-[2.6rem]">Honest about what a machine can know.</h2>
            <p className="mt-4 text-slate-500">Nivara flags, explains and escalates. It never decides — and it never pretends missing evidence is good news.</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {PRINCIPLES.map(([t, b], i) => (
              <div key={t} data-reveal style={d(i * 90)} className="rounded-3xl border border-ink-700/70 bg-ink-900 p-6 shadow-soft">
                <span className={`grid h-9 w-9 place-items-center rounded-xl ${TILES[i]} text-sm font-bold ${ICON_TONE[i]}`}>0{i + 1}</span>
                <h3 className="mt-4 font-bold text-slate-950">{t}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-500">{b}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── CTA ────────────────────────────────────────── */}
      <section className="relative z-10 mx-auto max-w-7xl px-5 pb-20 sm:px-8">
        <div data-reveal className="cta-panel relative overflow-hidden rounded-[2.5rem] px-8 py-16 text-center shadow-lift sm:px-16">
          <div className="mx-auto h-24 w-24 float-slow"><Coin id="cta" className="h-full w-full" /></div>
          <h2 className="mx-auto mt-8 max-w-2xl text-3xl font-extrabold tracking-tight text-white sm:text-5xl">See a double pledge get caught in three minutes.</h2>
          <p className="mx-auto mt-4 max-w-xl text-[#c8d4f5]">Inject a conflicting series, run the scan, trace it on the risk map, and see the eligibility model approve or refuse a buy — all on synthetic data.</p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <Link href="/signup" className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3.5 text-sm font-semibold text-[#0a0a0b] transition hover:-translate-y-0.5">Create your account</Link>
            <Link href="/assets" className="inline-flex items-center gap-2 rounded-full border border-white/25 px-6 py-3.5 text-sm font-semibold text-white transition hover:bg-white/10">Browse assets</Link>
          </div>
        </div>
      </section>

      <footer className="relative z-10 border-t border-ink-700">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-xs text-slate-400 sm:px-8">
          <span className="flex items-center gap-2 font-medium text-slate-600"><ShieldMark className="h-4 w-4 text-brand-500" /> NIVARA · hackathon prototype</span>
          <span>Demo / synthetic data · Testnet only · Not investment, legal or audit advice · Not a credit rating</span>
        </div>
      </footer>
    </div>
  );
}
