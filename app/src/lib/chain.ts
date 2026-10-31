import fs from "fs";
import path from "path";

export interface Deployment {
  network: string; chainId: number; deployedAt: string;
  addresses: { KYCRegistry: string; TestINR: string; NivaraAssetToken: string; FractionalMarket: string };
  series: { id: number; name: string; collateralRef: string }[];
  abis: Record<string, unknown[]>;
}

export function configuredChainId(): number | null {
  const v = process.env.NEXT_PUBLIC_CHAIN_ID;
  return v ? Number(v) : null;
}

/** Only returns a deployment if `npm run deploy:*` actually wrote one for the configured chain. */
export function loadDeployment(): Deployment | null {
  const chainId = configuredChainId();
  if (!chainId) return null;
  const file = path.join(process.cwd(), "src", "config", `deployment.${chainId}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Deployment;
  } catch {
    return null;
  }
}

export function chainStatus() {
  const d = loadDeployment();
  return {
    chainId: configuredChainId(),
    deployed: !!d,
    network: d?.network ?? null,
    addresses: d?.addresses ?? null,
    rpcConfigured: !!process.env.RPC_URL,
    explorer: d ? explorerBase(d.chainId) : null,
  };
}

export function explorerBase(chainId: number): string | null {
  if (chainId === 11155111) return "https://sepolia.etherscan.io";
  if (chainId === 80002) return "https://amoy.polygonscan.com";
  return null;
}
