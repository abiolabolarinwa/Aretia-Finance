# Aretia GiftCard

**Status (2026-12-07): all seven milestones built. UNAUDITED. NOT deployed on any network, testnet or mainnet. Off on the site
(`PUBLIC_GIFTCARD_ENABLED` and `GIFTCARD_ENABLED` unset). Never tried with real or test USDC on a live network, and the page has not
been seen in a browser yet.** Real customer funds must wait for an independent audit (milestone 7).

## Owner decisions (2026-12-07)

- GiftCard uses black, white and grey only (an exception to the indigo brand, for this product only).
- Records and notifications go in Cloudflare D1, not Supabase. Access is checked in the API by wallet sign-in (D1 has no row-level security).
- Aretia usernames and profiles are built before the send flow, so recipients can be found by name.
- First milestone: the EVM contract and its tests.

## Milestones

| # | What | Where | State |
|---|---|---|---|
| 1 | EVM escrow contract + tests | `contracts-evm/AretiaGiftCard.sol` | built, 12 tests incl. fuzz/invariant |
| 2 | Profiles and usernames | `/api/profile`, `website/src/profile/` | built, 26 tests |
| 3 | Solana program, same rules | `program/aretia-giftcard/` | built (devnet build), 9 LiteSVM tests incl. fuzz |
| 4 | D1 records, chain verification, API | `/api/giftcard`, `website/api/_giftcard.ts`, `_giftChain.ts` | built, 16 tests |
| 5 | Page, home card, send/receive flows | `website/src/giftcard/panel.ts`, wallet `#/giftcard`, `/giftcard` | built; NOT yet seen in a browser |
| 6 | Notifications (in-app, push) | `gift_card_notifications`, `website/api/_giftPush.ts` | built, tested with fakes |
| 7 | Testnet deploy, then audit | owner | NOT done: needs owner keys and an auditor |

## The EVM contract

`contracts-evm/AretiaGiftCard.sol`, solc 0.8.26, optimizer 200 runs, EVM paris (like the other Aretia contracts).

| Function | Who | What |
|---|---|---|
| `createGiftCard(recipient, amount, expiry, ref)` | sender | pulls `amount` USDC (needs `approve`), checks the balance rose by exactly that, stores the gift |
| `acceptGiftCard(id)` | recipient only, before expiry | pays the full amount to the recipient, once |
| `declineGiftCard(id)` | recipient only, any time while pending | marks it declined; USDC stays until refunded |
| `cancelGiftCard(id)` | sender only, before expiry | pays it back to the sender |
| `refundExpiredGift(id)` | anyone | after a decline or past expiry, pays the **sender** |
| `getGiftCard(id)`, `getGiftCardStatus(id)` | view | status reads `Expired` for a pending gift past its expiry |

**Fee (2026-12-09): 1% on top, only when accepted.** A gift of `amount` locks `amount + amount/100` (the sender approves both). Accept pays
the full `amount` to the recipient and `amount/100` to Aretia's management fee wallet (EVM `0xeb8725e16e504036c2166aa47804d88ecc4d0945`,
Solana `2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2`, the same wallets as Launch and the swap fee). Cancel, decline + refund and expiry +
refund pay everything back to the sender, fee included. The wallet is a constructor argument on EVM (`feeWallet`, immutable) and a constant
in the Solana program (`FEE_WALLET`); the 1% is a constant in both. On Solana, accept makes the fee wallet's USDC account if it is missing
(the recipient pays its rent once), and a gift made before the fee existed pays no fee.

Rules: no owner, admin, pause, sweep or upgrade. One token per deployment, set in the constructor, along with the min and max
amount (planned: 1 USDC and 10,000 USDC, i.e. `1000000` and `10000000000`). Expiry is 1 to 365 days ahead (the app offers 7/30/60/90).
`ref` is the app's reference (hash of its gift id and message); it is not a secret and is never needed to accept.
Amounts are integers in USDC units (6 decimals). `totalEscrowed` always equals the gifts still held, fees included.

Known limits, on purpose:
- USDC can blacklist addresses. A blacklisted recipient cannot accept; the gift becomes refundable at expiry. A blacklisted sender
  cannot get a refund until unlisted, but cannot stop the recipient accepting.
- USDC sent to the contract directly (not via `createGiftCard`) is stuck for good: there is no sweep, by design.
- Each chain's deployment is separate. A gift is accepted only on the chain it was made on. No bridging.

## Tokens per chain (native, issuer-issued USDC only)

