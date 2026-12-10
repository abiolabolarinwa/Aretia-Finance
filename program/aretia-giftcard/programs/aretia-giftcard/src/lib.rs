//! Aretia GiftCard for Solana. UNAUDITED. Devnet build live for testing; the mainnet build (100 USDC cap) is not deployed. Read docs/ARETIA_GIFTCARD.md first.
//!
//! The same rules as contracts-evm/AretiaGiftCard.sol: a sender locks USDC for ONE named recipient wallet; only that wallet can accept
//! it, by signing; the sender can cancel before expiry; after a decline or expiry anyone may refund it, and the refund always goes to
//! the sender. No admin instruction, no sweep. The only key with power is the program upgrade authority (see the doc).
//!
//! FEE: 1% on top, only when accepted. Creating a gift of `amount` locks amount + amount/100. Accepting pays the full `amount` to the
//! recipient and the 1% to Aretia's management fee wallet (FEE_WALLET, fixed here). Cancel, decline + refund and expiry + refund pay
//! everything in the vault back to the sender, fee included. A gift made before the fee existed (its vault holds only `amount`) pays
//! no fee on accept.
//!
//! Accounts: each gift is a PDA ["gift", sender, id] (the id is the sender's choice, so it is known before signing) holding the
//! record, and a token vault PDA ["vault", gift] owned by the gift. The record stays after the gift ends (with its final status), so
//! the history can always be read back from the chain; the vault is closed and its rent returned to the sender.
//! Only Circle's USDC mint is accepted (classic SPL Token program). Amounts are integers in USDC units (6 decimals).

use anchor_lang::prelude::*;
use anchor_lang::solana_program::pubkey;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

// Devnet and mainnet are separate programs. The mainnet id's keypair is ~/.config/solana/aretia-giftcard-mainnet-program.json.
#[cfg(feature = "devnet")]
declare_id!("JEC5k7cK3bAM5ujX4193Kf2vKgcehHJSMjSaApdY3qy1");
#[cfg(not(feature = "devnet"))]
declare_id!("CncSr1ksFWmg5iK8tWdi1MPUMrZPyrtahkV6sof2vdJt");

/// Circle's USDC. Mainnet by default; Circle's devnet USDC with the `devnet` feature.
#[cfg(not(feature = "devnet"))]
pub const USDC_MINT: Pubkey = pubkey!("EPjFWdd5AufqSSxqm1ZhUCdNJGkZE9v5MGQmHQqRRPKH");
#[cfg(feature = "devnet")]
pub const USDC_MINT: Pubkey = pubkey!("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");

/// Aretia's management fee wallet (the same one Launch and the swap fee pay). Receives 1% of each ACCEPTED gift.
pub const FEE_WALLET: Pubkey = pubkey!("2tcBrd1JQjL8VHNFRYB1EurbyLiVAKZTYTYk94aVoZX2");
pub const FEE_DIVISOR: u64 = 100; // 1%

pub fn fee_of(amount: u64) -> u64 {
    amount / FEE_DIVISOR
}

pub const MIN_AMOUNT: u64 = 1_000_000; // 1 USDC
/// 10,000 USDC on devnet. 100 USDC on mainnet until an independent audit; raising it needs a program upgrade.
#[cfg(feature = "devnet")]
pub const MAX_AMOUNT: u64 = 10_000_000_000;
#[cfg(not(feature = "devnet"))]
pub const MAX_AMOUNT: u64 = 100_000_000;
pub const MIN_LIFETIME: i64 = 86_400;
pub const MAX_LIFETIME: i64 = 365 * 86_400;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Status {
    Pending,
    Redeemed,
    Declined,
    Cancelled,
    Refunded,
}

#[account]
#[derive(InitSpace)]
pub struct Gift {
    pub sender: Pubkey,
    pub recipient: Pubkey,
    pub id: u64,
    pub amount: u64,
    pub created_at: i64,
    pub expiry: i64,
    pub status: Status,
    pub ended_at: i64,
    /// The app's reference (hash of its gift id and message). Not a secret; never needed to accept.
    pub reference: [u8; 32],
    pub bump: u8,
    pub vault_bump: u8,
}

#[program]
pub mod aretia_giftcard {
    use super::*;

