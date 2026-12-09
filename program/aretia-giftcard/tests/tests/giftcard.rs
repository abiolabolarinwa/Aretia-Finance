use aretia_giftcard_it::*;

const PENDING: u8 = 0;
const REDEEMED: u8 = 1;
const DECLINED: u8 = 2;
const CANCELLED: u8 = 3;
const REFUNDED: u8 = 4;

struct W {
    env: Env,
    alice: Keypair,
    bob: Keypair,
    carol: Keypair,
}
fn w() -> W {
    let mut env = Env::new();
    let alice = env.user(100_000 * U);
    let bob = env.user(0);
    let carol = env.user(0);
    W { env, alice, bob, carol }
}
fn made(x: &mut W, id: u64, amount: u64, life: i64) -> Address {
    let (a, b) = (x.alice.pubkey(), x.bob.pubkey());
    let exp = x.env.now() + life;
    x.env.send(&[create(&a, &b, id, amount, exp)], &[&x.alice]).expect("create");
    gift_pda(&a, id)
}

#[test]
fn create_locks_exactly_and_records() {
    let mut x = w();
    let g = made(&mut x, 1, 100 * U, 90 * DAY);
    assert_eq!(x.env.amount(&vault_pda(&g)), 101 * U, "amount + 1% fee locked");
    assert_eq!(x.env.usdc(&x.alice.pubkey()), 99_899 * U);
    assert_eq!(x.env.gift(&g), (PENDING, 100 * U));
}

#[test]
fn create_refuses_bad_inputs() {
    let mut x = w();
    let (a, b) = (x.alice.pubkey(), x.bob.pubkey());
    let now = x.env.now();
    fails_with(x.env.send(&[create(&a, &a, 1, 5 * U, now + 7 * DAY)], &[&x.alice]), "BadRecipient");
    fails_with(x.env.send(&[create(&a, &b, 1, U - 1, now + 7 * DAY)], &[&x.alice]), "BadAmount");
    fails_with(x.env.send(&[create(&a, &b, 1, 10_000 * U + 1, now + 7 * DAY)], &[&x.alice]), "BadAmount");
    fails_with(x.env.send(&[create(&a, &b, 1, 5 * U, now + DAY - 1)], &[&x.alice]), "BadExpiry");
    fails_with(x.env.send(&[create(&a, &b, 1, 5 * U, now + 366 * DAY)], &[&x.alice]), "BadExpiry");
    let poor = x.env.user(5 * U);
    let p = poor.pubkey();
    // 5 USDC is not enough for a 5 USDC gift: the 1% fee is on top.
    fails_with(x.env.send(&[create(&p, &b, 1, 5 * U, now + 7 * DAY)], &[&poor]), "NotEnoughUsdc");
    // Same id twice: the record already exists.
    made(&mut x, 9, 5 * U, 7 * DAY);
    assert!(x.env.send(&[create(&a, &b, 9, 5 * U, now + 7 * DAY)], &[&x.alice]).is_err());
}

#[test]
fn wrong_mint_is_refused() {
    let mut x = w();
    let fake = Address::new_unique();
    let mut mint = vec![0u8; 82];
    mint[44] = 6;
    mint[45] = 1;
    x.env.svm.set_account(fake, solana_account::Account { lamports: 1_461_600, data: mint, owner: TOKEN, executable: false, rent_epoch: 0 }).unwrap();
    let a = x.alice.pubkey();
    let fa = ata(&a, &fake);
    x.env.set_token(&fa, &fake, &a, 1_000 * U);
    let now = x.env.now();
    fails_with(x.env.send(&[create_ix(&a, &x.bob.pubkey(), &fa, &fake, 1, 5 * U, now + 7 * DAY)], &[&x.alice]), "WrongMint");
}

#[test]
fn only_recipient_accepts_once() {
    let mut x = w();
    let g = made(&mut x, 1, 100 * U, 90 * DAY);
    let (a, b, c) = (x.alice.pubkey(), x.bob.pubkey(), x.carol.pubkey());
    fails_with(x.env.send(&[accept_ix(&c, &a, &g)], &[&x.carol]), "NotRecipient");
    let rent_before = x.env.svm.get_balance(&a).unwrap();
    x.env.send(&[accept_ix(&b, &a, &g)], &[&x.bob]).expect("accept");
    assert_eq!(x.env.usdc(&b), 100 * U, "recipient gets the full amount");
    assert_eq!(x.env.usdc(&FEE_WALLET), U, "1% to the fee wallet");
    assert_eq!(x.env.gift(&g).0, REDEEMED);
    assert!(!x.env.exists(&vault_pda(&g)), "vault closed");
    assert!(x.env.svm.get_balance(&a).unwrap() > rent_before, "vault rent back to the sender");
    assert!(x.env.send(&[accept_ix(&b, &a, &g)], &[&x.bob]).is_err());
    // The vault is closed once paid, so nothing more can come out of it.
    assert!(x.env.send(&[cancel_ix(&a, &a, &g)], &[&x.alice]).is_err());
    assert!(x.env.send(&[refund_ix(&a, &a, &g)], &[&x.alice]).is_err());
    assert_eq!(x.env.gift(&g).0, REDEEMED);
}

