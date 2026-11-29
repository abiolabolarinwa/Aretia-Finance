import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { handleOnramp, networkWallets, signedWidgetUrl } from './_onramp.js';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const SOL = 'So11111111111111111111111111111111111111112';
const EVM = '0x00000000000000000000000000000000000000aA';
const env = { ONRAMPER_API_KEY: 'pk_test_x', ONRAMPER_SIGNING_KEY: pem.replace(/\n/g, '\\n'), RPC_ALLOWED_ORIGINS: 'https://aretiafinance.org' };
const input = (body: unknown, over = {}) => ({ method: 'POST', origin: 'https://aretiafinance.org', ip: '1.1.1.1', body, env, now: Date.UTC(2026, 10, 29, 10), ...over });

describe('Onramper links', () => {
  it('lists one wallet per network the person has connected, lower-case ids, and none for a bad address', () => {
    expect(networkWallets(SOL, EVM)).toBe(`solana:${SOL},ethereum:${EVM},bsc:${EVM},polygon:${EVM},base:${EVM}`);
    expect(networkWallets(null, EVM)?.startsWith('ethereum:')).toBe(true);
    expect(networkWallets('nope', '0x12')).toBeNull();
  });

  it('signs the link so that Onramper can check it: the signed fields, a v2 base64 signature over the canonical text', () => {
    const now = Date.UTC(2026, 10, 29, 10);
    const url = new URL(signedWidgetUrl({ apiKey: 'pk_test_x', mode: 'buy', networkWallets: `solana:${SOL}` }, pem, now, 'https://buy.onramper.com/', 'n-1'));
    expect(url.searchParams.get('sigV2Fields')).toBe('apiKey,mode,networkWallets');
    expect(url.searchParams.get('sigV2Timestamp')).toBe('2026-11-29T10:00:00.000Z');
    const sig = url.searchParams.get('sigV2')!;
    expect(sig.startsWith('v2:')).toBe(true);
    const content = ['ONRAMPER-SIG-V2', '2026-11-29T10:00:00.000Z', 'n-1', 'GET', '/', `apiKey=pk_test_x&mode=buy&networkWallets=solana%3A${SOL}`, '', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'].join('\n');
    expect(verify(null, Buffer.from(content), createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })), Buffer.from(sig.slice(3), 'base64'))).toBe(true);
  });

  it('answers whether it is set up, refuses without a wallet, and gives a signed link for buy or sell', async () => {
    expect(JSON.parse((await handleOnramp(input({ op: 'config' }))).body)).toEqual({ enabled: true });
    expect(JSON.parse((await handleOnramp(input({ op: 'config' }, { env: {} }))).body)).toEqual({ enabled: false });
    expect((await handleOnramp(input({ op: 'url', mode: 'buy' }))).status).toBe(400);
    const out = await handleOnramp(input({ op: 'url', mode: 'sell', solana: SOL }));
    expect(out.status).toBe(200);
    const url = new URL(JSON.parse(out.body).url);
    expect(url.origin).toBe('https://buy.onramper.com');
    expect(url.searchParams.get('mode')).toBe('sell');
    expect(url.searchParams.get('networkWallets')).toBe(`solana:${SOL}`);
  });

  it('refuses other sites and requests that are not POST', async () => {
    expect((await handleOnramp(input({ op: 'config' }, { origin: 'https://evil.example' }))).status).toBe(403);
    expect((await handleOnramp(input({ op: 'config' }, { method: 'GET' }))).status).toBe(405);
  });
});
