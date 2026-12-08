/* global process */
// Live GiftCard lifecycle on Sepolia with two TEST keys, built with the page's own transaction code (src/giftcard/txs.ts).
// Run: node --import ./scripts/giftcard-live/ts-hook.mjs scripts/giftcard-live/life-evm.mjs <status|run|refund-later>
// Keys (test networks only) live outside the repo: ~/.config/aretia/giftcard-evm-testnet-{deployer,recipient}.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createPublicClient, createWalletClient, http, formatEther, parseEther } from 'viem';
import { sepolia } from 'viem/chains';
import { privateKeyToAccount } from 'viem/accounts';
const { evmApprove, evmCreate, evmAction, evmBalanceCall } = await import('../../src/giftcard/txs.ts');

const CONTRACT = '0x94aaafe735eefb3d858b98c8fb804e6f3a910fe8';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const key = (n) => privateKeyToAccount(JSON.parse(readFileSync(join(homedir(), '.config/aretia', `giftcard-evm-testnet-${n}.json`), 'utf8')).privateKey);
const A = key('deployer'), B = key('recipient');
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) });
const wal = (acct) => createWalletClient({ account: acct, chain: sepolia, transport: http(RPC) });
const LATER = join(homedir(), '.config/aretia/giftcard-evm-refund-later.json');
const U = 1_000_000n;
const results = [];
const ok = (name, pass, note = '') => { results.push({ name, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${note ? '  ' + note : ''}`); };

const usdc = async (a) => BigInt((await pub.call({ to: USDC, data: evmBalanceCall(USDC, a).data })).data);
const status = async (id) => Number(BigInt((await pub.call({ to: CONTRACT, data: '0x' + statusSel + id.toString(16).padStart(64, '0') })).data));
const { keccak256 } = await import('../../src/swings/core/keccak.ts');
const statusSel = [...keccak256(new TextEncoder().encode('getGiftCardStatus(uint256)')).slice(0, 4)].map((x) => x.toString(16).padStart(2, '0')).join('');
const S = ['none', 'pending', 'redeemed', 'declined', 'cancelled', 'refunded'];

/** Public RPCs sit behind load balancers: a read right after a receipt can come from a node one block behind. Wait for it. */
async function caughtUp(block) {
  for (let i = 0; i < 30 && (await pub.getBlockNumber()) < block; i++) await new Promise((r) => setTimeout(r, 1500));
  await new Promise((r) => setTimeout(r, 1500));
}
async function send(acct, t) {
  const hash = await wal(acct).sendTransaction({ to: t.to, data: t.data });
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  await caughtUp(r.blockNumber);
  return { hash, r };
}
/** Expects the call to be refused by the contract (checked with a dry run, so nothing is spent). */
async function refused(acct, t) {
  try { await pub.call({ account: acct.address, to: t.to, data: t.data }); return false; } catch { return true; }
}
const ref = () => '0x' + [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
async function create(amount, lifeSec) {
  await send(A, evmApprove(A.address, USDC, CONTRACT, amount, 11155111));
  const expiry = Math.floor(Date.now() / 1000) + lifeSec;
  const { hash, r } = await send(A, evmCreate(A.address, CONTRACT, B.address, amount, expiry, ref(), 11155111));
  const log = r.logs.find((l) => l.address.toLowerCase() === CONTRACT);
  return { id: BigInt(log.topics[1]), hash, ok: r.status === 'success' };
}

const cmd = process.argv[2] ?? 'status';
console.log(`sender ${A.address}  recipient ${B.address}`);
for (const [n, a] of [['sender', A.address], ['recipient', B.address]]) console.log(`${n}: ${formatEther(await pub.getBalance({ address: a }))} ETH, ${Number(await usdc(a)) / 1e6} USDC`);
if (cmd === 'status') process.exit(0);

if (cmd === 'run') {
  if ((await usdc(A.address)) < 4n * U) { console.log('Sender needs at least 4 test USDC (faucet.circle.com, Ethereum Sepolia).'); process.exit(1); }
  if ((await pub.getBalance({ address: B.address })) < parseEther('0.005')) { await wal(A).sendTransaction({ to: B.address, value: parseEther('0.01') }).then((h) => pub.waitForTransactionReceipt({ hash: h })); console.log('topped up recipient gas'); }

  // 1. send -> accept
  let a0 = await usdc(A.address), b0 = await usdc(B.address);
  const g1 = await create(U, 2 * 86_400);
  ok('create gift 1 (1 USDC)', g1.ok && (await status(g1.id)) === 1, `id ${g1.id} tx ${g1.hash}`);
  ok('sender paid exactly 1 USDC into escrow', a0 - (await usdc(A.address)) === U);
  ok('sender cannot accept', await refused(A, evmAction('accept', A.address, CONTRACT, g1.id, 11155111)));
  ok('stranger cannot refund a live gift', await refused(B, evmAction('refund', B.address, CONTRACT, g1.id, 11155111)));
  ok('recipient cannot cancel', await refused(B, evmAction('cancel', B.address, CONTRACT, g1.id, 11155111)));
  const acc = await send(B, evmAction('accept', B.address, CONTRACT, g1.id, 11155111));
  ok('recipient accepts', acc.r.status === 'success' && S[await status(g1.id)] === 'redeemed', `tx ${acc.hash}`);
  ok('recipient received exactly 1 USDC', (await usdc(B.address)) - b0 === U);
  ok('accepted gift cannot be accepted again', await refused(B, evmAction('accept', B.address, CONTRACT, g1.id, 11155111)));

  // 2. send -> decline -> refund
  a0 = await usdc(A.address);
  const g2 = await create(U, 2 * 86_400);
  const dec = await send(B, evmAction('decline', B.address, CONTRACT, g2.id, 11155111));
  ok('recipient declines gift 2', dec.r.status === 'success' && S[await status(g2.id)] === 'declined', `tx ${dec.hash}`);
  ok('declined gift cannot be accepted', await refused(B, evmAction('accept', B.address, CONTRACT, g2.id, 11155111)));
  const ref2 = await send(A, evmAction('refund', A.address, CONTRACT, g2.id, 11155111));
  ok('sender refunds the declined gift', ref2.r.status === 'success' && S[await status(g2.id)] === 'refunded', `tx ${ref2.hash}`);
  ok('sender got the 1 USDC back', (await usdc(A.address)) === a0);

  // 3. send -> cancel
  a0 = await usdc(A.address);
  const g3 = await create(U, 2 * 86_400);
  const can = await send(A, evmAction('cancel', A.address, CONTRACT, g3.id, 11155111));
  ok('sender cancels gift 3 before expiry', can.r.status === 'success' && S[await status(g3.id)] === 'cancelled', `tx ${can.hash}`);
  ok('sender got the 1 USDC back', (await usdc(A.address)) === a0);

  // 4. expiry: made now, refunded tomorrow with `refund-later`
  const g4 = await create(U, 86_400 + 600);
  ok('create gift 4 to expire in ~1 day', S[await status(g4.id)] === 'pending', `id ${g4.id}`);
  ok('refund refused before expiry', await refused(A, evmAction('refund', A.address, CONTRACT, g4.id, 11155111)));
  writeFileSync(LATER, JSON.stringify({ id: g4.id.toString(), after: Date.now() + (86_400 + 660) * 1000 }));
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed. Gift ${g4.id} refunds after ${new Date(Date.now() + (86_400 + 660) * 1000).toISOString()}: run "refund-later".`);
}
if (cmd === 'refund-later') {
  if (!existsSync(LATER)) { console.log('No gift waiting.'); process.exit(1); }
  const { id, after } = JSON.parse(readFileSync(LATER, 'utf8'));
  if (Date.now() < after) { console.log(`Not expired yet; try after ${new Date(after).toISOString()}.`); process.exit(1); }
  const a0 = await usdc(A.address);
  ok('recipient cannot accept an expired gift', await refused(B, evmAction('accept', B.address, CONTRACT, BigInt(id), 11155111)));
  const r = await send(B, evmAction('refund', B.address, CONTRACT, BigInt(id), 11155111)); // anyone may trigger; money goes to the sender
  ok('anyone triggers the expired refund; it pays the sender', r.r.status === 'success' && S[await status(BigInt(id))] === 'refunded' && (await usdc(A.address)) - a0 === U, `tx ${r.hash}`);
}
