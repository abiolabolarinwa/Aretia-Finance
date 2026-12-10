/**
 * GiftCard invites (growth): a gift promised to a friend who is not on Aretia yet. No USDC is locked and nothing touches a chain here:
 * the invite only records the intent (amount, design, message). The friend opens /giftcard?invite=CODE, creates a self-custodial wallet
 * and a username, and claims it; the sender then sees "@friend joined" and sends the real gift through the normal on-chain flow, to that
 * username. The gift contract stays as it is: one named recipient wallet, no bearer secret.
 */
import type { D1Like } from './_d1Rest.js';
import { MESSAGE_MAX, MIN_UNITS, THEMES, tierOf } from '../src/giftcard/networks.js';

type Row = Record<string, unknown>;
export const INVITE_DAYS = 30;
const DAY = 86_400_000;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function inviteCode(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return [...rand(10)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}
export const isInviteCode = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]{10}$/.test(v);

/** The status a person sees: an open or claimed invite past its date has expired. */
export function inviteStatus(r: { status: string; expires_at: number }, now: number): 'open' | 'claimed' | 'sent' | 'cancelled' | 'expired' {
  if ((r.status === 'open' || r.status === 'claimed') && r.expires_at <= now) return 'expired';
  return r.status as 'open' | 'claimed' | 'sent' | 'cancelled';
}

export interface InviteView {
  code: string;
  amountUnits: string;
  theme: string;
  message: string;
  status: ReturnType<typeof inviteStatus>;
  createdAt: number;
  expiresAt: number;
  sender: { username: string | null; displayName: string | null };
  claimedBy: { username: string | null; displayName: string | null } | null;
}

/** Checks a new invite's amount, design and message. Returns an error text, or null when it is fine. */
export function checkInvite(amountUnits: unknown, theme: unknown, message: unknown, maxUnits: bigint): string | null {
  if (typeof amountUnits !== 'string' || !/^\d{1,15}$/.test(amountUnits)) return 'Choose an amount.';
  const u = BigInt(amountUnits);
  if (u < MIN_UNITS || u > maxUnits) return 'That amount is outside what a gift can be.';
  if (typeof theme !== 'string' || !(THEMES as readonly string[]).includes(theme)) return 'Choose a design.';
  const tier = tierOf(theme);
  if (tier && BigInt(tier.usd) * 1_000_000n !== u) return `The ${tier.name} design comes only with $${tier.usd.toLocaleString('en-US')}.`;
  if (typeof message !== 'string' || message.length > MESSAGE_MAX) return 'The message is too long.';
  return null;
}

const VIEW_SQL = `select i.*, s.username as s_user, s.display_name as s_name, c.username as c_user, c.display_name as c_name
  from gift_invites i join profiles s on s.id = i.sender_profile left join profiles c on c.id = i.claimed_profile`;

function view(r: Row, now: number): InviteView {
  return {
    code: String(r.code),
    amountUnits: String(r.amount_units),
    theme: String(r.theme),
    message: String(r.message ?? ''),
    status: inviteStatus({ status: String(r.status), expires_at: Number(r.expires_at) }, now),
    createdAt: Number(r.created_at),
    expiresAt: Number(r.expires_at),
    sender: { username: (r.s_user as string) ?? null, displayName: (r.s_name as string) ?? null },
    claimedBy: r.claimed_profile ? { username: (r.c_user as string) ?? null, displayName: (r.c_name as string) ?? null } : null,
  };
}

async function one(db: D1Like, sql: string, ...v: unknown[]): Promise<Row | null> {
  return ((await db.prepare(sql).bind(...v).all<Row>()).results[0] as Row | undefined) ?? null;
}

/** What the link shows before anyone signs in: who it is from, the amount, design and message. No addresses. */
export async function peekInvite(db: D1Like, code: unknown, now: number): Promise<InviteView | null> {
  if (!isInviteCode(code)) return null;
  const r = await one(db, `${VIEW_SQL} where i.code = ?`, code);
  if (!r) return null;
  const v = view(r, now);
  return { ...v, claimedBy: v.claimedBy ? { username: null, displayName: null } : null };
}

