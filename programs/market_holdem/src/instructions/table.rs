//! Creating tables and taking, keeping and leaving seats.
use super::{
    advance::ADVANCE_ACCOUNTS,
    crank::{self, *},
    Delegate,
};
use crate::{
    auth::require_player,
    constants::*,
    errors::GameError,
    perm::{self, *},
    seal::is_valid_key,
    state::*,
};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::{
    access_control::structs::PERMISSION_SEED, consts::PERMISSION_PROGRAM_ID,
    ephemeral_accounts::rent as ephemeral_rent,
};
use hydra_api::state::{crank_account_size, region_len_for};
use session_keys::SessionTokenV2;

// ---------- Base: creation ----------

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct CreateTable<'info> {
    pub host: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = !config.paused @ GameError::Paused)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = payer, space = 8 + Table::INIT_SPACE, seeds = [TABLE_SEED, &id.to_le_bytes()], bump)]
    pub table: Box<Account<'info, Table>>,
    #[account(init, payer = payer, space = 8 + Hand::INIT_SPACE, seeds = [HAND_SEED, table.key().as_ref()], bump)]
    pub hand: Box<Account<'info, Hand>>,
    pub system_program: Program<'info, System>,
}

pub fn create_table(ctx: Context<CreateTable>, id: u64, bots_allowed: bool) -> Result<()> {
    let a = ctx.accounts;
    a.table.id = id;
    a.table.host = a.host.key();
    a.table.bots_allowed = bots_allowed;
    a.table.limits = a.config.limits;
    a.table.timers = a.config.timers;
    a.table.bump = ctx.bumps.table;
    a.hand.table = a.table.key();
    a.hand.reset();
    let crank = crank_account_size(region_len_for(ADVANCE_ACCOUNTS, 8)) as u32;
    perm::send(
        &a.system_program,
        &a.payer,
        a.table.to_account_info(),
        ephemeral_rent(crank).saturating_mul(CRANKS_FUNDED),
    )
}

#[derive(Accounts)]
#[instruction(id: u64, seat: u8)]
pub struct CreateSeat<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: only its address matters, and it may already be delegated
    #[account(seeds = [TABLE_SEED, &id.to_le_bytes()], bump)]
    pub table: UncheckedAccount<'info>,
    #[account(init, payer = payer, space = 8 + HoleCards::INIT_SPACE, seeds = [CARDS_SEED, table.key().as_ref(), &[seat]], bump)]
    pub cards: Box<Account<'info, HoleCards>>,
    #[account(init, payer = payer, space = 8 + Entropy::INIT_SPACE, seeds = [ENTROPY_SEED, table.key().as_ref(), &[seat]], bump)]
    pub entropy: Box<Account<'info, Entropy>>,
    pub system_program: Program<'info, System>,
}

/// Called once for each of the four seats.
pub fn create_seat(ctx: Context<CreateSeat>, seat: u8) -> Result<()> {
    require!(bit(seat) != 0, GameError::WrongAccount);
    let a = ctx.accounts;
    let table = a.table.key();
    (a.cards.table, a.cards.seat) = (table, seat);
    (a.entropy.table, a.entropy.seat) = (table, seat);
    perm::fund(&a.system_program, &a.payer, a.cards.to_account_info())?;
    perm::fund(&a.system_program, &a.payer, a.entropy.to_account_info())
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum TableAccount {
    Table,
    Hand,
    HoleCards,
    Entropy,
}

/// `seat` is ignored for `Table` and `Hand`.
pub fn delegate_table_account<'info>(
    ctx: Context<'info, Delegate<'info>>,
    id: u64,
    kind: TableAccount,
    seat: u8,
) -> Result<()> {
    let id = id.to_le_bytes();
    let table_seeds: &[&[u8]] = &[TABLE_SEED, &id];
    let table = Pubkey::find_program_address(table_seeds, &crate::ID).0;
    let seat = [seat];
    match kind {
        TableAccount::Table => Delegate::run(&ctx, table_seeds),
        TableAccount::Hand => Delegate::run(&ctx, &[HAND_SEED, table.as_ref()]),
        TableAccount::HoleCards => Delegate::run(&ctx, &[CARDS_SEED, table.as_ref(), &seat]),
        TableAccount::Entropy => Delegate::run(&ctx, &[ENTROPY_SEED, table.as_ref(), &seat]),
    }
}

// ---------- PER: permissions ----------

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct InitTablePermissions<'info> {
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, seeds = [CARDS_SEED, table.key().as_ref(), &[seat]], bump)]
    pub cards: Box<Account<'info, HoleCards>>,
    /// CHECK: permission PDA of `cards`
    #[account(mut, seeds = [PERMISSION_SEED, cards.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub cards_permission: UncheckedAccount<'info>,
    #[account(mut, seeds = [ENTROPY_SEED, table.key().as_ref(), &[seat]], bump)]
    pub entropy: Box<Account<'info, Entropy>>,
    /// CHECK: permission PDA of `entropy`
    #[account(mut, seeds = [PERMISSION_SEED, entropy.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub entropy_permission: UncheckedAccount<'info>,
    pub programs: PermissionPrograms<'info>,
}

