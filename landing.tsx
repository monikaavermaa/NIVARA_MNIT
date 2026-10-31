"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

// ── ShieldMark ──────────────────────────────────────────────
export function ShieldMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  );
}

// ── Coin ────────────────────────────────────────────────────
// Silver ₹10 coin drawn in SVG, after the commemorative cupronickel design: raised rim, "भारत / INDIA"
// over the top, "रुपये / RUPEES" under the bottom, ◂▸ marks and a tall embossed "10". The State Emblem
// is deliberately not reproduced (its commercial use is restricted in India); the Nivara shield sits
// in its place. `id` must be unique per instance on the page (gradient/filter/path ids).
const r2 = (n: number) => +n.toFixed(2); // identical server/client attributes (avoids float hydration mismatches)

const SHIELD = "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z";
const MARK = "M-6.5,0 L-2.2,-2.6 L-2.2,2.6Z M6.5,0 L2.2,-2.6 L2.2,2.6Z";
const MARKS = [270, 90, 180, 0].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return [r2(100 + Math.cos(a) * 82), r2(100 + Math.sin(a) * 82), deg + 90];
});
const DEVANAGARI = "'Nirmala UI', 'Noto Sans Devanagari', Mangal, var(--font-sans), sans-serif";

export function Coin({ id, className, shine = true }: { id: string; className?: string; shine?: boolean }) {
  const g = (s: string) => `${id}-${s}`;
  const u = (s: string) => `url(#${g(s)})`;
  // Raised lettering/relief: dark offset shadow, light offset highlight, then the face.
  const raised = (dx: number, draw: (fill: string, opacity?: number) => React.ReactNode) => (
    <>
      <g transform={`translate(${dx} ${dx * 1.2})`}>{draw("#34332f", 0.55)}</g>
      <g transform={`translate(${-dx * 0.7} ${-dx * 0.7})`}>{draw("#ffffff", 0.8)}</g>
      {draw(u("relief"))}
    </>
  );
  return (
    <div aria-hidden className={`relative ${className ?? ""}`}>
      <svg viewBox="-6 -6 212 216" className="block h-auto w-full">
        <defs>
          <radialGradient id={g("field")} cx="38%" cy="30%" r="82%">
            <stop offset="0%" stopColor="#efeee8" />
            <stop offset="35%" stopColor="#cbc9c1" />
            <stop offset="75%" stopColor="#9b9990" />
            <stop offset="100%" stopColor="#6c6a63" />
          </radialGradient>
          <linearGradient id={g("lip")} x1="0.15" y1="0" x2="0.85" y2="1">
            <stop offset="0%" stopColor="#fbfaf6" />
            <stop offset="30%" stopColor="#b3b1a9" />
            <stop offset="55%" stopColor="#e9e7e0" />
            <stop offset="100%" stopColor="#77756e" />
          </linearGradient>
          <linearGradient id={g("relief")} x1="0" y1="0" x2="0.5" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="45%" stopColor="#dcdad2" />
            <stop offset="100%" stopColor="#a3a198" />
          </linearGradient>
          <filter id={g("grain")} x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="4" />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer><feFuncA type="table" tableValues="0 0.6" /></feComponentTransfer>
          </filter>
          <clipPath id={g("clip")}><circle cx="100" cy="100" r="96" /></clipPath>
          <path id={g("top")} d="M 30,100 A 70,70 0 0 1 170,100" />
          <path id={g("bottom")} d="M 17,100 A 83,83 0 0 0 183,100" />
        </defs>

        {/* edge thickness, raised rim, sunken field */}
        <circle cx="100" cy="104" r="97" fill="#3a3935" />
        <circle cx="100" cy="100" r="97" fill={u("lip")} />
        <circle cx="100" cy="100" r="91" fill="#4d4b46" fillOpacity="0.6" />
        <circle cx="100.6" cy="100.8" r="90" fill={u("field")} />

        {/* legends around the rim */}
        <g fontWeight="700" textAnchor="middle">
          {raised(0.8, (fill, op) => (
            <text fill={fill} fillOpacity={op} fontSize="17" letterSpacing="1">
              <textPath href={`#${g("top")}`} startOffset="22%" style={{ fontFamily: DEVANAGARI }}>भारत</textPath>
            </text>
          ))}
          {raised(0.8, (fill, op) => (
            <text fill={fill} fillOpacity={op} fontSize="15" letterSpacing="1.5" style={{ fontFamily: "var(--font-sans), Arial, sans-serif" }}>
              <textPath href={`#${g("top")}`} startOffset="78%">INDIA</textPath>
            </text>
          ))}
          {raised(0.8, (fill, op) => (
            <text fill={fill} fillOpacity={op} fontSize="16" letterSpacing="1">
              <textPath href={`#${g("bottom")}`} startOffset="25%" style={{ fontFamily: DEVANAGARI }}>रुपये</textPath>
            </text>
          ))}
          {raised(0.8, (fill, op) => (
            <text fill={fill} fillOpacity={op} fontSize="14" letterSpacing="1.2" style={{ fontFamily: "var(--font-sans), Arial, sans-serif" }}>
              <textPath href={`#${g("bottom")}`} startOffset="75%">RUPEES</textPath>
            </text>
          ))}
        </g>

        {/* ◂▸ marks */}
        {MARKS.map(([x, y, rot], i) => (
          <g key={i} transform={`translate(${x} ${y}) rotate(${rot})`}>
            <path d={MARK} fill="#34332f" fillOpacity="0.5" transform="translate(0.6 0.7)" />
            <path d={MARK} fill={u("relief")} />
          </g>
        ))}

        {/* centre device: Nivara shield + legend */}
        <g transform="translate(100 80) scale(2.5) translate(-12 -12)">
          {raised(0.45, (fill, op) => <path d={SHIELD} fill={fill} fillOpacity={op} />)}
          <path d="M9 12l2 2 4-4" fill="none" stroke="#6c6a63" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        {raised(0.5, (fill, op) => (
          <text x="100" y="120" fill={fill} fillOpacity={op} fontSize="7" fontWeight="700" letterSpacing="2.2" textAnchor="middle" style={{ fontFamily: "var(--font-sans), Arial, sans-serif" }}>NIVARA</text>
        ))}

        {/* tall embossed "10" */}
        <g transform="translate(100 166) scale(0.8 1.15)">
          {raised(1.2, (fill, op) => (
            <text x="0" y="0" fill={fill} fillOpacity={op} fontSize="44" fontWeight="800" textAnchor="middle" style={{ fontFamily: "var(--font-sans), 'Arial Black', Arial, sans-serif" }}>10</text>
          ))}
        </g>

        {/* worn-metal grain + specular highlight */}
        <rect x="0" y="0" width="200" height="200" filter={u("grain")} clipPath={u("clip")} opacity="0.3" style={{ mixBlendMode: "overlay" }} />
        <ellipse cx="72" cy="56" rx="48" ry="24" fill="#fff" fillOpacity="0.12" transform="rotate(-32 72 56)" />
      </svg>
      {/* Moving shine lives in HTML, not SVG, so it animates on the compositor without repainting the coin. */}
      {shine && <span className="coin-shine-mask"><span className="coin-shine-bar" /></span>}
    </div>
  );
}

