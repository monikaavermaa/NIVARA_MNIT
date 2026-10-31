"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition, useEffect, useRef, type ReactNode } from "react";
import { api, ErrorText } from "./client";

// ── AuthForm ────────────────────────────────────────────────
const DEMO = [["asha@demo.in", "Asha · verified, conservative"], ["ravi@demo.in", "Ravi · verified, growth"], ["meera@demo.in", "Meera · needs KYC"]];

export function AuthForm({ mode }: { mode: "signin" | "signup" }) {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [verify, setVerify] = useState<{ email: string; delivery: string } | null>(null);
  const submit = (body: Record<string, string>, path = `/api/auth/${mode}`) => start(async () => {
    setErr(null);
    try {
      const r = await api<{ next: string; email?: string; delivery?: string }>(path, { body });
      if (r.next === "verify-email") { setVerify({ email: r.email!, delivery: r.delivery! }); return; }
      // Unverified users always go to KYC first; verified users return to where they were headed.
      router.push(r.next === "/kyc" ? "/kyc" : next && next.startsWith("/") && !next.startsWith("//") ? next : r.next);
      router.refresh();
    } catch (e) { setErr((e as Error).message); }
  });

  if (verify) return <VerifyEmail {...verify} busy={busy} err={err} onVerify={(code) => submit({ code }, "/api/auth/verify-email")} onResend={() => submit({}, "/api/auth/resend-code")} onBack={() => { setVerify(null); setErr(null); }} />;

  return (
    <div className="mx-auto mt-6 max-w-md">
      <div className="card">
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">{mode === "signup" ? "Create your account" : "Welcome back"}</h1>
        <p className="mt-1 text-sm text-slate-500">{mode === "signup" ? "We'll email you a code to confirm the address, then verify your identity — about 2 minutes." : "Sign in to your Nivara account."}</p>
        <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); submit(mode === "signup" ? f : { email: f.email, password: f.password }); }}>
          {mode === "signup" && <div><label className="label" htmlFor="name">Full name</label><input id="name" className="input" autoComplete="name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>}
          <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" className="input" autoComplete="email" required pattern="[^@\s]+@[^@\s]+\.[A-Za-z]{2,}" title="Enter a valid email, like name@gmail.com" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input id="password" type="password" className="input" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 8 : 1} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            {mode === "signup" && <p className="mt-1 text-xs text-slate-400">At least 8 characters, with a letter and a number.</p>}
          </div>
          <ErrorText error={err} />
          <button className="btn-primary w-full py-2.5" disabled={busy}>{busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}</button>
        </form>
        <p className="mt-5 text-center text-sm text-slate-500">
          {mode === "signup" ? <>Already have an account? <Link className="link" href="/signin">Sign in</Link></> : <>New here? <Link className="link" href="/signup">Create an account</Link></>}
        </p>
      </div>
      {mode === "signin" && (
        <div className="card-tight mt-4">
          <p className="text-xs font-semibold text-slate-700">Demo accounts · password <span className="mono">Demo@1234</span></p>
          <div className="mt-2 flex flex-wrap gap-2">
            {DEMO.map(([email, label]) => <button key={email} type="button" disabled={busy} className="chip hover:border-brand-400" onClick={() => submit({ email, password: "Demo@1234" })}>{label}</button>)}
          </div>
        </div>
      )}
    </div>
  );
}

/** Step 2 of sign-up: prove the inbox is yours with the 6-digit code. */
function VerifyEmail({ email, delivery, busy, err, onVerify, onResend, onBack }: { email: string; delivery: string; busy: boolean; err: string | null; onVerify: (code: string) => void; onResend: () => void; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [cooldown, setCooldown] = useState(30);
  useEffect(() => { if (cooldown <= 0) return; const t = setTimeout(() => setCooldown(cooldown - 1), 1000); return () => clearTimeout(t); }, [cooldown]);
  return (
    <div className="mx-auto mt-6 max-w-md">
      <div className="card">
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">Check your email</h1>
        <p className="mt-1 text-sm text-slate-500">We sent a 6-digit code to <span className="font-semibold text-slate-800">{email}</span>. It expires in 10 minutes.</p>
        {delivery === "server-log" && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Demo server: no email provider is configured, so the code was printed in the server terminal instead of being emailed.</p>}
        <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); onVerify(code); }}>
          <div>
            <label className="label" htmlFor="code">Verification code</label>
            <input id="code" className="input mono text-center text-2xl tracking-[0.5em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required pattern="\d{6}" title="The 6-digit code from the email" autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          </div>
          <ErrorText error={err} />
          <button className="btn-primary w-full py-2.5" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Verify email"}</button>
        </form>
        <div className="mt-5 flex items-center justify-between text-sm">
          <button type="button" className="link" onClick={onBack}>Use a different email</button>
          <button type="button" className="link disabled:opacity-50" disabled={busy || cooldown > 0} onClick={() => { setCode(""); setCooldown(30); onResend(); }}>{cooldown > 0 ? `Resend code in ${cooldown}s` : "Resend code"}</button>
        </div>
      </div>
    </div>
  );
}

