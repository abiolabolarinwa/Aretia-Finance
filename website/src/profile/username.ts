/**
 * Aretia usernames: the rules the page and the server share, so the two can never disagree.
 * 3 to 20 characters of a-z, 0-9 and underscore, stored and compared in lower case; not only digits; no leading, trailing or
 * doubled underscore; not a reserved word (so nobody can pose as Aretia or its staff).
 */
export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;
/** A username may be changed again only after this long (the first choice is free). */
export const USERNAME_CHANGE_MS = 30 * 86_400_000;
export const DISPLAY_NAME_MAX = 40;

const RESERVED = new Set([
  'aretia', 'aretiafinance', 'aretia_finance', 'aretiawallet', 'giftcard', 'gift', 'gifts', 'admin', 'administrator', 'root', 'system',
  'support', 'help', 'helpdesk', 'official', 'team', 'staff', 'mod', 'moderator', 'security', 'wallet', 'null', 'undefined', 'me',
  'owner', 'api', 'www', 'mail', 'billing', 'payments', 'refund', 'refunds', 'usdc', 'circle', 'tether', 'everyone', 'anonymous',
]);

export type UsernameCheck = { ok: true; username: string } | { ok: false; reason: string };

export function normaliseUsername(raw: string): string {
  return raw.trim().replace(/^@/, '').toLowerCase();
}

export function checkUsername(raw: unknown): UsernameCheck {
  if (typeof raw !== 'string') return { ok: false, reason: 'Choose a username.' };
  const u = normaliseUsername(raw);
  if (u.length < USERNAME_MIN || u.length > USERNAME_MAX) return { ok: false, reason: `Use ${USERNAME_MIN} to ${USERNAME_MAX} characters.` };
  if (!/^[a-z0-9_]+$/.test(u)) return { ok: false, reason: 'Use only letters, numbers and underscores.' };
  if (/^\d+$/.test(u)) return { ok: false, reason: 'Include at least one letter.' };
  if (u.startsWith('_') || u.endsWith('_') || u.includes('__')) return { ok: false, reason: 'Underscores go between letters or numbers, one at a time.' };
  if (RESERVED.has(u) || u.startsWith('aretia')) return { ok: false, reason: 'That username is reserved.' };
  return { ok: true, username: u };
}

/** A display name: printable text, single spaces, at most 40 characters; empty clears it. Null when it is not acceptable. */
export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Control and invisible formatting characters (incl. bidi overrides) are refused, not stripped, so what is stored is what was typed.
  if (/[\p{Cc}\p{Cf}]/u.test(raw)) return null;
  const s = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if ([...s].length > DISPLAY_NAME_MAX) return null;
  return s;
}

/** True when the text looks like a wallet address rather than a username. */
export function looksLikeAddress(q: string): 'evm' | 'solana' | null {
  if (/^0x[0-9a-fA-F]{40}$/.test(q)) return 'evm';
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) return 'solana';
  return null;
}
