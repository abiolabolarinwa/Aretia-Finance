// AretiaGiftCard (contracts-evm/AretiaGiftCard.sol): every rule in its header, a seeded fuzz run and an escrow invariant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeErrorResult, encodeFunctionData } from 'viem';
import { art, ctor, decodeEventLog, world } from './harness.mjs';

const giftArt = art('AretiaGiftCard.artifact.json').gift;
const mocks = art('test-mocks/GiftMocks.artifact.json');
const G = giftArt.abi;
const T = mocks.MockUSDC.abi;
const DEPLOYER = '0x' + '11'.repeat(20);
const ALICE = '0x' + 'a1'.repeat(20);
const BOB = '0x' + 'b0'.repeat(20);
const CAROL = '0x' + 'c0'.repeat(20);
const FEEW = '0x' + 'fe'.repeat(20); // management fee wallet
const fee = (a) => a / 100n;
const U = 10n ** 6n; // one USDC
const DAY = 86_400n;
const MIN = 1n * U;
const MAX = 10_000n * U;
const REF = '0x' + '5e'.repeat(32);
const S = { None: 0, Pending: 1, Redeemed: 2, Declined: 3, Cancelled: 4, Refunded: 5, Expired: 6 };

async function setup(tokenName = 'MockUSDC') {
  const W = await world();
  for (const a of [DEPLOYER, ALICE, BOB, CAROL]) await W.fund(a, 10n ** 24n);
  const usdc = await W.deploy(DEPLOYER, mocks[tokenName].bytecode);
  const gift = await W.deploy(DEPLOYER, giftArt.bytecode, ctor(['address', 'uint256', 'uint256', 'address'], [usdc, MIN, MAX, FEEW]));
  for (const a of [ALICE, BOB, CAROL]) {
    await W.must(DEPLOYER, usdc, T, 'mint', [a, 100_000n * U]);
    await W.must(a, usdc, T, 'approve', [gift, 2n ** 255n]);
  }
  const bal = (a) => W.view(usdc, T, 'balanceOf', [a]);
  const status = async (id) => Number(await W.view(gift, G, 'getGiftCardStatus', [id]));
  const create = (from, to, amount, life = 90n * DAY) => W.call(from, gift, G, 'createGiftCard', [to, amount, W.now() + life, REF]);
  return { W, usdc, gift, bal, status, create };
}
/** The custom error a failed call reverted with. */
function err(r) {
  assert.equal(r.ok, false, 'expected a revert');
  try {
    return decodeErrorResult({ abi: G, data: r.ret }).errorName;
  } catch {
    return r.reason;
  }
}
async function made(X, from = ALICE, to = BOB, amount = 100n * U, life) {
  const r = await X.create(from, to, amount, life);
  if (!r.ok) assert.fail('create reverted: ' + err(r));
  return r.out;
}

test('constructor refuses a token with no code and bad limits', async () => {
  const W = await world();
  await W.fund(DEPLOYER, 10n ** 24n);
  const usdc = await W.deploy(DEPLOYER, mocks.MockUSDC.bytecode);
  const Z = '0x' + '00'.repeat(20);
  for (const [t, a, b, f] of [[CAROL, MIN, MAX, FEEW], [usdc, 0n, MAX, FEEW], [usdc, MAX, MIN, FEEW], [usdc, 1n, 2n ** 127n, FEEW], [usdc, MIN, MAX, Z], [usdc, MIN, MAX, usdc]]) {
    const r = await W.run(DEPLOYER, undefined, '0x' + giftArt.bytecode + ctor(['address', 'uint256', 'uint256', 'address'], [t, a, b, f]));
    assert.equal(r.ok, false);
  }
});

