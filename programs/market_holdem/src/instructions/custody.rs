//! Deposits, the private ledger, withdrawals and the rake sweep (doc 03, "Custody").
//!
//! Money crosses between the layers in three public one-way accounts: a ticket in, a
//! withdrawal request out, a sweep out. The ledger itself is never committed.
use super::Delegate;
use crate::{
    constants::*,
    errors::GameError,
    perm::{self, *},
    state::*,
};
use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, Transfer},
};
use ephemeral_rollups_sdk::{
    access_control::structs::PERMISSION_SEED,
    anchor::commit,
    consts::PERMISSION_PROGRAM_ID,
    ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder},
};

// ---------- Ledger ----------

#[derive(Accounts)]
pub struct InitLedger<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + PlayerLedger::INIT_SPACE, seeds = [LEDGER_SEED, wallet.key().as_ref()], bump)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    pub system_program: Program<'info, System>,
}

/// Base. `session` is the first session key; all zeros for none.
pub fn init_ledger(ctx: Context<InitLedger>, session: Pubkey) -> Result<()> {
    let a = ctx.accounts;
    perm::fund(&a.system_program, &a.payer, a.ledger.to_account_info())?;
    a.ledger.wallet = a.wallet.key();
    a.ledger.session = session;
    a.ledger.bump = ctx.bumps.ledger;
    Ok(())
}

pub fn delegate_ledger<'info>(ctx: Context<'info, Delegate<'info>>, wallet: Pubkey) -> Result<()> {
    Delegate::run(&ctx, &[LEDGER_SEED, wallet.as_ref()])
}

#[derive(Accounts)]
pub struct InitLedgerPermission<'info> {
    #[account(mut, seeds = [LEDGER_SEED, ledger.wallet.as_ref()], bump = ledger.bump)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    /// CHECK: the ledger's permission PDA
    #[account(mut, seeds = [PERMISSION_SEED, ledger.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    pub programs: PermissionPrograms<'info>,
}

/// PER, anyone, idempotent. The members come from the ledger, not from the caller.
pub fn init_ledger_permission(ctx: Context<InitLedgerPermission>) -> Result<()> {
    let a = ctx.accounts;
    if perm::exists(&a.permission) {
        return Ok(());
    }
    let wallet = a.ledger.wallet;
    a.programs.create(
        a.ledger.to_account_info(),
        &a.permission,
        perm::members(&wallet, &a.ledger.session),
        &[LEDGER_SEED, wallet.as_ref(), &[a.ledger.bump]],
    )
}

#[derive(Accounts)]
pub struct SetSessionViewer<'info> {
    /// The wallet itself, never a session key.
    pub wallet: Signer<'info>,
    #[account(mut, seeds = [LEDGER_SEED, wallet.key().as_ref()], bump = ledger.bump)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    /// CHECK: the ledger's permission PDA
    #[account(mut, seeds = [PERMISSION_SEED, ledger.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub ledger_permission: UncheckedAccount<'info>,
    /// These three are required while the wallet is seated.
    #[account(mut)]
    pub table: Option<Box<Account<'info, Table>>>,
    #[account(mut)]
    pub cards: Option<Box<Account<'info, HoleCards>>>,
    /// CHECK: the hole cards' permission PDA, checked in the handler
    #[account(mut)]
    pub cards_permission: Option<UncheckedAccount<'info>>,
    pub programs: PermissionPrograms<'info>,
}

/// PER. Replaces the session key everywhere at once, also in the middle of a hand. All
/// zeros revokes it.
pub fn set_session_viewer(ctx: Context<SetSessionViewer>, session: Pubkey) -> Result<()> {
    let a = ctx.accounts;
    require!(perm::exists(&a.ledger_permission), GameError::NoPermission);
    let wallet = a.wallet.key();
    a.ledger.session = session;
    a.programs.update(
        a.ledger.to_account_info(),
        &a.ledger_permission,
        perm::members(&wallet, &session),
        &[LEDGER_SEED, wallet.as_ref(), &[a.ledger.bump]],
    )?;

    if a.ledger.table == Pubkey::default() {
        return Ok(());
    }
    let (Some(table), Some(cards), Some(permission)) =
        (&mut a.table, &a.cards, &a.cards_permission)
    else {
        return err!(GameError::SeatAccountsRequired);
    };
    let (table_key, number) = (a.ledger.table, a.ledger.seat);
    require_keys_eq!(table.key(), table_key, GameError::WrongAccount);
    let seeds: &[&[u8]] = &[CARDS_SEED, table_key.as_ref(), &[number]];
    let (expected, bump) = Pubkey::find_program_address(seeds, &crate::ID);
    require_keys_eq!(cards.key(), expected, GameError::WrongAccount);
    require_keys_eq!(
        permission.key(),
        Pubkey::find_program_address(
            &[PERMISSION_SEED, expected.as_ref()],
            &PERMISSION_PROGRAM_ID
        )
        .0,
        GameError::WrongAccount
    );
    let seat = table
        .seats
        .get_mut(usize::from(number))
        .ok_or(GameError::WrongAccount)?;
    require_keys_eq!(seat.wallet, wallet, GameError::Unauthorized);
    seat.session = session;
    a.programs.update(
        cards.to_account_info(),
        permission,
        perm::members(&wallet, &session),
        &[CARDS_SEED, table_key.as_ref(), &[number], &[bump]],
    )
}

