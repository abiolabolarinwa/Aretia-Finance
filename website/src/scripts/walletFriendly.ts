/**
 * Plain words for why a trade cannot go through (owner 2026-12-22): never a program id, an error code or "simulation". The checks behind
 * them are unchanged; only what the person reads is.
 */
export function friendlyBlocker(raw: string): string {
  const m = raw.toLowerCase();
  if (!/network would reject|simulation|program|custom program error|execution reverted|revert|0x[0-9a-f]{6,}|rpc error|internal json-rpc|gas required exceeds|intrinsic gas|nonce/.test(m)) return raw;
  if (/gas required exceeds|intrinsic gas|insufficient funds for gas/.test(m)) return 'There is not enough for the network fee. Add a little more and try again.';
  if (/insufficient|custom program error: 0x1\b|exceeds balance|transfer amount exceeds/.test(m)) return 'Your balance is too small for this trade and its network fee. Try a smaller amount or add funds.';
  if (/slippage|too little received|min(imum)? ?out|0x1771|0x1788|exceeds desired slippage|insufficient output/.test(m)) return 'The price moved too fast. Try again in a moment.';
  if (/liquidity|insufficient_liquidity/.test(m)) return 'There is not enough of this token in the market right now. Try a smaller amount.';
  return 'This trade cannot go through right now. Try a smaller amount, or again in a moment. Nothing was sent.';
}
