/**
 * Bringing an email or Google sign-in back after a refresh. One failed try used to leave the person looking signed out until they
 * refreshed again; now a hiccup is tried again, and only the sign-in service saying the session is over ends it.
 */
export type RestoreEnd = 'restored' | 'ended' | 'stopped' | 'gave-up';

/** True when the sign-in service says there is no session any more (not a connection problem). */
export function sessionEnded(e: unknown): boolean {
  const x = e as { code?: unknown; message?: unknown } | null;
  return x?.code === 'missing_or_invalid_token' || /no tokens found in storage/i.test(String(x?.message ?? ''));
}

/** Waits between tries, in milliseconds: about two minutes in all. */
export const RESTORE_WAITS: readonly number[] = [1_000, 3_000, 8_000, 20_000, 30_000, 60_000];

export async function restoreWithRetries(o: {
  /** One full try: true when signed in, false when the service answered that nobody is. */
  attempt: () => Promise<boolean>;
  /** Waits this long, or less when the connection or the page comes back. */
  wait: (ms: number) => Promise<void>;
  /** The person signed in or out by hand meanwhile. */
  stopped: () => boolean;
  onFail?: (e: unknown, tries: number) => void;
  waits?: readonly number[];
}): Promise<RestoreEnd> {
  const waits = o.waits ?? RESTORE_WAITS;
  for (let i = 0; ; i++) {
    if (o.stopped()) return 'stopped';
    try {
      return (await o.attempt()) ? 'restored' : 'ended';
    } catch (e) {
      if (o.stopped()) return 'stopped';
      if (sessionEnded(e)) return 'ended';
      o.onFail?.(e, i + 1);
      if (i >= waits.length) return 'gave-up';
      await o.wait(waits[i]!);
    }
  }
}

/** Waits, and stops waiting as soon as the connection is back or the page is looked at again. */
export function waitOrBack(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(t);
      window.removeEventListener('online', done);
      document.removeEventListener('visibilitychange', seen);
      resolve();
    };
    const seen = (): void => {
      if (!document.hidden) done();
    };
    const t = setTimeout(done, ms);
    window.addEventListener('online', done);
    document.addEventListener('visibilitychange', seen);
  });
}