    pub fn create_gift(ctx: Context<CreateGift>, id: u64, amount: u64, expiry: i64, reference: [u8; 32]) -> Result<()> {
        let sender = ctx.accounts.sender.key();
        let recipient = ctx.accounts.recipient.key();
        require!(recipient != sender && recipient != Pubkey::default(), GiftError::BadRecipient);
        require!((MIN_AMOUNT..=MAX_AMOUNT).contains(&amount), GiftError::BadAmount);
        let now = Clock::get()?.unix_timestamp;
        require!(expiry >= now + MIN_LIFETIME && expiry <= now + MAX_LIFETIME, GiftError::BadExpiry);
        let total = amount + fee_of(amount);
        require!(ctx.accounts.sender_token.amount >= total, GiftError::NotEnoughUsdc);

        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.sender_token.to_account_info(),
                    mint: ctx.accounts.mint.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.sender.to_account_info(),
                },
            ),
            total,
            ctx.accounts.mint.decimals,
        )?;
        ctx.accounts.vault.reload()?;
        require!(ctx.accounts.vault.amount == total, GiftError::NotFunded);

        let g = &mut ctx.accounts.gift;
        g.sender = sender;
        g.recipient = recipient;
        g.id = id;
        g.amount = amount;
        g.created_at = now;
        g.expiry = expiry;
        g.status = Status::Pending;
        g.ended_at = 0;
        g.reference = reference;
        g.bump = ctx.bumps.gift;
        g.vault_bump = ctx.bumps.vault;
        emit!(GiftCreated { gift: g.key(), sender, recipient, id, amount, expiry, reference });
        Ok(())
    }

    /// The recipient takes the gift: the full amount to the recipient's USDC account (made if missing, paid by the recipient), and the
    /// 1% fee to the fee wallet's USDC account (made if missing, also paid by the recipient).
    pub fn accept_gift(ctx: Context<AcceptGift>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let g = &ctx.accounts.gift;
        require!(g.status == Status::Pending, GiftError::NotPending);
        require!(now < g.expiry, GiftError::Expired);
        let amount = g.amount;
        // The fee is what the vault holds beyond the amount, capped at 1% (a gift made before the fee holds none).
        let fee = fee_of(amount).min(ctx.accounts.vault.amount.saturating_sub(amount));
        ctx.accounts.gift.status = Status::Redeemed;
        ctx.accounts.gift.ended_at = now;
        if fee > 0 {
            let id = ctx.accounts.gift.id.to_le_bytes();
            let seeds: &[&[u8]] = &[b"gift", ctx.accounts.gift.sender.as_ref(), &id, &[ctx.accounts.gift.bump]];
            token::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.to_account_info(),
                    TransferChecked {
                        from: ctx.accounts.vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.fee_token.to_account_info(),
                        authority: ctx.accounts.gift.to_account_info(),
                    },
                    &[seeds],
                ),
                fee,
                ctx.accounts.mint.decimals,
            )?;
            ctx.accounts.vault.reload()?;
        }
        pay_out(&ctx.accounts.gift, &ctx.accounts.vault, &ctx.accounts.recipient_token, &ctx.accounts.mint, &ctx.accounts.sender, &ctx.accounts.token_program, amount)?;
        emit!(GiftAccepted { gift: ctx.accounts.gift.key(), recipient: ctx.accounts.recipient.key(), amount });
        emit!(FeePaid { gift: ctx.accounts.gift.key(), fee_wallet: FEE_WALLET, fee });
        Ok(())
    }

    /// The recipient refuses. The USDC stays until refunded to the sender. Allowed after expiry too.
    pub fn decline_gift(ctx: Context<DeclineGift>) -> Result<()> {
        let g = &mut ctx.accounts.gift;
        require!(g.status == Status::Pending, GiftError::NotPending);
        g.status = Status::Declined;
        g.ended_at = Clock::get()?.unix_timestamp;
        emit!(GiftDeclined { gift: g.key(), recipient: g.recipient });
        Ok(())
    }

    /// The sender takes a pending gift back before it expires.
    pub fn cancel_gift(ctx: Context<SenderPayout>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(ctx.accounts.signer_is_sender(), GiftError::NotSender);
        let g = &ctx.accounts.gift;
        require!(g.status == Status::Pending, GiftError::NotPending);
        require!(now < g.expiry, GiftError::Expired);
        let amount = g.amount;
        let back = ctx.accounts.vault.amount; // amount + fee: nothing was given, so the fee goes back too
        ctx.accounts.gift.status = Status::Cancelled;
        ctx.accounts.gift.ended_at = now;
        pay_out(&ctx.accounts.gift, &ctx.accounts.vault, &ctx.accounts.sender_token, &ctx.accounts.mint, &ctx.accounts.sender, &ctx.accounts.token_program, amount)?;
        emit!(GiftCancelled { gift: ctx.accounts.gift.key(), sender: ctx.accounts.gift.sender, amount: back });
        Ok(())
    }

    /// Pays a declined gift, or a pending gift past its expiry, back to the SENDER. Anyone may call it.
    pub fn refund_expired_gift(ctx: Context<SenderPayout>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let g = &ctx.accounts.gift;
        require!(g.status == Status::Declined || (g.status == Status::Pending && now >= g.expiry), GiftError::NotRefundable);
        let amount = g.amount;
        let back = ctx.accounts.vault.amount;
        ctx.accounts.gift.status = Status::Refunded;
        ctx.accounts.gift.ended_at = now;
        pay_out(&ctx.accounts.gift, &ctx.accounts.vault, &ctx.accounts.sender_token, &ctx.accounts.mint, &ctx.accounts.sender, &ctx.accounts.token_program, amount)?;
        emit!(GiftRefunded { gift: ctx.accounts.gift.key(), sender: ctx.accounts.gift.sender, amount: back });
        Ok(())
    }
}

