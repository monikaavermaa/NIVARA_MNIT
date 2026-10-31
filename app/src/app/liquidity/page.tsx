import { getDb } from "@/lib/db";
import { LiquidityLab } from "@/components/labs";
import { Demo, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

export default function LiquidityPage() {
  const rows = getDb().prepare("SELECT DISTINCT s.id, s.symbol, s.name FROM token_series s JOIN order_book o ON o.token_series_id = s.id ORDER BY s.symbol").all() as { id: string; symbol: string; name: string }[];
  return (
    <div className="space-y-5">
      <PageHeader title="Can I sell?" subtitle={<>What happens if 10%, 25% or 40% of holders try to exit at once? A transparent walk through a simulated order book: depth, spread, slippage, unfilled quantity and queue. <Demo /></>} />
      <LiquidityLab series={rows.map((r) => ({ id: r.id, label: `${r.symbol} — ${r.name}` }))} />
    </div>
  );
}