/// Anyone, idempotent. Both accounts of the seat become unreadable for everybody. Nobody
/// can sit anywhere until all four seats are done.
pub fn init_table_permissions(ctx: Context<InitTablePermissions>, seat: u8) -> Result<()> {
    let a = ctx.accounts;
    let table = a.table.key();
    if !perm::exists(&a.cards_permission) {
        a.programs.create(
            a.cards.to_account_info(),
            &a.cards_permission,
            vec![],
            &[CARDS_SEED, table.as_ref(), &[seat], &[ctx.bumps.cards]],
        )?;
    }
    if !perm::exists(&a.entropy_permission) {
        a.programs.create(
            a.entropy.to_account_info(),
            &a.entropy_permission,
            vec![],
            &[ENTROPY_SEED, table.as_ref(), &[seat], &[ctx.bumps.entropy]],
        )?;
    }
    a.table.permissions |= bit(seat) | (bit(seat) << 4);
    Ok(())
}

// ---------- PER: sitting down and leaving ----------

/// Everything that gives a seat to somebody or takes it back.
#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct SeatChange<'info> {
    /// The player, for `sit` and `leave`; anyone, for `evict`.
    pub signer: Signer<'info>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, constraint = hand.table == table.key() @ GameError::WrongAccount)]
    pub hand: Box<Account<'info, Hand>>,
    #[account(mut)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    #[account(mut, seeds = [CARDS_SEED, table.key().as_ref(), &[seat]], bump)]
    pub cards: Box<Account<'info, HoleCards>>,
    /// CHECK: permission PDA of `cards`
    #[account(mut, seeds = [PERMISSION_SEED, cards.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub cards_permission: UncheckedAccount<'info>,
    pub session_token: Option<Box<Account<'info, SessionTokenV2>>>,
    pub programs: PermissionPrograms<'info>,
}

impl SeatChange<'_> {
    fn sit(&mut self, seat: u8, seal_key: [u8; 32], is_bot: bool, cards_bump: u8) -> Result<()> {
        let (wallet, session) = (self.ledger.wallet, self.ledger.session);
        require_player(
            &self.signer,
            &wallet,
            &session,
            self.session_token.as_deref(),
        )?;
        require!(!self.table.closed, GameError::TableClosed);
        require!(
            self.table.permissions == ALL_PERMISSIONS,
            GameError::TableNotReady
        );
        require_keys_eq!(
            self.ledger.table,
            Pubkey::default(),
            GameError::AlreadySeated
        );
        require!(is_valid_key(&seal_key), GameError::BadKey);
        let key = self.table.key();
        let stack = self.table.limits.stack;
        let place = seat_mut(&mut self.table, seat)?;
        require!(place.is_empty(), GameError::SeatTaken);

        self.ledger.debit(stack)?;
        self.ledger.table = key;
        self.ledger.seat = seat;
        *place = Seat {
            wallet,
            session,
            seal_key,
            stack,
            is_bot,
            ..Seat::default()
        };
        self.give_cards(seat, &wallet, &session, cards_bump)
    }

    /// Empties the seat into its owner's ledger.
    fn clear(&mut self, seat: u8, cards_bump: u8) -> Result<()> {
        let key = self.table.key();
        require!(!self.hand.holds(seat), GameError::SeatBusy);
        let place = seat_mut(&mut self.table, seat)?;
        require!(
            !place.is_empty()
                && self.ledger.wallet == place.wallet
                && self.ledger.table == key
                && self.ledger.seat == seat,
            GameError::WrongAccount
        );
        self.ledger.credit(place.stack)?;
        self.ledger.table = Pubkey::default();
        self.ledger.seat = 0;
        *place = Seat::default();
        self.hand.eligible &= !bit(seat);
        self.give_cards(seat, &Pubkey::default(), &Pubkey::default(), cards_bump)
    }

    /// Wipes the hole cards, and only then changes who may read them.
    fn give_cards(&mut self, seat: u8, wallet: &Pubkey, session: &Pubkey, bump: u8) -> Result<()> {
        require!(
            perm::exists(&self.cards_permission),
            GameError::NoPermission
        );
        self.cards.clear();
        self.cards.exit(&crate::ID)?;
        self.programs.update(
            self.cards.to_account_info(),
            &self.cards_permission,
            perm::members(wallet, session),
            &[CARDS_SEED, self.cards.table.as_ref(), &[seat], &[bump]],
        )
    }
}

