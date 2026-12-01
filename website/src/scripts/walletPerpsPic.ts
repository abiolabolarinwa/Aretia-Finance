/** Perps coin pictures, shared by the Perps page and the perps part of Activity. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** The market's picture from Hyperliquid's own coin icons, with its letters underneath if the picture does not load. */
export function coinPic(coin: string, size: number): HTMLElement {
  const wrap = el('span', 'wpp-pic');
  wrap.style.width = `${size}px`;
  wrap.style.height = `${size}px`;
  const letters = el('span', 'wpp-pic__letters', coin.replace(/^k/, '').slice(0, 3));
  wrap.append(letters);
  const img = el('img');
  img.alt = '';
  img.width = size;
  img.height = size;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.src = `https://app.hyperliquid.xyz/coins/${encodeURIComponent(coin)}.svg`;
  img.addEventListener('load', () => wrap.classList.add('has-img'), { once: true });
  img.addEventListener('error', () => img.remove(), { once: true });
  wrap.append(img);
  return wrap;
}
