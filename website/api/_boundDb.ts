/**
 * The ARETIA_DB D1 binding, for handlers that run behind the shared forwarder (functions/api/[[path]].ts), which otherwise see only
 * text settings. The binding is the same object for the life of the worker, so keeping it here is safe.
 */
import type { D1Like } from './_d1Rest.js';

let bound: D1Like | null = null;
export function bindDb(db: D1Like | null | undefined): void {
  bound = db ?? null;
}
export const boundDb = (): D1Like | null => bound;
