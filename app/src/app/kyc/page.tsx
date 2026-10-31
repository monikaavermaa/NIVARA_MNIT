import { redirect } from "next/navigation";
import { KycFlow } from "@/components/onboarding";
import { Demo, PageHeader } from "@/components/ui";
import { currentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function KycPage() {
  const user = await currentUser();
  if (!user) redirect("/signin?next=/kyc");
  return (
    <div className="space-y-6">
      <PageHeader title={`Hi ${user.name.split(" ")[0]}, let's verify you`} subtitle={<>Before you can invest: link your Aadhaar, take a live selfie (we check you&apos;re 18+), and answer a few questions picked for your age. About 3 minutes. <Demo /></>} />
      <KycFlow wallet={{ id: user.walletId, label: user.name, kycStatus: user.kycStatus }} />
    </div>
  );
}