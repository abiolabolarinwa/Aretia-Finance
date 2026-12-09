/* global process, Buffer */
// Live GiftCard lifecycle on Solana devnet with two TEST keys, built with the page's own instruction code (src/giftcard/txs.ts).
// Run: node --import ./scripts/giftcard-live/ts-hook.mjs scripts/giftcard-live/life-sol.mjs <status|run|refund-later>
// Keys (devnet only) live outside the repo: ~/.config/solana/aretia-giftcard-devnet-{deployer,recipient}.json
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as w3 from '@solana/web3.js';
const { solCreateData, solActionData, solCreateAccounts, solActionAccounts, SPL_TOKEN, ATA_PROGRAM } = await import('../../src/giftcard/txs.ts');
const { readSolanaGift } = await import('../../api/_giftChain.ts');

const PROGRAM = new w3.PublicKey('JEC5k7cK3bAM5ujX4193Kf2vKgcehHJSMjSaApdY3qy1');
const MINT = new w3.PublicKey('4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
const RPC = 'https://api.devnet.solana.com';
const conn = new w3.Connection(RPC, 'confirmed');
const kp = (n) => w3.Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(homedir(), '.config/solana', `aretia-giftcard-devnet-${n}.json`), 'utf8'))));
const A = kp('deployer'), B = kp('recipient');
// One file per run kind: the gift made before the fee (vault holds 1 USDC) and the one made with the fee (1.01 USDC).
const LATER = join(homedir(), '.config/solana/aretia-giftcard-refund-later.json');
const LATER_FEE = join(homedir(), '.config/solana/aretia-giftcard-refund-later-fee.json');
const FEE_WALLET = new w3.PublicKey('2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2');
const F = 10_000n; // 1% of 1 USDC
const U = 1_000_000n;
const results = [];
const ok = (name, pass, note = '') => { results.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${note ? '  ' + note : ''}`); };

const ata = (owner) => w3.PublicKey.findProgramAddressSync([owner.toBytes(), new w3.PublicKey(SPL_TOKEN).toBytes(), MINT.toBytes()], new w3.PublicKey(ATA_PROGRAM))[0];
const addrs = (id) => {
  const idb = Buffer.alloc(8); idb.writeBigUInt64LE(id);
  const gift = w3.PublicKey.findProgramAddressSync([Buffer.from('gift'), A.publicKey.toBytes(), idb], PROGRAM)[0];
  const vault = w3.PublicKey.findProgramAddressSync([Buffer.from('vault'), gift.toBytes()], PROGRAM)[0];
  return { gift: gift.toBase58(), vault: vault.toBase58(), senderToken: ata(A.publicKey).toBase58(), recipientToken: ata(B.publicKey).toBase58(), feeToken: ata(FEE_WALLET).toBase58() };
};
const usdc = async (owner) => BigInt((await conn.getTokenAccountBalance(ata(owner)).catch(() => ({ value: { amount: '0' } }))).value.amount);
const ix = (accounts, data) => new w3.TransactionInstruction({ programId: PROGRAM, keys: accounts.map(([a, isWritable, isSigner]) => ({ pubkey: new w3.PublicKey(a), isWritable, isSigner })), data: Buffer.from(data) });
async function send(signer, accounts, data) {
  const tx = new w3.Transaction().add(ix(accounts, data));
  return w3.sendAndConfirmTransaction(conn, tx, [signer], { commitment: 'confirmed' });
}
async function refused(signer, accounts, data) {
  const tx = new w3.Transaction().add(ix(accounts, data));
  tx.feePayer = signer.publicKey; tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash; tx.sign(signer);
  const sim = await conn.simulateTransaction(tx);
  return sim.value.err !== null;
}
/** The record as the server reads it: finalized, owned by the program. Waits for finality. */
async function chainStatus(gift) {
  for (let i = 0; i < 30; i++) {
    const g = await readSolanaGift({ name: 'Solana Devnet' }, [RPC], PROGRAM.toBase58(), gift, fetch).catch(() => null);
    if (g) return g.status;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}
async function waitStatus(gift, want) {
  for (let i = 0; i < 30; i++) { if ((await chainStatus(gift)) === want) return true; await new Promise((r) => setTimeout(r, 2000)); }
  return false;
}
const ref = () => '0x' + [...crypto.getRandomValues(new Uint8Array(32))].map((x) => x.toString(16).padStart(2, '0')).join('');
async function create(lifeSec) {
  const id = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 1000));
  const a = addrs(id);
  const expiry = Math.floor(Date.now() / 1000) + lifeSec;
  const sig = await send(A, solCreateAccounts(A.publicKey.toBase58(), B.publicKey.toBase58(), MINT.toBase58(), a), await solCreateData(id, U, expiry, ref()));
  return { id, a, sig };
}
const act = (action, signer, a) => solActionAccounts(action, signer.publicKey.toBase58(), A.publicKey.toBase58(), MINT.toBase58(), a);

const cmd = process.argv[2] ?? 'status';
console.log(`sender ${A.publicKey.toBase58()}  recipient ${B.publicKey.toBase58()}`);
for (const [n, k] of [['sender', A], ['recipient', B]]) console.log(`${n}: ${(await conn.getBalance(k.publicKey)) / 1e9} SOL, ${Number(await usdc(k.publicKey)) / 1e6} USDC`);
if (cmd === 'status') process.exit(0);

if (cmd === 'run') {
  if ((await usdc(A.publicKey)) < 4n * U) { console.log('Sender needs at least 4 devnet USDC (faucet.circle.com, Solana Devnet).'); process.exit(1); }
  if ((await conn.getBalance(B.publicKey)) < 0.02e9) { await w3.sendAndConfirmTransaction(conn, new w3.Transaction().add(w3.SystemProgram.transfer({ fromPubkey: A.publicKey, toPubkey: B.publicKey, lamports: 0.05e9 })), [A]); console.log('topped up recipient SOL'); }

  // 1. send -> accept (the recipient has no USDC account yet: accept must make it)
  let a0 = await usdc(A.publicKey); const b0 = await usdc(B.publicKey);
  const g1 = await create(2 * 86_400);
  ok('create gift 1 (1 USDC)', await waitStatus(g1.a.gift, 'pending'), `sig ${g1.sig}`);
  ok('sender paid exactly 1 USDC + 1% fee into escrow', a0 - (await usdc(A.publicKey)) === U + F);
  ok('sender cannot accept', await refused(A, act('accept', A, g1.a), await solActionData('accept')));
  ok('stranger cannot refund a live gift', await refused(B, act('refund', B, g1.a), await solActionData('refund')));
  ok('recipient cannot cancel', await refused(B, act('cancel', B, g1.a), await solActionData('cancel')));
  const f0 = await usdc(FEE_WALLET);
  const acc = await send(B, act('accept', B, g1.a), await solActionData('accept'));
  ok('recipient accepts', await waitStatus(g1.a.gift, 'redeemed'), `sig ${acc}`);
  ok('recipient received exactly 1 USDC (the full amount)', (await usdc(B.publicKey)) - b0 === U);
  ok('fee wallet received exactly the 1% fee', (await usdc(FEE_WALLET)) - f0 === F);
  ok('vault closed after payout', (await conn.getAccountInfo(new w3.PublicKey(g1.a.vault))) === null);

  // 2. send -> decline -> refund
  a0 = await usdc(A.publicKey);
  const g2 = await create(2 * 86_400);
  await waitStatus(g2.a.gift, 'pending');
  const dec = await send(B, act('decline', B, g2.a), await solActionData('decline'));
  ok('recipient declines gift 2', await waitStatus(g2.a.gift, 'declined'), `sig ${dec}`);
  ok('declined gift cannot be accepted', await refused(B, act('accept', B, g2.a), await solActionData('accept')));
  const r2 = await send(A, act('refund', A, g2.a), await solActionData('refund'));
  ok('sender refunds the declined gift', await waitStatus(g2.a.gift, 'refunded'), `sig ${r2}`);
  ok('sender got the 1 USDC and the fee back', (await usdc(A.publicKey)) === a0);

  // 3. send -> cancel
  a0 = await usdc(A.publicKey);
  const g3 = await create(2 * 86_400);
  await waitStatus(g3.a.gift, 'pending');
  const can = await send(A, act('cancel', A, g3.a), await solActionData('cancel'));
  ok('sender cancels gift 3 before expiry', await waitStatus(g3.a.gift, 'cancelled'), `sig ${can}`);
  ok('sender got the 1 USDC and the fee back', (await usdc(A.publicKey)) === a0);

  // 4. expiry: made now, refunded tomorrow with `refund-later`
  const g4 = await create(86_400 + 600);
  ok('create gift 4 to expire in ~1 day', await waitStatus(g4.a.gift, 'pending'), `id ${g4.id}`);
  ok('refund refused before expiry', await refused(A, act('refund', A, g4.a), await solActionData('refund')));
  writeFileSync(LATER_FEE, JSON.stringify({ id: g4.id.toString(), a: g4.a, back: (U + F).toString(), after: Date.now() + (86_400 + 660) * 1000 }));
  console.log(`\n${results.filter((r) => r.pass).length}/${results.length} passed. Gift 4 refunds after ${new Date(Date.now() + (86_400 + 660) * 1000).toISOString()}: run "refund-later".`);
}
if (cmd === 'refund-later') {
  const files = [LATER, LATER_FEE].filter((f) => existsSync(f));
  if (!files.length) { console.log('No gift waiting.'); process.exit(1); }
  for (const f of files) {
    const st = JSON.parse(readFileSync(f, 'utf8'));
    if (st.done) continue;
    if (Date.now() < st.after) { console.log(`${f}: not expired yet; try after ${new Date(st.after).toISOString()}.`); continue; }
    const a = { ...st.a, feeToken: ata(FEE_WALLET).toBase58() };
    const back = BigInt(st.back ?? U); // a gift made before the fee holds 1 USDC; one made with it, 1.01
    const a0 = await usdc(A.publicKey);
    ok('recipient cannot accept an expired gift', await refused(B, act('accept', B, a), await solActionData('accept')));
    const r = await send(B, act('refund', B, a), await solActionData('refund'));
    const pass = (await waitStatus(a.gift, 'refunded')) && (await usdc(A.publicKey)) - a0 === back;
    ok(`anyone triggers the expired refund; it pays the sender everything locked (${Number(back) / 1e6} USDC)`, pass, `sig ${r}`);
    if (pass) writeFileSync(f, JSON.stringify({ ...st, done: true }));
  }
}
