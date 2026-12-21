/**
 * "Card or Apple Pay" in Deposit, through Circle's Arc Onramp Kit: Circle's own window, shown inside the sheet, takes the payment and does
 * the identity check, then sends USDC on Arc to this wallet. api/_arcOnramp.ts makes the session and holds the key.
 *
 * With a sandbox key no real money moves and only test USDC arrives, so the option is shown only in a browser opened once with
 * /wallet?cardtest=1 (?cardtest=0 hides it again), and every screen says it is a test.
 *
 * Circle's window events only say what the person did. Whether the money came is read from the wallet's own USDC balance on Arc.
 */
import { networkTable } from '../giftcard/networks';

export interface ArcOnrampConfig {
  on: boolean;
  mode: 'sandbox' | 'live';
}
const TEST_KEY = 'aretia:card-test';
const WIDGET = { sandbox: 'https://onramp-sandbox.arc.io', live: 'https://onramp.arc.io' } as const;
const POLL_MS = 6000;
const POLL_FOR_MS = 30 * 60_000;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const post = async <T>(payload: unknown): Promise<T> => {
  const res = await fetch('/api/arc-onramp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.message ?? 'Buying with a card is not available right now.');
  return data;
};

/** Whether this browser asked for the test, remembering ?cardtest=1 and forgetting it on ?cardtest=0. */
export function cardTestAsked(search: string = location.search, store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage): boolean {
  try {
    const q = new URLSearchParams(search).get('cardtest');
    if (q === '1') store.setItem(TEST_KEY, '1');
    else if (q === '0') store.removeItem(TEST_KEY);
    return store.getItem(TEST_KEY) === '1';
  } catch {
    return false;
  }
}

/** Whether the option may be shown: always when live, only in a browser that asked for it in the sandbox. Pure. */
export const arcOnrampShown = (cfg: ArcOnrampConfig | null, testAsked: boolean): boolean => !!cfg?.on && (cfg.mode === 'live' || (cfg.mode === 'sandbox' && testAsked));

let configOnce: Promise<ArcOnrampConfig | null> | null = null;
/** The settings when the option may be shown here, else null (asked once per page). */
export function arcOnrampConfig(): Promise<ArcOnrampConfig | null> {
  configOnce ??= post<ArcOnrampConfig>({ action: 'config' }).then((c) => (arcOnrampShown(c, cardTestAsked()) ? c : null)).catch(() => null);
  return configOnce;
}

/** What to say when Circle's window ends without a purchase. Pure. */
export function notCompletedText(code: string): string {
  if (code === 'CANCELED_BY_CUSTOMER') return 'Cancelled. Nothing was bought.';
  if (code === 'NO_PAYMENT_OPTIONS') return 'Circle has no way to pay by card in your country yet.';
  if (code === 'CUSTOMER_PENDING_REVIEW') return 'Circle is still checking your details. Try again later.';
  if (code === 'CUSTOMER_REJECTED') return 'Circle could not approve this purchase.';
  if (code === 'SESSION_TIMEOUT') return 'This took too long and timed out. Start again.';
  return 'The purchase did not finish. Check with your bank before paying again.';
}

/** The wallet's USDC on Arc, in units of 0.000001, or null when it cannot be read. */
export async function arcUsdc(wallet: string, sandbox: boolean, fetchImpl: typeof fetch = fetch): Promise<bigint | null> {
  const net = networkTable(sandbox).find((n) => n.key === 'arc');
  if (!net?.usdc) return null;
  const data = `0x70a08231${wallet.slice(2).toLowerCase().padStart(64, '0')}`;
  for (const url of net.rpc) {
    try {
      const res = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: net.usdc, data }, 'latest'] }) });
      const out = ((await res.json()) as { result?: unknown }).result;
      if (typeof out === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(out)) return BigInt(out);
    } catch {
      // the next node
    }
  }
  return null;
}
const usd = (units: bigint): string => (Number(units) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The screen with Circle's window in it. Call `close` when leaving it. */
export function arcOnrampPanel(o: { wallet: string; cfg: ArcOnrampConfig; onArrived: () => void }): { el: HTMLElement; close: () => void } {
  const sandbox = o.cfg.mode === 'sandbox';
  const root = el('div', 'wdep__card');
  if (sandbox) root.append(el('p', 'wdep__warn wdep__test', 'Test mode: no real money. Do not enter your real card or ID. The USDC that arrives is test money with no value.'));
  const note = el('p', 'wdep__fine', 'Opening Circle…');
  note.setAttribute('role', 'status');
  const host = el('div', 'wdep__frame');
  const again = el('button', 'wapp__btn wapp__btn--primary wdep__wide', 'Start again');
  again.type = 'button';
  again.hidden = true;
  root.append(note, host, again, el('p', 'wdep__fine', `Circle takes the payment and checks your ID; Aretia never sees your card. USDC is sent to your wallet on Arc: ${o.wallet.slice(0, 6)}…${o.wallet.slice(-4)}`));

  let closed = false;
  let widget: { close: () => void } | null = null;
  let before: bigint | null = null;
  let watching = false;

  const stopWith = (text: string): void => {
    note.textContent = text;
    again.hidden = false;
  };
  const watch = async (): Promise<void> => {
    if (watching) return;
    watching = true;
    const until = Date.now() + POLL_FOR_MS;
    while (!closed && Date.now() < until) {
      const now = await arcUsdc(o.wallet, sandbox);
      if (closed) return;
      if (now !== null && before !== null && now > before) {
        note.textContent = `${usd(now - before)} ${sandbox ? 'test ' : ''}USDC arrived in your wallet on Arc.`;
        o.onArrived();
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    if (!closed) note.textContent = 'Not here yet. Circle emails you when it is sent; it goes to your wallet even if you close this.';
  };

  const start = async (): Promise<void> => {
    again.hidden = true;
    note.textContent = 'Opening Circle…';
    widget?.close();
    widget = null;
    try {
      const [{ createOnrampKit }, { session }, held] = await Promise.all([
        import('@circle-fin/onramp-kit'),
        post<{ session: never }>({ action: 'session', wallet: o.wallet }),
        arcUsdc(o.wallet, sandbox),
      ]);
      if (closed) return;
      before = held;
      widget = createOnrampKit({ widgetBaseUrl: WIDGET[o.cfg.mode] }).mountIframe({
        session,
        container: host,
        title: 'Buy USDC with a card, by Circle',
        onInitializationSuccess: () => {
          note.textContent = 'Finish the purchase below.';
        },
        onInitializationError: () => stopWith('Circle could not open here. Nothing was charged.'),
        onDepositSubmitted: () => {
          note.textContent = before === null ? 'Sent to Circle. Your USDC goes to your wallet on Arc once the payment clears.' : 'Sent to Circle. Waiting for your USDC to arrive…';
          if (before !== null) void watch();
        },
        onDepositNotCompleted: ({ code }: { code: string }) => stopWith(notCompletedText(code)),
      });
    } catch (e) {
      if (!closed) stopWith(e instanceof Error && e.message.length < 120 ? e.message : 'Circle could not open here. Nothing was charged.');
    }
  };
  again.addEventListener('click', () => void start());
  void start();
  return {
    el: root,
    close: () => {
      closed = true;
      widget?.close();
      widget = null;
    },
  };
}
