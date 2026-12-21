//! Throwaway spike program for docs/05 spikes S0–S3 (not the game program).
//!
//! S0: delegate to the PER, write, set a permission, a zero-SOL session key pays.
//! S1: a VRF callback writes an account that already carries a private permission.
//! S2: capture_price lands only while the feed's publish_time is in [target, target + 1].
//! S3: owner + session key are the only readers; revoking the session key removes it.
//! S4: base escrow -> deposit ticket -> PER ledger credit -> withdrawal request committed -> paid once.
//! S5: a Hydra crank drives a permissionless, time-gated `advance` with no relayer.
//! S6, S7: the real deal and crank capture, in `s6_s7.rs`.
//!
//! Never log private data here: logs can reach members of any private account in a tx.

use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi},
        structs::{
            EphemeralMembersArgs, EphemeralPermission, Member, PERMISSION_SEED, TX_BALANCES_FLAG,
            TX_LOGS_FLAG, TX_MESSAGE_FLAG,
        },
    },
    anchor::{commit, delegate, ephemeral, vrf, vrf_callback},
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    cpi::DelegateConfig,
    ephem::MagicIntentBundleBuilder,
    vrf::{
        consts::{program_identity_pubkey, DEFAULT_EPHEMERAL_QUEUE, DEFAULT_EPHEMERAL_TEST_QUEUE},
        instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
};
const INSTRUCTIONS_ID: Pubkey = pubkey!("Sysvar1nstructions1111111111111111111111111");
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer as TokenTransfer};
use ephemeral_rollups_sdk::crank::hydra::{
    ephemeral as hydra_cpi, find_ephemeral_crank_pda, hydra_crank_caller, CreateArgs,
};
use ephemeral_rollups_sdk::ephemeral_accounts::rent as ephemeral_rent;
use hydra_api::instruction::{SchedMeta, ScheduledIx};
use hydra_api::state::{crank_account_size, region_len_for};
use session_keys::{session_auth_or, Session, SessionError, SessionTokenV2};

pub mod s6_s7;
pub use s6_s7::*;

declare_id!("AyptU6ohidL3o9FmQej6JAtHSssCNEeMBV6cbch15wA6");

pub const SEAT_SEED: &[u8] = b"seat";
pub const CAPTURE_SEED: &[u8] = b"capture";
pub const TICKER_SEED: &[u8] = b"ticker";
pub const ESCROW_SEED: &[u8] = b"escrow";
pub const ESCROW_AUTH_SEED: &[u8] = b"escrow_auth";
pub const LEDGER_SEED: &[u8] = b"ledger";
pub const DEPOSIT_SEED: &[u8] = b"deposit";
pub const WITHDRAW_SEED: &[u8] = b"withdraw";
/// Seconds between `advance` steps (stands in for a hand's action/capture deadlines).
pub const STEP_SECS: i64 = 2;

/// MagicBlock SOL/USD feed on the PER (docs/05).
pub const SOL_USD_FEED: Pubkey = pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
pub const ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");

const PROGRAM_IDENTITY: Pubkey = program_identity_pubkey(&crate::ID);

// Feed layout (Full verification): 8 disc | 32 write_authority | 1 tag | 32 feed_id |
// i64 price @73 | u64 conf @81 | i32 exponent @89 (stored +8, real −8) | i64 publish_time @93 |
// i64 prev_publish_time @101 | i64 ema_price @109 | u64 ema_conf @117 | u64 posted_slot @125
const FEED_TAG: usize = 40;
const FEED_ID: usize = 41;
const FEED_PRICE: usize = 73;
const FEED_PUBLISH: usize = 93;
const FEED_POSTED_SLOT: usize = 125;
const FEED_MIN_LEN: usize = 133;
const VERIFICATION_FULL: u8 = 1;

#[ephemeral]
#[program]
pub mod per_spike {
    use super::*;