Check every address against Circle's own list before deploying: https://developers.circle.com/stablecoins/usdc-contract-addresses

| Chain | USDC | GiftCard |
|---|---|---|
| Ethereum | `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48` | not deployed |
| Base | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | not deployed (Base is dropped from other Aretia EVM work) |
| Polygon PoS | `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359` (not bridged USDC.e) | not deployed |
| Arbitrum One | `0xaf88d065e77c8cC2239327C5EDb3A432268e5831` (not USDC.e) | not deployed |
| OP Mainnet | `0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85` (not USDC.e) | not deployed |
| Avalanche C-Chain | `0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E` | not deployed |
| BNB Chain | none issued by Circle | **disabled** |
| Solana | `EPjFWdd5AufqSSxqm1ZhUCdNJGkZE9v5MGQmHQqRRPKH` | program not written (milestone 3) |

## Tests

`contracts-evm/test/giftcard.test.mjs` (run with `npm test` in `contracts-evm/test`; see its README) runs the committed artifact in an
in-process EVM: create/accept/decline/cancel/refund, wrong sender/recipient, double accept, expiry edges, insufficient USDC, a
fee-on-transfer token, a false-returning token, re-entry from the token, USDC-style blacklists, a contract-wallet recipient, and a
300-step seeded fuzz run that checks after every step that the contract holds exactly what is still owed and that money is conserved.

The brief asked for Foundry; this repo has no Foundry, and every Aretia EVM contract is tested with this harness, so GiftCard follows it.
No OpenZeppelin import either: the contract needs only a safe-transfer check and a re-entry lock, written inline, as the other contracts do.

Rebuild after editing the contract: `npm run compile:giftcard` in `contracts-evm/test`.

## Profiles and usernames (milestone 2)

`POST /api/profile` (`website/functions/api/profile.ts` -> `website/api/_profiles.ts`), data in its own D1 database.

- Sign-in is a free signed message with its own wording ("Sign in to your Aretia profile ..."); wallet and game sign-ins are
  refused here and the reverse. Nonces are single-use. Sessions last seven days; "sign out everywhere" ends them all.
- A profile is made the first time a wallet signs in. Signing in with another wallet while signed in LINKS it (up to 10, Solana and
  EVM), so one username can receive on every network. A wallet belongs to at most one profile.
- Usernames (`website/src/profile/username.ts`): 3-20 of a-z 0-9 _, lower case, unique, not only digits, no edge or double
  underscore, reserved words refused (aretia*, admin, support, official, ...). Changeable once every 30 days.
- `lookup` (signed in, 30 a minute): username prefix, exact `@name`, or a wallet address. Returns username, display name and
  wallet addresses only.
- No profile pictures yet (initials are shown); uploads can follow on R2 if wanted.

### To switch it on (owner)

```
npx wrangler d1 create aretia-core
npx wrangler d1 execute aretia-core --remote --file=website/d1-aretia/0001_profiles.sql
```

Then in the Cloudflare Pages project: add a D1 binding `ARETIA_DB` -> `aretia-core`, and a secret `PROFILE_SESSION_SECRET` (a long
random value of its own). Until both exist, `/api/profile` answers 503. Nothing on the site calls it yet.

## Solana program (milestone 3)