/// Sends the whole vault to `to`, then closes the vault (rent to the sender). Signed by the gift PDA.
fn pay_out<'info>(
    gift: &Account<'info, Gift>,
    vault: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    mint: &Account<'info, Mint>,
    sender: &AccountInfo<'info>,
    token_program: &Program<'info, Token>,
    amount: u64,
) -> Result<()> {
    require!(vault.amount >= amount, GiftError::NotFunded);
    let id = gift.id.to_le_bytes();
    let seeds: &[&[u8]] = &[b"gift", gift.sender.as_ref(), &id, &[gift.bump]];
    let signer = &[seeds];
    token::transfer_checked(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            TransferChecked { from: vault.to_account_info(), mint: mint.to_account_info(), to: to.to_account_info(), authority: gift.to_account_info() },
            signer,
        ),
        amount,
        mint.decimals,
    )?;
    // Anything else in the vault (a stranger's donation) goes with the payout's party only if it is the same token; the vault must be
    // empty to close, so leftovers are sent along to `to` as well.
    let mut v = vault.clone();
    v.reload()?;
    if v.amount > 0 {
        token::transfer_checked(
            CpiContext::new_with_signer(
                token_program.to_account_info(),
                TransferChecked { from: vault.to_account_info(), mint: mint.to_account_info(), to: to.to_account_info(), authority: gift.to_account_info() },
                signer,
            ),
            v.amount,
            mint.decimals,
        )?;
    }
    token::close_account(CpiContext::new_with_signer(
        token_program.to_account_info(),
        CloseAccount { account: vault.to_account_info(), destination: sender.clone(), authority: gift.to_account_info() },
        signer,
    ))
}

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct CreateGift<'info> {
    #[account(mut)]
    pub sender: Signer<'info>,
    /// CHECK: only its address is stored; it is the one wallet that may accept.
    // The large accounts below are boxed (heap, not stack): unboxed, this struct's account loading went over the 4 KB SBF stack
    // frame under platform-tools v1.43 ("Stack offset of 4344 exceeded").
    pub recipient: UncheckedAccount<'info>,
    #[account(address = USDC_MINT @ GiftError::WrongMint)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = sender)]
    pub sender_token: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = sender, space = 8 + Gift::INIT_SPACE, seeds = [b"gift", sender.key().as_ref(), &id.to_le_bytes()], bump)]
    pub gift: Box<Account<'info, Gift>>,
    #[account(init, payer = sender, seeds = [b"vault", gift.key().as_ref()], bump, token::mint = mint, token::authority = gift)]
    pub vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptGift<'info> {
    #[account(mut)]
    pub recipient: Signer<'info>,
    /// CHECK: receives the vault's rent; must be the gift's sender.
    #[account(mut, address = gift.sender)]
    pub sender: UncheckedAccount<'info>,
    #[account(mut, has_one = recipient @ GiftError::NotRecipient, seeds = [b"gift", gift.sender.as_ref(), &gift.id.to_le_bytes()], bump = gift.bump)]
    pub gift: Account<'info, Gift>,
    #[account(mut, seeds = [b"vault", gift.key().as_ref()], bump = gift.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(address = USDC_MINT @ GiftError::WrongMint)]
    pub mint: Box<Account<'info, Mint>>,
    #[account(init_if_needed, payer = recipient, associated_token::mint = mint, associated_token::authority = recipient)]
    pub recipient_token: Box<Account<'info, TokenAccount>>,
    /// CHECK: only its address matters: it must be FEE_WALLET.
    #[account(address = FEE_WALLET @ GiftError::WrongFeeWallet)]
    pub fee_wallet: UncheckedAccount<'info>,
    #[account(init_if_needed, payer = recipient, associated_token::mint = mint, associated_token::authority = fee_wallet)]
    pub fee_token: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DeclineGift<'info> {
    pub recipient: Signer<'info>,
    #[account(mut, has_one = recipient @ GiftError::NotRecipient, seeds = [b"gift", gift.sender.as_ref(), &gift.id.to_le_bytes()], bump = gift.bump)]
    pub gift: Account<'info, Gift>,
}

