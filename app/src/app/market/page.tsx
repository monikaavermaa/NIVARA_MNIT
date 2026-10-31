import { getDb, reserveBalance, sellbackLimit, withdrawLimit } from "@/lib/db";
import { listWallets, marketData } from "@/lib/queries";
import { explorerBase, loadDeployment } from "@/lib/chain";
import { Market, Onchain } from "@/components/invest";
import { Demo, Notice, PageHeader } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { gatewayConfig, listReceipts } from "@/lib/payments";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function MarketPage() {
  const db = getDb();
  const user = await currentUser();
  const wallet = listWallets(db).find((w) => w.id === user?.walletId);
  if (!wallet) redirect("/signin?next=/market");
  const d = loadDeployment();
  return (
    <div className="space-y-6">
      <PageHeader title="Invest" subtitle={<>Buy small fractions of real-world assets — from ₹78. Before every order, a random-forest model checks you&apos;re eligible for it. <Demo /></>} />
      <Notice tone="info">
        <strong>Practice mode:</strong> trades use demo money (tINR) in a simulated ledger.
        <details className="mt-1 text-xs">
          <summary className="cursor-pointer font-medium">How this maps to the blockchain</summary>
          The core rules — KYC, max supply, unique collateral and guardian pause — are enforced on-chain by the Solidity contracts in <span className="mono">/contracts</span> (12 Hardhat tests). {d ? "A deployment is configured, so the MetaMask testnet panel is live." : "Deploy them to Sepolia/Amoy to enable the MetaMask testnet panel."}
        </details>
      </Notice>
      {d && <Onchain chainId={d.chainId} explorer={explorerBase(d.chainId)} addresses={d.addresses} abis={d.abis} series={d.series.map((s) => ({ id: s.id, name: s.name }))} />}
      <Market wallet={wallet} listings={marketData(db)} reserve={{ balance: reserveBalance(db) }} receipts={listReceipts(db, wallet.id, 6)} gateway={gatewayConfig()} limits={{ sellback: sellbackLimit(db, wallet.id), withdraw: withdrawLimit(db, wallet.id) }} />
    </div>
  );
}
