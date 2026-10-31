import Link from "next/link";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { listReceipts } from "@/lib/payments";
import { Demo, Empty, PageHeader, Section } from "@/components/ui";

export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { BUY: "Purchase", SELL: "Sale", DEPOSIT: "Money added", WITHDRAWAL: "Withdrawal" };
const inr = (x: number) => `₹${x.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default async function ReceiptsPage() {
  const user = await currentUser();
  if (!user) redirect("/signin?next=/receipts");
  const rows = listReceipts(getDb(), user.walletId);
  return (
    <div className="space-y-6">
      <PageHeader title="Receipts" subtitle={<>Proof of every purchase, sale, deposit and withdrawal — who it was with, the amounts, and a fingerprint you can verify. <Demo /></>} />
      <Section title={`${rows.length} receipt${rows.length === 1 ? "" : "s"}`}>
        {rows.length === 0 ? <Empty>No receipts yet — add money or make a trade on the <Link className="link" href="/market">Invest</Link> page.</Empty> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>Receipt</th><th>Type</th><th>Details</th><th>With</th><th className="text-right">Amount</th><th>Date</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td><Link className="mono font-medium text-brand-600 hover:underline" href={`/receipts/${r.id}`}>{r.number}</Link></td>
                    <td>{KIND[r.kind]}</td>
                    <td className="text-slate-700">{r.payload.item ? `${r.payload.item.units} × ${r.payload.item.symbol}` : r.payload.payment?.method ?? "—"}</td>
                    <td className="max-w-[16rem] truncate text-slate-600" title={r.payload.counterparty.role}>{r.payload.counterparty.name}</td>
                    <td className={`text-right font-semibold tabular-nums ${r.kind === "SELL" || r.kind === "DEPOSIT" ? "text-emerald-700" : "text-slate-900"}`}>{r.kind === "SELL" || r.kind === "DEPOSIT" ? "+" : "−"}{inr(r.payload.total.amount)}</td>
                    <td className="whitespace-nowrap text-slate-500">{new Date(r.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </div>
  );
}