/// Cancel (signer must be the sender) and refund (anyone). The money always goes to the sender's own USDC account.
#[derive(Accounts)]
pub struct SenderPayout<'info> {
    pub signer: Signer<'info>,
    /// CHECK: receives the vault's rent; must be the gift's sender.
    #[account(mut, address = gift.sender)]
    pub sender: UncheckedAccount<'info>,
    #[account(mut, seeds = [b"gift", gift.sender.as_ref(), &gift.id.to_le_bytes()], bump = gift.bump)]
    pub gift: Account<'info, Gift>,
    #[account(mut, seeds = [b"vault", gift.key().as_ref()], bump = gift.vault_bump)]
    pub vault: Account<'info, TokenAccount>,
    #[account(address = USDC_MINT @ GiftError::WrongMint)]
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = gift.sender)]
    pub sender_token: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

impl SenderPayout<'_> {
    fn signer_is_sender(&self) -> bool {
        self.signer.key() == self.gift.sender
    }
}

#[event]
pub struct GiftCreated {
    pub gift: Pubkey,
    pub sender: Pubkey,
    pub recipient: Pubkey,
    pub id: u64,
    pub amount: u64,
    pub expiry: i64,
    pub reference: [u8; 32],
}
#[event]
pub struct GiftAccepted {
    pub gift: Pubkey,
    pub recipient: Pubkey,
    pub amount: u64,
}
#[event]
pub struct FeePaid {
    pub gift: Pubkey,
    pub fee_wallet: Pubkey,
    pub fee: u64,
}
#[event]
pub struct GiftDeclined {
    pub gift: Pubkey,
    pub recipient: Pubkey,
}
#[event]
pub struct GiftCancelled {
    pub gift: Pubkey,
    pub sender: Pubkey,
    pub amount: u64,
}
#[event]
pub struct GiftRefunded {
    pub gift: Pubkey,
    pub sender: Pubkey,
    pub amount: u64,
}

#[error_code]
pub enum GiftError {
    #[msg("The recipient must be another wallet.")]
    BadRecipient,
    #[msg("The amount is outside the allowed range.")]
    BadAmount,
    #[msg("The expiry must be between 1 and 365 days ahead.")]
    BadExpiry,
    #[msg("Not enough USDC.")]
    NotEnoughUsdc,
    #[msg("The vault did not receive exactly the amount.")]
    NotFunded,
    #[msg("Only USDC is accepted.")]
    WrongMint,
    #[msg("Only the recipient can do this.")]
    NotRecipient,
    #[msg("Only the sender can do this.")]
    NotSender,
    #[msg("The gift is no longer pending.")]
    NotPending,
    #[msg("The gift has expired.")]
    Expired,
    #[msg("The gift cannot be refunded yet.")]
    NotRefundable,
    #[msg("The fee must go to Aretia's fee wallet.")]
    WrongFeeWallet,
}
