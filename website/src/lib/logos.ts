export type ProductKey = 'wallet' | 'swap' | 'pay' | 'market' | 'carbon' | 'marketplace';

export const PRODUCT_NAMES: Record<ProductKey, string> = {
  wallet: 'Aretia Wallet',
  swap: 'Aretia Swap',
  pay: 'Aretia Pay',
  market: 'Aretia Market',
  carbon: 'Aretia Carbon Credit',
  marketplace: 'Aretia Marketplace',
};

/**
 * Six marks in one family. Each is a rounded tile in the brand indigo with a
 * glyph drawn from round-capped "sticks" -- the same construction as the
 * Aretia mark itself -- in white, with one stick picked out in lavender.
 * viewBox is 64x64; stroke 5. Colours are literals so the exported .svg files
 * work anywhere.
 */
export const TILE = '#19191c';
export const WHITE = '#ffffff';
export const ACCENT = '#d8d8da';

const s = (d: string, c = WHITE) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;

export const GLYPHS: Record<ProductKey, string> = {
  // A wallet: body, a slanted flap stick, and a clasp.
  wallet: s('M17 25h30a4 4 0 0 1 4 4v15a4 4 0 0 1-4 4H17a4 4 0 0 1-4-4V29a4 4 0 0 1 4-4Z') + s('M19 25l22-10') + `<circle cx="42" cy="36.5" r="3.4" fill="${ACCENT}"/>`,
  // Two opposing arrows: swapping one thing for another.
  swap: s('M14 24h33M40 16l8 8-8 8') + s('M50 41H17M24 33l-8 8 8 8', ACCENT),
  // The Aretia chevron, doubled: value on its way.
  pay: s('M17 17l15 15-15 15') + s('M33 17l15 15-15 15', ACCENT),
  // A shield with a check: held and checked before it moves.
  // Three sticks rising: a market.
  market: s('M18 48V37') + s('M32 48V25', ACCENT) + s('M46 48V14'),
  // Two leaves, the larger with a vein, the smaller tucked in front of it: carbon credits.
  carbon:
    `<path d="M26 10C38 21 42 36 28 51C19 50 12 42 13 32C14 24 20 17 26 10Z" fill="${WHITE}"/>` +
    `<path d="M26 19L28 40" fill="none" stroke="${TILE}" stroke-width="2.2" stroke-linecap="round"/>` +
    `<path d="M53 28C53 42 44 51 30 50C29 41 37 30 53 28Z" fill="${ACCENT}" stroke="${TILE}" stroke-width="2.4" stroke-linejoin="round"/>` +
    `<path d="M50 31L36 46" fill="none" stroke="${TILE}" stroke-width="1.8" stroke-linecap="round"/>`,
  // Candlesticks across a baseline: a marketplace. Alternating highs and lows, as in the supplied mark.
  marketplace:
    `<path d="M8 32h48" fill="none" stroke="${ACCENT}" stroke-width="1.8" stroke-linecap="round"/>` +
    [[15, 25], [23.5, 19], [32, 25], [40.5, 19], [49, 25]].map(([c, y]) => `<rect x="${c! - 3.2}" y="${y}" width="6.4" height="19" rx="1.6" fill="${WHITE}"/>`).join(''),
};

export const markSvg = (k: ProductKey, size = 64): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="${PRODUCT_NAMES[k]}"><rect width="64" height="64" rx="16" fill="${TILE}"/>${GLYPHS[k]}</svg>`;

/** Colours for the bare mark (no tile): a main colour for the white sticks and an accent for the lavender one, each clear on white. */
export const BARE: Record<ProductKey, { main: string; accent: string }> = {
  wallet: { main: '#111114', accent: '#4f46e5' },
  swap: { main: '#111114', accent: '#4f46e5' },
  pay: { main: '#111114', accent: '#4f46e5' },
  market: { main: '#111114', accent: '#4f46e5' },
  carbon: { main: '#16a34a', accent: '#65a30d' },
  marketplace: { main: '#111114', accent: '#4f46e5' },
};