    /// Base: create the seat and pre-fund rent for its 2-member ephemeral permission.
    pub fn init_seat(ctx: Context<InitSeat>, session_signer: Pubkey) -> Result<()> {
        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.owner.to_account_info(),
                    to: ctx.accounts.seat.to_account_info(),
                },
            ),
            ephemeral_rollups_sdk::ephemeral_accounts::rent(EphemeralPermission::size_of(2) as u32),
        )?;
        let seat = &mut ctx.accounts.seat;
        seat.owner = ctx.accounts.owner.key();
        seat.session_signer = session_signer;
        seat.cards = [0; 2];
        seat.deals = 0;
        seat.touches = 0;
        Ok(())
    }

    /// Base: delegate the seat to the PER validator passed as the first remaining account.
    pub fn delegate_seat(ctx: Context<DelegateSeat>) -> Result<()> {
        let validator = ctx.remaining_accounts.first().map(|a| a.key());
        ctx.accounts.delegate_seat(
            &ctx.accounts.owner,
            &[SEAT_SEED, ctx.accounts.owner.key().as_ref()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// PER: create the permission (owner + session key, private). Idempotent.
    pub fn init_seat_permission(ctx: Context<SeatPermission>) -> Result<()> {
        if *ctx.accounts.permission.owner == PERMISSION_PROGRAM_ID && !ctx.accounts.permission.data_is_empty() {
            return Ok(());
        }
        let seat = &ctx.accounts.seat;
        let members = seat_members(seat.owner, Some(seat.session_signer));
        let seeds: &[&[u8]] = &[SEAT_SEED, seat.owner.as_ref(), &[ctx.bumps.seat]];
        CreateEphemeralPermissionCpi {
            payer: ctx.accounts.seat.to_account_info(),
            permissioned_account: ctx.accounts.seat.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            args: EphemeralMembersArgs { is_private: true, members },
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }

    /// PER: replace the member list; `keep_session = false` revokes the session key (S3).
    /// Owner only (never the session key).
    pub fn set_seat_members(ctx: Context<SeatPermission>, keep_session: bool) -> Result<()> {
        let seat = &ctx.accounts.seat;
        require_keys_eq!(ctx.accounts.signer.key(), seat.owner, SpikeError::Unauthorized);
        let session = keep_session.then_some(seat.session_signer);
        let members = seat_members(seat.owner, session);
        let seeds: &[&[u8]] = &[SEAT_SEED, seat.owner.as_ref(), &[ctx.bumps.seat]];
        UpdateEphemeralPermissionCpi {
            payer: ctx.accounts.seat.to_account_info(),
            permissioned_account: ctx.accounts.seat.to_account_info(),
            permission: ctx.accounts.permission.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            authority: ctx.accounts.seat.to_account_info(),
            authority_is_signer: false,
            args: EphemeralMembersArgs { is_private: true, members },
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }

    /// PER: an action signed by the owner or a valid V2 session key (S0 fee payer test).
    #[session_auth_or(
        ctx.accounts.seat.owner == ctx.accounts.signer.key(),
        SpikeError::Unauthorized
    )]
    pub fn touch(ctx: Context<Touch>) -> Result<()> {
        ctx.accounts.seat.touches = ctx.accounts.seat.touches.saturating_add(1);
        Ok(())
    }

    /// PER: request randomness; the callback writes the private seat (S1).
    pub fn request_deal(ctx: Context<RequestDeal>, caller_seed: [u8; 32]) -> Result<()> {
        let q = ctx.accounts.oracle_queue.key();
        require!(
            q == DEFAULT_EPHEMERAL_QUEUE || q == DEFAULT_EPHEMERAL_TEST_QUEUE,
            SpikeError::WrongQueue
        );
        let ix = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: ctx.accounts.payer.key(),
                oracle_queue: q,
                callback_program_id: crate::ID,
                callback_discriminator: instruction::DealCallback::DISCRIMINATOR.to_vec(),
                caller_seed,
                accounts_metas: Some(vec![SerializableAccountMeta {
                    pubkey: ctx.accounts.seat.key(),
                    is_signer: false,
                    is_writable: true,
                }]),
                callback_args: None,
            },
            PROGRAM_IDENTITY,
        );
        ctx.accounts.invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
        Ok(())
    }

    /// VRF callback: derive two cards (1..=20 deck slots) and write them into the private seat.
    pub fn deal_callback(ctx: Context<DealCallback>, randomness: [u8; 32]) -> Result<()> {
        let seat = &mut ctx.accounts.seat;
        let a = randomness[0] % 20;
        let mut b = randomness[1] % 19;
        if b >= a {
            b += 1;
        }
        seat.cards = [a + 1, b + 1];
        seat.deals = seat.deals.saturating_add(1);
        Ok(())
    }

    /// Base: create the public capture record (PDA of the creator).
    pub fn init_capture(ctx: Context<InitCapture>) -> Result<()> {
        let c = &mut ctx.accounts.capture;
        c.authority = ctx.accounts.authority.key();
        c.target = 0;
        c.prices = [0; 4];
        c.publish_times = [0; 4];
        c.posted_slots = [0; 4];
        Ok(())
    }

    pub fn delegate_capture(ctx: Context<DelegateCapture>) -> Result<()> {
        let validator = ctx.remaining_accounts.first().map(|a| a.key());
        ctx.accounts.delegate_capture(
            &ctx.accounts.authority,
            &[CAPTURE_SEED, ctx.accounts.authority.key().as_ref()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// PER, permissionless: arm the next capture target (unix seconds).
    pub fn arm_capture(ctx: Context<ArmCapture>, street: u8, target: i64) -> Result<()> {
        require!(street < 4, SpikeError::BadStreet);
        let c = &mut ctx.accounts.capture;
        c.target = target;
        c.prices[street as usize] = 0;
        c.publish_times[street as usize] = 0;
        c.posted_slots[street as usize] = 0;
        Ok(())
    }

    /// PER, permissionless: write-once capture while publish_time ∈ [target, target + 1] (S2).
    pub fn capture_price(ctx: Context<CapturePrice>, street: u8) -> Result<()> {
        require!(street < 4, SpikeError::BadStreet);
        let feed = &ctx.accounts.feed;
        require_keys_eq!(feed.key(), SOL_USD_FEED, SpikeError::WrongFeed);
        require_keys_eq!(*feed.owner, ORACLE_PROGRAM_ID, SpikeError::WrongFeed);
        let (price, publish_time, posted_slot) = read_feed(&feed.try_borrow_data()?, &feed.key())?;

        let c = &mut ctx.accounts.capture;
        let s = street as usize;
        if c.prices[s] != 0 {
            return Ok(()); // write-once: second capture is a no-op
        }
        require!(publish_time >= c.target, SpikeError::TooEarly);
        require!(publish_time <= c.target + 1, SpikeError::Stale);
        c.prices[s] = price;
        c.publish_times[s] = publish_time;
        c.posted_slots[s] = posted_slot;
        Ok(())
    }

    // ---------------- S5: Hydra crank ----------------

    /// Base: create the ticker and fund it to sponsor its crank's ephemeral rent.
    pub fn init_ticker(ctx: Context<InitTicker>) -> Result<()> {
        let info = ctx.accounts.ticker.to_account_info();
        let (metas, data) = scheduled_advance(&info.key());
        let needed = Rent::get()?.minimum_balance(info.data_len())
            + ephemeral_rent(crank_account_size(region_len_for(metas.len(), data.len())) as u32);
        let missing = needed.saturating_sub(info.lamports());
        if missing > 0 {
            transfer(
                CpiContext::new(
                    ctx.accounts.system_program.key(),
                    Transfer { from: ctx.accounts.authority.to_account_info(), to: info },
                ),
                missing,
            )?;
        }
        let t = &mut ctx.accounts.ticker;
        t.authority = ctx.accounts.authority.key();
        t.crank = Pubkey::default();
        t.steps = 0;
        t.crank_steps = 0;
        t.calls = 0;
        t.deadline = 0;
        t.last_step_unix = 0;
        t.max_late_secs = 0;
        Ok(())
    }

    pub fn delegate_ticker(ctx: Context<DelegateTicker>) -> Result<()> {
        let validator = ctx.remaining_accounts.first().map(|a| a.key());
        ctx.accounts.delegate_ticker(
            &ctx.accounts.authority,
            &[TICKER_SEED, ctx.accounts.authority.key().as_ref()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// PER: create a Hydra crank that calls `advance` every `interval_slots`, `iterations` times.
    pub fn schedule_ticker(ctx: Context<ScheduleTicker>, seed: [u8; 32], interval_slots: u64, iterations: u64) -> Result<()> {
        let ticker_key = ctx.accounts.ticker.key();
        let (expected, _) = find_ephemeral_crank_pda(&ticker_key.to_bytes(), &seed);
        require_keys_eq!(ctx.accounts.crank.key(), Pubkey::new_from_array(expected.to_bytes()), SpikeError::Unauthorized);
        let (metas, data) = scheduled_advance(&ticker_key);
        let authority = ctx.accounts.ticker.authority;
        let bump = ctx.bumps.ticker;
        hydra_cpi::create(
            &ctx.accounts.ticker.to_account_info(),
            &ctx.accounts.crank.to_account_info(),
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.magic_program.to_account_info(),
            &CreateArgs {
                seed,
                authority: ctx.accounts.payer.key().to_bytes(),
                start_slot: Clock::get()?.slot + interval_slots,
                interval_slots,
                remaining: iterations,
                priority_tip: 0,
                cu_limit: 0,
                scheduled: &[ScheduledIx { program_id: crate::ID.to_bytes(), metas: &metas, data: &data }],
            },
            &[&[TICKER_SEED, authority.as_ref(), &[bump]]],
        )?;
        let t = &mut ctx.accounts.ticker;
        t.crank = ctx.accounts.crank.key();
        t.deadline = Clock::get()?.unix_timestamp + STEP_SECS;
        Ok(())
    }

    /// PER, permissionless and time-gated: steps once the deadline has passed; otherwise a no-op.
    /// Counts steps driven by this ticker's own crank separately.
    pub fn advance(ctx: Context<Advance>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let by_crank = hydra_crank_caller(&ctx.accounts.instructions_sysvar.to_account_info(), 0)
            .ok()
            .flatten()
            .map(|c| c == ctx.accounts.ticker.crank)
            .unwrap_or(false);
        let t = &mut ctx.accounts.ticker;
        t.calls = t.calls.saturating_add(1);
        if t.deadline == 0 || now < t.deadline {
            return Ok(());
        }
        t.max_late_secs = t.max_late_secs.max((now - t.deadline) as u32);
        t.steps = t.steps.saturating_add(1);
        if by_crank {
            t.crank_steps = t.crank_steps.saturating_add(1);
        }
        t.last_step_unix = now;
        t.deadline = now + STEP_SECS;
        Ok(())
    }

    // ---------------- S4: custody ----------------

    /// Base: create the program-owned escrow token account (never delegated).
    pub fn init_escrow(_ctx: Context<InitEscrow>) -> Result<()> {
        Ok(())
    }

    /// Base: create and delegate-ready ledger for a wallet.
    pub fn init_ledger(ctx: Context<InitLedger>) -> Result<()> {
        let l = &mut ctx.accounts.ledger;
        l.wallet = ctx.accounts.wallet.key();
        l.available = 0;
        Ok(())
    }

    pub fn delegate_ledger(ctx: Context<DelegateLedger>) -> Result<()> {
        let validator = ctx.remaining_accounts.first().map(|a| a.key());
        ctx.accounts.delegate_ledger(
            &ctx.accounts.wallet,
            &[LEDGER_SEED, ctx.accounts.wallet.key().as_ref()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// Base: move tokens into escrow and create the deposit ticket.
    pub fn deposit(ctx: Context<Deposit>, amount: u64, nonce: u64) -> Result<()> {
        require!(amount > 0, SpikeError::BadAmount);
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.key(),
                TokenTransfer {
                    from: ctx.accounts.wallet_ata.to_account_info(),
                    to: ctx.accounts.escrow.to_account_info(),
                    authority: ctx.accounts.wallet.to_account_info(),
                },
            ),
            amount,
        )?;
        let t = &mut ctx.accounts.ticket;
        t.wallet = ctx.accounts.wallet.key();
        t.nonce = nonce;
        t.amount = amount;
        t.consumed = false;
        Ok(())
    }

    pub fn delegate_ticket(ctx: Context<DelegateTicket>, nonce: u64) -> Result<()> {
        let validator = ctx.remaining_accounts.first().map(|a| a.key());
        ctx.accounts.delegate_ticket(
            &ctx.accounts.wallet,
            &[DEPOSIT_SEED, ctx.accounts.wallet.key().as_ref(), &nonce.to_le_bytes()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// PER, anyone: credit a ticket to its wallet's ledger once.
    pub fn credit_deposit(ctx: Context<CreditDeposit>) -> Result<()> {
        let t = &mut ctx.accounts.ticket;
        if t.consumed {
            return Ok(());
        }
        require_keys_eq!(t.wallet, ctx.accounts.ledger.wallet, SpikeError::Unauthorized);
        let l = &mut ctx.accounts.ledger;
        l.available = l.available.checked_add(t.amount).ok_or(SpikeError::BadAmount)?;
        t.consumed = true;
        Ok(())
    }

    /// Base: create an empty withdrawal request; delegated before use.
    pub fn init_withdrawal(ctx: Context<InitWithdrawal>, nonce: u64) -> Result<()> {
        let w = &mut ctx.accounts.request;
        w.wallet = ctx.accounts.wallet.key();
        w.nonce = nonce;
        w.amount = 0;
        w.paid = false;
        Ok(())
    }

    pub fn delegate_withdrawal(ctx: Context<DelegateWithdrawal>, nonce: u64) -> Result<()> {
        let validator = ctx.remaining_accounts.first().map(|a| a.key());
        ctx.accounts.delegate_request(
            &ctx.accounts.wallet,
            &[WITHDRAW_SEED, ctx.accounts.wallet.key().as_ref(), &nonce.to_le_bytes()],
            DelegateConfig { validator, ..Default::default() },
        )?;
        Ok(())
    }

    /// PER, wallet only (never a session key): debit the ledger, fill the request,
    /// then commit and undelegate the request (only the request reaches base).
    pub fn request_withdrawal(ctx: Context<RequestWithdrawal>, amount: u64) -> Result<()> {
        require!(amount > 0, SpikeError::BadAmount);
        let l = &mut ctx.accounts.ledger;
        require_keys_eq!(l.wallet, ctx.accounts.wallet.key(), SpikeError::Unauthorized);
        let w = &mut ctx.accounts.request;
        require_keys_eq!(w.wallet, ctx.accounts.wallet.key(), SpikeError::Unauthorized);
        require!(w.amount == 0 && !w.paid, SpikeError::BadAmount);
        l.available = l.available.checked_sub(amount).ok_or(SpikeError::BadAmount)?;
        w.amount = amount;
        w.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.wallet.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.request.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// Base, anyone: pay a committed request exactly once.
    pub fn pay_withdrawal(ctx: Context<PayWithdrawal>) -> Result<()> {
        let w = &mut ctx.accounts.request;
        require!(w.amount > 0, SpikeError::BadAmount);
        require!(!w.paid, SpikeError::AlreadyPaid);
        let bump = ctx.bumps.escrow_auth;
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                TokenTransfer {
                    from: ctx.accounts.escrow.to_account_info(),
                    to: ctx.accounts.wallet_ata.to_account_info(),
                    authority: ctx.accounts.escrow_auth.to_account_info(),
                },
                &[&[ESCROW_AUTH_SEED, &[bump]]],
            ),
            w.amount,
        )?;
        w.paid = true;
        Ok(())
    }

    /// PER: commit and undelegate the public capture record (never the seat).
    pub fn undelegate_capture(ctx: Context<UndelegateCapture>) -> Result<()> {
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.capture.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    // ---------------- S6 and S7: see s6_s7.rs ----------------

    pub fn s6_init_table(ctx: Context<S6InitTable>, id: u64) -> Result<()> {
        s6_s7::init_table(ctx, id)
    }

    pub fn s6_init_seat(ctx: Context<S6InitSeat>, seat: u8) -> Result<()> {
        s6_s7::init_seat(ctx, seat)
    }

    pub fn s6_delegate(ctx: Context<S6Delegate>, id: u64, kind: S6Kind, seat: u8) -> Result<()> {
        s6_s7::delegate_account(ctx, id, kind, seat)
    }

    pub fn s6_init_permission(ctx: Context<S6InitPermission>, kind: S6Kind, seat: u8) -> Result<()> {
        s6_s7::init_permission(ctx, kind, seat)
    }

    pub fn s6_set_seat(ctx: Context<S6SetSeat>, player: Option<Pubkey>, flags: u8) -> Result<()> {
        s6_s7::set_seat(ctx, player, flags)
    }

    pub fn s6_set_run(ctx: Context<S6SetRun>, deals: u16, captures: u16, hold_secs: u8) -> Result<()> {
        s6_s7::set_run(ctx, deals, captures, hold_secs)
    }

    pub fn s6_submit_entropy(ctx: Context<S6SubmitEntropy>, bytes: [u8; 32]) -> Result<()> {
        s6_s7::submit_entropy(ctx, bytes)
    }

    pub fn s6_advance(ctx: Context<S6Advance>) -> Result<()> {
        s6_s7::advance(ctx)
    }

    pub fn s6_deal_callback(ctx: Context<S6DealCallback>, randomness: [u8; 32], request_no: u64) -> Result<()> {
        s6_s7::deal_callback(ctx, randomness, request_no)
    }

    pub fn s7_schedule(ctx: Context<S7Schedule>, seed: [u8; 32], interval_slots: u64, remaining: u64, cu_limit: u32) -> Result<()> {
        s6_s7::schedule(ctx, seed, interval_slots, remaining, cu_limit)
    }

    pub fn s7_cancel(ctx: Context<S7Cancel>) -> Result<()> {
        s6_s7::cancel(ctx)
    }

    pub fn s6_public_note(ctx: Context<S6PublicNote>, bytes: [u8; 32]) -> Result<()> {
        s6_s7::public_note(ctx, bytes)
    }

    pub fn s6_read_probe(ctx: Context<S6ReadProbe>, offset: u16, len: u16, expected: [u8; 32]) -> Result<()> {
        s6_s7::read_probe(ctx, offset, len, expected)
    }
}

fn scheduled_advance(ticker: &Pubkey) -> ([SchedMeta; 2], Vec<u8>) {
    (
        [SchedMeta::writable(ticker.to_bytes()), SchedMeta::readonly(INSTRUCTIONS_ID.to_bytes())],
        anchor_lang::InstructionData::data(&crate::instruction::Advance {}),
    )
}

fn seat_members(owner: Pubkey, session: Option<Pubkey>) -> Vec<Member> {
    let flags = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;
    let mut m = vec![Member { flags, pubkey: owner }];
    if let Some(s) = session {
        m.push(Member { flags, pubkey: s });
    }
    m
}

/// Returns (price with exponent −8, publish_time seconds, posted_slot).
pub fn read_feed(d: &[u8], key: &Pubkey) -> Result<(i64, i64, u64)> {
    require!(d.len() >= FEED_MIN_LEN, SpikeError::BadFeed);
    require!(d[FEED_TAG] == VERIFICATION_FULL, SpikeError::BadFeed);
    require!(&d[FEED_ID..FEED_ID + 32] == key.as_ref(), SpikeError::BadFeed);
    let rd_i64 = |o: usize| i64::from_le_bytes(d[o..o + 8].try_into().unwrap());
    let price = rd_i64(FEED_PRICE);
    let publish_time = rd_i64(FEED_PUBLISH);
    let posted_slot = u64::from_le_bytes(d[FEED_POSTED_SLOT..FEED_POSTED_SLOT + 8].try_into().unwrap());
    require!(price > 0 && posted_slot > 0, SpikeError::BadFeed);
    Ok((price, publish_time, posted_slot))
}

#[derive(Accounts)]
pub struct InitSeat<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(init, payer = owner, space = 8 + Seat::INIT_SPACE, seeds = [SEAT_SEED, owner.key().as_ref()], bump)]
    pub seat: Account<'info, Seat>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateSeat<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    /// CHECK: seat PDA being delegated
    #[account(mut, del, seeds = [SEAT_SEED, owner.key().as_ref()], bump)]
    pub seat: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SeatPermission<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [SEAT_SEED, seat.owner.as_ref()], bump)]
    pub seat: Account<'info, Seat>,
    /// CHECK: ephemeral permission PDA of the seat
    #[account(mut, seeds = [PERMISSION_SEED, seat.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: ephemeral vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts, Session)]
pub struct Touch<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(mut, seeds = [SEAT_SEED, seat.owner.as_ref()], bump)]
    pub seat: Account<'info, Seat>,
    #[session(signer = signer, authority = seat.owner.key())]
    pub session_token: Option<Account<'info, SessionTokenV2>>,
}

#[vrf]
#[derive(Accounts)]
pub struct RequestDeal<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [SEAT_SEED, seat.owner.as_ref()], bump)]
    pub seat: Account<'info, Seat>,
    /// CHECK: checked against the SDK queue constants
    #[account(mut)]
    pub oracle_queue: UncheckedAccount<'info>,
}

#[vrf_callback]
#[derive(Accounts)]
pub struct DealCallback<'info> {
    #[account(mut)]
    pub seat: Account<'info, Seat>,
}

#[derive(Accounts)]
pub struct InitCapture<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Capture::INIT_SPACE, seeds = [CAPTURE_SEED, authority.key().as_ref()], bump)]
    pub capture: Account<'info, Capture>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateCapture<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: capture PDA being delegated
    #[account(mut, del, seeds = [CAPTURE_SEED, authority.key().as_ref()], bump)]
    pub capture: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ArmCapture<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [CAPTURE_SEED, capture.authority.as_ref()], bump)]
    pub capture: Account<'info, Capture>,
}