fn seat_mut(table: &mut Table, seat: u8) -> Result<&mut Seat> {
    Ok(table
        .seats
        .get_mut(usize::from(seat))
        .ok_or(GameError::WrongAccount)?)
}

/// `seal_key` is the Ristretto key the player's cards get sealed to (G9). The seat joins
/// the next hand.
pub fn sit(ctx: Context<SeatChange>, seat: u8, seal_key: [u8; 32]) -> Result<()> {
    ctx.accounts.sit(seat, seal_key, false, ctx.bumps.cards)
}

// No `#[instruction]` here: it would use up `seat` before `SeatChange` reads it.
#[derive(Accounts)]
pub struct SitBot<'info> {
    pub sit: SeatChange<'info>,
    /// Must sign as well as the bot itself (G20).
    pub bot_operator: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = bot_operator @ GameError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
}

pub fn sit_bot(ctx: Context<SitBot>, seat: u8, seal_key: [u8; 32]) -> Result<()> {
    let sit = &mut ctx.accounts.sit;
    require!(sit.table.bots_allowed, GameError::BotsNotAllowed);
    sit.sit(seat, seal_key, true, ctx.bumps.sit.cards)
}

pub fn leave(ctx: Context<SeatChange>, seat: u8) -> Result<()> {
    let a = ctx.accounts;
    let place = *seat_mut(&mut a.table, seat)?;
    require_player(
        &a.signer,
        &place.wallet,
        &place.session,
        a.session_token.as_deref(),
    )?;
    a.clear(seat, ctx.bumps.cards)
}

/// Anyone, for a seat that has sat out long enough.
pub fn evict(ctx: Context<SeatChange>, seat: u8) -> Result<()> {
    let a = ctx.accounts;
    let place = *seat_mut(&mut a.table, seat)?;
    require!(place.sat_out, GameError::WrongState);
    let until = place
        .sat_out_since
        .saturating_add(a.table.timers.evict.into());
    require!(Clock::get()?.unix_timestamp >= until, GameError::TooEarly);
    a.clear(seat, ctx.bumps.cards)
}

// ---------- PER: staying seated ----------

#[derive(Accounts)]
pub struct SitIn<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    pub session_token: Option<Box<Account<'info, SessionTokenV2>>>,
}

/// Brings a sat-out seat back for the next hand. Nothing else does. A short stack has to
/// top up first (G24).
pub fn sit_in(ctx: Context<SitIn>, seat: u8) -> Result<()> {
    let a = ctx.accounts;
    let minimum = a.table.limits.min_to_deal;
    let place = seat_mut(&mut a.table, seat)?;
    require_player(
        &a.signer,
        &place.wallet,
        &place.session,
        a.session_token.as_deref(),
    )?;
    if place.sat_out {
        require!(place.stack >= minimum, GameError::StackTooSmall);
        place.sat_out = false;
        place.sat_out_since = 0;
        place.timeouts = 0;
        place.missed = 0;
    }
    Ok(())
}

#[derive(Accounts)]
pub struct TopUp<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    #[account(constraint = hand.table == table.key() @ GameError::WrongAccount)]
    pub hand: Box<Account<'info, Hand>>,
    #[account(mut)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    pub session_token: Option<Box<Account<'info, SessionTokenV2>>>,
}

/// Brings the stack back to a full one, if it is below.
pub fn top_up(ctx: Context<TopUp>, seat: u8) -> Result<()> {
    let a = ctx.accounts;
    let full = a.table.limits.stack;
    let place = seat_mut(&mut a.table, seat)?;
    require_player(
        &a.signer,
        &place.wallet,
        &place.session,
        a.session_token.as_deref(),
    )?;
    require_keys_eq!(a.ledger.wallet, place.wallet, GameError::WrongAccount);
    require!(!a.hand.holds(seat), GameError::SeatBusy);
    let missing = full.saturating_sub(place.stack);
    a.ledger.debit(missing)?;
    place.stack = place
        .stack
        .checked_add(missing)
        .ok_or(GameError::Overflow)?;
    Ok(())
}

// ---------- PER: closing ----------

#[derive(Accounts)]
pub struct CloseTable<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    /// CHECK: the table's crank, if it has one; checked in `crank::cancel_current`
    #[account(mut)]
    pub crank: Option<UncheckedAccount<'info>>,
    pub programs: CrankPrograms<'info>,
}

/// Host or admin. The private accounts stay on the PER for good: undelegating them would
/// publish them (G21).
pub fn close_table(ctx: Context<CloseTable>) -> Result<()> {
    let a = ctx.accounts;
    crank::require_host(&a.signer, &a.table, &a.config)?;
    require!(
        a.table.seats.iter().all(Seat::is_empty),
        GameError::TableNotEmpty
    );
    crank::cancel_current(&mut a.table, a.crank.as_ref(), &a.programs)?;
    a.table.closed = true;
    Ok(())
}