// ── KycFlow ─────────────────────────────────────────────────
interface WalletOpt { id: string; label: string; kycStatus: string }
interface FaceResult { decision: "PASS" | "REVIEW" | "FAIL"; reasons: string[]; similarity: number; age: { bucket: string; expected: number }; status: string }

const STEPS = ["Authorize", "Aadhaar", "Face check", "A few questions"];
interface QuestionSet { age: number; band: string; questions: { id: string; text: string; options: { label: string; value: number }[] }[]; model: { trainedAt: string; note: string } }

/** Draws an image or the current video frame onto a canvas (longest side ≤ 960px) and returns a JPEG. */
async function toJpeg(src: HTMLVideoElement | File): Promise<Blob> {
  let source: CanvasImageSource, w: number, h: number;
  if (src instanceof File) {
    const bmp = await createImageBitmap(src);
    [source, w, h] = [bmp, bmp.width, bmp.height];
  } else {
    [source, w, h] = [src, src.videoWidth, src.videoHeight];
  }
  const s = Math.min(1, 960 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not encode image"))), "image/jpeg", 0.9));
}

function Card({ n, title, subtitle, children }: { n: number; title: string; subtitle: string; children: ReactNode }) {
  return (
    <section className="card">
      <p className="text-xs font-semibold uppercase tracking-wider text-brand-600">Step {n} of 4</p>
      <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-950">{title}</h2>
      <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-ink-700 p-3.5 text-sm text-slate-700 has-[:checked]:border-brand-400 has-[:checked]:bg-brand-500/5">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--c-brand-500))]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function KycFlow({ wallet }: { wallet: WalletOpt }) {
  const walletId = wallet.id;
  const [step, setStep] = useState(0);
  const [sessionId, setSessionId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const run = (fn: () => Promise<void>) => start(async () => { setErr(null); try { await fn(); } catch (e) { setErr((e as Error).message); } });

  // step 1
  const [consent, setConsent] = useState({ aadhaar: false, face: false, demo: false });
  // step 2
  const [aadhaar, setAadhaar] = useState({ number: "", name: "", dob: "" });
  const [otpInfo, setOtpInfo] = useState<{ demoOtp: string; aadhaarMasked: string } | null>(null);
  const [otp, setOtp] = useState("");
  const [masked, setMasked] = useState("");
  // step 3
  const [card, setCard] = useState<{ blob: Blob; url: string } | null>(null);
  const [selfie, setSelfie] = useState<{ blob: Blob; url: string } | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [camErr, setCamErr] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [face, setFace] = useState<FaceResult | null>(null);
  const [review, setReview] = useState({ reviewer: "", passphrase: "", note: "" });
  // step 4
  const [profile, setProfile] = useState({ pan: "", tier: "BASIC" });
  const [qs, setQs] = useState<QuestionSet | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  useEffect(() => {
    if (step === 3 && !qs) run(async () => setQs(await api<QuestionSet>(`/api/kyc/questions?sessionId=${sessionId}`)));
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const [done, setDone] = useState<{ riskScore: number; tier: string } | null>(null);

  const stopCam = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setCamOn(false); };
  useEffect(() => () => stopCam(), []);
  const startCam = async () => {
    setCamErr(null);
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false });
      setCamOn(true);
      requestAnimationFrame(() => { if (video.current) { video.current.srcObject = stream.current; void video.current.play(); } });
    } catch { setCamErr("Camera unavailable or permission denied. Allow camera access, or upload a selfie below."); }
  };
  const capture = () => run(async () => {
    const b = await toJpeg(video.current!);
    setSelfie({ blob: b, url: URL.createObjectURL(b) });
    stopCam();
  });

  if (wallet.kycStatus === "VERIFIED" && !done) {
    return (
      <div className="card text-center">
        <p className="text-lg font-semibold text-slate-950">{wallet.label} is already verified ✓</p>
        <p className="mt-1 text-sm text-slate-500">You can invest straight away.</p>
        <div className="mt-4 flex justify-center gap-2"><Link className="btn-primary" href="/market">Go to Invest</Link></div>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
      <ol className="flex gap-2 lg:flex-col" aria-label="Progress">
        {STEPS.map((s, i) => (
          <li key={s} className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium ${i === step && !done ? "bg-brand-500/10 text-brand-700" : i < step || done ? "text-emerald-600" : "text-slate-400"}`}>
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${i < step || done ? "bg-emerald-500 text-white" : i === step ? "bg-brand-500 text-white" : "bg-ink-800 text-slate-500"}`}>{i < step || done ? "✓" : i + 1}</span>
            <span className="max-lg:hidden">{s}</span>
          </li>
        ))}
      </ol>

      <div className="space-y-4">
        {done ? (
          <section className="card text-center">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-500/15 text-2xl text-emerald-600">✓</div>
            <h2 className="mt-3 text-xl font-bold text-slate-950">You&apos;re verified</h2>
            <p className="mt-1 text-sm text-slate-500">Aadhaar {masked} · face matched · {done.tier} limit · risk profile {done.riskScore}/5</p>
            <a className="btn-primary mt-5" href="/dashboard">Go to my dashboard</a>
          </section>
        ) : step === 0 ? (
          <Card n={1} title="Authorize identity verification" subtitle="Nivara needs your permission before checking your identity.">
            <div className="space-y-2">
              <Check checked={consent.aadhaar} onChange={(v) => setConsent({ ...consent, aadhaar: v })}>I authorize Nivara to verify my identity using my <strong>Aadhaar</strong> (eKYC with a one-time password).</Check>
              <Check checked={consent.face} onChange={(v) => setConsent({ ...consent, face: v })}>I agree to a <strong>live selfie</strong> being compared with my Aadhaar photo and checked for age (18+). Images are processed and discarded — only the scores are kept.</Check>
              <Check checked={consent.demo} onChange={(v) => setConsent({ ...consent, demo: v })}>This is a demo: I&apos;ll use made-up Aadhaar and PAN details.</Check>
            </div>
            <ErrorText error={err} />
            <button className="btn-primary mt-5" disabled={busy || !consent.aadhaar || !consent.face || !consent.demo} onClick={() => run(async () => {
              const r = await api<{ sessionId: string }>("/api/kyc/start", { body: { walletId, consentAadhaar: true, consentFace: true, declareSynthetic: true } });
              setSessionId(r.sessionId); setStep(1);
            })}>{busy ? "Starting…" : "I authorize — continue"}</button>
          </Card>
        ) : step === 1 ? (
          <Card n={2} title="Link your Aadhaar" subtitle="Enter the details exactly as on your card. We'll confirm with a one-time password.">
            {!otpInfo ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="aad">Aadhaar number</label>
                  <div className="flex gap-2">
                    <input id="aad" className="input mono" inputMode="numeric" maxLength={14} placeholder="XXXX XXXX XXXX" value={aadhaar.number} onChange={(e) => setAadhaar({ ...aadhaar, number: e.target.value })} />
                    <button type="button" className="btn-secondary shrink-0" onClick={() => run(async () => { const r = await api<{ aadhaarNumber: string }>("/api/kyc/demo-aadhaar"); setAadhaar({ ...aadhaar, number: r.aadhaarNumber.replace(/(\d{4})(?=\d)/g, "$1 ") }); })}>Use demo number</button>
                  </div>
                </div>
                <div><label className="label" htmlFor="nm">Name as on Aadhaar</label><input id="nm" className="input" value={aadhaar.name} onChange={(e) => setAadhaar({ ...aadhaar, name: e.target.value })} /></div>
                <div><label className="label" htmlFor="dob">Date of birth</label><input id="dob" type="date" className="input" value={aadhaar.dob} onChange={(e) => setAadhaar({ ...aadhaar, dob: e.target.value })} /></div>
                <div className="sm:col-span-2">
                  <ErrorText error={err} />
                  <button className="btn-primary mt-2" disabled={busy || !aadhaar.number || !aadhaar.name || !aadhaar.dob} onClick={() => run(async () => {
                    setOtpInfo(await api("/api/kyc/aadhaar", { body: { sessionId, aadhaarNumber: aadhaar.number, fullName: aadhaar.name, dob: aadhaar.dob } }));
                  })}>{busy ? "Sending…" : "Send OTP"}</button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-slate-600">OTP sent to the mobile linked with Aadhaar <strong className="mono">{otpInfo.aadhaarMasked}</strong>.</p>
                <p className="rounded-2xl border border-amber-300/60 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-900">Demo: no SMS is sent. Your OTP is <strong className="mono tracking-widest">{otpInfo.demoOtp}</strong></p>
                <div className="flex gap-2">
                  <input className="input mono w-40 tracking-[0.4em]" inputMode="numeric" maxLength={6} placeholder="••••••" value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} aria-label="OTP" />
                  <button className="btn-primary" disabled={busy || otp.length !== 6} onClick={() => run(async () => {
                    const r = await api<{ aadhaarMasked: string }>("/api/kyc/otp", { body: { sessionId, otp } });
                    setMasked(r.aadhaarMasked); setStep(2);
                  })}>{busy ? "Verifying…" : "Verify"}</button>
                </div>
                <ErrorText error={err} />
              </div>
            )}
          </Card>
        ) : step === 2 ? (
          <Card n={3} title="Face check" subtitle="Your live selfie must match your Aadhaar photo, and you must look 18 or older. This stops anyone using someone else's card.">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-2xl border border-ink-700 p-4">
                <p className="text-sm font-semibold text-slate-900">1. Photo of your Aadhaar card</p>
                <p className="text-xs text-slate-500">Front side, photo clearly visible.</p>
                <div className="mt-3 grid aspect-[4/3] place-items-center overflow-hidden rounded-xl bg-ink-850">
                  {card ? <img src={card.url} alt="Aadhaar card" className="h-full w-full object-contain" /> : <span className="text-xs text-slate-400">No image yet</span>}
                </div>
                <label className="btn-secondary mt-3 w-full cursor-pointer">
                  {card ? "Choose another" : "Upload card photo"}
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) run(async () => { const b = await toJpeg(f); setCard({ blob: b, url: URL.createObjectURL(b) }); setFace(null); }); }} />
                </label>
              </div>
              <div className="rounded-2xl border border-ink-700 p-4">
                <p className="text-sm font-semibold text-slate-900">2. Live selfie</p>
                <p className="text-xs text-slate-500">Face the camera in good light, alone in frame.</p>
                <div className="mt-3 grid aspect-[4/3] place-items-center overflow-hidden rounded-xl bg-ink-850">
                  {camOn ? <video ref={video} playsInline muted className="h-full w-full -scale-x-100 object-cover" /> : selfie ? <img src={selfie.url} alt="Selfie" className="h-full w-full object-cover" /> : <span className="text-xs text-slate-400">Camera off</span>}
                </div>
                {camOn
                  ? <button className="btn-primary mt-3 w-full" onClick={capture} disabled={busy}>Capture</button>
                  : <button className="btn-secondary mt-3 w-full" onClick={startCam}>{selfie ? "Retake" : "Open camera"}</button>}
                {camErr && (
                  <div className="mt-2 text-xs text-amber-700">{camErr}
                    <label className="mt-1 block cursor-pointer font-semibold text-brand-600 hover:underline">Upload a selfie instead (demo)
                      <input type="file" accept="image/*" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) run(async () => { const b = await toJpeg(f); setSelfie({ blob: b, url: URL.createObjectURL(b) }); setFace(null); }); }} />
                    </label>
                  </div>
                )}
              </div>
            </div>

            {face && (
              <div className={`mt-4 rounded-2xl border p-4 text-sm ${face.decision === "PASS" ? "border-emerald-300/60 bg-emerald-500/10 text-emerald-900" : face.decision === "REVIEW" ? "border-amber-300/60 bg-amber-500/10 text-amber-900" : "border-rose-300/60 bg-rose-500/10 text-rose-900"}`}>
                <p className="font-semibold">{face.decision === "PASS" ? "✓ Face check passed" : face.decision === "REVIEW" ? "Needs a quick manual review" : "✕ Face check failed"}</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div><span className="text-xs opacity-75">Match with Aadhaar photo</span><div className="font-semibold">{Math.max(0, Math.round(face.similarity * 100))}% {face.similarity >= 0.363 ? "· same person" : "· different person"}</div></div>
                  <div><span className="text-xs opacity-75">Estimated age</span><div className="font-semibold">{face.age.bucket} years (~{Math.round(face.age.expected)})</div></div>
                </div>
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs">{face.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
              </div>
            )}
            <ErrorText error={err} />
            <div className="mt-4 flex flex-wrap gap-2">
              {face?.decision === "PASS"
                ? <button className="btn-primary" onClick={() => setStep(3)}>Continue</button>
                : face?.decision !== "REVIEW" && <button className="btn-primary" disabled={busy || !card || !selfie} onClick={() => run(async () => {
                  const fd = new FormData();
                  fd.append("sessionId", sessionId); fd.append("selfie", selfie!.blob, "selfie.jpg"); fd.append("card", card!.blob, "card.jpg");
                  setFace(await api<FaceResult>("/api/kyc/face", { form: fd }));
                })}>{busy ? "Checking your face…" : face ? "Try again" : "Run face check"}</button>}
            </div>

            {face?.decision === "REVIEW" && (
              <details className="mt-4 rounded-2xl border border-ink-700 p-4 text-sm">
                <summary className="cursor-pointer font-semibold text-slate-700">Reviewer: approve or reject (admin)</summary>
                <p className="mt-2 text-xs text-slate-500">Compare the selfie with the Aadhaar date of birth before deciding. Demo passphrase: <span className="mono">nivara-admin</span>.</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-3">
                  <input className="input" placeholder="Reviewer name" value={review.reviewer} onChange={(e) => setReview({ ...review, reviewer: e.target.value })} />
                  <input className="input" type="password" placeholder="Admin passphrase" value={review.passphrase} onChange={(e) => setReview({ ...review, passphrase: e.target.value })} />
                  <input className="input" placeholder="Note (optional)" value={review.note} onChange={(e) => setReview({ ...review, note: e.target.value })} />
                </div>
                <div className="mt-3 flex gap-2">
                  {(["APPROVE", "REJECT"] as const).map((d) => (
                    <button key={d} className={d === "APPROVE" ? "btn-approve" : "btn-danger"} disabled={busy || review.reviewer.length < 2 || !review.passphrase} onClick={() => run(async () => {
                      const r = await api<{ status: string }>("/api/kyc/review", { body: { sessionId, decision: d, ...review } });
                      if (r.status === "FACE_PASSED") setStep(3); else setFace({ ...face, decision: "FAIL", reasons: ["Rejected by the reviewer."] });
                    })}>{d === "APPROVE" ? "Approve" : "Reject"}</button>
                  ))}
                </div>
              </details>
            )}
          </Card>
        ) : (
          <Card n={4} title="A few questions for you" subtitle={qs ? `Chosen for your age group (${qs.band.replace("-", "–")}) by our trained suitability model — they set your risk profile.` : "Loading questions for your age group…"}>
            {qs && (
              <div className="space-y-5">
                {qs.questions.map((q, i) => (
                  <fieldset key={q.id}>
                    <legend className="text-sm font-semibold text-slate-900">{i + 1}. {q.text}</legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {q.options.map((o) => (
                        <button key={o.value} type="button" aria-pressed={answers[q.id] === o.value} onClick={() => setAnswers({ ...answers, [q.id]: o.value })}
                          className={`rounded-full border px-4 py-2 text-sm transition ${answers[q.id] === o.value ? "border-brand-500 bg-brand-500 text-white" : "border-ink-700 bg-ink-900 text-slate-700 hover:border-brand-300"}`}>{o.label}</button>
                      ))}
                    </div>
                  </fieldset>
                ))}
                <div className="grid gap-3 border-t border-ink-800 pt-5 sm:grid-cols-2">
                  <div><label className="label" htmlFor="pan">PAN (made-up)</label><input id="pan" className="input mono uppercase" maxLength={10} placeholder="ABCDE1234F" value={profile.pan} onChange={(e) => setProfile({ ...profile, pan: e.target.value.toUpperCase() })} /></div>
                  <div><label className="label" htmlFor="tier">Yearly limit</label><select id="tier" className="input" value={profile.tier} onChange={(e) => setProfile({ ...profile, tier: e.target.value })}><option value="BASIC">Basic — ₹50,000 / year</option><option value="FULL">Full — ₹10,00,000 / year</option></select></div>
                </div>
              </div>
            )}
            <ErrorText error={err} />
            <button className="btn-primary mt-5" disabled={busy || !qs || profile.pan.length !== 10 || qs.questions.some((q) => answers[q.id] === undefined)} onClick={() => run(async () => {
              const r = await api<{ riskScore: number; tier: string }>("/api/kyc/submit", { body: { walletId, sessionId, pan: profile.pan, tier: profile.tier, answers } });
              setDone(r);
            })}>{busy && qs ? "Finishing…" : "Complete KYC"}</button>
          </Card>
        )}
      </div>
    </div>
  );
}
