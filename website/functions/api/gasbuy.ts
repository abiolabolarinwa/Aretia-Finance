/**
 * Cloudflare Pages Function for /api/gasbuy: buy on Base with USDC and no ETH (api/_gasBuy.ts). Off unless the secrets
 * BASE_RELAYER_KEY (the Base hot wallet's private key, 0x hex) and GAS_ROUTER_BASE (the deployed AretiaGasRouter) are set.
 * Optional: BASE_RPC_URL.
 */
import { handleGasBuy } from '../../api/_gasBuy';
import { requestOrigin } from '../../api/_rpcProxy';

interface Env {
  BASE_RELAYER_KEY?: string;
  GAS_ROUTER_BASE?: string;
  BASE_RPC_URL?: string;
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
  const out = await handleGasBuy({
    method: request.method,
    origin: requestOrigin(Object.fromEntries(request.headers)),
    ip: request.headers.get('cf-connecting-ip') ?? 'unknown',
    body,
    env: { BASE_RELAYER_KEY: env.BASE_RELAYER_KEY, GAS_ROUTER_BASE: env.GAS_ROUTER_BASE, BASE_RPC_URL: env.BASE_RPC_URL, RPC_ALLOWED_ORIGINS: env.RPC_ALLOWED_ORIGINS },
    fetchImpl: (...a) => fetch(...a),
    now: Date.now(),
  });
  return new Response(out.body, { status: out.status, headers: out.headers });
}
