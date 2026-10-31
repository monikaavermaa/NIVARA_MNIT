import { getDb } from "@/lib/db";
import { listFindings } from "@/lib/queries";
import { GraphView } from "@/components/labs";
import { Demo, PageHeader } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function GraphPage({ searchParams }: { searchParams: Promise<{ findingId?: string; assetId?: string }> }) {
  const sp = await searchParams;
  const findings = listFindings(getDb()).map((f) => ({ id: f.id, title: f.title, severity: f.severity }));
  return (
    <div className="space-y-5">
      <PageHeader
        title="Risk map"
        subtitle={<>When one token has a problem, who else gets hit? Pick an alert and the map shows the tokens, assets, investors and companies linked to it — and how. <Demo /></>}
      />
      <GraphView findings={findings} initialFindingId={sp.findingId} initialAssetId={sp.assetId} />
    </div>
  );
}
