/* global process */
// Live GiftCard lifecycle on Sepolia with two TEST keys, built with the page's own transaction code (src/giftcard/txs.ts).
// Run: node --import ./scripts/giftcard-live/ts-hook.mjs scripts/giftcard-live/life-evm.mjs <status|run|refund-later>
// Keys (test networks only) live outside the repo: ~/.config/aretia/giftcard-evm-testnet-{deployer,recipient}.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, http, formatEther, parseEther } from 'viem';
import { NET, NET_NAME } from './net.mjs';
import { privateKeyToAccount } from 'viem/accounts';
const { evmApprove, evmCreate, evmAction, evmBalanceCall } = await import('../../src/giftcard/txs.ts');

// The contract with the 1% fee. The first one (no fee, 0x94aaafe7...) only still holds the refund-later gift made before the fee.
const OLD_CONTRACT = '0x94aaafe735eefb3d858b98c8fb804e6f3a910fe8';
const CONTRACT = (process.env.GIFTCARD_CONTRACT ?? (NET_NAME === 'sepolia' ? '0xd5a6e074afc75cd6ef4f3e8848ec36512f2b2745' : '')).toLowerCase();
if (!CONTRACT) throw new Error('set GIFTCARD_CONTRACT for this network');
const FEE_WALLET = '0xeb8725e16e504036c2166aa47804d88ecc4d0945';
const F = 10_000n; // 1% of 1 USDC
const USDC = NET.usdc;
const RPC = NET.rpc;
const key = (n) => privateKeyToAccount(JSON.parse(readFileSync(join(homedir(), '.config/aretia', `giftcard-evm-testnet-${n}.json`), 'utf8')).privateKey);
const A = key('deployer'), B = key('recipient');
const pub = createPublicClient({ chain: NET.chain, transport: http(RPC) });
const wal = (acct) => createWalletClient({ account: acct, chain: NET.chain, transport: http(RPC) });
// One file per contract, so a new run never overwrites a gift still waiting on the old one.
const LATER = join(homedir(), NET_NAME === 'sepolia' ? '.config/aretia/giftcard-evm-refund-later.json' : `.config/aretia/giftcard-${NET_NAME}-refund-later.json`);
const LATER_FEE = join(homedir(), NET_NAME === 'sepolia' ? '.config/aretia/giftcard-evm-refund-later-fee.json' : `.config/aretia/giftcard-${NET_NAME}-refund-later-fee.json`);
const U = 1_000_000n;
const results = [];
const ok = (name, pass, note = '') => { results.push({ name, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${note ? '  ' + note : ''}`); };

const usdc = async (a) => BigInt((await pub.call({ to: USDC, data: evmBalanceCall(USDC, a).data })).data);
const status = async (id, at = CONTRACT) => Number(BigInt((await pub.call({ to: at, data: '0x' + statusSel + id.toString(16).padStart(64, '0') })).data));
const { keccak256 } = await import('../../src/swings/core/keccak.ts');
const statusSel = [...keccak256(new TextEncoder().encode('getGiftCardStatus(uint256)')).slice(0, 4)].map((x) => x.toString(16).padStart(2, '0')).join('');
const S = ['none', 'pending', 'redeemed', 'declined', 'cancelled', 'refunded'];
/** Waits (up to ~60 s) for the contract to report `want` for gift `id`: reads can lag behind the receipt on a public RPC. */
async function statusIs(id, want, at = CONTRACT) {
  for (let i = 0; i < 20; i++) { if (S[await status(id, at)] === want) return true; await new Promise((r) => setTimeout(r, 3000)); }
  return false;
}

/** Public RPCs sit behind load balancers: a read right after a receipt can come from a node one block behind. Wait for it. */
async function caughtUp(block) {
  for (let i = 0; i < 30 && (await pub.getBlockNumber()) < block; i++) await new Promise((r) => setTimeout(r, 1500));
  await new Promise((r) => setTimeout(r, 1500));
}
async function send(acct, t) {
  // A lagging node can estimate gas against state from before our last transaction (e.g. an approval it has not seen): retry briefly.
  let hash;
  for (let i = 0; ; i++) {
    try { hash = await wal(acct).sendTransaction({ to: t.to, data: t.data }); break; }
    catch (e) { if (i >= 5) throw e; await new Promise((r) => setTimeout(r, 4000)); }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 600_000 });
  await caughtUp(r.blockNumber);
  return { hash, r };
}
/** Expects the call to be refused by the contract (checked with a dry run, so nothing is spent). */
async function refused(acct, t) {
  try { await pub.call({ account: acct.address, to: t.to, data: t.data }); return false; } catch { return true; }
}
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** USDC a transaction paid to `to`, read from its own receipt (balance reads can come from a lagging node). */
const paid = (receipt, to) => receipt.logs.filter((l) => l.address.toLowerCase() === USDC.toLowerCase() && l.topics[0] === TRANSFER && ('0x' + l.topics[2].slice(26)) === to.toLowerCase()).reduce((t, l) => t + BigInt(l.data), 0n);
const ref = () => '0x' + [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
async function create(amount, lifeSec) {
  await send(A, evmApprove(A.address, USDC, CONTRACT, amount + amount / 100n, NET.chain.id));
  const expiry = Math.floor(Date.now() / 1000) + lifeSec;
  const { hash, r } = await send(A, evmCreate(A.address, CONTRACT, B.address, amount, expiry, ref(), NET.chain.id));
  const log = r.logs.find((l) => l.address.toLowerCase() === CONTRACT);
  return { id: BigInt(log.topics[1]), hash, r, ok: r.status === 'success' };
}

const cmd = process.argv[2] ?? 'status';
console.log(`sender ${A.address}  recipient ${B.address}`);
for (const [n, a] of [['sender', A.address], ['recipient', B.address]]) console.log(`${n}: ${formatEther(await pub.getBalance({ address: a }))} ${NET.gasName}, ${Number(await usdc(a)) / 1e6} USDC`);
if (cmd === 'status') process.exit(0);

if (cmd === 'run') {
  if ((await usdc(A.address)) < 4n * U) { console.log(`Sender needs at least 4 test USDC (${NET.faucet}).`); process.exit(1); }
  if ((await pub.getBalance({ address: B.address })) < parseEther(NET.recipientGas) / 2n) { await wal(A).sendTransaction({ to: B.address, value: parseEther(NET.recipientGas) }).then((h) => pub.waitForTransactionReceipt({ hash: h })); console.log('topped up recipient gas'); }

  // 1. send -> accept
  let a0 = await usdc(A.address), b0 = await usdc(B.address);
  const g1 = await create(U, 2 * 86_400);
  ok('create gift 1 (1 USDC)', g1.ok && (await statusIs(g1.id, 'pending')), `id ${g1.id} tx ${g1.hash}`);
  ok('sender paid exactly 1 USDC + 1% fee into escrow', paid(g1.r, CONTRACT) === U + F);
  ok('sender cannot accept', await refused(A, evmAction('accept', A.address, CONTRACT, g1.id, 11155111)));
  ok('stranger cannot refund a live gift', await refused(B, evmAction('refund', B.address, CONTRACT, g1.id, 11155111)));
  ok('recipient cannot cancel', await refused(B, evmAction('cancel', B.address, CONTRACT, g1.id, 11155111)));
  const f0 = await usdc(FEE_WALLET);
  const acc = await send(B, evmAction('accept', B.address, CONTRACT, g1.id, 11155111));
  ok('recipient accepts', acc.r.status === 'success' && (await statusIs(g1.id, 'redeemed')), `tx ${acc.hash}`);
  ok('recipient received exactly 1 USDC (the full amount)', paid(acc.r, B.address) === U, `before ${b0}`);
  ok('fee wallet received exactly the 1% fee', paid(acc.r, FEE_WALLET) === F, `before ${f0}`);
  ok('accepted gift cannot be accepted again', await refused(B, evmAction('accept', B.address, CONTRACT, g1.id, 11155111)));

  // 2. send -> decline -> refund
  a0 = await usdc(A.address);
  const g2 = await create(U, 2 * 86_400);
  const dec = await send(B, evmAction('decline', B.address, CONTRACT, g2.id, 11155111));
  ok('recipient declines gift 2', dec.r.status === 'success' && (await statusIs(g2.id, 'declined')), `tx ${dec.hash}`);
  ok('declined gift cannot be accepted', await refused(B, evmAction('accept', B.address, CONTRACT, g2.id, 11155111)));
  const ref2 = await send(A, evmAction('refund', A.address, CONTRACT, g2.id, 11155111));
  ok('sender refunds the declined gift', ref2.r.status === 'success' && (await statusIs(g2.id, 'refunded')), `tx ${ref2.hash}`);
  ok('sender got the 1 USDC and the fee back', paid(ref2.r, A.address) === U + F && paid(ref2.r, FEE_WALLET) === 0n, `before ${a0}`);

  // 3. send -> cancel
  a0 = await usdc(A.address);
  const g3 = await create(U, 2 * 86_400);
  const can = await send(A, evmAction('cancel', A.address, CONTRACT, g3.id, 11155111));
  ok('sender cancels gift 3 before expiry', can.r.status === 'success' && (await statusIs(g3.id, 'cancelled')), `tx ${can.hash}`);
  ok('sender got the 1 USDC and the fee back', paid(can.r, A.address) === U + F && paid(can.r, FEE_WALLET) === 0n, `before ${a0}`);

  // 4. expiry: made now, refunded tomorrow with `refund-later`
  const g4 = await create(U, 86_400 + 600);
  ok('create gift 4 to expire in ~1 day', (await statusIs(g4.id, 'pending')), `id ${g4.id}`);
  ok('refund refused before expiry', await refused(A, evmAction('refund', A.address, CONTRACT, g4.id, 11155111)));
  writeFileSync(LATER_FEE, JSON.stringify({ id: g4.id.toString(), contract: CONTRACT, back: (U + F).toString(), after: Date.now() + (86_400 + 660) * 1000 }));
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed. Gift ${g4.id} refunds after ${new Date(Date.now() + (86_400 + 660) * 1000).toISOString()}: run "refund-later".`);
}
if (cmd === 'refund-later') {
  const files = [LATER, LATER_FEE].filter((f) => existsSync(f));
  if (!files.length) { console.log('No gift waiting.'); process.exit(1); }
  for (const f of files) {
    const st = JSON.parse(readFileSync(f, 'utf8'));
    const at = st.contract ?? OLD_CONTRACT;
    const back = BigInt(st.back ?? U);
    if (st.done) continue;
    if (Date.now() < st.after) { console.log(`${at}: not expired yet; try after ${new Date(st.after).toISOString()}.`); continue; }
    const id = BigInt(st.id);
    ok(`${at.slice(0, 10)}: recipient cannot accept an expired gift`, await refused(B, evmAction('accept', B.address, at, id, 11155111)));
    const r = await send(B, evmAction('refund', B.address, at, id, 11155111)); // anyone may trigger; money goes to the sender
    const pass = r.r.status === 'success' && (await statusIs(id, 'refunded', at)) && paid(r.r, A.address) === back;
    ok(`${at.slice(0, 10)}: anyone triggers the expired refund; it pays the sender everything locked`, pass, `tx ${r.hash}`);
    if (pass) writeFileSync(f, JSON.stringify({ ...st, done: true }));
  }
}
