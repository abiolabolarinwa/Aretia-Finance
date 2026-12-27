/**
 * Liquidation warnings to a phone while Aretia is closed (owner 2026-12-27), part of the scheduled check (GET /api/swings-alerts-run).
 *
 * The phone app says which Hyperliquid account it follows. Accounts are public, so only the address is kept: no key, and nothing here can
 * trade. Both the address and what was already warned about live in notify_state beside the price baselines, under keys of their own:
 *   perp:<address>              watch this account for this owner
 *   liq:<address>:<position>    how many warnings this position has had (1 or 2)
 */
import type { Rest } from './_swingsAccount.js';
import type { PlannedMessage } from '../src/swings/notify/plan.js';
import { createHlAccountClient } from '../src/swings/perps/hyperliquid.js';
import { liqWarnings, type LiqWarning, type LiqWarnState } from '../src/swings/perps/liqWarn.js';

/** Wider than the app's own 1% and 0.5%: this check runs once a minute, and the person has to pick up the phone first. */
export const CLOSED_LEVELS = [0.03, 0.01] as const;
export const CLOSED_REARM = 0.04;
/** Accounts read per run, rotating when there are more, and how many at once. */
export const MAX_ACCOUNTS = 200;
const AT_ONCE = 10;
const DEADLINE_MS = 8_000;

const WATCH = 'perp:';
const FIRED = 'liq:';
/** Rows of notify_state that belong to this file, which the price alerts must leave alone. */
export const isPerpKey = (key: string): boolean => key.startsWith(WATCH) || key.startsWith(FIRED);
/** A Hyperliquid address as it is kept, or null. Pure. */
export const cleanPerpAddress = (v: unknown): string | null => (typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) ? v.toLowerCase() : null);

/** Remembers which account to watch for this owner (null: none any more). An account already watched keeps what it was warned about. */
export async function setPerpWatch(db: Rest, owner: string, address: string | null, now: number): Promise<void> {
  const q = encodeURIComponent(owner);
  const drop = (filter: string): Promise<unknown> => db.call(`notify_state?owner=eq.${q}&${filter}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
  if (address) await db.call('notify_state?on_conflict=owner,token_key', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ owner, token_key: WATCH + address, baseline: 1, updated_at: now }]) });
  await drop(`token_key=like.${WATCH}*${address ? `&token_key=neq.${WATCH}${address}` : ''}`);
  await drop(`token_key=like.${FIRED}*${address ? `&token_key=not.like.${FIRED}${address}:*` : ''}`);
}

export const liqMessage = (w: LiqWarning): PlannedMessage => ({ kind: 'liquidation', title: w.title, body: w.detail, url: /^[A-Za-z0-9:_-]{1,32}$/.test(w.coin) ? `/wallet#/perps/${w.coin}` : '/wallet#/perps' });

export interface LiqRunInput {
  db: Rest;
  fetchImpl: typeof fetch;
  now: number;
  owners: readonly string[];
  /** Everything notify_state holds for the owner. */
  state(owner: string): Readonly<Record<string, number>>;
  send(owner: string, m: PlannedMessage): Promise<boolean>;
}

export async function runLiqAlerts(input: LiqRunInput): Promise<{ perpAccounts: number; perpUnread: number; liqSent: number; liqFailed: number }> {
  const stats = { perpAccounts: 0, perpUnread: 0, liqSent: 0, liqFailed: 0 };
  const watchers = new Map<string, string[]>();
  for (const owner of input.owners) {
    for (const key of Object.keys(input.state(owner))) {
      const a = key.startsWith(WATCH) ? cleanPerpAddress(key.slice(WATCH.length)) : null;
      if (a) watchers.set(a, [...(watchers.get(a) ?? []), owner]);
    }
  }
  const all = [...watchers.keys()];
  const start = all.length > MAX_ACCOUNTS ? (Math.floor(input.now / 60_000) * MAX_ACCOUNTS) % all.length : 0;
  const accounts = [...all.slice(start), ...all.slice(0, start)].slice(0, MAX_ACCOUNTS);
  stats.perpAccounts = accounts.length;
  const client = createHlAccountClient({ fetchImpl: input.fetchImpl });

  const one = async (address: string): Promise<void> => {
    const acc = await client.account(address, AbortSignal.timeout(DEADLINE_MS)).catch(() => null);
    if (!acc) {
      // Not read this time: what was already warned about is kept, and the next minute tries again.
      stats.perpUnread++;
      return;
    }
    const prefix = `${FIRED}${address}:`;
    for (const owner of watchers.get(address) ?? []) {
      const before: LiqWarnState = {};
      for (const [k, v] of Object.entries(input.state(owner))) if (k.startsWith(prefix)) before[k.slice(prefix.length)] = v;
      // Each position's price is Hyperliquid's own mark, from the same answer.
      const { warnings, state } = liqWarnings(before, acc.positions, {}, CLOSED_LEVELS, CLOSED_REARM);
      let failed = false;
      for (const w of warnings) {
        if (await input.send(owner, liqMessage(w))) stats.liqSent++;
        else {
          stats.liqFailed++;
          failed = true;
        }
      }
      // A warning that reached nobody is not remembered, so the next minute sends it again.
      if (failed) continue;
      const q = encodeURIComponent(owner);
      const changed = Object.entries(state).filter(([k, v]) => before[k] !== v);
      if (changed.length > 0) await input.db.call('notify_state?on_conflict=owner,token_key', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(changed.map(([k, v]) => ({ owner, token_key: prefix + k, baseline: v, updated_at: input.now }))) });
      for (const k of Object.keys(before)) if (!(k in state)) await input.db.call(`notify_state?owner=eq.${q}&token_key=eq.${encodeURIComponent(prefix + k)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } });
    }
  };
  for (let i = 0; i < accounts.length; i += AT_ONCE) await Promise.all(accounts.slice(i, i + AT_ONCE).map((a) => one(a).catch(() => undefined)));
  return stats;
}
