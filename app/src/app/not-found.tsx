import Link from "next/link";
export default function NotFound() {
  return (
    <div className="card mx-auto mt-16 max-w-md text-center">
      <h1 className="h1">Not found</h1>
      <p className="muted mt-2">That record does not exist — it may have been removed by a demo reset.</p>
      <Link href="/dashboard" className="btn-primary mt-4">Back to dashboard</Link>
    </div>
  );
}
