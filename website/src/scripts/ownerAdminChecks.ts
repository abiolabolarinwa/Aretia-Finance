/**
 * The owner's side of the Aretia check (the lemon-green check mark beside a token's name), on the private owner page: give it to a
 * token, see every token that has it, and take it away. The server checks the owner on every action (api/_tokenChecks.ts answers 404 to
 * anyone else); nothing here is trusted. Changes reach the site within about a minute (the public list is cached for 60 seconds).
 */
const API = '/api/swings-checks';
const CHAINS: readonly { id: string; name: string }[] = [
  { id: 'solana', name: 'Solana' },
  { id: 'ethereum', name: 'Ethereum' },
  { id: 'bnb', name: 'BNB Chain' },
  { id: 'polygon', name: 'Polygon' },
  { id: 'base', name: 'Base' },
  { id: 'robinhood', name: 'Robinhood Chain' },
];
const EXPLORER: Readonly<Record<string, string>> = {
  solana: 'https://solscan.io/token/',
  ethereum: 'https://etherscan.io/token/',
  bnb: 'https://bscscan.com/token/',
  polygon: 'https://polygonscan.com/token/',
  base: 'https://basescan.org/token/',
  robinhood: 'https://robinhoodchain.blockscout.com/token/',
};

interface Row {
  chain: string;
  address: string;
  granted_at: number;
  granted_by: string;
  note: string | null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

export function checksSection(token: string): HTMLElement {
  const box = el('section', undefined, 'oa-section');
  box.id = 'oa-checks';
  box.append(el('h2', 'Aretia check', 'oa-section-title'));
  box.append(
    el(
      'p',
      'The lemon-green check beside a token’s name, everywhere on Aretia (website and app). Only you can give or remove it. Give it only after you have checked the token yourself: fixed supply, mint and freeze powers given up, the project link and creator match, and a locked pool. It is never sold.',
      'oa-lead',
    ),
  );
  const status = el('p', undefined, 'oa-status');
  status.setAttribute('role', 'status');

  const call = async (payload: Record<string, unknown>): Promise<unknown> => {
    const res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(payload) });
    const out = (await res.json().catch(() => null)) as { message?: string; error?: string; upstream?: number } | null;
    if (!res.ok) {
      // Say what the server said, so a missing table, a refused sign-in and a server error can be told apart.
      const why = out?.message ?? (res.status === 404 ? 'The server did not accept this sign-in as the owner. Sign out, sign in again with the owner wallet and retry.' : `The server answered ${out?.upstream ?? res.status}${out?.error ? ` (${out.error})` : ''}.`);
      throw new Error(why);
    }
    return out;
  };
  const fail = (e: unknown): void => {
    status.textContent = e instanceof Error ? e.message : 'That did not work.';
    status.classList.add('is-bad');
  };

  // Give the check
  const form = el('form', undefined, 'oa-card oa-card--wide');
  form.append(el('h2', 'Give the check'));
  const chain = el('select');
  chain.setAttribute('aria-label', 'Network');
  for (const c of CHAINS) {
    const o = el('option', c.name);
    o.value = c.id;
    chain.append(o);
  }
  const address = el('input');
  address.type = 'text';
  address.placeholder = 'Token address';
  address.setAttribute('aria-label', 'Token address');
  address.autocomplete = 'off';
  address.spellcheck = false;
  const note = el('input');
  note.type = 'text';
  note.placeholder = 'Private note (optional): what you checked';
  note.setAttribute('aria-label', 'Private note');
  note.maxLength = 300;
  const give = el('button', 'Give the check', 'oa-btn oa-btn--primary');
  give.type = 'submit';
  const row = el('div', undefined, 'oa-row');
  row.append(chain, address, note, give);
  form.append(row);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const a = address.value.trim();
    if (!a) return fail(new Error('Paste the token address first.'));
    give.disabled = true;
    status.classList.remove('is-bad');
    status.textContent = 'Giving the check…';
    void call({ op: 'admin-add', chain: chain.value, address: a, note: note.value })
      .then(() => {
        address.value = '';
        note.value = '';
        return load();
      })
      .then(() => {
        status.textContent = 'Done. It shows on the site within about a minute.';
      }, fail)
      .finally(() => {
        give.disabled = false;
      });
  });

  const list = el('div', undefined, 'oa-card oa-card--wide');
  box.append(status, form, list);

  async function load(): Promise<void> {
    try {
      const data = (await call({ op: 'admin-list' })) as { checks: Row[] };
      list.replaceChildren(el('h2', `Tokens with the check (${data.checks.length})`));
      if (data.checks.length === 0) list.append(el('p', 'No token has the check yet.', 'oa-empty'));
      for (const r of data.checks) {
        const item = el('div', undefined, 'oa-tp');
        const head = el('p', undefined, 'oa-tp-head');
        const a = el('a', r.address);
        a.href = `${EXPLORER[r.chain] ?? ''}${r.address}`;
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
        head.append(el('strong', CHAINS.find((c) => c.id === r.chain)?.name ?? r.chain), document.createTextNode(' · '), a);
        item.append(head, el('p', `Given ${new Date(r.granted_at).toLocaleString()}${r.note ? ` · ${r.note}` : ''}`, 'oa-note'));
        const remove = el('button', 'Remove the check', 'oa-btn');
        remove.type = 'button';
        remove.addEventListener('click', () => {
          if (!window.confirm('Remove the Aretia check from this token? It disappears from the site within about a minute.')) return;
          remove.disabled = true;
          void call({ op: 'admin-remove', chain: r.chain, address: r.address }).then(load, (e: unknown) => {
            fail(e);
            remove.disabled = false;
          });
        });
        item.append(remove);
        list.append(item);
      }
    } catch (e) {
      fail(e);
    }
  }
  void load();
  return box;
}
