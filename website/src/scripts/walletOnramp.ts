/**
 * Buy or sell crypto with cash: one button each, at the top of Pay > Cash out or top up. The first provider the server has set
 * up is used: Onramper (an aggregator of many providers, api/_onramp.ts) if Aretia subscribes to it, otherwise Transak
 * (api/_transak.ts). The crypto goes to the person's own connected wallet, which the server writes into the provider's link;
 * Aretia never sees a card or a document and holds nothing. With no provider set up, nothing is drawn.
 */
interface Provider {
  api: string;
  /** The only addresses the returned link may start with. */
  hosts: readonly string[];
}
const PROVIDERS: readonly Provider[] = [
  { api: '/api/swings-onramp', hosts: ['https://buy.onramper.com'] },
  { api: '/api/swings-transak', hosts: ['https://global.transak.com', 'https://global-stg.transak.com'] },
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

async function call(api: string, payload: Record<string, unknown>): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const res = await fetch(api, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = ((await res.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  return { ok: res.ok, data };
}

export interface OnrampWallets {
  solana(): string | null;
  evm(): string | null;
}

export function mountOnramp(panel: HTMLElement, wallets: OnrampWallets): void {
  const card = el('div', undefined, 'wapp__card wapp-onramp');
  card.hidden = true;
  panel.prepend(card);

  card.append(el('h2', 'Buy or sell crypto with cash', 'wapp__h2'));
  card.append(
    el(
      'p',
      'Pay by card, bank transfer or a local method in your country, or sell to your bank. You see the options that work where you are. The provider checks your identity and takes the payment on its own page; the crypto arrives in your connected wallet.',
      'wapp__fine',
    ),
  );
  const row = el('div', undefined, 'wapp__row wapp-onramp__row');
  const buy = el('button', 'Buy crypto', 'wapp__btn wapp__btn--primary');
  const sell = el('button', 'Sell crypto', 'wapp__btn');
  buy.type = 'button';
  sell.type = 'button';
  row.append(buy, sell);
  const note = el('p', '', 'wapp__fine');
  note.setAttribute('role', 'status');
  card.append(row, note);
  card.append(el('p', 'Fees and availability depend on the provider and your country, and are shown before you pay. Aretia does not hold your money.', 'wapp__fine'));

  let provider: Provider | null = null;
  const open = (mode: 'buy' | 'sell'): void => {
    if (!provider) return;
    const p = provider;
    const solana = wallets.solana();
    const evm = wallets.evm();
    if (!solana && !evm) {
      note.textContent = 'Connect a wallet first, so the crypto goes to your own wallet.';
      return;
    }
    // Opened now, while the tap still counts as the person's own action (a window opened after waiting is blocked), and pointed at the link when it is ready.
    const win = window.open('about:blank', '_blank');
    note.textContent = 'Opening the provider…';
    void call(p.api, { op: 'url', mode, solana, evm })
      .then(({ ok, data }) => {
        let origin: string | null = null;
        try {
          origin = typeof data.url === 'string' ? new URL(data.url).origin : null;
        } catch {
          origin = null;
        }
        const url = origin && p.hosts.includes(origin) ? (data.url as string) : null;
        if (!ok || !url) throw new Error(typeof data.message === 'string' ? data.message : 'The provider could not be opened. Try again later.');
        if (win) {
          win.opener = null;
          win.location.href = url;
        } else window.location.href = url;
        note.textContent = 'The provider opened in a new tab. Come back here when you are done.';
      })
      .catch((e: unknown) => {
        win?.close();
        note.textContent = e instanceof Error ? e.message : 'The provider could not be opened. Try again later.';
      });
  };
  buy.addEventListener('click', () => open('buy'));
  sell.addEventListener('click', () => open('sell'));

  // The first provider that answers "set up" is used; the card stays hidden when none is.
  void (async () => {
    for (const p of PROVIDERS) {
      const on = await call(p.api, { op: 'config' }).then(({ data }) => data.enabled === true).catch(() => false);
      if (on) {
        provider = p;
        card.hidden = false;
        return;
      }
    }
  })();
}