// ---------- Deposits ----------

#[derive(Accounts)]
#[instruction(amount: u64, nonce: u64)]
pub struct Deposit<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint @ GameError::WrongMint)]
    pub config: Box<Account<'info, Config>>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = wallet)]
    pub from: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [ESCROW_SEED], bump)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = payer, space = 8 + DepositTicket::INIT_SPACE, seeds = [DEPOSIT_SEED, wallet.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub ticket: Box<Account<'info, DepositTicket>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

/// Base: tokens into escrow, and a ticket that says so.
pub fn deposit(ctx: Context<Deposit>, amount: u64, nonce: u64) -> Result<()> {
    require!(amount > 0, GameError::BadAmount);
    let a = ctx.accounts;
    let accounts = Transfer {
        from: a.from.to_account_info(),
        to: a.escrow.to_account_info(),
        authority: a.wallet.to_account_info(),
    };
    token::transfer(CpiContext::new(a.token_program.key(), accounts), amount)?;
    a.ticket.set_inner(DepositTicket {
        wallet: a.wallet.key(),
        nonce,
        amount,
        consumed: false,
    });
    Ok(())
}

pub fn delegate_ticket<'info>(
    ctx: Context<'info, Delegate<'info>>,
    wallet: Pubkey,
    nonce: u64,
) -> Result<()> {
    Delegate::run(&ctx, &[DEPOSIT_SEED, wallet.as_ref(), &nonce.to_le_bytes()])
}

#[derive(Accounts)]
pub struct CreditDeposit<'info> {
    #[account(mut, seeds = [DEPOSIT_SEED, ticket.wallet.as_ref(), &ticket.nonce.to_le_bytes()], bump)]
    pub ticket: Box<Account<'info, DepositTicket>>,
    #[account(mut, seeds = [LEDGER_SEED, ticket.wallet.as_ref()], bump = ledger.bump)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    /// CHECK: the ledger's permission PDA
    #[account(seeds = [PERMISSION_SEED, ledger.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
}

/// PER, anyone, once per ticket. A ledger must be private before it holds anything.
pub fn credit_deposit(ctx: Context<CreditDeposit>) -> Result<()> {
    let a = ctx.accounts;
    require!(perm::exists(&a.permission), GameError::NoPermission);
    if a.ticket.consumed {
        return Ok(());
    }
    a.ledger.credit(a.ticket.amount)?;
    a.ticket.consumed = true;
    Ok(())
}

impl PlayerLedger {
    /// Cannot overflow in practice: every unit is backed by a token in escrow.
    pub fn credit(&mut self, amount: u64) -> Result<()> {
        self.available = self
            .available
            .checked_add(amount)
            .ok_or(GameError::Overflow)?;
        Ok(())
    }

    pub fn debit(&mut self, amount: u64) -> Result<()> {
        self.available = self
            .available
            .checked_sub(amount)
            .ok_or(GameError::InsufficientBalance)?;
        Ok(())
    }
}

// ---------- Withdrawals ----------

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct InitWithdrawal<'info> {
    pub wallet: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + WithdrawalRequest::INIT_SPACE, seeds = [WITHDRAW_SEED, wallet.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub request: Box<Account<'info, WithdrawalRequest>>,
    pub system_program: Program<'info, System>,
}

/// Base: an empty request, to be delegated and then filled on the PER.
pub fn init_withdrawal(ctx: Context<InitWithdrawal>, nonce: u64) -> Result<()> {
    let a = ctx.accounts;
    a.request.wallet = a.wallet.key();
    a.request.nonce = nonce;
    Ok(())
}

pub fn delegate_withdrawal<'info>(
    ctx: Context<'info, Delegate<'info>>,
    wallet: Pubkey,
    nonce: u64,
) -> Result<()> {
    // Once it holds an amount it may only be paid. The check ends its borrow of the
    // account before the delegation takes it over.
    {
        let target = &ctx.accounts.target;
        require_keys_eq!(*target.owner, crate::ID, GameError::WrongAccount);
        let data = target.try_borrow_data()?;
        let request = WithdrawalRequest::try_deserialize(&mut &data[..])?;
        require!(request.amount == 0 && !request.paid, GameError::AlreadyUsed);
    }
    Delegate::run(
        &ctx,
        &[WITHDRAW_SEED, wallet.as_ref(), &nonce.to_le_bytes()],
    )
}

#[commit]
#[derive(Accounts)]
pub struct RequestWithdrawal<'info> {
    /// The wallet itself, never a session key.
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(mut, seeds = [LEDGER_SEED, wallet.key().as_ref()], bump = ledger.bump)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    #[account(mut, seeds = [WITHDRAW_SEED, wallet.key().as_ref(), &request.nonce.to_le_bytes()], bump)]
    pub request: Box<Account<'info, WithdrawalRequest>>,
}

