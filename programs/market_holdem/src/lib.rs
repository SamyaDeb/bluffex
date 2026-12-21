//! Bluffex: poker where the board is the live SOL chart (docs 02, 03 and 07).
//! `market_holdem` is its code name.
//!
//! Never log, return or put in an error anything that comes from a private account.
#![allow(unexpected_cfgs, clippy::diverging_sub_expression)] // from the anchor macros

use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::ephemeral;

pub mod auth;
pub mod constants;
pub mod convert;
pub mod errors;
pub mod instructions;
pub mod oracle;
pub mod perm;
pub mod rules;
pub mod seal;
pub mod season;
pub mod state;

use instructions::*;

declare_id!("EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT");

#[ephemeral]
#[program]
pub mod market_holdem {
    use super::*;

    // ---------- admin (base) ----------

    pub fn init_config(
        ctx: Context<InitConfig>,
        bot_operator: Pubkey,
        validator: Pubkey,
        oracle_queue: Pubkey,
    ) -> Result<()> {
        admin::init_config(ctx, bot_operator, validator, oracle_queue)
    }

    pub fn delegate_house<'info>(ctx: Context<'info, Delegate<'info>>) -> Result<()> {
        admin::delegate_house(ctx)
    }

    pub fn init_season(ctx: Context<InitSeason>) -> Result<()> {
        admin::init_season(ctx)
    }

    pub fn delegate_season<'info>(ctx: Context<'info, Delegate<'info>>) -> Result<()> {
        admin::delegate_season(ctx)
    }

    pub fn set_pause(ctx: Context<SetPause>, paused: bool) -> Result<()> {
        admin::set_pause(ctx, paused)
    }

    // ---------- custody ----------

    pub fn init_ledger(ctx: Context<InitLedger>, session: Pubkey) -> Result<()> {
        custody::init_ledger(ctx, session)
    }

    pub fn delegate_ledger<'info>(
        ctx: Context<'info, Delegate<'info>>,
        wallet: Pubkey,
    ) -> Result<()> {
        custody::delegate_ledger(ctx, wallet)
    }

    pub fn init_ledger_permission(ctx: Context<InitLedgerPermission>) -> Result<()> {
        custody::init_ledger_permission(ctx)
    }

    pub fn set_session_viewer(ctx: Context<SetSessionViewer>, session: Pubkey) -> Result<()> {
        custody::set_session_viewer(ctx, session)
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64, nonce: u64) -> Result<()> {
        custody::deposit(ctx, amount, nonce)
    }

    pub fn delegate_ticket<'info>(
        ctx: Context<'info, Delegate<'info>>,
        wallet: Pubkey,
        nonce: u64,
    ) -> Result<()> {
        custody::delegate_ticket(ctx, wallet, nonce)
    }

    pub fn credit_deposit(ctx: Context<CreditDeposit>) -> Result<()> {
        custody::credit_deposit(ctx)
    }

    pub fn init_withdrawal(ctx: Context<InitWithdrawal>, nonce: u64) -> Result<()> {
        custody::init_withdrawal(ctx, nonce)
    }

    pub fn delegate_withdrawal<'info>(
        ctx: Context<'info, Delegate<'info>>,
        wallet: Pubkey,
        nonce: u64,
    ) -> Result<()> {
        custody::delegate_withdrawal(ctx, wallet, nonce)
    }

    pub fn request_withdrawal(ctx: Context<RequestWithdrawal>, amount: u64) -> Result<()> {
        custody::request_withdrawal(ctx, amount)
    }

    pub fn pay_withdrawal(ctx: Context<PayWithdrawal>) -> Result<()> {
        custody::pay_withdrawal(ctx)
    }

    pub fn init_sweep(ctx: Context<InitSweep>, nonce: u64) -> Result<()> {
        custody::init_sweep(ctx, nonce)
    }

    pub fn delegate_sweep<'info>(ctx: Context<'info, Delegate<'info>>, nonce: u64) -> Result<()> {
        custody::delegate_sweep(ctx, nonce)
    }

    pub fn sweep_rake(ctx: Context<SweepRake>) -> Result<()> {
        custody::sweep_rake(ctx)
    }

    pub fn pay_sweep(ctx: Context<PaySweep>) -> Result<()> {
        custody::pay_sweep(ctx)
    }

    // ---------- tables and seats ----------

    pub fn create_table(ctx: Context<CreateTable>, id: u64, bots_allowed: bool) -> Result<()> {
        table::create_table(ctx, id, bots_allowed)
    }

    pub fn create_seat(ctx: Context<CreateSeat>, _id: u64, seat: u8) -> Result<()> {
        table::create_seat(ctx, seat)
    }

    pub fn delegate_table_account<'info>(
        ctx: Context<'info, Delegate<'info>>,
        id: u64,
        kind: TableAccount,
        seat: u8,
    ) -> Result<()> {
        table::delegate_table_account(ctx, id, kind, seat)
    }

    pub fn init_table_permissions(ctx: Context<InitTablePermissions>, seat: u8) -> Result<()> {
        table::init_table_permissions(ctx, seat)
    }

    pub fn sit(ctx: Context<SeatChange>, seat: u8, seal_key: [u8; 32]) -> Result<()> {
        table::sit(ctx, seat, seal_key)
    }

    pub fn sit_bot(ctx: Context<SitBot>, seat: u8, seal_key: [u8; 32]) -> Result<()> {
        table::sit_bot(ctx, seat, seal_key)
    }

    pub fn sit_in(ctx: Context<SitIn>, seat: u8) -> Result<()> {
        table::sit_in(ctx, seat)
    }

    pub fn top_up(ctx: Context<TopUp>, seat: u8) -> Result<()> {
        table::top_up(ctx, seat)
    }

    pub fn leave(ctx: Context<SeatChange>, seat: u8) -> Result<()> {
        table::leave(ctx, seat)
    }

    pub fn evict(ctx: Context<SeatChange>, seat: u8) -> Result<()> {
        table::evict(ctx, seat)
    }

    pub fn close_table(ctx: Context<CloseTable>) -> Result<()> {
        table::close_table(ctx)
    }

    // ---------- the hand ----------

    pub fn advance(ctx: Context<Advance>) -> Result<()> {
        advance::advance(ctx)
    }

    pub fn submit_entropy(ctx: Context<SubmitEntropy>, bytes: [u8; 32]) -> Result<()> {
        deal::submit_entropy(ctx, bytes)
    }

    pub fn request_deal(ctx: Context<Advance>) -> Result<()> {
        advance::advance_if(ctx, |s| s == Step::RequestDeal)
    }

    pub fn deal_callback(
        ctx: Context<DealCallback>,
        randomness: [u8; 32],
        request_no: u64,
    ) -> Result<()> {
        deal::deal_callback(ctx, randomness, request_no)
    }

    pub fn act(ctx: Context<Act>, action: PlayerAction, lock_commit: [u8; 32]) -> Result<()> {
        play::act(ctx, action, lock_commit)
    }

    pub fn reveal(
        ctx: Context<Act>,
        seat: u8,
        cards: [i8; 2],
        salt: [u8; 30],
        choices: [u8; 2],
    ) -> Result<()> {
        play::reveal(ctx, seat, cards, salt, choices)
    }

    pub fn timeout(ctx: Context<Advance>) -> Result<()> {
        advance::advance_if(ctx, |s| s == Step::ActionTimedOut)
    }

    pub fn capture_price(ctx: Context<Advance>) -> Result<()> {
        advance::advance_if(ctx, |s| matches!(s, Step::Capture(_)))
    }

    pub fn void_hand(ctx: Context<Advance>) -> Result<()> {
        advance::advance_if(ctx, |s| s == Step::Void)
    }

    pub fn settle(ctx: Context<Advance>) -> Result<()> {
        advance::advance_if(ctx, |s| s == Step::Settle)
    }

    pub fn record_result(ctx: Context<RecordResult>) -> Result<()> {
        play::record_result(ctx)
    }

    // ---------- the crank ----------

    pub fn schedule(ctx: Context<Schedule>, seed: [u8; 32]) -> Result<()> {
        crank::schedule(ctx, seed)
    }

    pub fn ensure_crank(ctx: Context<Schedule>, seed: [u8; 32]) -> Result<()> {
        crank::ensure_crank(ctx, seed)
    }

    pub fn cancel_crank(ctx: Context<CancelCrank>) -> Result<()> {
        crank::cancel_crank(ctx)
    }
}
