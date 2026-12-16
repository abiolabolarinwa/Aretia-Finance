// AretiaGasRouter: one signature buys a token with USDC; the relayer pays gas and takes at most the signed fee in USDC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeFunctionData, keccak256, encodeAbiParameters, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { art, ctor, world } from './harness.mjs';

const R = art('AretiaGasRouter.artifact.json').router;
const M = art('test-mocks/GasMocks.artifact.json');
const PK = '0x' + '42'.repeat(32);
const person = privateKeyToAccount(PK);
const OWNER = '0x' + '0a'.repeat(20);
const RELAYER = '0x' + '0b'.repeat(20);
const FEEW = '0x' + '0c'.repeat(20);
const U6 = 10n ** 6n;

async function setup() {
  const W = await world();
  for (const a of [OWNER, RELAYER]) await W.fund(a, 10n ** 24n);
  const usdc = await W.deploy(OWNER, M.MockUSDC3009.bytecode);
  const token = await W.deploy(OWNER, M.MockToken.bytecode);
  const swapper = await W.deploy(OWNER, M.MockSwapRouter.bytecode);
  const router = await W.deploy(OWNER, R.bytecode, ctor(['address', 'address', 'address', 'address', 'address'], [usdc, swapper, FEEW, OWNER, RELAYER]));
  await W.must(OWNER, usdc, M.MockUSDC3009.abi, 'mint', [person.address, 100n * U6]);
  return { W, usdc, token, swapper, router };
}

function order(S, over = {}) {
  return { from: person.address, amount: 10n * U6, tokenOut: S.token, minOut: 9n * U6 * 1000n, maxFee: U6 / 2n, deadline: S.W.now() + 600n, salt: toHex(1n, { size: 32 }), ...over };
}

async function sign(S, o, signedOrder = o) {
  const nonce = (await S.W.view(S.router, R.abi, 'orderNonce', [signedOrder])) ;
  const sig = await person.signTypedData({
    domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: S.usdc },
    types: { ReceiveWithAuthorization: [ { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' } ] },
    primaryType: 'ReceiveWithAuthorization',
    message: { from: person.address, to: S.router, value: signedOrder.amount, validAfter: 0n, validBefore: signedOrder.deadline, nonce },
  });
  const r = sig.slice(0, 66);
  const s = '0x' + sig.slice(66, 130);
  const v = parseInt(sig.slice(130, 132), 16);
  return { v, r, s };
}

const swapCall = (S, usdcIn, rate = 1000n, to = S.router) => encodeFunctionData({ abi: M.MockSwapRouter.abi, functionName: 'swap', args: [S.usdc, S.token, usdcIn, rate, to] });

test('a signed order buys the token for the person; the relayer gets only its fee, in USDC', async () => {
  const S = await setup();
  const o = order(S);
  const { v, r, s } = await sign(S, o);
  const fee = 30n * 10n ** 4n; // $0.30
  await S.W.must(RELAYER, S.router, R.abi, 'buy', [o, fee, swapCall(S, o.amount - fee), v, r, s]);
  assert.equal(await S.W.view(S.token, M.MockToken.abi, 'balanceOf', [person.address]), (o.amount - fee) * 1000n);
  assert.equal(await S.W.view(S.usdc, M.MockUSDC3009.abi, 'balanceOf', [FEEW]), fee);
  assert.equal(await S.W.view(S.usdc, M.MockUSDC3009.abi, 'balanceOf', [person.address]), 90n * U6);
  assert.equal(await S.W.view(S.usdc, M.MockUSDC3009.abi, 'balanceOf', [S.router]), 0n);
  assert.equal(await S.W.view(S.token, M.MockToken.abi, 'balanceOf', [S.router]), 0n);
});

test('the relayer cannot change the order: a lower minimum, another token or a larger amount fails the signature', async () => {
  const S = await setup();
  const o = order(S);
  const { v, r, s } = await sign(S, o);
  for (const bad of [{ ...o, minOut: 1n }, { ...o, amount: 20n * U6 }, { ...o, maxFee: 5n * U6 }]) {
    const res = await S.W.call(RELAYER, S.router, R.abi, 'buy', [bad, 0n, swapCall(S, bad.amount), v, r, s]);
    assert.equal(res.ok, false);
  }
});

test('a fee above the signed maximum is refused', async () => {
  const S = await setup();
  const o = order(S);
  const { v, r, s } = await sign(S, o);
  const res = await S.W.call(RELAYER, S.router, R.abi, 'buy', [o, o.maxFee + 1n, swapCall(S, o.amount - o.maxFee - 1n), v, r, s]);
  assert.equal(res.ok, false);
});

test('a swap paying less than the minimum, or paying someone else, undoes everything', async () => {
  const S = await setup();
  const o = order(S);
  const { v, r, s } = await sign(S, o);
  const low = await S.W.call(RELAYER, S.router, R.abi, 'buy', [o, 0n, swapCall(S, o.amount, 1n), v, r, s]);
  assert.equal(low.ok, false);
  const elsewhere = await S.W.call(RELAYER, S.router, R.abi, 'buy', [o, 0n, swapCall(S, o.amount, 1000n, RELAYER), v, r, s]);
  assert.equal(elsewhere.ok, false);
  assert.equal(await S.W.view(S.usdc, M.MockUSDC3009.abi, 'balanceOf', [person.address]), 100n * U6);
});

test('only a relayer can send, an order runs once, and USDC the swap did not use goes back to the person', async () => {
  const S = await setup();
  const o = order(S, { minOut: 4n * U6 * 1000n });
  const { v, r, s } = await sign(S, o);
  const stranger = await S.W.call(OWNER, S.router, R.abi, 'buy', [o, 0n, swapCall(S, o.amount), v, r, s]);
  assert.equal(stranger.ok, false);
  await S.W.must(RELAYER, S.router, R.abi, 'buy', [o, 0n, swapCall(S, 4n * U6), v, r, s]);
  assert.equal(await S.W.view(S.usdc, M.MockUSDC3009.abi, 'balanceOf', [person.address]), 96n * U6);
  const again = await S.W.call(RELAYER, S.router, R.abi, 'buy', [o, 0n, swapCall(S, 4n * U6), v, r, s]);
  assert.equal(again.ok, false);
});

test('an expired order is refused', async () => {
  const S = await setup();
  const o = order(S);
  const { v, r, s } = await sign(S, o);
  S.W.warp(601);
  const res = await S.W.call(RELAYER, S.router, R.abi, 'buy', [o, 0n, swapCall(S, o.amount), v, r, s]);
  assert.equal(res.ok, false);
});
