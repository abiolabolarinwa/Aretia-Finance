/**
 * Cloudflare Pages Function for /api/bnb-gas (api/_bnbGasDrop.ts): a tiny BNB drop so a wallet with no BNB can make the one-time
 * Permit2 approval for free moves into perps. Off unless the secret BNB_GAS_DROP_KEY is set. Optional: BSC_RPC_URL.
 */
import { handleBnbGas } from '../../api/_bnbGasDrop';
import { requestOrigin } from '../../api/_rpcProxy';

interface Env {
  BNB_GAS_DROP_KEY?: string;
  BSC_RPC_URL?: string;
  RPC_ALLOWED_ORIGINS?: string;
}

export async function onRequest(context: { request: Request; env: Env }): Promise<Response> {
  const { request, env } = context;
  let body: unknown = {};
  if (request.method === 'POST') {
    try {
      body = await request.json();
    } catch {
      body = {};
    }
  }
  const out = await handleBnbGas({
    method: request.method,
    origin: requestOrigin(Object.fromEntries(request.headers)),
    ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
    body,
    env: { BNB_GAS_DROP_KEY: env.BNB_GAS_DROP_KEY, BSC_RPC_URL: env.BSC_RPC_URL, RPC_ALLOWED_ORIGINS: env.RPC_ALLOWED_ORIGINS },
    fetchImpl: (...a) => fetch(...a),
    now: Date.now(),
  });
  return new Response(out.body, { status: out.status, headers: out.headers });
}