`program/aretia-giftcard/` (anchor-lang 0.30.1, built with `cargo build-sbf`, no Anchor CLI, like the pool). Program id in the code:
`JEC5k7cK3bAM5ujX4193Kf2vKgcehHJSMjSaApdY3qy1` (keypair kept OUTSIDE the repo, on the owner's machine at
`~/.config/solana/aretia-giftcard-devnet-program.json`). The committed `artifacts/aretia_giftcard.so` is the `--features devnet` build
(Circle devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`); the default build names mainnet USDC. A mainnet deployment gets its
own program id and keypair, and its upgrade authority should go to the treasury multisig.

- `create_gift(id, amount, expiry, reference)`: gift record PDA `["gift", sender, id]`, vault PDA `["vault", gift]`; checks the vault
  received exactly `amount`.
- `accept_gift` (recipient signs; makes their USDC account if missing), `decline_gift` (recipient), `cancel_gift` (sender, before expiry),
  `refund_expired_gift` (anyone; after a decline or expiry; pays only the sender's own USDC account).
- After a payout the vault is closed (rent back to the sender) and the record stays with its final status, so history can be read from
  the chain. Anything a stranger sends into a vault leaves with the payout.
- Tests: `cd program/aretia-giftcard/tests && cargo test --release` (LiteSVM; they check the artifact against its `.sha256`).

## Records, verification and API (milestone 4)

D1 tables (`website/d1-aretia/0002_giftcards.sql`): `gift_cards`, `gift_card_events`, `gift_card_notifications`. The brief's
`gift_card_recipients` is the profiles tables (`profiles`, `profile_wallets`), and `gift_card_networks` is code
(`website/src/giftcard/networks.ts`), so it cannot drift from what the server enforces. D1 has no row-level security: every query in
`_giftcard.ts` is scoped to the signed-in profile as sender or recipient (tested).

**The chain is the record of money.** A row becomes pending (funded), redeemed, declined, cancelled or refunded only when the server reads
that state from the chain: EVM by `getGiftCard(id)` at (latest block - confirmations) (3 Ethereum/Avalanche, 10 Base/Optimism,
20 Arbitrum, 64 Polygon); Solana by reading the record with `finalized` commitment, owned by the program. A create transaction is tied
to its row by a random 32-byte `ref` stored on-chain. Amount, sender, recipient, expiry and ref must all match, or the row is marked
failed. An RPC failure is "try again", never a status. A reorganisation before the confirmed depth leaves the gift unconfirmed (tested).
Events and notifications have unique keys, so re-reading never duplicates them. Amounts are integer text, never floats.

`POST /api/giftcard` ops: `networks`, `draft`, `funding`, `sync`, `get`, `list`, `stats`, `seen`, `notifications`, `read`.
`GET /api/giftcard?sweep=1` with `Authorization: Bearer CRON_SECRET` re-reads every gift in motion and sends pushes; run it every minute
with the server scheduler (`SCHEDULER_JOBS=alerts,launchbox,giftcard`, `server/worker/scheduler.mjs`).

## Page (milestone 5)

Inside the wallet at `#/giftcard` (deep link `#/giftcard/<gift id>`; `/giftcard` and `/giftcard?gift=<id>` redirect there), a sidebar
entry, and a home card ("Give digital value. Instantly.") with a count of unopened gifts. Black, white and grey only.
Sign in with an Aretia profile -> choose a username -> dashboard (Send a Gift, Redeem a Gift, five totals from confirmed gifts, tabs
Overview/Sent/Received/History, History filters, "Show more" paging, offline copy of the last list) -> six-step send (recipient search,
amount with $5-$500 chips, network with balance check and fee estimate, eight themes with live preview and message, 7/30/60/90-day
expiry, review with explicit confirmation) -> progress (exact-amount approval on EVM, never unlimited) -> "Your gift is on its way!".
A gift opens with Accept / Decline (recipient), Cancel (sender, before expiry), Refund (sender, after decline or expiry), its history
and explorer links. Transactions go through the wallets Aretia already uses (EvmSession; the sidebar Solana wallet, whose signed
transaction is checked byte for byte before sending). The personal message is kept by Aretia, not written on-chain.

## Notifications (milestone 6)

Made only from confirmed chain changes: received, confirmed, accepted, redeemed, declined, cancelled, refunded, expired, failed, plus
"transaction sent". Shown in the GiftCard bell (with unread count) and pushed through the EXISTING alert channels (browser push and
phone app, `deliver` in `api/_swingsNotify.ts`) of every wallet on the person's profile, once each, never older than a day.

## Environment variables

| Name | Where | What |
|---|---|---|
| `PUBLIC_GIFTCARD_ENABLED=0` | build | hides the page, sidebar entry and home card (shown by default since 2026-12-08) |
| `GIFTCARD_ENABLED=1` | Pages | turns on `/api/giftcard` (503 until then) |
| `ARETIA_DB` | Pages D1 binding | database `aretia-core` (migrations `0001`, `0002`) |
| `PROFILE_SESSION_SECRET` | Pages secret | signs profile sessions (own long random value) |
| `GIFTCARD_TESTNET=1` | Pages | use the test networks and Circle test USDC |
| `GIFTCARD_CONTRACT_<NETWORK>` | Pages | deployed contract (EVM) or program id (SOLANA); a network is usable only when set. `BNB` is ignored. |
| `GIFTCARD_RPC_<NETWORK>` | Pages, optional | comma-separated https RPC URLs (default: public nodes) |
| `CRON_SECRET` | Pages + server | the sweep's bearer secret (already used by alerts) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VAPID_*`, `FCM_SERVICE_ACCOUNT`, `SITE_ORIGIN` | Pages | already set for alerts; used to push |

## Deployment (owner; testnets first)

1. D1 (DONE 2026-12-08: `aretia-core` created, id 8473bb05-50e4-4fdb-be12-74c0dcac164c, 0001 + 0002 applied; `PROFILE_SESSION_SECRET` set on Pages): `npx wrangler d1 execute aretia-core --remote --file=website/d1-aretia/0002_giftcards.sql` (after 0001).
2. EVM testnets (Sepolia, Base Sepolia, Amoy, Arbitrum Sepolia, OP Sepolia, Fuji): open `contracts-evm/deploy-giftcard.html`
   (made by `node contracts-evm/make-deploy-giftcard.mjs`) and press Deploy per network with your own wallet; or deploy `AretiaGiftCard.artifact.json` bytecode with
   constructor `(Circle test USDC, 1000000, 10000000000, 0xeb8725e16e504036c2166aa47804d88ecc4d0945)`; verify with `AretiaGiftCard.standard-input.json`. Check each USDC address
   on Circle's page first.
3. Solana devnet: `solana program deploy program/aretia-giftcard/artifacts/aretia_giftcard.so --program-id ~/.config/solana/aretia-giftcard-devnet-program.json -u devnet`.
4. Pages: `GIFTCARD_TESTNET=1`, `GIFTCARD_ENABLED=1`, the contract addresses; build a preview with `PUBLIC_GIFTCARD_ENABLED=1`; try every
   flow with test USDC on two profiles.
5. Independent audit of both programs. Only then mainnet deployments, `GIFTCARD_TESTNET` unset, and an owner go-ahead.

## Security notes

- No admin, pause, sweep or upgrade path in the EVM contract, and the fee wallet cannot be changed; the Solana program's only power is its upgrade authority.
- Recipient-bound: only the recipient wallet can accept, by signing. No bearer secret exists.
- The server never credits balances and cannot move escrow; a page report only makes it look at the chain.
- Approval is for the exact gift amount plus the 1% fee. Only Circle's native USDC is accepted; BNB Chain is disabled.
- Sign-in messages are purpose-bound (profile vs wallet vs game), nonces single-use, sessions revocable.
- Known limits: USDC blacklisting can block an accept (refund at expiry) or a refund (until unlisted); USDC sent straight to the
  EVM contract is stuck; a sender whose drafts never fund leaves harmless draft rows; if USDC ever blacklisted the fee wallet, EVM
  accepts would fail (the gift is then refundable at expiry).

## Testnet deployments (2026-12-08)

| Network | Address | Notes |
|---|---|---|
| Sepolia (with 1% fee, in use) | `0xd5a6e074afc75cd6ef4f3e8848ec36512f2b2745` | 2026-12-09, tx `0x0da65b7d0c52de5d7f280cfbed1fbc140f8da01ed880e1eb224fdff080a2ace8`; `GIFTCARD_CONTRACT_ETHEREUM` points here |
| Sepolia (first, no fee, retired) | `0x94aaafe735eefb3d858b98c8fb804e6f3a910fe8` | tx `0x54b4eaf977ef1c153cdec75004749447fbe8831ea61a4be8a2dd5b00c2b08974`; holds only the 2026-12-08 refund-later test gift |
| Solana devnet | `JEC5k7cK3bAM5ujX4193Kf2vKgcehHJSMjSaApdY3qy1` | tx `2pKWVjnAyqXRjdShKs8XMMrM2VtUPLhU5mp1cRhGAtLCRt6LffcdgVrEqSzY9wYddRpJZCecPzdDcT3y2P854Zny`, slot 530918107; upgraded in place with the 1% fee on 2026-12-09 (program data extended by 10,240 bytes; tx `Jm6SGu3oSYakji4jy9vYL4csSZQpMmk89N8gX8kAEZVdxpPkLNZozayZ1hx69HQPTYdikedUffTRbSMmTGBjsqC`); same id, same account layout |

Deployers are test-only keys on the owner's machine, never in the repo: EVM `0x19118F622240DF6F447B63883eAbA9547FfcfD0D`
(`~/.config/aretia/giftcard-evm-testnet-deployer.json`), Solana `TfPEci3rrua94b8Umbg91ga2Pw6zrkxCTX1aahpnHEe`
(`~/.config/solana/aretia-giftcard-devnet-deployer.json`, also the devnet upgrade authority). Base Sepolia, Amoy, Arbitrum Sepolia,
OP Sepolia and Fuji are not deployed yet (deployer unfunded there).

**Solana build format.** Devnet activated SIMD-0500 (epoch 1224): new deployments of SBPF v0, v1 and v2 programs are refused
("Detected sbpf_version required by the executable which are not enabled"). The artifact is therefore built as **SBPF v3**:
`cargo build-sbf --arch v3 --features devnet` (cargo-build-sbf 4.1.0, platform-tools v1.54), 247,968 bytes with the fee
(sha256 2140d271e6b81dd1151686f99c874331e31dfd766b9d2a22c15ee1af6803134d), no "Stack offset" line. `AcceptGift`'s accounts are boxed too.
`CreateGift`'s large accounts are boxed: under platform-tools v1.43 its account loading went 248 bytes over the 4 KB stack frame.
Mainnet will need the same check of which SBPF versions it accepts at the time.

**2026-12-08:** `ARETIA_DB` bound to `aretia-core` and `GIFTCARD_ENABLED=1` set on Pages: the GiftCard server is on, test networks only (`GIFTCARD_TESTNET=1`).

**2026-12-09, 1% fee live on the test networks.** Unit tests: EVM 12/12 (fee paid only on accept, refunded on cancel/decline/expiry,
fuzz with fees in the conservation check), Solana LiteSVM 11/11 (adds: a gift made before the fee pays none; another fee wallet
is refused). Live on devnet: `life-sol.mjs run` 17/17 (sender paid 1.01, recipient got 1.00, fee wallet got 0.01, refunds
and cancels returned 1.01). Live on Sepolia: the same, checked from each transaction's own transfer logs (the public RPC lags
behind receipts; see `read-evm.mjs`). Still unaudited; never tried with real money.

