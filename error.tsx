"use client";
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card mx-auto mt-16 max-w-lg">
      <h1 className="h1">Something went wrong</h1>
      <p className="mt-2 text-sm text-rose-800">{error.message}</p>
      <button className="btn-primary mt-4" onClick={reset}>Try again</button>
    </div>
  );
}
