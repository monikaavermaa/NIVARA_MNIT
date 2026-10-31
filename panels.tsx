"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { api, ErrorText, SuccessText } from "./client";

// ── from findings.tsx ─────────────────────────────────────
export function ReviewFinding({ id, current }: { id: string; current: string }) {
  const router = useRouter();
  const [status, setStatus] = useState(current);
  const [note, setNote] = useState("");
  const [actor, setActor] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [okMsg, setOk] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); start(async () => { setErr(null); setOk(null); try { await api(`/api/findings/${id}`, { method: "PATCH", body: { status, note: note || undefined, actor } }); setOk(`Reviewer status set to ${status}.`); router.refresh(); } catch (er) { setErr((er as Error).message); } }); }}>
      <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Reviewer status">
        {["OPEN", "ACKNOWLEDGED", "CONFIRMED_ISSUE", "FALSE_POSITIVE", "RESOLVED"].map((s) => <option key={s}>{s}</option>)}
      </select>
      <input className="input" required minLength={2} placeholder="Reviewer name" value={actor} onChange={(e) => setActor(e.target.value)} />
      <input className="input" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <button className="btn-secondary w-full" disabled={busy}>{busy ? "Saving…" : "Record review"}</button>
      <p className="text-xs text-slate-500">Human review only labels the finding; it never changes the underlying data or moves funds.</p>
      <ErrorText error={err} /><SuccessText text={okMsg} />
    </form>
  );
}

