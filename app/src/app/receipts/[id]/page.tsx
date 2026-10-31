import { notFound, redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { currentUser } from "@/lib/auth";
import { getReceipt } from "@/lib/payments";
import { ReceiptView } from "@/components/invest";

export const dynamic = "force-dynamic";

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser();
  if (!user) redirect(`/signin?next=/receipts/${id}`);
  let r;
  try { r = getReceipt(getDb(), id, user.walletId); } catch { notFound(); }
  return <ReceiptView r={r} />;
}
