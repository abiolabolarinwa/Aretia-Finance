/**
 * Swaps pushed by a node as they happen, instead of asked for: one websocket per Ethereum-style chain, subscribed to the swap events of
 * the pools being followed (on screen and the dollar reference pools). A free node answers a short subscription easily, where repeated
 * log reads of busy pools are refused. The usual polling still runs and reads the same swaps once they are past the safe head; trades are
 * stored by id, so a swap heard here and read again later is one trade.
 *
 * Free websockets drop often: the listener reconnects with a growing wait and resubscribes whenever the followed pools change.
 */
import type { Socket } from './solana/listener.js';

export interface LiveLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  blockHash: string;
  transactionHash: string;
  logIndex: string;
  removed?: boolean;
}

export interface EvmLiveOptions {
  url: string;
  /** Swap event topics to listen for (one per pool kind). */
  topics: readonly string[];
  onLog: (log: LiveLog) => void;
  open?: (url: string) => Socket;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  log?: (line: string) => void;
  keepAliveMs?: number;
}

export interface EvmLive {
  /** The pool addresses to hear; a different set resubscribes. */
  setAddresses(addresses: readonly string[]): void;
  stats: { connected: boolean; connects: number; heard: number };
  close(): void;
}

const MAX_ADDRESSES = 500;

export function startEvmLive(o: EvmLiveOptions): EvmLive {
  const open = o.open ?? ((u: string) => new WebSocket(u) as unknown as Socket);
  const setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const keepAliveMs = o.keepAliveMs ?? 25_000;
  const stats = { connected: false, connects: 0, heard: 0 };
  let addresses: string[] = [];
  let socket: Socket | null = null;
  let sub: string | null = null;
  let closed = false;
  let attempt = 0;
  let timer: unknown = null;
  let alive: unknown = null;
  let nextId = 1;

  const subscribe = (s: Socket): void => {
    if (sub) s.send(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'eth_unsubscribe', params: [sub] }));
    sub = null;
    if (addresses.length === 0) return;
    s.send(JSON.stringify({ jsonrpc: '2.0', id: 1_000_000 + nextId++, method: 'eth_subscribe', params: ['logs', { address: addresses, topics: [[...o.topics]] }] }));
  };
  const keepAlive = (s: Socket): void => {
    if (alive !== null) clearTimer(alive);
    alive = setTimer(() => {
      if (closed || socket !== s) return;
      try {
        s.send(JSON.stringify({ jsonrpc: '2.0', id: nextId++, method: 'eth_blockNumber', params: [] }));
      } catch {
        /* closing: its close handler reconnects */
      }
      keepAlive(s);
    }, keepAliveMs);
  };
  const connect = (): void => {
    if (closed) return;
    let s: Socket;
    try {
      s = open(o.url);
    } catch {
      return retry();
    }
    socket = s;
    s.onopen = () => {
      attempt = 0;
      stats.connected = true;
      stats.connects++;
      subscribe(s);
      keepAlive(s);
    };
    s.onmessage = (e) => {
      let m: { id?: number; result?: unknown; method?: string; params?: { subscription?: string; result?: LiveLog } };
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (typeof m.id === 'number' && m.id >= 1_000_000 && typeof m.result === 'string') sub = m.result;
      else if (m.method === 'eth_subscription' && m.params?.result && m.params.subscription === sub) {
        stats.heard++;
        o.onLog(m.params.result);
      }
    };
    s.onclose = () => {
      stats.connected = false;
      if (socket === s) socket = null;
      sub = null;
      retry();
    };
    s.onerror = () => {
      try {
        s.close();
      } catch {
        /* already closed */
      }
    };
  };
  function retry(): void {
    if (closed) return;
    attempt++;
    const wait = Math.min(60_000, 1_000 * 2 ** Math.min(attempt, 6));
    timer = setTimer(connect, wait);
  }
  connect();
  return {
    stats,
    setAddresses(list) {
      const next = [...new Set(list.map((a) => a.toLowerCase()))].sort().slice(0, MAX_ADDRESSES);
      if (next.join() === addresses.join()) return;
      addresses = next;
      if (socket && stats.connected) subscribe(socket);
    },
    close() {
      closed = true;
      if (timer !== null) clearTimer(timer);
      if (alive !== null) clearTimer(alive);
      try {
        socket?.close();
      } catch {
        /* already closed */
      }
    },
  };
}

/** Free public websockets per chain (no key). MI_WS_<CHAIN> on the server wins. */
export const FREE_EVM_WS: Readonly<Record<string, string | undefined>> = {
  bnb: 'wss://bsc-rpc.publicnode.com',
  ethereum: 'wss://ethereum-rpc.publicnode.com',
  polygon: 'wss://polygon-bor-rpc.publicnode.com',
  base: 'wss://base-rpc.publicnode.com',
};