// ── from evidence.tsx ─────────────────────────────────────
export function EvidenceActions({ id, hasFile, status, openChallengeId }: { id: string; hasFile: boolean; status: string; openChallengeId?: string | null }) {
  const router = useRouter();
  const [mode, setMode] = useState<null | "challenge" | "review" | "resolve">(null);
  const [verify, setVerify] = useState<{ matches: boolean; recomputed: string | null; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [okMsg, setOk] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [f, setF] = useState({ who: "", reason: "", toStatus: "SOURCE_CHECKED", attestingParty: "", passphrase: "", outcome: "DISMISSED" });
  const run = (fn: () => Promise<unknown>, msg: string) => start(async () => { setErr(null); setOk(null); try { await fn(); setOk(msg); setMode(null); router.refresh(); } catch (e) { setErr((e as Error).message); } });

  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-1.5">
        <button className="btn-ghost px-2 py-1 text-xs" disabled={!hasFile || busy} title={hasFile ? "Re-hash the stored file" : "NOT PROVIDED — no file"} onClick={() => start(async () => { setErr(null); try { setVerify(await api(`/api/evidence/${id}/verify`)); } catch (e) { setErr((e as Error).message); } })}>Verify hash</button>
        {hasFile && <a className="btn-ghost px-2 py-1 text-xs" href={`/api/evidence/${id}/file`}>Download</a>}
        {status !== "DISPUTED" && status !== "REJECTED" && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setMode(mode === "challenge" ? null : "challenge")}>Challenge</button>}
        {status !== "DISPUTED" && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setMode(mode === "review" ? null : "review")}>Review…</button>}
        {status === "DISPUTED" && openChallengeId && <button className="btn-ghost px-2 py-1 text-xs" onClick={() => setMode(mode === "resolve" ? null : "resolve")}>Resolve challenge…</button>}
      </div>
      {verify && <p className={verify.matches ? "text-emerald-800" : "text-rose-800"}>{verify.matches ? "✓ Stored file re-hashes to the recorded SHA-256." : "✗ Hash mismatch or file missing."} <span className="text-slate-500">{verify.note}</span></p>}

      {mode === "challenge" && (
        <form className="space-y-2 rounded-lg border border-ink-700 p-3" onSubmit={(e) => { e.preventDefault(); run(() => api(`/api/evidence/${id}/challenge`, { body: { raisedBy: f.who, reason: f.reason } }), "Challenge opened; evidence is now DISPUTED."); }}>
          <input className="input" required minLength={2} placeholder="Your name / role" value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} />
          <textarea className="input" required minLength={10} rows={2} placeholder="Why is this evidence questionable? (min 10 chars)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <button className="btn-danger py-1.5 text-xs" disabled={busy}>Open challenge</button>
        </form>
      )}

      {mode === "review" && (
        <form className="space-y-2 rounded-lg border border-ink-700 p-3" onSubmit={(e) => { e.preventDefault(); run(() => api(`/api/evidence/${id}/review`, { body: { toStatus: f.toStatus, reason: f.reason, actor: f.who, attestingParty: f.attestingParty || undefined, passphrase: f.passphrase || undefined } }), `Status changed to ${f.toStatus}.`); }}>
          <select className="input" value={f.toStatus} onChange={(e) => setF({ ...f, toStatus: e.target.value })}>
            <option value="SOURCE_CHECKED">SOURCE_CHECKED (admin) — checked against the stated source</option>
            <option value="INDEPENDENTLY_ATTESTED">INDEPENDENTLY_ATTESTED (admin) — named independent party attests</option>
            <option value="REJECTED">REJECTED (admin)</option>
            <option value="HASH_CHECKED" disabled={!hasFile}>HASH_CHECKED — file integrity recorded</option>
            <option value="ISSUER_SUBMITTED">ISSUER_SUBMITTED — revert</option>
          </select>
          {f.toStatus === "INDEPENDENTLY_ATTESTED" && <input className="input" required placeholder="Attesting party (e.g. custodian name)" value={f.attestingParty} onChange={(e) => setF({ ...f, attestingParty: e.target.value })} />}
          <input className="input" required minLength={2} placeholder="Reviewer name" value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} />
          <input className="input" required minLength={5} placeholder="Reason (recorded in history)" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          {["SOURCE_CHECKED", "INDEPENDENTLY_ATTESTED", "REJECTED"].includes(f.toStatus) && <input className="input" type="password" required placeholder="Admin passphrase" value={f.passphrase} onChange={(e) => setF({ ...f, passphrase: e.target.value })} />}
          <button className="btn-primary py-1.5 text-xs" disabled={busy}>Record review</button>
          <p className="text-slate-500">Uploading or hashing a file never upgrades evidence to independently verified on its own.</p>
        </form>
      )}

      {mode === "resolve" && openChallengeId && (
        <form className="space-y-2 rounded-lg border border-ink-700 p-3" onSubmit={(e) => { e.preventDefault(); run(() => api(`/api/challenges/${openChallengeId}/resolve`, { body: { outcome: f.outcome, resolution: f.reason, actor: f.who, passphrase: f.passphrase } }), "Challenge resolved."); }}>
          <select className="input" value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>
            <option value="DISMISSED">DISMISSED — restore previous status</option>
            <option value="UPHELD">UPHELD — evidence becomes REJECTED</option>
          </select>
          <input className="input" required minLength={2} placeholder="Admin name" value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} />
          <input className="input" required minLength={5} placeholder="Resolution note" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
          <input className="input" type="password" required placeholder="Admin passphrase" value={f.passphrase} onChange={(e) => setF({ ...f, passphrase: e.target.value })} />
          <button className="btn-primary py-1.5 text-xs" disabled={busy}>Resolve</button>
        </form>
      )}
      <ErrorText error={err} />
      <SuccessText text={okMsg} />
    </div>
  );
}

const KINDS = ["TITLE_DEED", "ENCUMBRANCE_CERT", "VALUATION_REPORT", "OFFERING_DOC", "LEASE_DEED", "CUSTODY_STATEMENT", "ASSAY_CERT", "INSURANCE_CERT", "REDEMPTION_TERMS", "OFFER_DOC", "TRUSTEE_CERT", "RATING_LETTER", "PAYMENT_HISTORY", "BACKING_STATEMENT", "OTHER"];
const SOURCES = ["ISSUER", "CUSTODIAN", "TRUSTEE", "VALUER", "AUDITOR", "RATING_AGENCY", "REGISTRY_EXTRACT", "OTHER"];

