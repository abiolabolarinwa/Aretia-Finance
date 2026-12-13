/**
 * Social posts, stage one (owner 2026-12-13): the Posts tab of the Social page. People with an @username write short posts, may tag
 * one token (it shows as a card with Buy), like posts, report them, and delete their own. Server: /api/social (api/_social.ts).
 * Text is shown with textContent only: nothing a person writes becomes HTML or a link.
 */
import { ProfileClient } from '../profile/client';
import { browserStorage } from '../swings/history';
import { CHAINS, type ChainId } from '../swings/core/types.js';
import { OPEN_TOKEN_EVENT } from './walletSearch.js';

interface Post {
  id: string;
  body: string;
  at: number;
  author: { username: string | null; displayName: string | null };
  token: { chain: ChainId; address: string; symbol: string } | null;
  likes: number;
  liked: boolean;
  mine: boolean;
}

const MAX = 280;
const REFRESH = 15_000;
const TAG_CHAINS: ChainId[] = ['solana', 'ethereum', 'bnb', 'base', 'polygon'] as ChainId[];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}
const short = (a: string): string => (a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);
function hue(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
  return h;
}

const client = (): ProfileClient => new ProfileClient(browserStorage());
const session = () => client().saved();
/** Posts this person reported: hidden for them at once. */
const reported = new Set<string>();