## Mainnet launch (prepared 2026-12-10, NOT deployed)

The owner decided to launch on mainnet before the audit, with **at most 100 USDC per gift** until an independent audit is done.
The cap is enforced three times: in each mainnet contract (constructor maximum `100000000` on EVM; `MAX_AMOUNT` in the Solana
mainnet build), by the server (`capUnits`: 100 USDC whenever `GIFTCARD_TESTNET` is unset, or `GIFTCARD_MAX_USDC`, never above
the contract's limit), and on the page (larger cards show "After audit"). Raising it later means redeploying the EVM contracts and
upgrading the Solana program, then setting `GIFTCARD_MAX_USDC`.

Steps, all signed by the owner (Claude never holds mainnet keys):

1. **EVM** (Ethereum, Base, Polygon, Arbitrum, Optimism, Avalanche): open `contracts-evm/deploy-giftcard-mainnet.html`
   (made by `node contracts-evm/make-deploy-giftcard.mjs mainnet`) in a browser with your wallet and press Deploy per network.
   Constructor: `(Circle USDC, 1000000, 100000000, 0xeb8725e16e504036c2166aa47804d88ecc4d0945)`. Check each USDC address on
   Circle's page first. Verify on the explorer with `AretiaGiftCard.standard-input.json`. Each deploy costs that chain's gas
   (Ethereum is the expensive one). Copy the printed `GIFTCARD_CONTRACT_*` lines back.
2. **Solana**: program id `CncSr1ksFWmg5iK8tWdi1MPUMrZPyrtahkV6sof2vdJt` (keypair `~/.config/solana/aretia-giftcard-mainnet-program.json`,
   on the owner's machine only). Artifact `program/aretia-giftcard/artifacts/aretia_giftcard-mainnet.so` (`cargo build-sbf`, default
   SBPF format: mainnet has not activated SIMD-0500 as of 2026-12-10; sha256 in the `.sha256` file). About 1.9 SOL of rent. With your
   own funded key as payer and upgrade authority:
   `solana program deploy program/aretia-giftcard/artifacts/aretia_giftcard-mainnet.so --program-id ~/.config/solana/aretia-giftcard-mainnet-program.json -um -k <your key>`.
   Consider moving the upgrade authority to a hardware wallet or multisig afterwards.
3. **Cloudflare Pages**: delete `GIFTCARD_TESTNET`, set the mainnet `GIFTCARD_CONTRACT_*` values (Solana: the program id above),
   keep `GIFTCARD_ENABLED=1`. Gifts made on the test networks then stop showing on the page (their records stay in D1).
4. **First real gift**: $1 between two of the owner's own accounts on each network: create, accept (check 1% reached the fee wallet),
   another create + cancel. Only then tell users.

What is not proven: no audit; the mainnet Solana build is the same code as the tested devnet build but was not itself run in tests;
no mainnet transaction has ever been made.

## Mainnet deployments

| Network | Address | Notes |
|---|---|---|
| Polygon | `0x8bed6801fef794922922326a805fbe0c9b4fd15a` | 2026-12-10, deployed by the owner from the fee wallet via /giftcard-deploy.html. Read back: Circle USDC `0x3c49…3359`, min 1, max 100 USDC, feeWallet `0xeB87…0945`, FEE_DIVISOR 100, runtime 4,634 bytes like our build |

**2026-12-10:** Pages switched to mainnet: `GIFTCARD_TESTNET`, `GIFTCARD_CONTRACT_ETHEREUM` (Sepolia) and `GIFTCARD_CONTRACT_SOLANA` (devnet)
deleted; `GIFTCARD_CONTRACT_POLYGON` set. Base and Ethereum deploys failed in Phantom ("Unexpected error": no ETH for gas on Base;
too little ETH on Ethereum). Solana mainnet not deployed. No real gift made yet.

## Arc testnet (Circle's chain), 2026-12-20

- Contract: `0x94aaafe735eefb3d858b98c8fb804e6f3a910fe8` on Arc Testnet (chain 5042002, RPC https://rpc.testnet.arc.io), USDC `0x3600000000000000000000000000000000000000` (6 decimals), 1 to 10,000 USDC, 1% fee to `0xeb87...0945`.
- Same contract code as Sepolia and Polygon. On Arc, USDC is also the gas token, so nobody needs ETH.
- Live test `GIFTCARD_NET=arc GIFTCARD_CONTRACT=0x94aa... life-evm.mjs run`: 17/17 passed. Gift 4 waits for `refund-later` after 2026-12-21 15:28 UTC.
- Not on the website yet, not audited. Arc mainnet status and wallet support still to be checked before any switch.

## Moving to Arc mainnet only (owner, 2026-12-20)

- Arc mainnet: chain 5042, RPC https://rpc.mainnet.arc.io, explorer https://explorer.arc.io, USDC `0x3600000000000000000000000000000000000000` (checked on chain: 6 decimals, symbol USDC).
- The deploy page `/giftcard-deploy` now deploys on Arc only (100 USDC max per gift, fee wallet 0xeb87...0945). It adds Arc to the wallet if needed. Gas is paid in USDC on Arc.
- When `GIFTCARD_CONTRACT_ARC` is set in Cloudflare, the page offers Arc alone and every other network (Polygon included) disappears. Until then Polygon stays.
- Wallets that cannot add custom networks (Phantom's EVM side) cannot use Arc; MetaMask, Rabby and the email wallet can be asked to add it. Not yet tried with a real wallet.

### Arc mainnet deployment (2026-12-20)

| Network | Contract | Checked on chain |
|---|---|---|
| Arc (5042) | `0x509be9ff85607911c221a252b80308e5ce7f0f56` | USDC 0x3600..., min 1, max 100 USDC, feeWallet 0xeB87...0945, FEE_DIVISOR 100, runtime 4,634 bytes (same size as our build; constructor values are baked in), giftCount 0 |

Deployed by the owner from the fee wallet with Phantom. `GIFTCARD_CONTRACT_ARC` set in Cloudflare: the page now offers Arc only. Polygon contract 0x8bed... stays on chain, unused (no gifts were made on it).
### 100 USDC limit lifted (owner, 2026-12-20)

Owner: "Giftcard has been audited, remove the limit now". The audit report was not shared with us, so the docs do not name an auditor. Code default is now 10,000 USDC per gift and the deploy page deploys with a 10,000 maximum. The first Arc contract 0x509b...0f56 has 100 USDC baked in, so `GIFTCARD_MAX_USDC=100` stays set in Cloudflare until the owner deploys the 10,000 contract; then GIFTCARD_CONTRACT_ARC changes to it and GIFTCARD_MAX_USDC is deleted.

### Arc 10,000 USDC contract (2026-12-20)

Live contract: `0xc47c911308460d8809eb8d5117da381a06dca50c` on Arc (5042). Checked on chain: USDC 0x3600..., min 1, max 10,000 USDC, feeWallet 0xeB87...0945, FEE_DIVISOR 100, runtime 4,634 bytes, giftCount 0. `GIFTCARD_CONTRACT_ARC` points to it and `GIFTCARD_MAX_USDC` is deleted. The first Arc contract 0x509b...0f56 (100 max) had no gifts and is unused.
