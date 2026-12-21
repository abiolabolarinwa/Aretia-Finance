/**
 * One tap to buy or sell (owner 2026-12-21, like fomo and pump.fun): the button on the card sends the trade. The amount, what it buys and the
 * least it can give are already on the card, and a wallet with its own pop-up still asks. The "Confirm order" window stays for the trades
 * where a second look is worth more than a second: large ones, ones that move the price, and ones that carry a warning. Pure.
 */
export const ONE_TAP = { maxUsd: 1_000, maxImpactBps: 300 };

export interface OneTapFacts {
  /** What is being paid, in dollars; null when it is not known. */
  payUsd: number | null;
  /** How far this trade moves the price, in basis points; null when it could not be measured. */
  impactBps: number | null;
  /** Anything the review would point out. */
  notes: number;
  needsAck: boolean;
}

export function oneTap(f: OneTapFacts): boolean {
  if (f.needsAck || f.notes > 0) return false;
  if (f.payUsd === null || f.payUsd > ONE_TAP.maxUsd) return false;
  return f.impactBps === null || f.impactBps <= ONE_TAP.maxImpactBps;
}

/** How long to wait before asking again whether a cross-network trade has arrived: most take one to three seconds, so ask often at first. */
export function arrivalWait(elapsedMs: number): number {
  return elapsedMs < 12_000 ? 700 : elapsedMs < 60_000 ? 2_000 : 5_000;
}
