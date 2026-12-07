# Aretia GiftCard

**Status (2026-12-07): milestones 1 and 2 of several. UNAUDITED. NOT deployed on any network, testnet or mainnet. No app code uses it yet.**

USDC gifts from one Aretia user to another. The sender locks USDC in an escrow contract for one named recipient wallet; only that
wallet can accept it, with its own signed transaction. The blockchain is the record of money; the app (later milestones) only indexes it.

## Owner decisions (2026-12-07)

- GiftCard uses black, white and grey only (an exception to the indigo brand, for this product only).
- Records and notifications go in Cloudflare D1, not Supabase. Access is checked in the API by wallet sign-in (D1 has no row-level security).
- Aretia usernames and profiles are built before the send flow, so recipients can be found by name.
- First milestone: the EVM contract and its tests.

## Milestones

1. **EVM escrow contract + tests** (this one): `contracts-evm/AretiaGiftCard.sol`.
2. **Aretia usernames and profiles** (server and page client done; the screens come with the /giftcard page in milestone 5).
3. Solana Anchor program with the same rules.
4. D1 tables, indexer of contract events (idempotent, waits for finality), API.
5. `/giftcard` page, home entry, send and receive flows (behind a flag, off).
6. Notifications (in-app + existing push), from indexed chain events only.
7. Testnet deployments, then an independent audit before any mainnet deployment.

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

Rules: no owner, admin, pause, fee, sweep or upgrade. One token per deployment, set in the constructor, along with the min and max
amount (planned: 1 USDC and 10,000 USDC, i.e. `1000000` and `10000000000`). Expiry is 1 to 365 days ahead (the app offers 7/30/60/90).
`ref` is the app's reference (hash of its gift id and message); it is not a secret and is never needed to accept.
Amounts are integers in USDC units (6 decimals). `totalEscrowed` always equals the gifts still held.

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
