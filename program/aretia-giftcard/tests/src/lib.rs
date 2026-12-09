//! Test harness for the GiftCard program: a LiteSVM with the committed devnet build, Circle's devnet USDC mint written in by hand, and
//! every instruction built by hand (no code shared with the program).
#![allow(dead_code)]

use litesvm::types::{FailedTransactionMetadata, TransactionMetadata};
use litesvm::LiteSVM;
pub use solana_address::Address;
pub use solana_instruction::{AccountMeta, Instruction};
pub use solana_keypair::Keypair;
pub use solana_signer::Signer;
use solana_transaction::Transaction;
use sha2::{Digest, Sha256};

pub const PROGRAM_ID: Address = Address::from_str_const("JEC5k7cK3bAM5ujX4193Kf2vKgcehHJSMjSaApdY3qy1");
pub const USDC: Address = Address::from_str_const("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
pub const TOKEN: Address = Address::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const ATA_PROGRAM: Address = Address::from_str_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
pub const SYSTEM: Address = Address::from_str_const("11111111111111111111111111111111");
pub const FEE_WALLET: Address = Address::from_str_const("2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2");
pub fn fee(amount: u64) -> u64 {
    amount / 100
}
pub const SOL: u64 = 1_000_000_000;
pub const U: u64 = 1_000_000;
pub const DAY: i64 = 86_400;
pub const T0: i64 = 1_800_000_000;

pub type Sent = Result<TransactionMetadata, FailedTransactionMetadata>;

pub fn program_so() -> String {
    let committed = concat!(env!("CARGO_MANIFEST_DIR"), "/../artifacts/aretia_giftcard.so");
    let bytes = std::fs::read(committed).expect("committed artifact");
    let record = std::fs::read_to_string(format!("{committed}.sha256")).expect("sha256 record");
    let want = record.split_whitespace().next().unwrap().to_lowercase();
    assert_eq!(format!("{:x}", Sha256::digest(&bytes)), want, "artifact and its .sha256 record are out of step");
    committed.to_string()
}
pub fn disc(name: &str) -> [u8; 8] {
    Sha256::digest(format!("global:{name}"))[..8].try_into().unwrap()
}
pub fn pda(seeds: &[&[u8]]) -> Address {
    Address::find_program_address(seeds, &PROGRAM_ID).0
}
pub fn gift_pda(sender: &Address, id: u64) -> Address {
    pda(&[b"gift", sender.as_ref(), &id.to_le_bytes()])
}
pub fn vault_pda(gift: &Address) -> Address {
    pda(&[b"vault", gift.as_ref()])
}
pub fn ata(owner: &Address, mint: &Address) -> Address {
    Address::find_program_address(&[owner.as_ref(), TOKEN.as_ref(), mint.as_ref()], &ATA_PROGRAM).0
}
fn m(a: Address, w: bool, s: bool) -> AccountMeta {
    if w { AccountMeta::new(a, s) } else { AccountMeta::new_readonly(a, s) }
}

pub struct Env {
    pub svm: LiteSVM,
    pub payer: Keypair,
}

/// An SPL token account's bytes: mint, owner, amount, initialised.
fn token_account(mint: &Address, owner: &Address, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1;
    d
}

impl Env {
    pub fn new() -> Self {
        let mut svm = LiteSVM::new();
        svm.add_program_from_file(PROGRAM_ID, program_so()).unwrap();
        let mut mint = vec![0u8; 82];
        mint[36..44].copy_from_slice(&(1_000_000_000 * U).to_le_bytes());
        mint[44] = 6;
        mint[45] = 1;
        svm.set_account(USDC, solana_account::Account { lamports: 1_461_600, data: mint.clone(), owner: TOKEN, executable: false, rent_epoch: 0 }).unwrap();
        let payer = Keypair::new();
        svm.airdrop(&payer.pubkey(), 1_000 * SOL).unwrap();
        let mut e = Env { svm, payer };
        e.set_time(T0);
        e
    }
    pub fn set_time(&mut self, unix: i64) {
        let mut c: solana_clock::Clock = self.svm.get_sysvar();
        c.unix_timestamp = unix;
        self.svm.set_sysvar(&c);
    }
    pub fn now(&self) -> i64 {
        self.svm.get_sysvar::<solana_clock::Clock>().unix_timestamp
    }
    pub fn user(&mut self, usdc: u64) -> Keypair {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), 10 * SOL).unwrap();
        self.set_token(&ata(&k.pubkey(), &USDC), &USDC, &k.pubkey(), usdc);
        k
    }
    pub fn set_token(&mut self, at: &Address, mint: &Address, owner: &Address, amount: u64) {
        self.svm.set_account(*at, solana_account::Account { lamports: 2_039_280, data: token_account(mint, owner, amount), owner: TOKEN, executable: false, rent_epoch: 0 }).unwrap();
    }
    pub fn usdc(&self, owner: &Address) -> u64 {
        self.amount(&ata(owner, &USDC))
    }
    pub fn amount(&self, a: &Address) -> u64 {
        match self.svm.get_account(a) {
            Some(acc) if acc.data.len() >= 72 => u64::from_le_bytes(acc.data[64..72].try_into().unwrap()),
            _ => 0,
        }
    }
    pub fn exists(&self, a: &Address) -> bool {
        self.svm.get_account(a).map(|a| a.lamports > 0).unwrap_or(false)
    }
    pub fn send(&mut self, ixs: &[Instruction], extra: &[&Keypair]) -> Sent {
        let mut signers: Vec<&Keypair> = vec![&self.payer];
        signers.extend_from_slice(extra);
        let tx = Transaction::new_signed_with_payer(ixs, Some(&self.payer.pubkey()), &signers, self.svm.latest_blockhash());
        let r = self.svm.send_transaction(tx);
        self.svm.expire_blockhash();
        r
    }
    /// (status, amount) of a gift record: status 0 pending, 1 redeemed, 2 declined, 3 cancelled, 4 refunded.
    pub fn gift(&self, g: &Address) -> (u8, u64) {
        let d = self.svm.get_account(g).expect("gift record").data;
        // 8 disc, sender 32, recipient 32, id 8, amount 8, created 8, expiry 8, status 1
        (d[8 + 32 + 32 + 8 + 8 + 8 + 8], u64::from_le_bytes(d[8 + 64 + 8..8 + 64 + 16].try_into().unwrap()))
    }
}

