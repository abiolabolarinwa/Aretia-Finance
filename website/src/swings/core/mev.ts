/**
 * MEV exposure estimate. A swap sent the public way can be
 * sandwiched: a bot trades ahead of it, lets it execute at a worse price within the slippage
 * allowed, then trades back. The slippage limit and the trade size limit it. On Solana a swap
 * can also go privately through Jito (solana/jito.ts), which makes it less likely but is not a guarantee.
 */
export type MevLevel = 'low' | 'elevated' | 'high';

export interface MevAssessment {
  level: MevLevel;
  /** Plain-language text for the review screen. */
  note: string;
}

/**
 * @param slippageBps  the slippage the user allows
 * @param impactBps    the trade's own price impact, or null when unknown
 * @param isPrivate    true when this swap goes through Jito instead of the public way
 */
export function assessMevExposure(slippageBps: number, impactBps: number | null, isPrivate = false): MevAssessment {
  const worst = Math.max(slippageBps, impactBps ?? 0);
  const level: MevLevel = slippageBps >= 300 || (impactBps ?? 0) >= 300 ? 'high' : worst >= 100 ? 'elevated' : 'low';
  const unknown = impactBps === null ? ' The size of your trade relative to the pool could not be measured.' : '';
  if (isPrivate) return { level, note: 'This swap is sent privately, so bots are much less likely to see it before it goes through. That is not a guarantee.' + unknown };
  const notes: Record<MevLevel, string> = {
    low: 'Low sandwich exposure from the limits you set. This swap is sent the public way, so some exposure remains.',
    elevated: 'Moderate sandwich exposure: a bot could move the price against you by up to your slippage setting. Lower slippage reduces this but can make the swap fail.',
    high: 'High sandwich exposure: a bot could take a large part of your slippage allowance or more. Consider a smaller amount or lower slippage.',
  };
  return { level, note: notes[level] + unknown };
}

/** Whether to send a swap privately when the person has not chosen: only when bots are likely to target it. */
export const wantsPrivate = (slippageBps: number, impactBps: number | null): boolean => assessMevExposure(slippageBps, impactBps).level === 'high';