// ── LandingFx ───────────────────────────────────────────────
/** Reveals [data-reveal] elements on scroll and drives the cursor spotlight on .spotlight cards. */
export function LandingFx() {
  useLayoutEffect(() => {
    document.documentElement.classList.add("js");
    const els = document.querySelectorAll<HTMLElement>("[data-reveal]");
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("is-shown"); io.unobserve(e.target); } }),
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    els.forEach((el) => io.observe(el));

    const onMove = (e: PointerEvent) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>(".spotlight");
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => { io.disconnect(); document.removeEventListener("pointermove", onMove); };
  }, []);
  return null;
}

/** Counts from 0 to `value` once the number scrolls into view. */
export function CountUp({ value, decimals = 0, prefix = "", suffix = "" }: { value: number; decimals?: number; prefix?: string; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    setShown(0);
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      let t0 = 0;
      const tick = (t: number) => {
        t0 ||= t;
        const p = Math.min(1, (t - t0) / 1600);
        setShown(value * (1 - Math.pow(1 - p, 4)));
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [value]);
  return <span ref={ref}>{prefix}{shown.toLocaleString("en-IN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}{suffix}</span>;
}

// ── PhoneMockup ─────────────────────────────────────────────
// A phone rendering of the Nivara investor app, filled with live demo data.
const SEV_DOT: Record<string, string> = { CRITICAL: "bg-rose-500", HIGH: "bg-orange-400", MEDIUM: "bg-amber-400", LOW: "bg-sky-400", INFO: "bg-slate-300" };
const SEV_TXT: Record<string, string> = { CRITICAL: "text-rose-600 bg-rose-50", HIGH: "text-orange-600 bg-orange-50", MEDIUM: "text-amber-700 bg-amber-50", LOW: "text-sky-700 bg-sky-50", INFO: "text-slate-600 bg-slate-100" };

const ACTIONS: [string, string][] = [
  ["Scan", "M21 21l-4.3-4.3M10.5 18a7.5 7.5 0 110-15 7.5 7.5 0 010 15z"],
  ["Assets", "M4 7h16M4 12h16M4 17h10"],
  ["Evidence", "M7 3h7l5 5v13H7zM14 3v5h5"],
  ["Pause", "M10 9v6m4-6v6M12 21a9 9 0 110-18 9 9 0 010 18z"],
];

function Glyph({ d, className = "h-4 w-4" }: { d: string; className?: string }) {
  return <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
}

export function PhoneMockup({ exposure, alerts, findings }: { exposure: string; alerts: number; findings: { id: string; title: string; severity: string }[] }) {
  return (
    <div className="phone">
      <div className="phone-screen">
        <div className="phone-island" />
        <div className="flex h-full flex-col px-4 pb-3 pt-3 text-slate-900">
          <div className="flex items-center justify-between px-2 text-[11px] font-semibold"><span>9:41</span><span className="flex items-center gap-1"><span className="h-2 w-3 rounded-sm bg-slate-900" /><span className="h-2 w-4 rounded-sm border border-slate-900" /></span></div>

          <div className="mt-6 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="h-9 w-9 rounded-full bg-gradient-to-br from-[#ffb48a] to-brand-500" />
              <div className="leading-tight"><p className="text-[10px] text-slate-400">Good evening</p><p className="text-[13px] font-bold">Investor</p></div>
            </div>
            <span className="grid h-9 w-9 place-items-center rounded-full bg-ink-900 text-slate-600 shadow-sm"><Glyph d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0" /></span>
          </div>

          <div className="relative mt-4 overflow-hidden rounded-[1.4rem] bg-gradient-to-br from-brand-500 to-brand-700 p-4 text-white shadow-[0_14px_30px_-14px_rgb(var(--c-brand-500)/0.9)] dark:from-[#e8202f] dark:to-[#6b0a13]">
            <div aria-hidden className="absolute -right-8 -top-10 h-28 w-28 rounded-full bg-white/10" />
            <p className="text-[10px] text-white/70">Exposure under watch</p>
            <p className="mt-1 text-[24px] font-bold tracking-tight">{exposure}</p>
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2 py-0.5 text-[10px]"><span className="h-1.5 w-1.5 rounded-full bg-[#ffb48a]" />{alerts} need review</p>
          </div>

          <div className="mt-4 grid grid-cols-4 gap-2">
            {ACTIONS.map(([label, d]) => (
              <div key={label} className="flex flex-col items-center gap-1.5">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-ink-900 text-brand-600 shadow-sm ring-1 ring-ink-700"><Glyph d={d} /></span>
                <span className="text-[9.5px] font-medium text-slate-500">{label}</span>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-center justify-between"><p className="text-[12px] font-bold">Recent findings</p><p className="text-[10px] font-medium text-brand-600">See all</p></div>
          <ul className="mt-2 space-y-2">
            {findings.map((f) => (
              <li key={f.id} className="flex items-center gap-2.5 rounded-2xl bg-ink-900 p-2.5 shadow-sm">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-ink-800"><span className={`h-2.5 w-2.5 rounded-full ${SEV_DOT[f.severity] ?? SEV_DOT.INFO}`} /></span>
                <p className="min-w-0 flex-1 truncate text-[10.5px] font-semibold">{f.title}</p>
                <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[8.5px] font-bold ${SEV_TXT[f.severity] ?? SEV_TXT.INFO}`}>{f.severity}</span>
              </li>
            ))}
          </ul>

          <div className="mt-auto flex items-center justify-around rounded-full bg-ink-900 px-2 py-2 shadow-[0_6px_20px_-10px_rgba(16,24,40,0.3)]">
            <Glyph d="M3 12l9-9 9 9M5 10v10h14V10" className="h-4 w-4 text-brand-600" />
            <Glyph d="M4 7h16M4 12h16M4 17h10" className="h-4 w-4 text-slate-400" />
            <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-500 text-white shadow-[0_6px_14px_-4px_rgb(var(--c-brand-500)/0.8)]"><Glyph d="M12 5v14M5 12h14" /></span>
            <Glyph d="M6 6a2 2 0 100-4 2 2 0 000 4zm12 8a2 2 0 100-4 2 2 0 000 4zM6 22a2 2 0 100-4 2 2 0 000 4zM6 6v12m0-6l12 0" className="h-4 w-4 text-slate-400" />
            <Glyph d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z" className="h-4 w-4 text-slate-400" />
          </div>
        </div>
      </div>
      <div className="phone-glare" />
    </div>
  );
}