pub fn create_ix(sender: &Address, recipient: &Address, sender_token: &Address, mint: &Address, id: u64, amount: u64, expiry: i64) -> Instruction {
    let gift = gift_pda(sender, id);
    let mut d = disc("create_gift").to_vec();
    d.extend_from_slice(&id.to_le_bytes());
    d.extend_from_slice(&amount.to_le_bytes());
    d.extend_from_slice(&expiry.to_le_bytes());
    d.extend_from_slice(&[7u8; 32]);
    Instruction::new_with_bytes(PROGRAM_ID, &d, vec![
        m(*sender, true, true), m(*recipient, false, false), m(*mint, false, false), m(*sender_token, true, false),
        m(gift, true, false), m(vault_pda(&gift), true, false), m(TOKEN, false, false), m(SYSTEM, false, false),
    ])
}
pub fn create(sender: &Address, recipient: &Address, id: u64, amount: u64, expiry: i64) -> Instruction {
    create_ix(sender, recipient, &ata(sender, &USDC), &USDC, id, amount, expiry)
}
pub fn accept_ix(recipient: &Address, sender: &Address, gift: &Address) -> Instruction {
    Instruction::new_with_bytes(PROGRAM_ID, &disc("accept_gift"), vec![
        m(*recipient, true, true), m(*sender, true, false), m(*gift, true, false), m(vault_pda(gift), true, false), m(USDC, false, false),
        m(ata(recipient, &USDC), true, false), m(FEE_WALLET, false, false), m(ata(&FEE_WALLET, &USDC), true, false),
        m(TOKEN, false, false), m(ATA_PROGRAM, false, false), m(SYSTEM, false, false),
    ])
}
pub fn decline_ix(recipient: &Address, gift: &Address) -> Instruction {
    Instruction::new_with_bytes(PROGRAM_ID, &disc("decline_gift"), vec![m(*recipient, false, true), m(*gift, true, false)])
}
fn payout(name: &str, signer: &Address, sender: &Address, gift: &Address, sender_token: &Address) -> Instruction {
    Instruction::new_with_bytes(PROGRAM_ID, &disc(name), vec![
        m(*signer, false, true), m(*sender, true, false), m(*gift, true, false), m(vault_pda(gift), true, false), m(USDC, false, false),
        m(*sender_token, true, false), m(TOKEN, false, false),
    ])
}
pub fn cancel_ix(signer: &Address, sender: &Address, gift: &Address) -> Instruction {
    payout("cancel_gift", signer, sender, gift, &ata(sender, &USDC))
}
pub fn refund_ix(signer: &Address, sender: &Address, gift: &Address) -> Instruction {
    payout("refund_expired_gift", signer, sender, gift, &ata(sender, &USDC))
}
pub fn refund_ix_to(signer: &Address, sender: &Address, gift: &Address, to: &Address) -> Instruction {
    payout("refund_expired_gift", signer, sender, gift, to)
}

pub fn fails_with(r: Sent, needle: &str) {
    match r {
        Ok(_) => panic!("expected failure containing {needle:?}, but it succeeded"),
        Err(e) => {
            let t = format!("{:?} {}", e.err, e.meta.logs.join(" | "));
            assert!(t.contains(needle), "expected {needle:?} in: {t}");
        }
    }
}
