/**
 * One line before every buy or sell that says what it really costs (owner 2026-12-25, from the review of what users complain about
 * most: unclear fees): the Aretia fee, the network fee and the price impact together, and the least that can arrive. A warning goes
 * with it when the trade would lose more than 3% to impact and fees combined, before anyone signs. Pure.
 */
export interface AllInInput {
  /** Aretia's fee in basis points (58 = 0.58%), or 0 when none is taken on this trade. */
  feeBps: number;
  /** The price impact of this trade size in basis points, when known. */
  impactBps: number | null;
  /** The network fee, already in words ("about 0.00002 SOL", "paid by Aretia"), or null when not known. */
  network: string | null;
  /** The least that can arrive, already formatted with its symbol. */
  minOut: string;
}

export interface AllIn {
  text: string;
  /** Impact and fee together, in percent, when the impact is known. */
  totalPct: number | null;
  warn: string | null;
}

export function allInLine(i: AllInInput): AllIn {
  const parts: string[] = [];
  if (i.feeBps > 0) parts.push(`Aretia fee ${(i.feeBps / 100).toFixed(2)}%`);
  if (i.impactBps !== null) parts.push(`price impact ${(i.impactBps / 100).toFixed(2)}%`);
  if (i.network) parts.push(`network ${i.network}`);
  const totalPct = i.impactBps === null ? null : (i.impactBps + i.feeBps) / 100;
  const text = `All costs: ${parts.join(' · ') || 'included in the price'}. You get at least ${i.minOut}.`;
  const warn =
    totalPct !== null && totalPct > 3
      ? `This trade loses about ${totalPct.toFixed(1)}% to price impact and fees. A smaller amount usually costs less.`
      : null;
  return { text, totalPct, warn };
}
