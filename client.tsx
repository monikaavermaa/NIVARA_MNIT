"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";

export interface ApiErr { code: string; message: string; details?: unknown }

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData; admin?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.admin) headers["x-admin-passphrase"] = opts.admin;
  const r = await fetch(path, { method: opts.method ?? (opts.body || opts.form ? "POST" : "GET"), headers, body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined) });
  const j = await r.json().catch(() => ({ ok: false, error: { code: "BAD_RESPONSE", message: `HTTP ${r.status}` } }));
  if (!j.ok) {
    const e = new Error(j.error?.message ?? "Request failed") as Error & { api?: ApiErr };
    e.api = j.error;
    throw e;
  }
  return j.data as T;
}

export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return <p role="alert" className="mt-2 rounded-md border border-rose-600/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-900">{error}</p>;
}

export function SuccessText({ text }: { text: string | null }) {
  if (!text) return null;
  return <p role="status" className="mt-2 rounded-md border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-900">{text}</p>;
}

/** Replace {key} placeholders with values from the API response (server components cannot pass functions). */
function fill(t: string, d: unknown): string {
  const o = (d ?? {}) as Record<string, unknown>;
  return t.replace(/\{(\w+)\}/g, (_, k) => (o[k] === null || o[k] === undefined ? "—" : String(o[k])));
}

/** A button that POSTs to an API route, shows loading/error/success and refreshes server data. */
export function ActionButton({ path, body, label, busyLabel, className = "btn-secondary", successText, confirmText, onDone, disabled, disabledReason }: {
  path: string; body?: unknown; label: ReactNode; busyLabel?: string; className?: string; successText?: string; confirmText?: string; onDone?: (d: unknown) => void; disabled?: boolean; disabledReason?: string;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [okText, setOk] = useState<string | null>(null);
  return (
    <div className="inline-flex flex-col">
      <button
        className={className}
        disabled={busy || disabled}
        title={disabled ? disabledReason : undefined}
        onClick={() => {
          if (confirmText && !window.confirm(confirmText)) return;
          setErr(null); setOk(null);
          start(async () => {
            try {
              const d = await api(path, { method: "POST", body: body ?? {} });
              setOk(successText ? fill(successText, d) : null);
              onDone?.(d);
              router.refresh();
            } catch (e) {
              setErr((e as Error).message);
            }
          });
        }}
      >
        {busy ? busyLabel ?? "Working…" : label}
      </button>
      {disabled && disabledReason && <span className="mt-1 text-xs text-slate-500">{disabledReason}</span>}
      <ErrorText error={err} />
      <SuccessText text={okText} />
    </div>
  );
}

export function ExplainBox({ path, title = "Plain-language explanation" }: { path: string; title?: string }) {
  const [lang, setLang] = useState<"en" | "hinglish">("en");
  const [res, setRes] = useState<{ text: string; generated: string; provider: string; model: string | null; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <div className="rounded-lg border border-brand-600/20 bg-brand-500/5 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-brand-900">{title}</div>
        <div className="flex items-center gap-2">
          <select aria-label="Language" className="input w-auto py-1" value={lang} onChange={(e) => setLang(e.target.value as "en" | "hinglish")}>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
          </select>
          <button className="btn-primary py-1.5" disabled={busy} onClick={() => start(async () => { setErr(null); try { setRes(await api(path, { body: { lang } })); } catch (e) { setErr((e as Error).message); } })}>
            {busy ? "Explaining…" : res ? "Explain again" : "Explain"}
          </button>
        </div>
      </div>
      <ErrorText error={err} />
      {res && (
        <div className="mt-3">
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">{res.text}</div>
          <p className="mt-2 text-xs text-slate-500">
            {res.generated === "LLM" ? `AI-generated (${res.provider}${res.model ? ` · ${res.model}` : ""}).` : "Deterministic template."} {res.note}
          </p>
        </div>
      )}
      {!res && !err && <p className="mt-2 text-xs text-slate-500">Rewords the stored facts only. Numbers come from Nivara&apos;s rules, never from AI.</p>}
    </div>
  );
}

/** Admin-only demo reset. A reset replaces the database, so every session ends and the user signs in again. */
export function ResetDemoButton() {
  const [pass, setPass] = useState("");
  const [sure, setSure] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); start(async () => {
      setErr(null);
      try { await api("/api/demo/reset", { body: { passphrase: pass } }); window.location.href = "/signin"; } catch (er) { setErr((er as Error).message); }
    }); }}>
      <div className="flex flex-wrap gap-2">
        <input type="password" className="input w-56" placeholder="Admin passphrase" value={pass} onChange={(e) => setPass(e.target.value)} aria-label="Admin passphrase" required />
        <button className="btn-danger" disabled={busy || !pass || !sure}>{busy ? "Resetting…" : "Reset demo data"}</button>
      </div>
      <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />Archive the current database, remove accounts created since the seed, and sign everyone out</label>
      <ErrorText error={err} />
    </form>
  );
}

// ── Dialog ──────────────────────────────────────────────────
/** Centered modal. Portalled to <body> because the page's entry animation leaves a transform on <main>, which would trap position: fixed. */
export function Dialog({ title, subtitle, icon, onClose, children }: { title: string; subtitle?: string; icon?: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="dialog-title" className="card max-h-[90vh] w-full max-w-lg overflow-y-auto shadow-lift" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {icon}
            <div>
              <h2 id="dialog-title" className="text-lg font-bold tracking-tight text-slate-950">{title}</h2>
              {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
            </div>
          </div>
          <button type="button" className="btn-ghost -mr-2 px-2" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
