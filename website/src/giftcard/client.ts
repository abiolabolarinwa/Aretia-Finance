/** The page's side of /api/giftcard (api/_giftcard.ts). Uses the Aretia profile session (src/profile/client.ts). */
import type { NetworkView, Theme } from './networks.js';

/** Drafts made on this page, so the private user record of a gift (src/lib/records.ts) knows its sender and amount. */
const drafts = new Map<string, { senderAddress: string; network: string; amount: string }>();
export interface GiftParty {
  username: string | null;
  displayName: string | null;
  address: string;
}
export interface GiftView {
  id: string;
  network: string;
  networkName: string;
  role: 'sender' | 'recipient';
  sender: GiftParty;
  recipient: GiftParty;
  amountUnits: string;
  amount: string;
  theme: Theme;
  message: string;
  expiry: number;
  status: 'funding' | 'pending' | 'expired' | 'redeemed' | 'declined' | 'cancelled' | 'refunded' | 'failed';
  chainGiftId: string | null;
  chainAddress: string | null;
  ref: string;
  createdAt: number;
  fundedAt: number | null;
  endedAt: number | null;
  createTx: string | null;
  createTxUrl: string | null;
  endTx: string | null;
  endTxUrl: string | null;
  seen: boolean;
}
export interface GiftEvent {
  kind: string;
  tx: string | null;
  at: number;
}
export interface GiftStats {
  sent: number;
  received: number;
  pending: number;
  unseen: number;
  sentUsdc: string;
  receivedUsdc: string;
  basis: string;
}
export interface SignValues {
  network: string;
  family: 'evm' | 'solana';
  chainId: number | null;
  contract: string;
  usdc: string;
  recipient: string;
  sender: string;
  amountUnits: string;
  expiry: number;
  ref: string;
  chainGiftId: string | null;
}
export interface Notice {
  id: number;
  giftId: string;
  kind: string;
  title: string;
  body: string;
  createdAt: number;
  readAt: number | null;
}

/** A gift promised to someone not on Aretia yet (api/_giftInvites.ts). No money is locked by an invite. */
export interface InviteView {
  code: string;
  amountUnits: string;
  theme: string;
  message: string;
  status: 'open' | 'claimed' | 'sent' | 'cancelled' | 'expired';
  createdAt: number;
  expiresAt: number;
  sender: { username: string | null; displayName: string | null };
  claimedBy: { username: string | null; displayName: string | null } | null;
}
export const inviteLink = (code: string): string => `https://aretiafinance.com/giftcard?invite=${code}`;

export class GiftError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
  }
}

export class GiftClient {
  constructor(private readonly token: () => string | null, private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  private async post<T>(payload: Record<string, unknown>): Promise<T> {
    const token = this.token();
    let res: Response;
    try {
      res = await this.fetchImpl('/api/giftcard', { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(payload) });
    } catch {
      throw new GiftError('Aretia could not be reached. Check your connection and try again.', 0, 'network');
    }
    const body = (await res.json().catch(() => null)) as (T & { message?: string; error?: string }) | null;
    if (!res.ok || !body) throw new GiftError(body?.message ?? 'GiftCard is not available right now. Try again.', res.status, body?.error ?? null);
    return body;
  }

  async networks(): Promise<NetworkView[]> {
    return (await this.post<{ networks: NetworkView[] }>({ op: 'networks' })).networks;
  }
  draft(d: { recipient: string; network: string; amount: string; expiryDays: number; theme: Theme; message: string; senderAddress: string; recipientAddress?: string }): Promise<{ giftId: string; sign: SignValues }> {
    return this.post<{ giftId: string; sign: SignValues }>({ op: 'draft', ...d }).then((out) => {
      drafts.set(out.giftId, d);
      return out;
    });
  }
  funding(giftId: string, report: { tx?: string; address?: string }): Promise<{ gift: GiftView; result: string }> {
    const d = drafts.get(giftId);
    if (d && report.tx) {
      const tx = report.tx;
      void import('../lib/records').then((r) => r.recordActivity({ address: d.senderAddress, network: d.senderAddress.startsWith('0x') ? 'evm' : 'solana', chain: d.network, kind: 'giftcard', tx, tokenIn: 'USDC', amountIn: d.amount }));
    }
    return this.post({ op: 'funding', giftId, ...report });
  }
  sync(giftId: string, tx?: string): Promise<{ gift: GiftView; result: string }> {
    return this.post({ op: 'sync', giftId, ...(tx ? { tx } : {}) });
  }
  get(giftId: string): Promise<{ gift: GiftView; events: GiftEvent[] }> {
    return this.post({ op: 'get', giftId });
  }
  list(box: 'sent' | 'received' | 'all', status = 'all', before?: number): Promise<{ gifts: GiftView[]; next: number | null }> {
    return this.post({ op: 'list', box, status, ...(before ? { before } : {}) });
  }
  stats(): Promise<GiftStats> {
    return this.post({ op: 'stats' });
  }
  seen(giftId: string): Promise<unknown> {
    return this.post({ op: 'seen', giftId });
  }
  notifications(): Promise<{ items: Notice[]; unread: number }> {
    return this.post({ op: 'notifications' });
  }
  invitePeek(code: string): Promise<{ invite: InviteView }> {
    return this.post({ op: 'invite-peek', code });
  }
  inviteCreate(d: { amountUnits: string; theme: string; message: string }): Promise<{ invite: InviteView }> {
    return this.post({ op: 'invite-create', ...d });
  }
  invites(): Promise<{ invites: InviteView[] }> {
    return this.post({ op: 'invite-list' });
  }
  inviteCancel(code: string): Promise<unknown> {
    return this.post({ op: 'invite-cancel', code });
  }
  inviteClaim(code: string): Promise<{ invite: InviteView }> {
    return this.post({ op: 'invite-claim', code });
  }
  inviteSent(code: string, giftId: string): Promise<unknown> {
    return this.post({ op: 'invite-sent', code, giftId });
  }
  read(ids: number[] | 'all'): Promise<unknown> {
    return this.post(ids === 'all' ? { op: 'read', all: true } : { op: 'read', ids });
  }
}