async function api<T>(payload: Record<string, unknown>, auth = true): Promise<T> {
  const s = auth ? session() : null;
  const res = await fetch('/api/social', { method: 'POST', headers: { 'content-type': 'application/json', ...(s ? { authorization: `Bearer ${s.token}` } : {}) }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!res.ok) throw new Error(data.message ?? (res.status === 503 ? 'Posts are not switched on yet.' : 'Something went wrong. Try again.'));
  return data;
}

export function socialPosts(): { root: HTMLElement; show(): void; hide(): void } {
  const root = el('div', 'wsp');

  // Writing box.
  const box = el('form', 'wsp-box');
  const who = el('span', 'wso-ava');
  const area = el('textarea', 'wsp-text');
  area.placeholder = 'Share a trade idea, a token you like, or what you see in the market…';
  area.maxLength = MAX;
  area.rows = 2;
  area.setAttribute('aria-label', 'Write a post');
  const tagRow = el('div', 'wsp-tagrow');
  tagRow.hidden = true;
  const chainSel = el('select', 'wsp-chain');
  chainSel.setAttribute('aria-label', 'Network of the token');
  for (const c of TAG_CHAINS) {
    const o = el('option', '', CHAINS[c]?.name ?? c);
    o.value = c;
    chainSel.append(o);
  }
  const addr = el('input', 'wsp-addr');
  addr.placeholder = 'Token address';
  addr.setAttribute('aria-label', 'Token address');
  addr.addEventListener('input', () => {
    if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr.value.trim())) chainSel.value = 'solana';
    else if (/^0x/i.test(addr.value.trim()) && chainSel.value === 'solana') chainSel.value = 'ethereum';
  });
  tagRow.append(chainSel, addr);
  const foot = el('div', 'wsp-foot');
  const tagBtn = el('button', 'wsp-ghost', '+ Tag a token');
  tagBtn.type = 'button';
  tagBtn.addEventListener('click', () => {
    tagRow.hidden = !tagRow.hidden;
    tagBtn.textContent = tagRow.hidden ? '+ Tag a token' : 'Remove tag';
    if (tagRow.hidden) addr.value = '';
    else addr.focus();
  });
  const count = el('span', 'wsp-count', `0/${MAX}`);
  const send = el('button', 'wso-buy', 'Post');
  send.type = 'submit';
  const msg = el('p', 'wsp-msg');
  foot.append(tagBtn, count, send);
  const right = el('div', 'wsp-boxmain');
  right.append(area, tagRow, foot, msg);
  box.append(who, right);
  area.addEventListener('input', () => {
    count.textContent = `${[...area.value].length}/${MAX}`;
    msg.textContent = '';
  });

  // Not signed in with a username: one button instead of the box.
  const gate = el('div', 'wsp-gate');
  const gateText = el('p', '', 'Choose your @username to post, like and report.');
  const gateBtn = el('button', 'wso-buy', 'Get my @username');
  gateBtn.type = 'button';
  gateBtn.addEventListener('click', () => {
    void import('../profile/onboard').then(async (m) => {
      await m.askUsername(true);
      paintBox();
      void load();
    });
  });
  gate.append(gateText, gateBtn);

  const note = el('p', 'wsp-note', 'Posts are people’s own views, not financial advice. Never share your recovery phrase; Aretia will never ask for it.');
  const list = el('div', 'wsp-list');
  list.setAttribute('aria-live', 'polite');
  root.append(box, gate, note, list);

  function paintBox(): void {
    const s = session();
    const name = s?.profile.username ?? null;
    box.hidden = !name;
    gate.hidden = !!name;
    if (name) {
      who.textContent = name.slice(0, 2).toUpperCase();
      const h = hue(name);
      who.style.background = `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 70% 40%))`;
    }
  }

  box.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = area.value.trim();
    if (!text) return;
    const tag = !tagRow.hidden && addr.value.trim() ? { chain: chainSel.value, address: addr.value.trim(), symbol: '' } : null;
    send.disabled = true;
    void api<{ post: Post | null }>({ op: 'post', body: text, ...(tag ? { token: tag } : {}) })
      .then((r) => {
        area.value = '';
        addr.value = '';
        tagRow.hidden = true;
        tagBtn.textContent = '+ Tag a token';
        count.textContent = `0/${MAX}`;
        if (r.post) {
          list.querySelector('.wso-empty')?.remove();
          list.prepend(card(r.post));
        }
      })
      .catch((err: Error) => (msg.textContent = err.message))
      .finally(() => (send.disabled = false));
  });

  function card(p: Post): HTMLElement {
    const c = el('article', 'wso-post wsp-post');
    const name = p.author.username ?? 'someone';
    const av = el('span', 'wso-ava', name.slice(0, 2).toUpperCase());
    const h = hue(name);
    av.style.background = `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 70% 40%))`;
    const main = el('div', 'wso-post__main');
    const head = el('div', 'wso-post__head');
    head.append(el('strong', 'wsp-name', `@${name}`), el('span', 'wso-dot', '·'), el('span', 'wso-time', ago(p.at)));
    const text = el('p', 'wsp-body', p.body);
    main.append(head, text);
    if (p.token) {
      const t = p.token;
      const tok = el('div', 'wso-tok');
      const pic = el('span', 'wso-tok__pic');
      const badge = el('img', 'wso-chain');
      badge.src = `/assets/chains/${t.chain}.png`;
      badge.alt = '';
      pic.append(el('span', 'wso-logo is-letters', (t.symbol || '?').slice(0, 2).toUpperCase()), badge);
      const names = el('div', 'wso-tok__names');
      names.append(el('strong', '', t.symbol || short(t.address)), el('span', '', CHAINS[t.chain]?.name ?? t.chain));
      const buy = el('button', 'wso-buy', 'View');
      buy.type = 'button';
      const open = (): void => {
        window.dispatchEvent(new CustomEvent(OPEN_TOKEN_EVENT, { detail: { chain: t.chain, address: t.address, symbol: t.symbol, name: '', icon: null, decimals: null, liquidityUsd: null, priceUsd: null, fresh: false, risk: null } }));
      };
      tok.addEventListener('click', open);
      tok.append(pic, names, buy);
      main.append(tok);
    }
    const acts = el('div', 'wsp-acts');
    const like = el('button', 'wsp-act wsp-like', `♥ ${p.likes}`);
    like.type = 'button';
    like.setAttribute('aria-pressed', String(p.liked));
    like.addEventListener('click', () => {
      if (!session()?.profile.username) return void gateBtn.click();
      const was = like.getAttribute('aria-pressed') === 'true';
      void api<{ likes: number; liked: boolean }>({ op: was ? 'unlike' : 'like', id: p.id })
        .then((r) => {
          like.textContent = `♥ ${r.likes}`;
          like.setAttribute('aria-pressed', String(r.liked));
        })
        .catch(() => {});
    });
    acts.append(like);
    if (p.mine) {
      const del = el('button', 'wsp-act', 'Delete');
      del.type = 'button';
      del.addEventListener('click', () => {
        if (!confirm('Delete this post?')) return;
        void api({ op: 'delete', id: p.id }).then(() => c.remove()).catch(() => {});
      });
      acts.append(del);
    } else {
      const rep = el('button', 'wsp-act', 'Report');
      rep.type = 'button';
      rep.addEventListener('click', () => {
        if (!session()?.profile.username) return void gateBtn.click();
        const pick = el('div', 'wsp-reasons');
        for (const [k, label] of [['scam', 'Scam'], ['spam', 'Spam'], ['abuse', 'Abuse'], ['other', 'Other']] as const) {
          const b = el('button', 'wso-chip', label);
          b.type = 'button';
          b.addEventListener('click', () => {
            void api({ op: 'report', id: p.id, reason: k })
              .then(() => {
                reported.add(p.id);
                c.replaceChildren(el('p', 'wsp-done', 'Reported. Thank you: you will not see this post again.'));
              })
              .catch(() => {});
          });
          pick.append(b);
        }
        rep.replaceWith(pick);
      });
      acts.append(rep);
    }
    main.append(acts);
    c.append(av, main);
    return c;
  }

  let timer: ReturnType<typeof setInterval> | null = null;
  let loaded = false;
  async function load(): Promise<void> {
    if (document.visibilityState !== 'visible' || !root.isConnected || root.querySelector('.wsp-reasons') || root.contains(document.activeElement) && document.activeElement !== document.body && loaded) return;
    try {
      const r = await api<{ posts: Post[] }>({ op: 'feed', limit: 40 });
      list.replaceChildren(...(r.posts.length ? r.posts.filter((p) => !reported.has(p.id)).map(card) : [el('p', 'wso-empty', 'No posts yet. Be the first to post.')]));
      loaded = true;
    } catch (e) {
      if (!loaded) list.replaceChildren(el('p', 'wso-empty', (e as Error).message));
    }
  }

  return {
    root,
    show() {
      paintBox();
      if (!loaded) list.replaceChildren(el('p', 'wso-empty', 'Loading posts…'));
      void load();
      timer ??= setInterval(() => void load(), REFRESH);
    },
    hide() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
