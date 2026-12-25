/**
 * Checks on the Send form that need no network, so a typo is caught the moment Review is pressed instead of after the
 * transfer has been looked up. The full checks (balance, fees, recipient account) still run in planSend.
 */
import { foreignNetwork, isSolanaAddress, toSmallestUnit } from './walletTools';

export interface SendInput {
  /** The wallet sending. */
  from: string;
  /** What was typed in the recipient box. */
  target: string;
  amountText: string;
  /** The chosen token's decimals and exact balance (smallest unit), when they are known. */
  decimals: number | null;
  balanceRaw: string | null;
  symbol: string;
}

const looksLikeName = (v: string): boolean => /^[^\s@/:]+\.[a-z][a-z0-9-]*$/i.test(v) && !/^0x/i.test(v);

/** The first problem with what was typed, in plain words, or null when it is fit to look up. */
export function checkSendInput(i: SendInput): string | null {
  const target = i.target.trim();
  const amount = i.amountText.trim();
  if (!target) return 'Enter who to send to: an address, an @username, an email or a .sns name.';
  const foreign = foreignNetwork(target);
  if (foreign) return `That is a ${foreign} address. Aretia does not send on ${foreign}, and anything sent there from here is lost.`;
  if (/^0x[0-9a-fA-F]{40}$/.test(target)) return 'That is an Ethereum-style address. This sends on Solana, so it needs a Solana address or a .sns name.';
  if (isSolanaAddress(target)) {
    if (target === i.from) return 'That is your own address. Enter the address you want to send to.';
  } else if (!looksLikeName(target)) {
    return 'That is not a Solana address or a .sns name. Check it for a missing or extra character.';
  }
  if (!amount) return 'Enter an amount.';
  if (!/^\d*\.?\d*$/.test(amount) || !/\d/.test(amount)) return `${amount} is not an amount. Use digits and one decimal point.`;
  if (i.decimals !== null) {
    const raw = toSmallestUnit(amount.startsWith('.') ? `0${amount}` : amount.replace(/\.$/, ''), i.decimals);
    if (raw === null) return `${i.symbol} allows at most ${i.decimals} decimal places.`;
    if (BigInt(raw) === 0n) return 'The amount must be more than zero.';
    if (i.balanceRaw !== null && BigInt(raw) > BigInt(i.balanceRaw)) return `You hold less ${i.symbol} than that.`;
  }
  return null;
}

/** One line for the asset list: symbol, name and balance. The short address only where two tokens share a symbol or there is no name. */
export function sendAssetLabel(h: { mint: string; symbol: string; name: string; amount: number }, all: readonly { mint: string; symbol: string }[], amount: string, nativeMint: string, short: (mint: string) => string): string {
  const duplicated = all.filter((x) => x.symbol === h.symbol).length > 1;
  const name = h.name && h.name.toLowerCase() !== h.symbol.toLowerCase() ? ` (${h.name})` : '';
  const tail = h.mint !== nativeMint && (duplicated || !h.name) ? ` · ${short(h.mint)}` : '';
  return `${h.symbol}${name} · ${amount}${tail}`;
}

/**
 * A failed test run of a transfer, in plain words. The raw text is a line of program logs, which means nothing to most
 * people, so it is never shown as it is: callers log it to the console for the team.
 */
export function explainSendError(raw: string | null): string {
  const e = raw ?? '';
  const none = 'Nothing was sent.';
  if (/InvalidAccountForFee|InsufficientFundsForFee|InsufficientFundsForRent|insufficient lamports/i.test(e)) return `Your wallet needs a little more SOL (about 0.01) to pay the network fee. ${none}`;
  // The SPL Token programs' own codes: 0x1 is too little balance, 0x11 a frozen account, 0x4 the wrong owner.
  if (/insufficient funds|custom program error: 0x1\b/i.test(e)) return `Your balance is lower than this amount, perhaps because it changed a moment ago. Refresh and try a smaller amount. ${none}`;
  if (/custom program error: 0x11\b|frozen/i.test(e)) return `This token account is frozen by the token's issuer, so it cannot move. ${none}`;
  if (/custom program error: 0x4\b|owner does not match/i.test(e)) return `This wallet is not allowed to move this token. ${none}`;
  if (/AccountNotFound|could not find account/i.test(e)) return `Your wallet has never held SOL, so it cannot send yet. Add a little SOL first. ${none}`;
  if (/Blockhash ?not ?found|BlockhashNotFound/i.test(e)) return `The network was busy. Press Review again. ${none}`;
  return `The network would not accept this transfer. Press Review again in a moment; if it keeps happening, refresh your balances. ${none}`;
}
