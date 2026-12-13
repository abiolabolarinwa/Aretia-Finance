/**
 * Social posts, stage one (owner 2026-12-13): the Posts tab of the Social page. People with an @username write short posts, may tag
 * one token (it shows as a card with Buy), like posts, report them, and delete their own. Server: /api/social (api/_social.ts).
 * Text is shown with textContent only: nothing a person writes becomes HTML or a link.
 */
import { ProfileClient } from '../profile/client';
import { browserStorage } from '../swings/history';
import { CHAINS, type ChainId } from '../swings/core/types.js';
import { OPEN_TOKEN_EVENT } from './walletSearch.js';
import { tokenLogo, userAvatar } from './walletSocialLogo.js';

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
interface Tag {
  chain: ChainId;
  address: string;
  symbol: string;
  icon: string | null;
}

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
  const who = userAvatar();
  const area = el('textarea', 'wsp-text');
  area.placeholder = 'Share a trade idea, a token you like, or what you see in the market…';
  area.maxLength = MAX;
  area.rows = 2;
  area.setAttribute('aria-label', 'Write a post');
  // Tagging: type $ or # and a token's name, ticker or address; pick it from the list (or the best match is used on Post).
  let picked: Tag | null = null;
  const chip = el('div', 'wsp-chip');
  chip.hidden = true;
  const sugg = el('div', 'wsp-sugg');
  sugg.setAttribute('role', 'listbox');
  sugg.hidden = true;
  const foot = el('div', 'wsp-foot');
  const hint = el('span', 'wsp-hint', 'Tag a token with $ or #');
  const count = el('span', 'wsp-count', `0/${MAX}`);
  const send = el('button', 'wso-buy', 'Post');
  send.type = 'submit';
  const msg = el('p', 'wsp-msg');
  foot.append(hint, count, send);
  const right = el('div', 'wsp-boxmain');
  const areaWrap = el('div', 'wsp-areawrap');
  areaWrap.append(area, sugg);
  right.append(areaWrap, chip, foot, msg);
  box.append(who, right);

  function setPicked(t: Tag | null): void {
    picked = t;
    chip.hidden = !t;
    chip.replaceChildren();
    if (!t) return;
    const x = el('button', 'wsp-chipx', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Remove token tag');
    x.addEventListener('click', () => setPicked(null));
    chip.append(tokenLogo(t.chain, t.address, t.symbol, t.icon, 'wsp-chiplogo'), el('strong', '', `$${t.symbol}`), el('span', '', CHAINS[t.chain]?.name ?? t.chain), x);
  }

  /** The $word or #word being typed just before the cursor, or null. */
  const typing = (): { at: number; q: string } | null => {
    const before = area.value.slice(0, area.selectionStart ?? area.value.length);
    const m = /(^|\s)([$#])([A-Za-z0-9_.]{1,44})$/.exec(before);
    return m ? { at: before.length - m[3]!.length - 1, q: m[3]! } : null;
  };
  let searchSeq = 0;
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  async function find(q: string): Promise<Tag[]> {
    const { searchTokens } = await import('../swings/tokens/globalSearch.js');
    const hits = await searchTokens(q, undefined, undefined, { limit: 6, accept: (h) => (TAG_CHAINS as string[]).includes(h.chain) });
    return hits.map((h) => ({ chain: h.chain, address: h.address, symbol: h.symbol, icon: h.icon }));
  }
  function choose(t: Tag): void {
    const cur = typing();
    if (cur) {
      const end = area.selectionStart ?? area.value.length;
      area.value = `${area.value.slice(0, cur.at)}$${t.symbol} ${area.value.slice(end)}`;
      const pos = cur.at + t.symbol.length + 2;
      area.setSelectionRange(pos, pos);
    }
    setPicked(t);
    sugg.hidden = true;
    area.focus();
    count.textContent = `${[...area.value].length}/${MAX}`;
  }
  area.addEventListener('input', () => {
    count.textContent = `${[...area.value].length}/${MAX}`;
    msg.textContent = '';
    const cur = typing();
    if (searchTimer) clearTimeout(searchTimer);
    if (!cur) {
      sugg.hidden = true;
      return;
    }
    const seq = ++searchSeq;
    searchTimer = setTimeout(() => {
      void find(cur.q)
        .then((list) => {
          if (seq !== searchSeq) return;
          sugg.replaceChildren(
            ...list.map((t) => {
              const b = el('button', 'wsp-opt');
              b.type = 'button';
              b.setAttribute('role', 'option');
              const names = el('span', 'wsp-optnames');
              names.append(el('strong', '', t.symbol), el('span', '', CHAINS[t.chain]?.name ?? t.chain));
              b.append(tokenLogo(t.chain, t.address, t.symbol, t.icon, 'wsp-chiplogo'), names);
              b.addEventListener('mousedown', (e) => e.preventDefault());
              b.addEventListener('click', () => choose(t));
              return b;
            }),
          );
          sugg.hidden = list.length === 0;
        })
        .catch(() => (sugg.hidden = true));
    }, 220);
  });
  area.addEventListener('keydown', (e) => {
    if (sugg.hidden) return;
    const opts = [...sugg.querySelectorAll<HTMLButtonElement>('.wsp-opt')];
    if (e.key === 'Escape') sugg.hidden = true;
    else if ((e.key === 'Enter' || e.key === 'Tab') && opts[0]) {
      e.preventDefault();
      opts[0].click();
    }
  });
  area.addEventListener('blur', () => setTimeout(() => (sugg.hidden = true), 150));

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
  }

  box.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = area.value.trim();
    if (!text) return;
    send.disabled = true;
    void (async () => {
      // A $word or #word typed but not picked: the best match is tagged.
      let tag = picked;
      const typed = /(?:^|\s)[$#]([A-Za-z0-9_.]{1,44})/.exec(text)?.[1];
      if (!tag && typed) tag = (await find(typed).catch(() => [] as Tag[]))[0] ?? null;
      return api<{ post: Post | null }>({ op: 'post', body: text, ...(tag ? { token: { chain: tag.chain, address: tag.address, symbol: tag.symbol } } : {}) });
    })()
      .then((r) => {
        area.value = '';
        setPicked(null);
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
    const av = userAvatar();
    const main = el('div', 'wso-post__main');
    const head = el('div', 'wso-post__head');
    head.append(el('strong', 'wsp-name', `@${name}`), el('span', 'wso-dot', '·'), el('span', 'wso-time', ago(p.at)));
    // $word and #word stand out; everything stays plain text.
    const text = el('p', 'wsp-body');
    for (const part of p.body.split(/([$#][A-Za-z0-9_.]{1,44})/)) {
      if (!part) continue;
      text.append(/^[$#][A-Za-z0-9_.]+$/.test(part) ? el('span', 'wsp-cash', part) : document.createTextNode(part));
    }
    main.append(head, text);
    if (p.token) {
      const t = p.token;
      const tok = el('div', 'wso-tok');
      const pic = el('span', 'wso-tok__pic');
      const badge = el('img', 'wso-chain');
      badge.src = `/assets/chains/${t.chain}.png`;
      badge.alt = '';
      pic.append(tokenLogo(t.chain, t.address, t.symbol, null), badge);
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