test('create locks exactly the amount and records the gift; event carries the details', async () => {
  const X = await setup();
  const r = await X.create(ALICE, BOB, 100n * U);
  assert.ok(r.ok);
  assert.equal(r.out, 1n);
  assert.equal(await X.bal(X.gift), 101n * U);
  assert.equal(await X.bal(ALICE), 99_899n * U);
  assert.equal(await X.W.view(X.gift, G, 'totalEscrowed'), 101n * U);
  assert.equal(await X.W.view(X.gift, G, 'feeOf', [100n * U]), 1n * U);
  assert.equal((await X.W.view(X.gift, G, 'feeWallet')).toLowerCase(), FEEW);
  const g = await X.W.view(X.gift, G, 'getGiftCard', [1n]);
  assert.equal(g.sender.toLowerCase(), ALICE);
  assert.equal(g.recipient.toLowerCase(), BOB);
  assert.equal(g.amount, 100n * U);
  assert.equal(g.ref, REF);
  assert.equal(await X.status(1n), S.Pending);
  const ev = r.logs.map((l) => decodeEventLog({ abi: G, data: l.data, topics: l.topics, strict: false })).find((e) => e.eventName === 'GiftCreated');
  assert.equal(ev.args.id, 1n);
  assert.equal(ev.args.amount, 100n * U);
});

test('create refuses bad recipient, amount and expiry, and insufficient USDC', async () => {
  const X = await setup();
  assert.equal(err(await X.create(ALICE, '0x' + '00'.repeat(20), 5n * U)), 'BadRecipient');
  assert.equal(err(await X.create(ALICE, ALICE, 5n * U)), 'BadRecipient');
  assert.equal(err(await X.create(ALICE, X.gift, 5n * U)), 'BadRecipient');
  assert.equal(err(await X.create(ALICE, BOB, MIN - 1n)), 'BadAmount');
  assert.equal(err(await X.create(ALICE, BOB, MAX + 1n)), 'BadAmount');
  assert.equal(err(await X.create(ALICE, BOB, 5n * U, DAY - 1n)), 'BadExpiry');
  assert.equal(err(await X.create(ALICE, BOB, 5n * U, 366n * DAY)), 'BadExpiry');
  const POOR = '0x' + 'e0'.repeat(20);
  await X.W.must(POOR, X.usdc, T, 'approve', [X.gift, 2n ** 255n]);
  assert.equal(err(await X.create(POOR, BOB, 5n * U)), 'TransferFailed');
  const NOAPPROVE = '0x' + 'e1'.repeat(20);
  await X.W.must(DEPLOYER, X.usdc, T, 'mint', [NOAPPROVE, 50n * U]);
  assert.equal(err(await X.create(NOAPPROVE, BOB, 5n * U)), 'TransferFailed');
  assert.equal(await X.W.view(X.gift, G, 'giftCount'), 0n);
});

test('wrong token: fee-on-transfer cannot underfund, false-returning token cannot create', async () => {
  const F = await setup('FeeToken');
  assert.equal(err(await F.create(ALICE, BOB, 100n * U)), 'NotFunded');
  assert.equal(await F.bal(F.gift), 0n);
  const N = await setup('FalseToken');
  assert.equal(err(await N.create(ALICE, BOB, 100n * U)), 'TransferFailed');
});

test('only the recipient accepts; accept pays the full amount once', async () => {
  const X = await setup();
  const id = await made(X);
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'acceptGiftCard', [id])), 'NotRecipient');
  assert.equal(err(await X.W.call(CAROL, X.gift, G, 'acceptGiftCard', [id])), 'NotRecipient');
  const before = await X.bal(BOB);
  await X.W.must(BOB, X.gift, G, 'acceptGiftCard', [id]);
  assert.equal((await X.bal(BOB)) - before, 100n * U, 'recipient gets the full amount');
  assert.equal(await X.bal(FEEW), 1n * U, '1% to the fee wallet');
  assert.equal(await X.status(id), S.Redeemed);
  assert.equal(await X.bal(X.gift), 0n);
  assert.equal(err(await X.W.call(BOB, X.gift, G, 'acceptGiftCard', [id])), 'NotPending');
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'cancelGiftCard', [id])), 'NotPending');
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'refundExpiredGift', [id])), 'NotRefundable');
  assert.equal(err(await X.W.call(BOB, X.gift, G, 'acceptGiftCard', [99n])), 'NoGift');
});