#[test]
fn accept_makes_the_recipient_usdc_account_if_missing() {
    let mut x = w();
    let g = made(&mut x, 1, 3 * U, 7 * DAY);
    let fresh = Keypair::new();
    x.env.svm.airdrop(&fresh.pubkey(), SOL).unwrap();
    // A gift to someone with no USDC account yet.
    let a = x.alice.pubkey();
    let f = fresh.pubkey();
    let exp = x.env.now() + 7 * DAY;
    x.env.send(&[create(&a, &f, 2, 4 * U, exp)], &[&x.alice]).unwrap();
    let g2 = gift_pda(&a, 2);
    x.env.send(&[accept_ix(&f, &a, &g2)], &[&fresh]).expect("accept with new account");
    assert_eq!(x.env.usdc(&f), 4 * U);
    let _ = g;
}

#[test]
fn a_gift_made_before_the_fee_pays_no_fee() {
    let mut x = w();
    let g = made(&mut x, 1, 100 * U, 7 * DAY);
    // A vault holding only the amount, as gifts made by the earlier program do.
    let v = vault_pda(&g);
    x.env.set_token(&v, &USDC, &g, 100 * U);
    let (a, b) = (x.alice.pubkey(), x.bob.pubkey());
    x.env.send(&[accept_ix(&b, &a, &g)], &[&x.bob]).expect("accept legacy");
    assert_eq!(x.env.usdc(&b), 100 * U);
    assert_eq!(x.env.usdc(&FEE_WALLET), 0);
}

#[test]
fn accept_refuses_another_fee_wallet() {
    let mut x = w();
    let g = made(&mut x, 1, 10 * U, 7 * DAY);
    let (a, b) = (x.alice.pubkey(), x.bob.pubkey());
    let mut ix = accept_ix(&b, &a, &g);
    let other = x.carol.pubkey();
    ix.accounts[6] = AccountMeta::new_readonly(other, false);
    ix.accounts[7] = AccountMeta::new(ata(&other, &USDC), false);
    fails_with(x.env.send(&[ix], &[&x.bob]), "WrongFeeWallet");
}

#[test]
fn decline_then_refund_to_sender_by_anyone() {
    let mut x = w();
    let g = made(&mut x, 1, 100 * U, 90 * DAY);
    let (a, b, c) = (x.alice.pubkey(), x.bob.pubkey(), x.carol.pubkey());
    fails_with(x.env.send(&[decline_ix(&a, &g)], &[&x.alice]), "NotRecipient");
    x.env.send(&[decline_ix(&b, &g)], &[&x.bob]).unwrap();
    assert_eq!(x.env.gift(&g).0, DECLINED);
    assert!(x.env.send(&[accept_ix(&b, &a, &g)], &[&x.bob]).is_err());
    // The refund can only go to the sender's own USDC account.
    fails_with(x.env.send(&[refund_ix_to(&c, &a, &g, &ata(&c, &USDC))], &[&x.carol]), "ConstraintTokenOwner");
    x.env.send(&[refund_ix(&c, &a, &g)], &[&x.carol]).unwrap();
    assert_eq!(x.env.usdc(&a), 100_000 * U, "amount and fee back");
    assert_eq!(x.env.usdc(&FEE_WALLET), 0);
    assert_eq!(x.env.gift(&g).0, REFUNDED);
    assert!(x.env.send(&[refund_ix(&a, &a, &g)], &[&x.alice]).is_err());
}

#[test]
fn cancel_sender_only_before_expiry() {
    let mut x = w();
    let g = made(&mut x, 1, 10 * U, 7 * DAY);
    let (a, b) = (x.alice.pubkey(), x.bob.pubkey());
    fails_with(x.env.send(&[cancel_ix(&b, &a, &g)], &[&x.bob]), "NotSender");
    fails_with(x.env.send(&[refund_ix(&a, &a, &g)], &[&x.alice]), "NotRefundable");
    x.env.send(&[cancel_ix(&a, &a, &g)], &[&x.alice]).unwrap();
    assert_eq!(x.env.gift(&g).0, CANCELLED);
    assert_eq!(x.env.usdc(&a), 100_000 * U);
    let g2 = made(&mut x, 2, 10 * U, 7 * DAY);
    let t = x.env.now();
    x.env.set_time(t + 7 * DAY);
    fails_with(x.env.send(&[cancel_ix(&a, &a, &g2)], &[&x.alice]), "Expired");
}

