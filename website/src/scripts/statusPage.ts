/** Words for the public status page (src/pages/status.astro). Pure, so they are tested. */

export interface Net {
  id: string;
  state: 'live' | 'delayed' | 'down';
  behindSeconds: number;
  lastUpdate: string | null;
}

const NAMES: Record<string, string> = { solana: 'Solana', ethereum: 'Ethereum', base: 'Base', bnb: 'BNB Chain', polygon: 'Polygon', robinhood: 'Robinhood Chain' };

export const networkName = (id: string): string => `${NAMES[id] ?? id} prices and charts`;

/** "12 minutes", "3 hours". */
export function span(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${Math.max(1, m)} minute${m === 1 ? '' : 's'}`;
  const h = Math.round(m / 60);
  return `${h} hour${h === 1 ? '' : 's'}`;
}

/** One short line for a network's row. */
export function describe(n: Net, now: number): string {
  if (n.state === 'live') return 'Up to date';
  const since = n.lastUpdate ? Math.max(0, (now - Date.parse(n.lastUpdate)) / 1000) : null;
  const behind = Math.max(n.behindSeconds, n.state === 'down' && since !== null ? since : 0);
  if (behind < 60) return n.state === 'down' ? 'Not updating' : 'Slightly behind';
  return `About ${span(behind)} behind`;
}

/** The headline over the list. */
export function overall(app: boolean, nets: readonly Net[]): { state: 'live' | 'delayed' | 'down'; text: string } {
  if (!app) return { state: 'down', text: 'Aretia is not answering right now' };
  const slow = nets.filter((n) => n.state !== 'live');
  if (slow.length === 0) return { state: 'live', text: 'Everything is working' };
  const names = slow.map((n) => NAMES[n.id] ?? n.id).join(', ');
  return { state: 'delayed', text: `Working. Prices are delayed on ${names}` };
}
