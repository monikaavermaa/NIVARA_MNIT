"use client";

import { useSyncExternalStore, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import type { ReactNode } from "react";

import { ShieldMark } from "@/components/landing";
import { api } from "./client";

// ── ThemeToggle ─────────────────────────────────────────────
export const THEME_KEY = "nivara-theme";
// Runs in <head> before first paint so a saved dark preference never flashes light.
export const THEME_BOOT = `try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.classList.add("dark")}catch(e){}`;

// The `dark` class on <html> is the source of truth; every toggle on the page follows it.
const subscribe = (cb: () => void) => {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => mo.disconnect();
};
const isDark = () => document.documentElement.classList.contains("dark");

function setTheme(dark: boolean) {
  const root = document.documentElement;
  root.classList.add("theme-fade");
  root.classList.toggle("dark", dark);
  try { localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); } catch { /* storage blocked: theme still applies for this page */ }
  window.setTimeout(() => root.classList.remove("theme-fade"), 400);
}

const SUN = "M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2m0 18v2M4.2 4.2l1.4 1.4m12.8 12.8l1.4 1.4M1 12h2m18 0h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4";
const MOON = "M21 12.8A9 9 0 1111.2 3a7 7 0 009.8 9.8z";

export function ThemeToggle({ withLabel = false, className = "" }: { withLabel?: boolean; className?: string }) {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const sw = (
    <button
      type="button"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      onClick={() => setTheme(!dark)}
      className="relative inline-flex h-8 w-[3.6rem] shrink-0 items-center rounded-full border border-ink-700 bg-ink-800 p-1 transition-colors duration-300 hover:border-brand-400"
    >
      <span className={`grid h-6 w-6 place-items-center rounded-full shadow-sm transition-all duration-300 ease-out ${dark ? "translate-x-[1.6rem] bg-brand-500 text-white shadow-[0_0_14px_rgb(var(--c-brand-500)/0.7)]" : "translate-x-0 bg-ink-900 text-amber-500"}`}>
        <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d={dark ? MOON : SUN} /></svg>
      </span>
    </button>
  );
  if (!withLabel) return <span className={className}>{sw}</span>;
  return (
    <div className={`flex items-center justify-between rounded-2xl px-3.5 py-2 ${className}`}>
      <span className="text-sm font-medium text-slate-500">{dark ? "Dark mode" : "Light mode"}</span>
      {sw}
    </div>
  );
}

// ── Nav ─────────────────────────────────────────────────────
type Item = [href: string, label: string, icon: string];

// The four things most visitors come for.
const MAIN: Item[] = [
  ["/dashboard", "Home", "M3 12l9-9 9 9M5 10v10h14V10"],
  ["/market", "Invest", "M3 6h18l-2 12H5zM8 6V4h8v2"],
  ["/assets", "Assets", "M4 7h16M4 12h16M4 17h10"],
  ["/receipts", "Receipts", "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3"],
  ["/findings", "Alerts", "M12 9v4m0 4h.01M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"],
];

// Analyst tools, tucked away until needed.
const MORE: Item[] = [
  ["/evidence", "Documents", "M7 3h7l5 5v13H7zM14 3v5h5"],
  ["/graph", "Risk map", "M6 6a2 2 0 100-4 2 2 0 000 4zm12 8a2 2 0 100-4 2 2 0 000 4zM6 22a2 2 0 100-4 2 2 0 000 4zM6 6v12m0-6l12 0"],
  ["/lab", "What-if lab", "M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3"],
  ["/liquidity", "Can I sell?", "M3 17l6-6 4 4 8-8M14 7h7v7"],
  ["/audit", "Activity log", "M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01"],
  ["/settings", "Settings", "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"],
];

function NavLink({ item: [href, label, d], active, small }: { item: Item; active: boolean; small?: boolean }) {
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={`flex shrink-0 items-center gap-3 rounded-2xl px-3.5 ${small ? "py-2" : "py-2.5"} text-sm font-medium transition duration-200 ${active ? "bg-brand-500 text-white shadow-[0_8px_18px_-8px_rgb(var(--c-brand-500)/0.8)]" : "text-slate-500 hover:bg-ink-800 hover:text-slate-900"}`}>
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
      <span className="truncate">{label}</span>
    </Link>
  );
}

export function Nav() {
  const path = usePathname();
  const inMore = MORE.some(([href]) => path.startsWith(href));
  const [open, setOpen] = useState(inMore);
  useEffect(() => { if (inMore) setOpen(true); }, [inMore]);
  return (
    <nav aria-label="Main" className="flex flex-col gap-1 max-lg:flex-row max-lg:overflow-x-auto">
      {MAIN.map((item) => <NavLink key={item[0]} item={item} active={path.startsWith(item[0])} />)}
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-3 flex shrink-0 items-center justify-between rounded-2xl px-3.5 py-2 text-xs font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-700 max-lg:mt-0">
        More tools
        <svg aria-hidden viewBox="0 0 20 20" className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth={2}><path d="M5 8l5 5 5-5" /></svg>
      </button>
      {open && MORE.map((item) => <NavLink key={item[0]} item={item} active={path.startsWith(item[0])} small />)}
    </nav>
  );
}

// ── Shell ───────────────────────────────────────────────────
export interface ShellUser { name: string; email: string; verified: boolean }

export function SignOutButton({ className = "" }: { className?: string }) {
  const router = useRouter();
  return <button type="button" className={`text-xs font-semibold text-slate-500 hover:text-rose-600 ${className}`} onClick={async () => { await api("/api/auth/signout", { body: {} }); router.push("/signin"); router.refresh(); }}>Sign out</button>;
}

/**
 * Layout chrome. The landing page is full-bleed. Signed-out visitors and users still completing KYC get a
 * minimal top bar (no menu: everything else is locked until they're verified). Verified users get the sidebar.
 */
export function Shell({ sidebar, user, children }: { sidebar: ReactNode; user: ShellUser | null; children: ReactNode }) {
  const path = usePathname();
  if (path === "/") return <>{children}</>;
  if (!user || !user.verified) {
    return (
      <div className="mx-auto max-w-5xl px-5 sm:px-8">
        <header className="flex items-center justify-between py-5">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-white"><ShieldMark className="h-[18px] w-[18px]" /></span>
            <span className="text-[15px] font-bold tracking-tight text-slate-950">NIVARA</span>
          </Link>
          <div className="flex items-center gap-4">
            {user && <span className="hidden text-sm text-slate-500 sm:inline">{user.email}</span>}
            {user && <SignOutButton />}
            <ThemeToggle />
          </div>
        </header>
        <main className="animate-page-in pb-12">{children}</main>
      </div>
    );
  }
  return (
    <div className="mx-auto flex max-w-[1500px]">
      {sidebar}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3 border-b border-ink-700 bg-ink-900/80 px-4 py-2 backdrop-blur lg:hidden">
          <div className="min-w-0 flex-1"><Nav /></div>
          <ThemeToggle />
        </div>
        <main className="animate-page-in px-5 py-8 sm:px-8">{children}</main>
      </div>
    </div>
  );
}
