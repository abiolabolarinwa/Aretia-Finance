import { describe, expect, it } from 'vitest';
import { startEvmLive, type LiveLog } from './evmLive.js';
import type { Socket } from './solana/listener.js';

function fakeSocket(): { socket: Socket; sent: unknown[] } {
  const sent: unknown[] = [];
  const socket: Socket = { send: (d) => sent.push(JSON.parse(d)), close: () => socket.onclose?.({}), onopen: null, onmessage: null, onclose: null, onerror: null };
  return { socket, sent };
}

const timers: (() => void)[] = [];
const base = { url: 'wss://x', topics: ['0xswap'], setTimer: (fn: () => void) => (timers.push(fn), timers.length), clearTimer: () => undefined };

describe('swaps pushed by a websocket', () => {
  it('subscribes to the pools, hands on their swaps, and resubscribes when the pools change', () => {
    const { socket, sent } = fakeSocket();
    const heard: LiveLog[] = [];
    const live = startEvmLive({ ...base, open: () => socket, onLog: (l) => heard.push(l) });
    live.setAddresses(['0xAAA']);
    socket.onopen?.({});
    const sub = sent.find((m) => (m as { method: string }).method === 'eth_subscribe') as { id: number; params: [string, { address: string[] }] };
    expect(sub.params[1].address).toEqual(['0xaaa']);
    socket.onmessage?.({ data: JSON.stringify({ id: sub.id, result: '0xs1' }) });
    socket.onmessage?.({ data: JSON.stringify({ method: 'eth_subscription', params: { subscription: '0xs1', result: { address: '0xaaa' } } }) });
    socket.onmessage?.({ data: JSON.stringify({ method: 'eth_subscription', params: { subscription: '0xother', result: { address: '0xbbb' } } }) });
    expect(heard).toHaveLength(1);
    live.setAddresses(['0xaaa', '0xbbb']);
    expect(sent.some((m) => (m as { method: string }).method === 'eth_unsubscribe')).toBe(true);
    live.setAddresses(['0xBBB', '0xaaa']);
    expect(sent.filter((m) => (m as { method: string }).method === 'eth_subscribe')).toHaveLength(2);
  });
  it('reconnects after the socket closes', () => {
    let opened = 0;
    let last: Socket | null = null;
    timers.length = 0;
    const live = startEvmLive({ ...base, open: () => { opened++; last = fakeSocket().socket; return last; }, onLog: () => undefined });
    last!.onclose?.({});
    expect(timers.length).toBeGreaterThan(0);
    timers.at(-1)!();
    expect(opened).toBe(2);
    live.close();
  });
});
