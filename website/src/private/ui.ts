/**
 * The Private mode window, opened from the top bar's More menu. It uses the Ethereum-style wallet the person is already
 * connected with, makes their private (Railgun) wallet on this device from one signature, and moves USDC in: Aretia's 5%,
 * then the shield. Everything shown is set with textContent. The Railgun engine loads only when the person goes ahead.
 */
import { fromSmallestUnit, toSmallestUnit } from '../scripts/walletTools';
import { checkEntry, entryBreakdown, PRIVATE_CHAIN_IDS, privateModeEnabled, USDC_DECIMALS, type PrivateChainId } from './core';
import { allowanceCall, entryCalls, feeAlreadyPaid, forgetFeePaid, rememberFeePaid } from './flow';

const ENABLED = privateModeEnabled(import.meta.env.PUBLIC_PRIVATE_MODE_ENABLED);
const STYLE_ID = 'aretia-private-style';
const CSS = `
.apm{width:min(30rem,calc(100vw - 2rem));max-height:calc(100dvh - 2rem);padding:0;border:1px solid rgba(255,255,255,.12);border-radius:20px;color:#f4f4f6;background:#0f1014;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:auto;font-family:inherit}
.apm::backdrop{background:rgba(0,0,0,.6)}
.apm__body{padding:1.25rem}
.apm__top{display:flex;align-items:center;justify-content:space-between;margin-bottom:.6rem}
.apm__top b{font-size:.72rem;letter-spacing:.06em;text-transform:uppercase;color:#9a9aa6}
.apm__x{width:44px;height:44px;margin:-.5rem -.6rem -.5rem 0;border:0;border-radius:50%;background:none;color:inherit;font-size:1.4rem;cursor:pointer}
.apm h2{margin:0 0 .3rem;font-size:1.3rem}
.apm p{margin:.35rem 0;font-size:.88rem;line-height:1.45;color:#b4b4be}
.apm__chips{display:flex;gap:.4rem;margin:.9rem 0}
.apm__chip{min-height:44px;padding:0 1rem;border:1.5px solid rgba(255,255,255,.2);border-radius:999px;background:none;color:inherit;font:600 .85rem inherit;font-family:inherit;cursor:pointer}
.apm__chip[aria-pressed='true']{background:#fff;color:#0f1014;border-color:#fff}
.apm__addr{display:block;margin:.5rem 0;padding:.6rem .7rem;border-radius:12px;background:#1a1b21;font:.75rem ui-monospace,monospace;overflow-wrap:anywhere}
.apm label{display:grid;gap:.3rem;margin-top:.8rem;font-size:.84rem;font-weight:600}
.apm input{min-height:46px;padding:.55rem .75rem;border:1px solid rgba(255,255,255,.2);border-radius:12px;background:#1a1b21;color:inherit;font:1rem inherit;font-family:inherit}
.apm__fees{display:grid;grid-template-columns:1fr auto;gap:.3rem .8rem;margin:.9rem 0 0;padding:.75rem .85rem;border-radius:12px;background:#1a1b21;font-size:.84rem}
.apm__fees dt{color:#9a9aa6}.apm__fees dd{margin:0;text-align:right;font-variant-numeric:tabular-nums}
.apm__fees .apm__net{font-weight:700;color:#fff}
.apm__err{min-height:1.2em;margin:.5rem 0 0;font-size:.8rem;color:#ff8a80}
.apm__steps{margin:.6rem 0 0;padding-left:1.1rem;font-size:.84rem;color:#b4b4be}
.apm__steps li[data-s='done']{color:#7ee2a8}.apm__steps li[data-s='now']{color:#fff;font-weight:600}
.apm__go{width:100%;min-height:48px;margin-top:1rem;border:0;border-radius:999px;background:#2f6bff;color:#fff;font:600 .95rem inherit;font-family:inherit;cursor:pointer}
.apm__go[disabled]{opacity:.55;cursor:default}
.apm :focus-visible{outline:2px solid #7aa2ff;outline-offset:2px}
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const usd = (raw: bigint): string => `${fromSmallestUnit(raw, USDC_DECIMALS)} USDC`;

async function jsonRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const b = (await r.json()) as { result?: unknown; error?: { message?: string } };
  if (b.error) throw new Error(b.error.message ?? 'The network refused the request.');
  return b.result;
}

export function openPrivateMode(): void {
  if (!document.getElementById(STYLE_ID)) {
    const s = el('style');
    s.id = STYLE_ID;
    s.textContent = CSS;
    document.head.append(s);
  }
  const dlg = el('dialog', 'apm');
  dlg.setAttribute('aria-label', 'Private mode');
  const body = el('div', 'apm__body');
  dlg.append(body);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();

  const top = (): HTMLElement => {
    const t = el('div', 'apm__top');
    const x = el('button', 'apm__x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => dlg.close());
    t.append(el('b', '', 'Private mode'), x);
    return t;
  };

  if (!ENABLED) {
    body.append(top(), el('h2', '', 'Private mode is coming soon'), el('p', '', 'Move and trade your money privately, with your keys staying on your device. We will let you know when it opens.'));
    return;
  }

  let chain: PrivateChainId = PRIVATE_CHAIN_IDS[0];
  const err = el('p', 'apm__err');
  err.setAttribute('role', 'alert');

  // ---- Step 1: what it is, the fees, the network, then one signature.
  const intro = (): void => {
    body.replaceChildren(top(), el('h2', '', 'Go private'));
    body.append(
      el('p', '', 'Your private balance hides what you hold, who you pay and how much. It runs on Railgun, and your private wallet is made on this device from one signature: Aretia never sees its keys.'),
      el('p', '', 'Moving money in costs 5% (Aretia) plus 0.25% (Railgun). Moving it into Private mode is public; what you do after that is not.'),
    );
    const chips = el('div', 'apm__chips');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Network');
    for (const c of PRIVATE_CHAIN_IDS) {
      const b = el('button', 'apm__chip', c === 'polygon' ? 'Polygon' : 'Ethereum');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(c === chain));
      b.addEventListener('click', () => {
        chain = c;
        chips.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      });
      chips.append(b);
    }
    const go = el('button', 'apm__go', 'Open my private wallet');
    go.type = 'button';
    go.addEventListener('click', () => void open(go));
    body.append(chips, go, err);
  };

  const open = async (go: HTMLButtonElement): Promise<void> => {
    err.textContent = '';
    const { pageEvmSession, openConnect, whenReady } = await import('../giftcard/wallet');
    const s = await pageEvmSession();
    const account = s.account;
    if (!account || !s.adapter) {
      dlg.close();
      openConnect();
      return;
    }
    go.disabled = true;
    go.textContent = 'Check your wallet: sign twice';
    try {
      const engine = await import('./engine');
      const hex = (m: string): string => '0x' + [...new TextEncoder().encode(m)].map((b) => b.toString(16).padStart(2, '0')).join('');
      const sign = (m: string): Promise<string> => whenReady(() => s.adapter!.signMessage(hex(m), account));
      go.textContent = 'Opening your private wallet…';
      const pw = await engine.openPrivateWallet(sign, chain);
      moveIn(account, pw.address, sign);
    } catch (e) {
      err.textContent = e instanceof Error ? e.message : 'Could not open your private wallet. Try again.';
      go.disabled = false;
      go.textContent = 'Open my private wallet';
    }
  };

  // ---- Step 2: the private address and moving USDC in.
  const moveIn = (account: string, zk: string, sign: (m: string) => Promise<string>): void => {
    body.replaceChildren(top(), el('h2', '', 'Your private wallet'));
    const addr = el('code', 'apm__addr', zk);
    const copy = el('button', 'apm__chip', 'Copy private address');
    copy.type = 'button';
    copy.addEventListener('click', () => void navigator.clipboard.writeText(zk).then(() => (copy.textContent = 'Copied')));
    const label = el('label', '', 'Move USDC in');
    const input = el('input');
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.placeholder = '0.00';
    label.append(input);
    const fees = el('dl', 'apm__fees');
    const go = el('button', 'apm__go', 'Move into Private mode');
    go.type = 'button';
    body.append(el('p', '', 'Others can pay this private address without seeing your balance.'), addr, copy, label, fees, go, err);

    const amountOf = (): bigint => BigInt(toSmallestUnit(input.value.trim() || '0', USDC_DECIMALS) ?? '0');
    const paint = (): void => {
      const b = entryBreakdown(amountOf());
      fees.replaceChildren();
      for (const [k, v, cls] of [
        ['Aretia fee (5%)', usd(b.aretiaFee), ''],
        ['Railgun fee (0.25%)', usd(b.railgunFee), ''],
        ['Reaches your private balance', usd(b.received), 'apm__net'],
      ] as const) {
        fees.append(el('dt', cls, k), el('dd', cls, v));
      }
    };
    input.addEventListener('input', paint);
    paint();

    go.addEventListener('click', async () => {
      err.textContent = '';
      const amount = amountOf();
      go.disabled = true;
      try {
        const [{ pageEvmSession, whenReady }, engine] = await Promise.all([import('../giftcard/wallet'), import('./engine')]);
        const net = engine.net(chain);
        const balRaw = await jsonRpc(net.rpc[0], 'eth_call', [{ to: net.usdc, data: '0x70a08231' + account.slice(2).toLowerCase().padStart(64, '0') }, 'latest']);
        const problem = checkEntry(amount, BigInt(String(balRaw)));
        if (problem) throw new Error(problem);
        const s = await pageEvmSession();
        const a = s.adapter;
        if (!a || s.account?.toLowerCase() !== account.toLowerCase()) throw new Error('The account selected in your wallet changed. Open Private mode again.');
        if ((await a.getChainId()) !== net.evmChainId) await a.switchChain(net.evmChainId);
        if ((await a.getChainId()) !== net.evmChainId) throw new Error(`Switch your wallet to ${net.name} and try again.`);
        const railgun = await engine.railgunContract(chain);
        const allowance = BigInt(String(await jsonRpc(net.rpc[0], 'eth_call', [allowanceCall(net, account, railgun), 'latest'])));
        const b = entryBreakdown(amount);
        go.textContent = 'Check your wallet: sign to prepare the move';
        const shield = await engine.shieldTx(sign, chain, zk, net.usdc, b.shielded);
        const paid = feeAlreadyPaid(localStorage, chain, account, amount);
        const calls = entryCalls(net, account, railgun, amount, allowance, shield, paid);
        const steps = el('ol', 'apm__steps');
        const items = calls.map((c) => steps.appendChild(el('li', '', c.label)));
        go.after(steps);
        const chainHex = '0x' + net.evmChainId.toString(16);
        const req = (c: { to: string; data: string }) => ({ from: account, to: c.to, data: c.data, value: '0x0', chainId: chainHex });
        const wait = async (hash: string): Promise<void> => {
          for (let i = 0; i < 90; i++) {
            const r = (await jsonRpc(net.rpc[0], 'eth_getTransactionReceipt', [hash]).catch(() => null)) as { status?: string } | null;
            if (r?.status === '0x1') return;
            if (r?.status) throw new Error('The network refused the transaction. Nothing more was sent.');
            await new Promise((ok) => setTimeout(ok, 2500));
          }
          throw new Error('The network is slow to confirm. Check your wallet activity before trying again.');
        };
        let batched = false;
        if (a.sendBatch && a.allowBatch !== false && (await a.supportsBatch?.(net.evmChainId, account).catch(() => false))) {
          go.textContent = 'Confirm once in your wallet';
          items.forEach((li) => (li.dataset.s = 'now'));
          try {
            await whenReady(() => a.sendBatch!(net.evmChainId, account, calls.map(req) as never));
            batched = true;
          } catch (e) {
            if ((e as { code?: string }).code !== 'not-enabled') throw e;
          }
        }
        if (!batched) {
          for (const [i, c] of calls.entries()) {
            items[i].dataset.s = 'now';
            go.textContent = `Confirm in your wallet (${i + 1} of ${calls.length})`;
            await wait(await whenReady(() => a.sendTransaction(req(c) as never)));
            items[i].dataset.s = 'done';
            if (c.label.startsWith('Aretia fee')) rememberFeePaid(localStorage, chain, account, amount);
          }
        }
        items.forEach((li) => (li.dataset.s = 'done'));
        forgetFeePaid(localStorage);
        go.textContent = 'Done';
        err.textContent = '';
        body.append(el('p', '', `${usd(b.received)} is on its way to your private balance. Railgun checks new deposits first, which usually takes about an hour, before they can be used privately.`));
      } catch (e) {
        err.textContent = e instanceof Error ? e.message : 'Something went wrong. Nothing more was sent.';
        go.disabled = false;
        go.textContent = 'Move into Private mode';
      }
    });
  };

  intro();
}
