/**
 * Home for a new, empty wallet: instead of an empty Tokens list, the best-known coins, each with Buy, which opens the swap with that
 * coin chosen (the same request a holding's Buy button sends).
 */
import { EVM_NATIVE_ADDRESS, type ChainId } from '../swings/core/types.js';
import { requestSwap } from './walletHoldingActions';

interface Popular {
  symbol: string;
  name: string;
  chain: ChainId;
  address: string;
  decimals: number;
  /** Hyperliquid's coin picture name. */
  pic: string;
  network: string;
}

export const POPULAR: readonly Popular[] = [
  { symbol: 'ETH', name: 'Ethereum', chain: 'ethereum', address: EVM_NATIVE_ADDRESS, decimals: 18, pic: 'ETH', network: 'Ethereum' },
  { symbol: 'WBTC', name: 'Bitcoin', chain: 'ethereum', address: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', decimals: 8, pic: 'BTC', network: 'Ethereum' },
  { symbol: 'SOL', name: 'Solana', chain: 'solana', address: 'So11111111111111111111111111111111111111112', decimals: 9, pic: 'SOL', network: 'Solana' },
  { symbol: 'BNB', name: 'BNB', chain: 'bnb', address: EVM_NATIVE_ADDRESS, decimals: 18, pic: 'BNB', network: 'BNB Chain' },
  { symbol: 'POL', name: 'Polygon', chain: 'polygon', address: EVM_NATIVE_ADDRESS, decimals: 18, pic: 'POL', network: 'Polygon' },
  { symbol: 'USDC', name: 'USD Coin', chain: 'ethereum', address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', decimals: 6, pic: 'USDC', network: 'Ethereum' },
  { symbol: 'USDT', name: 'Tether', chain: 'ethereum', address: '0xdac17f958d2ee523a42c955bbe6ccc77d2a3ae2b', decimals: 6, pic: 'USDT', network: 'Ethereum' },
  { symbol: 'LINK', name: 'Chainlink', chain: 'ethereum', address: '0x514910771af9ca656af840dff83e8264ecf986ca', decimals: 18, pic: 'LINK', network: 'Ethereum' },
];

function pic(p: Popular): HTMLElement {
  const img = document.createElement('img');
  img.className = 'wapp-pop__pic';
  img.alt = '';
  img.width = 36;
  img.height = 36;
  img.loading = 'lazy';
  img.src = `https://app.hyperliquid.xyz/coins/${encodeURIComponent(p.pic)}.svg`;
  img.addEventListener('error', () => {
    const t = document.createElement('span');
    t.className = 'wapp-pop__pic wapp-pop__pic--txt';
    t.textContent = p.symbol.slice(0, 1);
    img.replaceWith(t);
  });
  return img;
}

/** The list, for an empty wallet. */
export function popularList(): HTMLElement {
  const box = document.createElement('div');
  box.className = 'wapp-pop';
  const note = document.createElement('p');
  note.className = 'wapp-sub wapp-pop__note';
  note.textContent = 'Popular tokens to start with';
  const ul = document.createElement('ul');
  ul.className = 'wapp-pop__list';
  for (const p of POPULAR) {
    const li = document.createElement('li');
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'wapp-pop__row';
    row.setAttribute('aria-label', `Buy ${p.name} (${p.symbol})`);
    const text = document.createElement('span');
    text.className = 'wapp-pop__text';
    const name = document.createElement('strong');
    name.textContent = p.name;
    const sub = document.createElement('small');
    sub.textContent = `${p.symbol} · ${p.network}`;
    text.append(name, sub);
    const buy = document.createElement('span');
    buy.className = 'wapp-row-btn is-buy';
    buy.textContent = 'Buy';
    row.append(pic(p), text, buy);
    row.addEventListener('click', () => requestSwap({ chain: p.chain, address: p.address, symbol: p.symbol, name: p.name, icon: null, decimals: p.decimals, side: 'buy' }));
    li.append(row);
    ul.append(li);
  }
  box.append(note, ul);
  return box;
}