#[test]
fn expiry_blocks_accept_and_allows_refund_and_decline() {
    let mut x = w();
    let g = made(&mut x, 1, 25 * U, 7 * DAY);
    let g2 = made(&mut x, 2, 25 * U, 7 * DAY);
    let (a, b, c) = (x.alice.pubkey(), x.bob.pubkey(), x.carol.pubkey());
    let t = x.env.now();
    x.env.set_time(t + 7 * DAY);
    fails_with(x.env.send(&[accept_ix(&b, &a, &g)], &[&x.bob]), "Expired");
    x.env.send(&[refund_ix(&c, &a, &g)], &[&x.carol]).unwrap();
    assert_eq!(x.env.gift(&g).0, REFUNDED);
    x.env.send(&[decline_ix(&b, &g2)], &[&x.bob]).unwrap();
    assert_eq!(x.env.gift(&g2).0, DECLINED);
}

#[test]
fn fuzz_random_actions_keep_escrow_exact() {
    let mut x = w();
    let people = [x.alice.insecure_clone(), x.bob.insecure_clone(), x.carol.insecure_clone()];
    for p in &people[1..] {
        x.env.set_token(&ata(&p.pubkey(), &USDC), &USDC, &p.pubkey(), 50_000 * U);
    }
    let total: u64 = people.iter().map(|p| x.env.usdc(&p.pubkey())).sum();
    let mut seed: u64 = 0x9e37_79b9_7f4a_7c15;
    let mut rnd = |n: u64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed % n
    };
    // (gift, sender idx, recipient idx, amount, expiry, status)
    let mut gifts: Vec<(Address, usize, usize, u64, i64, u8)> = vec![];
    let mut next_id = 1u64;
    let mut seen = [false; 5];
    let mut fees = 0u64;
    for step in 0..200 {
        let who = rnd(3) as usize;
        let op = rnd(6);
        let now = x.env.now();
        if op == 0 || gifts.is_empty() {
            let to = rnd(3) as usize;
            let amount = rnd(4_000) * U / 2;
            let life = rnd(30) as i64 * DAY;
            let ok_expected = to != who && amount >= U && amount <= 10_000 * U && life >= DAY && x.env.usdc(&people[who].pubkey()) >= amount + fee(amount);
            let (s, r) = (people[who].pubkey(), people[to].pubkey());
            let res = x.env.send(&[create(&s, &r, next_id, amount, now + life)], &[&people[who]]);
            assert_eq!(res.is_ok(), ok_expected, "create at step {step}");
            if res.is_ok() {
                gifts.push((gift_pda(&s, next_id), who, to, amount, now + life, PENDING));
            }
            next_id += 1;
        } else if op == 5 {
            x.env.set_time(now + rnd(5) as i64 * DAY);
        } else {
            let i = rnd(gifts.len() as u64) as usize;
            let (g, from, to, _amount, expiry, st) = gifts[i];
            let live = now < expiry;
            let (sp, me) = (people[from].pubkey(), people[who].pubkey());
            let (ix, expect) = match op {
                1 => (accept_ix(&me, &sp, &g), (st == PENDING && who == to && live).then_some(REDEEMED)),
                2 => (decline_ix(&me, &g), (st == PENDING && who == to).then_some(DECLINED)),
                3 => (cancel_ix(&me, &sp, &g), (st == PENDING && who == from && live).then_some(CANCELLED)),
                _ => (refund_ix(&me, &sp, &g), (st == DECLINED || (st == PENDING && !live)).then_some(REFUNDED)),
            };
            let res = x.env.send(&[ix], &[&people[who]]);
            assert_eq!(res.is_ok(), expect.is_some(), "op {op} at step {step}");
            if let Some(s) = expect {
                gifts[i].5 = s;
                if s == REDEEMED {
                    fees += fee(_amount);
                }
            }
        }
        // Invariant: every open gift's vault holds exactly its amount; people + vaults = what there was.
        let mut held = 0u64;
        for (g, _, _, amount, _, st) in &gifts {
            let v = x.env.amount(&vault_pda(g));
            if *st == PENDING || *st == DECLINED {
                assert_eq!(v, *amount + fee(*amount), "vault at step {step}");
            } else {
                assert!(!x.env.exists(&vault_pda(g)), "closed vault at step {step}");
            }
            held += v;
            assert_eq!(x.env.gift(g).0, *st);
        }
        let people_now: u64 = people.iter().map(|p| x.env.usdc(&p.pubkey())).sum();
        assert_eq!(x.env.usdc(&FEE_WALLET), fees, "fees at step {step}");
        assert_eq!(people_now + held + fees, total, "conservation at step {step}");
    }
    for g in &gifts {
        seen[g.5 as usize] = true;
    }
    assert!(seen.iter().all(|s| *s), "fuzz reached every status: {seen:?}");
}