export function EvidenceUpload({ assets, defaultAssetId }: { assets: { id: string; name: string }[]; defaultAssetId?: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<{ id: string; sha256: string | null; status: string; sameHashElsewhere: { id: string; title: string }[] } | null>(null);
  return (
    <form
      className="grid gap-3 md:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const file = fd.get("file") as File | null;
        let facts: Record<string, unknown> = {};
        try { facts = fd.get("facts") ? JSON.parse(String(fd.get("facts"))) : {}; } catch { setErr("Stated facts must be valid JSON, e.g. {\"reserve_grams\": 1000}"); return; }
        const meta = { assetId: fd.get("assetId"), kind: fd.get("kind"), title: fd.get("title"), sourceType: fd.get("sourceType"), submitter: fd.get("submitter"), docNumber: fd.get("docNumber") || undefined, issuedAt: fd.get("issuedAt") || undefined, observedAt: fd.get("observedAt") || undefined, validUntil: fd.get("validUntil") || undefined, scope: fd.get("scope") || undefined, notes: fd.get("notes") || undefined, facts };
        const body = new FormData();
        body.set("meta", JSON.stringify(meta));
        if (file && file.size > 0) body.set("file", file);
        const formEl = e.currentTarget;
        start(async () => {
          setErr(null); setRes(null);
          try { const r = await api<typeof res>("/api/evidence", { form: body, method: "POST" }); setRes(r); formEl.reset(); router.refresh(); } catch (er) { setErr((er as Error).message); }
        });
      }}
    >
      <div className="md:col-span-2"><label className="label" htmlFor="ev-asset">Asset</label><select id="ev-asset" name="assetId" className="input" defaultValue={defaultAssetId} required>{assets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      <div><label className="label" htmlFor="ev-kind">Kind</label><select id="ev-kind" name="kind" className="input" required>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></div>
      <div className="md:col-span-2"><label className="label" htmlFor="ev-title">Title</label><input id="ev-title" name="title" className="input" required minLength={3} placeholder="e.g. Custodian statement Nov 2026" /></div>
      <div><label className="label" htmlFor="ev-src">Source type</label><select id="ev-src" name="sourceType" className="input">{SOURCES.map((k) => <option key={k}>{k}</option>)}</select></div>
      <div><label className="label" htmlFor="ev-sub">Submitter</label><input id="ev-sub" name="submitter" className="input" required minLength={2} placeholder="Who submitted it" /></div>
      <div><label className="label" htmlFor="ev-doc">Certificate / doc no.</label><input id="ev-doc" name="docNumber" className="input" /></div>
      <div><label className="label" htmlFor="ev-scope">Scope</label><input id="ev-scope" name="scope" className="input" placeholder="e.g. KANAK-POOL-A" /></div>
      <div><label className="label" htmlFor="ev-iss">Issued at</label><input id="ev-iss" type="date" name="issuedAt" className="input" /></div>
      <div><label className="label" htmlFor="ev-obs">Observed at</label><input id="ev-obs" type="date" name="observedAt" className="input" /></div>
      <div><label className="label" htmlFor="ev-val">Valid until</label><input id="ev-val" type="date" name="validUntil" className="input" /></div>
      <div className="md:col-span-2"><label className="label" htmlFor="ev-facts">Stated facts (JSON, optional)</label><input id="ev-facts" name="facts" className="input mono" placeholder='{"lot_ref":"GL-2026-0001","reserve_grams":10000,"snapshot_date":"2026-11-01"}' /></div>
      <div><label className="label" htmlFor="ev-file">File (PDF/PNG/JPEG/TXT/JSON/CSV ≤ 5 MB)</label><input id="ev-file" type="file" name="file" accept=".pdf,.png,.jpg,.jpeg,.txt,.json,.csv" className="input py-1.5 text-xs" /></div>
      <div className="md:col-span-3"><label className="label" htmlFor="ev-notes">Notes</label><input id="ev-notes" name="notes" className="input" /></div>
      <div className="md:col-span-3 flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={busy}>{busy ? "Hashing & saving…" : "Submit evidence"}</button>
        <span className="text-xs text-slate-500">Server computes SHA-256. Status starts at HASH_CHECKED (with file) or ISSUER_SUBMITTED — never &ldquo;verified&rdquo;. Use synthetic files only.</span>
      </div>
      <div className="md:col-span-3">
        <ErrorText error={err} />
        {res && <SuccessText text={`Saved with status ${res.status}${res.sha256 ? `, SHA-256 ${res.sha256}` : ""}.${res.sameHashElsewhere.length ? ` ⚠ Same file already used by: ${res.sameHashElsewhere.map((x) => x.title).join(", ")} — run a scan.` : ""}`} />}
      </div>
    </form>
  );
}