test('decline, then refund pays the sender only (whoever calls it)', async () => {
  const X = await setup();
  const id = await made(X);
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'declineGiftCard', [id])), 'NotRecipient');
  await X.W.must(BOB, X.gift, G, 'declineGiftCard', [id]);
  assert.equal(await X.status(id), S.Declined);
  assert.equal(err(await X.W.call(BOB, X.gift, G, 'acceptGiftCard', [id])), 'NotPending');
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'cancelGiftCard', [id])), 'NotPending');
  const a0 = await X.bal(ALICE);
  const c0 = await X.bal(CAROL);
  await X.W.must(CAROL, X.gift, G, 'refundExpiredGift', [id]);
  assert.equal((await X.bal(ALICE)) - a0, 101n * U, 'fee comes back too');
  assert.equal(await X.bal(CAROL), c0);
  assert.equal(await X.bal(FEEW), 0n);
  assert.equal(await X.status(id), S.Refunded);
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'refundExpiredGift', [id])), 'NotRefundable');
});

test('cancel: sender only, before expiry', async () => {
  const X = await setup();
  const id = await made(X);
  assert.equal(err(await X.W.call(BOB, X.gift, G, 'cancelGiftCard', [id])), 'NotSender');
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'refundExpiredGift', [id])), 'NotRefundable');
  const a0 = await X.bal(ALICE);
  await X.W.must(ALICE, X.gift, G, 'cancelGiftCard', [id]);
  assert.equal((await X.bal(ALICE)) - a0, 101n * U);
  assert.equal(await X.bal(FEEW), 0n);
  assert.equal(await X.status(id), S.Cancelled);
  const id2 = await made(X, ALICE, BOB, 5n * U, 7n * DAY);
  X.W.warp(7n * DAY);
  assert.equal(err(await X.W.call(ALICE, X.gift, G, 'cancelGiftCard', [id2])), 'IsExpired');
});

test('expiry: reads Expired, cannot be accepted, can be declined, refunds to the sender', async () => {
  const X = await setup();
  const id = await made(X, ALICE, BOB, 25n * U, 7n * DAY);
  X.W.warp(7n * DAY - 1n);
  assert.equal(await X.status(id), S.Pending);
  X.W.warp(1n);
  assert.equal(await X.status(id), S.Expired);
  assert.equal(err(await X.W.call(BOB, X.gift, G, 'acceptGiftCard', [id])), 'IsExpired');
  const a0 = await X.bal(ALICE);
  await X.W.must(CAROL, X.gift, G, 'refundExpiredGift', [id]);
  assert.equal((await X.bal(ALICE)) - a0, 25n * U + fee(25n * U));
  const id2 = await made(X, ALICE, BOB, 25n * U, 7n * DAY);
  X.W.warp(8n * DAY);
  await X.W.must(BOB, X.gift, G, 'declineGiftCard', [id2]);
  assert.equal(await X.status(id2), S.Declined);
});

test('a blacklisted sender cannot block the recipient; a blacklisted recipient leaves the gift refundable after expiry', async () => {
  const X = await setup();
  const id = await made(X);
  await X.W.must(DEPLOYER, X.usdc, T, 'setBlacklist', [ALICE, true]);
  await X.W.must(BOB, X.gift, G, 'acceptGiftCard', [id]);
  await X.W.must(DEPLOYER, X.usdc, T, 'setBlacklist', [ALICE, false]);
  const id2 = await made(X, ALICE, CAROL, 10n * U, 7n * DAY);
  await X.W.must(DEPLOYER, X.usdc, T, 'setBlacklist', [CAROL, true]);
  assert.equal(err(await X.W.call(CAROL, X.gift, G, 'acceptGiftCard', [id2])), 'TransferFailed');
  assert.equal(await X.status(id2), S.Pending, 'a failed accept changes nothing');
  X.W.warp(7n * DAY);
  await X.W.must(ALICE, X.gift, G, 'refundExpiredGift', [id2]);
});

test('a contract wallet can be the recipient', async () => {
  const X = await setup();
  const wallet = await X.W.deploy(DEPLOYER, mocks.GiftWallet.bytecode);
  const id = await made(X, ALICE, wallet, 3n * U);
  await X.W.must(DEPLOYER, wallet, mocks.GiftWallet.abi, 'exec', [X.gift, encodeFunctionData({ abi: G, functionName: 'acceptGiftCard', args: [id] })]);
  assert.equal(await X.bal(wallet), 3n * U);
});