#[derive(Accounts)]
pub struct CapturePrice<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [CAPTURE_SEED, capture.authority.as_ref()], bump)]
    pub capture: Account<'info, Capture>,
    /// CHECK: address and owner checked in the handler
    pub feed: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct UndelegateCapture<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [CAPTURE_SEED, capture.authority.as_ref()], bump)]
    pub capture: Account<'info, Capture>,
}

#[derive(Accounts)]
pub struct InitTicker<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Ticker::INIT_SPACE, seeds = [TICKER_SEED, authority.key().as_ref()], bump)]
    pub ticker: Account<'info, Ticker>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateTicker<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: ticker PDA being delegated
    #[account(mut, del, seeds = [TICKER_SEED, authority.key().as_ref()], bump)]
    pub ticker: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ScheduleTicker<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [TICKER_SEED, ticker.authority.as_ref()], bump)]
    pub ticker: Account<'info, Ticker>,
    /// CHECK: Hydra crank PDA, checked in the handler
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: Hydra ephemeral program
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Advance<'info> {
    #[account(mut, seeds = [TICKER_SEED, ticker.authority.as_ref()], bump)]
    pub ticker: Account<'info, Ticker>,
    /// CHECK: instructions sysvar
    #[account(address = INSTRUCTIONS_ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct InitEscrow<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    pub mint: Account<'info, Mint>,
    /// CHECK: PDA token authority
    #[account(seeds = [ESCROW_AUTH_SEED], bump)]
    pub escrow_auth: UncheckedAccount<'info>,
    #[account(init, payer = payer, seeds = [ESCROW_SEED, mint.key().as_ref()], bump, token::mint = mint, token::authority = escrow_auth)]
    pub escrow: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct InitLedger<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(init, payer = wallet, space = 8 + Ledger::INIT_SPACE, seeds = [LEDGER_SEED, wallet.key().as_ref()], bump)]
    pub ledger: Account<'info, Ledger>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateLedger<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    /// CHECK: ledger PDA being delegated
    #[account(mut, del, seeds = [LEDGER_SEED, wallet.key().as_ref()], bump)]
    pub ledger: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(amount: u64, nonce: u64)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = wallet)]
    pub wallet_ata: Account<'info, TokenAccount>,
    #[account(mut, seeds = [ESCROW_SEED, mint.key().as_ref()], bump)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(init, payer = wallet, space = 8 + DepositTicket::INIT_SPACE, seeds = [DEPOSIT_SEED, wallet.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub ticket: Account<'info, DepositTicket>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct DelegateTicket<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    /// CHECK: ticket PDA being delegated
    #[account(mut, del, seeds = [DEPOSIT_SEED, wallet.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub ticket: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct CreditDeposit<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [DEPOSIT_SEED, ticket.wallet.as_ref(), &ticket.nonce.to_le_bytes()], bump)]
    pub ticket: Account<'info, DepositTicket>,
    #[account(mut, seeds = [LEDGER_SEED, ledger.wallet.as_ref()], bump)]
    pub ledger: Account<'info, Ledger>,
}