export async function createInvite(db: D1Like, me: string, d: { amountUnits: string; theme: string; message: string }, now: number): Promise<InviteView> {
  const code = inviteCode();
  await db
    .prepare('insert into gift_invites (code, sender_profile, amount_units, theme, message, status, created_at, expires_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(code, me, d.amountUnits, d.theme, d.message, 'open', now, now + INVITE_DAYS * DAY, now)
    .run();
  return view((await one(db, `${VIEW_SQL} where i.code = ?`, code))!, now);
}

export async function listInvites(db: D1Like, me: string, now: number): Promise<InviteView[]> {
  const rows = (await db.prepare(`${VIEW_SQL} where i.sender_profile = ? order by i.created_at desc limit 50`).bind(me).all<Row>()).results;
  return rows.map((r) => view(r, now));
}

export async function cancelInvite(db: D1Like, me: string, code: unknown, now: number): Promise<boolean> {
  if (!isInviteCode(code)) return false;
  const r = await one(db, 'select status from gift_invites where code = ? and sender_profile = ?', code, me);
  if (!r || (r.status !== 'open' && r.status !== 'claimed')) return false;
  await db.prepare("update gift_invites set status = 'cancelled', updated_at = ? where code = ?").bind(now, code).run();
  return true;
}

/** The sender sent the real gift: the invite is done. */
export async function markInviteSent(db: D1Like, me: string, code: unknown, giftId: string, now: number): Promise<void> {
  if (!isInviteCode(code)) return;
  await db.prepare("update gift_invites set status = 'sent', gift_id = ?, updated_at = ? where code = ? and sender_profile = ? and status = 'claimed'").bind(giftId, now, code, me).run();
}

export type ClaimResult = { ok: true; invite: InviteView } | { ok: false; reason: 'missing' | 'expired' | 'taken' | 'own' | 'closed' | 'username' };

/** The friend, signed in with a username, claims the invite. Only one profile can claim it, and never the sender. */
export async function claimInvite(db: D1Like, me: string, code: unknown, now: number): Promise<ClaimResult> {
  if (!isInviteCode(code)) return { ok: false, reason: 'missing' };
  const r = await one(db, 'select * from gift_invites where code = ?', code);
  if (!r) return { ok: false, reason: 'missing' };
  if (r.sender_profile === me) return { ok: false, reason: 'own' };
  const st = inviteStatus({ status: String(r.status), expires_at: Number(r.expires_at) }, now);
  if (st === 'expired') return { ok: false, reason: 'expired' };
  if (st === 'claimed' && r.claimed_profile === me) return { ok: true, invite: view((await one(db, `${VIEW_SQL} where i.code = ?`, code))!, now) };
  if (st === 'claimed') return { ok: false, reason: 'taken' };
  if (st !== 'open') return { ok: false, reason: 'closed' };
  const p = await one(db, 'select username from profiles where id = ?', me);
  if (!p?.username) return { ok: false, reason: 'username' };
  await db.prepare("update gift_invites set status = 'claimed', claimed_profile = ?, claimed_at = ?, updated_at = ? where code = ? and status = 'open'").bind(me, now, now, code).run();
  const after = await one(db, `${VIEW_SQL} where i.code = ?`, code);
  if (!after || after.claimed_profile !== me) return { ok: false, reason: 'taken' };
  return { ok: true, invite: view(after, now) };
}

export const CLAIM_TEXT: Record<Exclude<ClaimResult, { ok: true }>['reason'], string> = {
  missing: 'This invite link does not exist. Check it with the person who sent it.',
  expired: 'This invite has expired. Ask the sender for a new one.',
  taken: 'Someone else has already claimed this invite.',
  own: 'This is your own invite. Share the link with a friend.',
  closed: 'This invite was withdrawn or already used.',
  username: 'Choose your Aretia username first, then claim the invite.',
};
