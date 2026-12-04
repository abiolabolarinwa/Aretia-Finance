/**
 * "Pay by card" in the perps Add funds sheet: buy USDC with a debit or credit card through Crossmint Onramp, delivered as native USDC
 * on the deposit network to this same wallet (api/_cardBuy.ts makes the order and holds the secret key).
 *
 * Crossmint's card form is its own page, shown here in a frame (the page its React component also shows): Aretia never sees card
 * details. Crossmint may ask the wallet to sign a message proving it is yours, and may ask for identity checks inside its form.
 */

interface Eip1193 {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}
interface CardConfig {
  on: boolean;
  env: 'production' | 'staging';
  clientKey: string;
  min: number;
  max: number;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const EMAIL_KEY = 'aretia:card-email';
let configOnce: Promise<CardConfig | null> | null = null;

const post = async <T>(payload: unknown): Promise<T> => {
  const res = await fetch('/api/card-buy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.message ?? 'Paying by card is not available right now.');
  return data;
};

/** Whether card payments are switched on (asked once per page). */
export function cardConfig(): Promise<CardConfig | null> {
  configOnce ??= post<CardConfig>({ action: 'config' }).catch(() => null);
  return configOnce;
}

/** Crossmint's embedded checkout page for an order (the address its own SDK builds). */
export function checkoutUrl(cfg: Pick<CardConfig, 'env' | 'clientKey'>, orderId: string, clientSecret: string, email: string): string {
  const base = cfg.env === 'production' ? 'https://www.crossmint.com' : 'https://staging.crossmint.com';
  const q = new URLSearchParams({
    orderId,
    clientSecret,
    payment: JSON.stringify({ receiptEmail: email, crypto: { enabled: false }, fiat: { enabled: true }, defaultMethod: 'fiat' }),
    apiKey: cfg.clientKey,
  });
  return `${base}/sdk/2024-03-05/embedded-checkout?${q}`;
}

export function cardPanel(o: { account: string; provider: Eip1193; cfg: CardConfig; onArrived: () => void; onClose: () => void }): HTMLElement {
  const wrap = el('div', 'wpp-funds__swap wpp-card');
  const title = el('strong', 'wpp-funds__swap-title', 'Pay by card');
  const sub = el('p', 'wpp-funds__have', 'Debit or credit card, Apple Pay or Google Pay. USDC arrives in this wallet, ready to add.');
  const emailIn = el('input', 'wapp__input');
  emailIn.type = 'email';
  emailIn.autocomplete = 'email';
  emailIn.placeholder = 'Email for your receipt';
  emailIn.setAttribute('aria-label', 'Email for your receipt');
  try {
    emailIn.value = localStorage.getItem(EMAIL_KEY) ?? '';
  } catch {
    // private mode
  }
  const amountWrap = el('label', 'wpp-funds__swap-amount');
  const amountIn = el('input', 'wapp__input');
  amountIn.inputMode = 'decimal';
  amountIn.placeholder = String(Math.max(o.cfg.min, 50));
  amountIn.setAttribute('aria-label', 'Amount in US dollars');
  amountWrap.append(el('span', 'wpp-funds__swap-unit', '$'), amountIn, el('span', 'wpp-funds__swap-unit', 'USD'));
  const quick = el('div', 'wpp-funds__swap-chips');
  for (const v of [25, 50, 100, 250]) {
    const b = el('button', 'wpp-tk__chip', `$${v}`);
    b.type = 'button';
    b.addEventListener('click', () => {
      amountIn.value = String(v);
      check();
    });
    quick.append(b);
  }
  const go = el('button', 'wpp-tk__go is-funds-go', 'Continue to payment');
  go.type = 'button';
  const note = el('p', 'wpp-tk__status');
  note.setAttribute('role', 'status');
  const fine = el('p', 'wpp-funds__have', `Payments by Crossmint. $${o.cfg.min}–$${o.cfg.max.toLocaleString('en-US')} a day; Crossmint may ask for ID. Fees are shown before you pay.`);
  const frameHost = el('div', 'wpp-card__frame');
  const back = el('button', 'wpp-funds__swap-open', 'Back');
  back.type = 'button';
  back.addEventListener('click', () => o.onClose());

  const amountOk = (): string | null => {
    const n = Number(amountIn.value.replace(/[$,\s]/g, ''));
    return Number.isFinite(n) && n >= o.cfg.min && n <= o.cfg.max && /^\d+(\.\d{1,2})?$/.test(String(n)) ? String(n) : null;
  };
  const emailOk = (): boolean => /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(emailIn.value.trim());
  const check = (): void => {
    go.disabled = !amountOk() || !emailOk();
    note.textContent = amountIn.value.trim() && !amountOk() ? `Enter between $${o.cfg.min} and $${o.cfg.max.toLocaleString('en-US')}.` : '';
  };
  amountIn.addEventListener('input', check);
  emailIn.addEventListener('input', check);

  let stopped = false;
  const follow = async (orderId: string): Promise<void> => {
    for (let i = 0; i < 360 && !stopped && wrap.isConnected; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      let s: { phase: string | null; payment: string | null; delivery: string | null };
      try {
        s = await post({ action: 'status', orderId });
      } catch {
        continue;
      }
      if (s.phase === 'completed') {
        note.textContent = 'Paid. Your USDC has arrived in this wallet.';
        o.onArrived();
        return;
      }
      if (s.phase === 'delivery') note.textContent = 'Paid. Sending your USDC…';
      else if (s.payment === 'failed') note.textContent = 'The payment did not go through. You were not charged; try another card.';
    }
  };

  go.addEventListener('click', () => {
    const amount = amountOk();
    const email = emailIn.value.trim();
    if (!amount || !emailOk()) return;
    try {
      localStorage.setItem(EMAIL_KEY, email);
    } catch {
      // private mode
    }
    go.disabled = true;
    note.textContent = 'Starting…';
    void (async (): Promise<void> => {
      const order = await post<{ orderId: string; clientSecret: string; verify: string | null }>({ action: 'order', email, wallet: o.account, amount });
      if (order.verify) {
        // Crossmint asks the wallet to prove it is yours (larger amounts). A signature only: it cannot move funds.
        note.textContent = 'Sign the message in your wallet to confirm it is yours (free, not a transaction)…';
        const signature = String(await o.provider.request({ method: 'personal_sign', params: [order.verify, o.account] }));
        await post({ action: 'prove', email, wallet: o.account, signature });
      }
      const frame = el('iframe');
      frame.src = checkoutUrl(o.cfg, order.orderId, order.clientSecret, email);
      frame.title = 'Card payment by Crossmint';
      frame.allow = 'payment *';
      frame.setAttribute('referrerpolicy', 'origin');
      frameHost.replaceChildren(frame);
      // Crossmint's page tells its height; follow it so the form never scrolls inside the frame.
      const onMsg = (e: MessageEvent): void => {
        if (!/^https:\/\/(www|staging)\.crossmint\.com$/.test(e.origin)) return;
        const d = e.data as { event?: string; type?: string; data?: { height?: number }; payload?: { height?: number } } | null;
        const h = d?.data?.height ?? d?.payload?.height;
        if ((d?.event ?? d?.type) === 'ui:height.changed' && typeof h === 'number' && h > 200) frame.style.height = `${Math.ceil(h)}px`;
      };
      window.addEventListener('message', onMsg);
      wrap.classList.add('is-paying');
      note.textContent = 'Complete the payment below.';
      void follow(order.orderId).finally(() => window.removeEventListener('message', onMsg));
    })().catch((e: unknown) => {
      const m = e instanceof Error ? e.message : String(e ?? '');
      note.textContent = /reject|denied|cancel/i.test(m) ? 'Cancelled in your wallet. Nothing was charged.' : m.slice(0, 200);
      go.disabled = false;
    });
  });
  const stop = new MutationObserver(() => {
    if (!wrap.isConnected) {
      stopped = true;
      stop.disconnect();
    }
  });
  queueMicrotask(() => wrap.parentElement && stop.observe(wrap.parentElement, { childList: true }));

  wrap.append(title, sub, emailIn, amountWrap, quick, go, note, frameHost, fine, back);
  check();
  return wrap;
}