#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct InitWithdrawal<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(init, payer = wallet, space = 8 + WithdrawalRequest::INIT_SPACE, seeds = [WITHDRAW_SEED, wallet.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub request: Account<'info, WithdrawalRequest>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(nonce: u64)]
pub struct DelegateWithdrawal<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    /// CHECK: request PDA being delegated
    #[account(mut, del, seeds = [WITHDRAW_SEED, wallet.key().as_ref(), &nonce.to_le_bytes()], bump)]
    pub request: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct RequestWithdrawal<'info> {
    #[account(mut)]
    pub wallet: Signer<'info>,
    #[account(mut, seeds = [LEDGER_SEED, wallet.key().as_ref()], bump)]
    pub ledger: Account<'info, Ledger>,
    #[account(mut, seeds = [WITHDRAW_SEED, wallet.key().as_ref(), &request.nonce.to_le_bytes()], bump)]
    pub request: Account<'info, WithdrawalRequest>,
}

#[derive(Accounts)]
pub struct PayWithdrawal<'info> {
    pub payer: Signer<'info>,
    #[account(mut, seeds = [WITHDRAW_SEED, request.wallet.as_ref(), &request.nonce.to_le_bytes()], bump)]
    pub request: Account<'info, WithdrawalRequest>,
    pub mint: Account<'info, Mint>,
    /// CHECK: PDA token authority
    #[account(seeds = [ESCROW_AUTH_SEED], bump)]
    pub escrow_auth: UncheckedAccount<'info>,
    #[account(mut, seeds = [ESCROW_SEED, mint.key().as_ref()], bump, token::authority = escrow_auth)]
    pub escrow: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = request.wallet)]
    pub wallet_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[account]
