import "./globals.css";
import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import Link from "next/link";
import { Nav, Shell, SignOutButton, THEME_BOOT, ThemeToggle } from "@/components/chrome";
import { ShieldMark } from "@/components/landing";
import { currentUser } from "@/lib/auth";

const sans = Plus_Jakarta_Sans({ subsets: ["latin"], variable: "--font-sans", display: "swap" });

export const metadata: Metadata = {
  title: "Nivara — Trust & Risk Intelligence for Tokenised RWAs (DEMO)",
  description: "Hackathon prototype: challenges the evidence behind tokenised real estate, digital gold and bonds. Synthetic data, testnet only.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const sidebar = (
    <aside className="sticky top-3 m-3 hidden h-[calc(100vh-1.5rem)] w-64 shrink-0 flex-col rounded-3xl border border-ink-700/70 bg-ink-900/90 px-3 py-5 shadow-soft backdrop-blur lg:flex">
      <div className="mb-7 flex items-center justify-between gap-2 px-2">
      <Link href="/" className="group flex items-center gap-3">
        <span aria-hidden className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-white shadow-[0_8px_18px_-6px_rgb(var(--c-brand-500)/0.7)] transition group-hover:rotate-6">
          <ShieldMark className="h-5 w-5" />
        </span>
        <span>
          <span className="block text-[15px] font-bold tracking-tight text-slate-950">NIVARA</span>
          <span className="block text-[11px] text-slate-500">RWA trust layer</span>
        </span>
      </Link>
      <ThemeToggle />
      </div>
      <Nav />
      {user && (
        <div className="mt-auto flex items-center gap-3 rounded-2xl bg-ink-850 p-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-400 to-brand-600 text-sm font-bold text-white">{user.name.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-slate-900">{user.name}</span>
            <span className="block truncate text-[11px] text-slate-500">{user.email}</span>
          </span>
          <SignOutButton />
        </div>
      )}
      <p className="mt-3 px-2 text-[10px] leading-relaxed text-slate-400">Demo data · testnet only · not investment advice</p>
    </aside>
  );
  return (
    // suppressHydrationWarning: boot scripts add classes to <html> (theme, landing "js") before hydration.
    <html lang="en" className={sans.variable} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="min-h-screen font-sans antialiased">
        <Shell sidebar={sidebar} user={user && { name: user.name, email: user.email, verified: user.kycStatus === "VERIFIED" }}>{children}</Shell>
      </body>
    </html>
  );
}