test('re-entry from the token is refused', async () => {
  const X = await setup('ReentrantToken');
  const id = await made(X);
  // During BOB's accept, the token tries to accept again on the gift contract.
  await X.W.must(DEPLOYER, X.usdc, mocks.ReentrantToken.abi, 'arm', [X.gift, encodeFunctionData({ abi: G, functionName: 'acceptGiftCard', args: [id] })]);
  const r = await X.W.call(BOB, X.gift, G, 'acceptGiftCard', [id]);
  assert.equal(r.ok, false);
  assert.equal(await X.status(id), S.Pending);
  assert.equal(await X.bal(X.gift), 101n * U);
});

test('fuzz + invariant: random actions never pay out more than was locked, and every gift ends once', async () => {
  const X = await setup();
  let seed = 0x9e3779b9;
  const rnd = (n) => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) % n;
  };
  const people = [ALICE, BOB, CAROL];
  let fees = 0n;
  const start = new Map();
  for (const p of people) start.set(p, await X.bal(p));
  const model = new Map(); // id -> { from, to, amount, expiry, s }
  for (let step = 0; step < 300; step++) {
    const who = people[rnd(3)];
    const op = rnd(6);
    if (op === 0 || model.size === 0) {
      const to = people[rnd(3)];
      const amount = BigInt(rnd(20_000)) * U / 2n;
      const life = BigInt(rnd(400)) * DAY;
      const r = await X.create(who, to, amount, life);
      const okExpected = to !== who && amount >= MIN && amount <= MAX && life >= DAY && life <= 365n * DAY;
      assert.equal(r.ok, okExpected, `create ok mismatch at step ${step}`);
      if (r.ok) model.set(r.out, { from: who, to, amount, expiry: X.W.now() + life, s: S.Pending });
    } else if (op === 5) {
      X.W.warp(BigInt(rnd(30)) * DAY);
    } else {
      const ids = [...model.keys()];
      const id = ids[rnd(ids.length)];
      const g = model.get(id);
      const fn = ['acceptGiftCard', 'declineGiftCard', 'cancelGiftCard', 'refundExpiredGift'][op - 1];
      const r = await X.W.call(who, X.gift, G, fn, [id]);
      const live = X.W.now() < g.expiry;
      let expect = null;
      if (fn === 'acceptGiftCard' && g.s === S.Pending && who === g.to && live) expect = S.Redeemed;
      if (fn === 'declineGiftCard' && g.s === S.Pending && who === g.to) expect = S.Declined;
      if (fn === 'cancelGiftCard' && g.s === S.Pending && who === g.from && live) expect = S.Cancelled;
      if (fn === 'refundExpiredGift' && (g.s === S.Declined || (g.s === S.Pending && !live))) expect = S.Refunded;
      assert.equal(r.ok, expect !== null, `${fn} ok mismatch at step ${step}`);
      if (expect !== null) g.s = expect;
      if (expect === S.Redeemed) fees += fee(g.amount);
    }
    // Invariant: the contract holds exactly what is still owed, and totalEscrowed agrees.
    let owed = 0n;
    for (const g of model.values()) if (g.s === S.Pending || g.s === S.Declined) owed += g.amount + fee(g.amount);
    assert.equal(await X.bal(X.gift), owed, `escrow mismatch at step ${step}`);
    assert.equal(await X.W.view(X.gift, G, 'totalEscrowed'), owed);
    assert.equal(await X.bal(FEEW), fees, `fee mismatch at step ${step}`);
  }
  // Conservation: what people hold now + what is still locked = what they started with.
  let now = (await X.bal(X.gift)) + (await X.bal(FEEW));
  let was = 0n;
  for (const p of people) {
    now += await X.bal(p);
    was += start.get(p);
  }
  assert.equal(now, was);
  // Every recorded status matches the model.
  for (const [id, g] of model) assert.equal(Number((await X.W.view(X.gift, G, 'getGiftCard', [id])).status), g.s);
  // The run must actually reach every ending, or it proves little.
  const seen = new Set([...model.values()].map((g) => g.s));
  for (const s of [S.Pending, S.Redeemed, S.Declined, S.Cancelled, S.Refunded]) assert.ok(seen.has(s), `fuzz never reached status ${s}`);
});