#[derive(InitSpace)]
pub struct Ticker {
    pub authority: Pubkey,
    pub crank: Pubkey,
    pub steps: u32,
    pub crank_steps: u32,
    pub calls: u32,
    pub deadline: i64,
    pub last_step_unix: i64,
    pub max_late_secs: u32,
}

#[account]
#[derive(InitSpace)]
pub struct Ledger {
    pub wallet: Pubkey,
    pub available: u64,
}

#[account]
#[derive(InitSpace)]
pub struct DepositTicket {
    pub wallet: Pubkey,
    pub nonce: u64,
    pub amount: u64,
    pub consumed: bool,
}

#[account]
#[derive(InitSpace)]
pub struct WithdrawalRequest {
    pub wallet: Pubkey,
    pub nonce: u64,
    pub amount: u64,
    pub paid: bool,
}

#[account]
#[derive(InitSpace)]
pub struct Seat {
    pub owner: Pubkey,
    pub session_signer: Pubkey,
    pub cards: [u8; 2],
    pub deals: u32,
    pub touches: u32,
}

#[account]
#[derive(InitSpace)]
pub struct Capture {
    pub authority: Pubkey,
    pub target: i64,
    pub prices: [i64; 4],
    pub publish_times: [i64; 4],
    pub posted_slots: [u64; 4],
}

#[error_code]
pub enum SpikeError {
    #[msg("unauthorized")]
    Unauthorized,
    #[msg("wrong VRF queue")]
    WrongQueue,
    #[msg("wrong feed")]
    WrongFeed,
    #[msg("bad feed data")]
    BadFeed,
    #[msg("publish_time before target")]
    TooEarly,
    #[msg("publish_time after target + 1")]
    Stale,
    #[msg("bad street")]
    BadStreet,
    #[msg("bad amount")]
    BadAmount,
    #[msg("already paid")]
    AlreadyPaid,
    // S6 and S7. Append only: the codes above are in recorded evidence.
    #[msg("wrong account")]
    WrongAccount,
    #[msg("not this seat's player")]
    NotPlayer,
    #[msg("not allowed in this state")]
    WrongState,
    #[msg("permissions missing")]
    NoPermissions,
    #[msg("bad argument")]
    BadArgument,
    #[msg("rules error")]
    Rules,
}