/// PER: ledger to request; only the request is committed to base.
pub fn request_withdrawal(ctx: Context<RequestWithdrawal>, amount: u64) -> Result<()> {
    let a = ctx.accounts;
    require!(amount > 0, GameError::BadAmount);
    require!(
        a.request.amount == 0 && !a.request.paid,
        GameError::AlreadyUsed
    );
    a.ledger.debit(amount)?;
    a.request.amount = amount;
    a.request.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        a.wallet.to_account_info(),
        a.magic_context.to_account_info(),
        a.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[a.request.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}

#[derive(Accounts)]
pub struct PayWithdrawal<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint @ GameError::WrongMint)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [WITHDRAW_SEED, request.wallet.as_ref(), &request.nonce.to_le_bytes()], bump)]
    pub request: Box<Account<'info, WithdrawalRequest>>,
    /// CHECK: only names the owner of `to`
    #[account(address = request.wallet)]
    pub wallet: UncheckedAccount<'info>,
    pub mint: Box<Account<'info, Mint>>,
    #[account(mut, seeds = [ESCROW_SEED], bump)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, associated_token::mint = mint, associated_token::authority = wallet)]
    pub to: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

/// Base, anyone, once per request.
pub fn pay_withdrawal(ctx: Context<PayWithdrawal>) -> Result<()> {
    let a = ctx.accounts;
    require!(a.request.amount > 0, GameError::BadAmount);
    require!(!a.request.paid, GameError::AlreadyPaid);
    a.request.paid = true;
    pay(
        &a.token_program,
        &a.escrow,
        &a.to,
        a.request.amount,
        ctx.bumps.escrow,
    )
}

fn pay<'info>(
    token_program: &Program<'info, Token>,
    escrow: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    amount: u64,
    bump: u8,
) -> Result<()> {
    let accounts = Transfer {
        from: escrow.to_account_info(),
        to: to.to_account_info(),
        authority: escrow.to_account_info(),
    };
    token::transfer(
        CpiContext::new_with_signer(token_program.key(), accounts, &[&[ESCROW_SEED, &[bump]]]),
        amount,
    )
}

// ---------- Rake sweep (G17) ----------

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct InitSweep<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = 8 + RakeSweep::INIT_SPACE, seeds = [SWEEP_SEED, &nonce.to_le_bytes()], bump)]
    pub sweep: Box<Account<'info, RakeSweep>>,
    pub system_program: Program<'info, System>,
}

/// Base: an empty sweep, to be delegated and then filled on the PER.
pub fn init_sweep(ctx: Context<InitSweep>, nonce: u64) -> Result<()> {
    ctx.accounts.sweep.nonce = nonce;
    Ok(())
}

pub fn delegate_sweep<'info>(ctx: Context<'info, Delegate<'info>>, nonce: u64) -> Result<()> {
    {
        let target = &ctx.accounts.target;
        require_keys_eq!(*target.owner, crate::ID, GameError::WrongAccount);
        let data = target.try_borrow_data()?;
        let sweep = RakeSweep::try_deserialize(&mut &data[..])?;
        require!(sweep.amount == 0 && !sweep.paid, GameError::AlreadyUsed);
    }
    Delegate::run(&ctx, &[SWEEP_SEED, &nonce.to_le_bytes()])
}

#[commit]
#[derive(Accounts)]
pub struct SweepRake<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [HOUSE_SEED], bump)]
    pub house: Box<Account<'info, HouseLedger>>,
    #[account(mut, seeds = [SWEEP_SEED, &sweep.nonce.to_le_bytes()], bump)]
    pub sweep: Box<Account<'info, RakeSweep>>,
}

/// PER, anyone: all accrued rake into one sweep, which is committed to base.
pub fn sweep_rake(ctx: Context<SweepRake>) -> Result<()> {
    let a = ctx.accounts;
    require!(a.sweep.amount == 0 && !a.sweep.paid, GameError::AlreadyUsed);
    let amount = a.house.accrued;
    require!(amount > 0, GameError::BadAmount);
    a.house.accrued = 0;
    a.house.swept = a
        .house
        .swept
        .checked_add(amount)
        .ok_or(GameError::Overflow)?;
    a.sweep.amount = amount;
    a.sweep.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        a.payer.to_account_info(),
        a.magic_context.to_account_info(),
        a.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[a.sweep.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}

#[derive(Accounts)]
pub struct PaySweep<'info> {
    #[account(mut, seeds = [SWEEP_SEED, &sweep.nonce.to_le_bytes()], bump)]
    pub sweep: Box<Account<'info, RakeSweep>>,
    #[account(mut, seeds = [ESCROW_SEED], bump)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [HOUSE_VAULT_SEED], bump)]
    pub house_vault: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Base, anyone, once per sweep.
pub fn pay_sweep(ctx: Context<PaySweep>) -> Result<()> {
    let a = ctx.accounts;
    require!(a.sweep.amount > 0, GameError::BadAmount);
    require!(!a.sweep.paid, GameError::AlreadyPaid);
    a.sweep.paid = true;
    pay(
        &a.token_program,
        &a.escrow,
        &a.house_vault,
        a.sweep.amount,
        ctx.bumps.escrow,
    )
}
