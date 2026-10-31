/**
 * Risk labels and the asset risk tier (1–5, from lock-in and price volatility). Pure functions, safe to import
 * from client components. The tier is one of the inputs to the buy-eligibility random forest (eligibility.ts).
 */
export const RISK_LABELS: Record<number, string> = { 1: "Conservative", 2: "Moderately conservative", 3: "Balanced", 4: "Growth", 5: "Aggressive" };
export const TIER_LABELS: Record<number, string> = { 1: "Very low", 2: "Low", 3: "Medium", 4: "High", 5: "Very high" };

export interface TierPart { score: number; reason: string }
export interface AssetTier { tier: number; lockIn: TierPart; volatility: TierPart }

const yearsBetween = (fromIso: string, toIso: string) => (Date.parse(toIso) - Date.parse(fromIso)) / (365.25 * 86_400_000);

function bondVolatility(rating: string, secured: boolean): TierPart {
  const r = rating.toUpperCase();
  const base = r.startsWith("AAA") || r.startsWith("AA") ? 1 : r.startsWith("A") ? 2 : r.startsWith("BBB") ? 3 : 4;
  const score = Math.min(5, base + (secured ? 0 : 1));
  return { score, reason: `Rated ${rating || "(no rating)"}${secured ? "" : ", unsecured"}: its price moves with the issuer's credit` };
}

/** Statutory risk tier = the higher of the lock-in and volatility scores. */
export function assetRiskTier(type: string, details: Record<string, unknown>, asOf: string): AssetTier {
  let lockIn: TierPart;
  let volatility: TierPart;
  if (type === "DIGITAL_GOLD") {
    lockIn = { score: 1, reason: "Easy to exit: you can redeem or sell back at the app price" };
    volatility = { score: 3, reason: "Price follows gold, which can swing sharply" };
  } else if (type === "BOND") {
    const maturity = String(details.maturity ?? "");
    const years = maturity ? yearsBetween(asOf, maturity) : NaN;
    const score = !Number.isFinite(years) ? 4 : years <= 1 ? 2 : years <= 3 ? 3 : 4;
    lockIn = { score, reason: Number.isFinite(years) ? `It only repays at maturity on ${maturity} (~${Math.max(0, years).toFixed(1)} yrs); selling earlier means market value − 2%, and only while Nivara's reserve can cover it` : "No maturity date given, so treated as a long lock-in" };
    volatility = bondVolatility(String(details.rating ?? ""), details.secured === true);
  } else {
    lockIn = { score: 5, reason: "Hard to exit: there is no redemption — you can only sell back at market value − 2% while Nivara's liquidity reserve can cover it" };
    volatility = { score: 3, reason: "Its value is an occasional appraisal; a resale price can be far from it" };
  }
  return { tier: Math.max(lockIn.score, volatility.score), lockIn, volatility };
}
