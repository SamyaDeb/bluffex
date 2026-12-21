//! Spikes S6 (real deal) and S7 (crank capture), docs/05 and docs/14.
//!
//! One table in the shape the game will use: a permissionless `s6_advance` with one
//! fixed account list, called by a Hydra crank. It requests the deal with the table
//! PDA as payer, retries a stuck deal, captures prices and records misses. One VRF
//! callback reads 4 entropies and writes 4 hole cards, the deck and the commitment.
//!
//! Never log private data here. `S6House.note` is the only place test bytes are made
//! public on purpose: it is the positive control for the privacy search.

use crate::{read_feed, SpikeError, INSTRUCTIONS_ID, ORACLE_PROGRAM_ID, SOL_USD_FEED};
use anchor_lang::{
    prelude::*,
    solana_program::{log::sol_log_data, program::invoke_signed},
    system_program::{transfer, Transfer},
};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi},
        structs::{EphemeralMembersArgs, EphemeralPermission, Member, PERMISSION_SEED},
    },
    anchor::{delegate, vrf_callback},
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    cpi::DelegateConfig,
    crank::hydra::{
        ephemeral as hydra_cpi, find_ephemeral_crank_pda, hydra_crank_caller, CreateArgs,
    },
    ephemeral_accounts::rent as ephemeral_rent,
    vrf::{
        consts::{
            program_identity_pda, DEFAULT_EPHEMERAL_QUEUE, DEFAULT_EPHEMERAL_TEST_QUEUE, IDENTITY,
            VRF_PROGRAM_ID,
        },
        instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
};
use hydra_api::{
    instruction::{SchedMeta, ScheduledIx},
    state::{crank_account_size, region_len_for},
};
use market_holdem::rules::{betting, deck, next_button, Config, SeatMask, MAX_SEATS};
use solana_sha256_hasher::hashv;

pub const S6_TABLE_SEED: &[u8] = b"s6_table";
pub const S6_HAND_SEED: &[u8] = b"s6_hand";
pub const S6_HOUSE_SEED: &[u8] = b"s6_house";
pub const S6_DECK_SEED: &[u8] = b"s6_deck";
pub const S6_CARDS_SEED: &[u8] = b"s6_cards";
pub const S6_ENTROPY_SEED: &[u8] = b"s6_entropy";

/// Derived at compile time; doing it at run time costs too much compute.
const IDENTITY_PDA: ([u8; 32], u8) = program_identity_pda(&crate::ID);
const PROGRAM_IDENTITY: Pubkey = Pubkey::new_from_array(IDENTITY_PDA.0);
const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");

// Times from doc 03.
pub const ENTROPY_WINDOW_SECS: i64 = 3;
pub const RETRY_SECS: i64 = 3;
pub const DEAL_DEADLINE_SECS: i64 = 5;
pub const MAX_FAILED_DEALS: u8 = 3;
pub const CAPTURE_DELAY_SECS: i64 = 6;

// `S6Hand.state`
pub const WAITING: u8 = 0;
pub const SEEDING: u8 = 1;
pub const DEALING: u8 = 2;
/// Stands in for pre-flop betting.
pub const DEALT: u8 = 3;
/// Betting closed, waiting for the price.
pub const WINDOW: u8 = 4;

// `CaptureRec.outcome`
pub const CAPTURED: u8 = 1;
/// Deadline passed with the feed still before the target.
pub const MISSED_FEED_BEHIND: u8 = 2;
/// Deadline passed while the feed was inside `[target, target + 1]`.
pub const MISSED_FEED_IN_WINDOW: u8 = 3;
/// The feed jumped over `[target, target + 1]`, or could not be read.
pub const MISSED_FEED_PAST: u8 = 4;

/// Deck, 4 hole cards, 4 entropies.
pub const ALL_PERMISSIONS: u16 = 0x1FF;
pub const RING: usize = 8;
/// Crank rents the table can sponsor at once: the live one, its replacement, a spare.
const CRANKS_FUNDED: u64 = 3;
const ADVANCE_ACCOUNTS: usize = 19;

#[account]
#[derive(InitSpace)]
pub struct S6Table {
    pub authority: Pubkey,
    pub id: u64,
    pub bump: u8,
    pub players: [Pubkey; MAX_SEATS],
    pub occupied: u8,
    pub button: u8,
    pub stacks: [u64; MAX_SEATS],
    pub permissions: u16,
    pub crank: Pubkey,
    /// Work left for the crank. The client sets it; `s6_advance` counts it down.
    pub deals_left: u16,
    pub captures_left: u16,
    pub hold_secs: u8,
}

#[account]
#[derive(InitSpace)]
pub struct S6Hand {
    pub table: Pubkey,
    pub hand_number: u64,
    pub state: u8,
    pub deadline: i64,
    /// Never reused, across retries and hands.
    pub request_no: u64,
    pub failed_deals: u8,
    pub submitted: u8,
    pub dealt_in: u8,
    pub button: u8,
    pub actor: u8,
    pub committed: [u64; MAX_SEATS],
    pub commitment: [u8; 32],
    pub request_slot: u64,
    pub request_unix: i64,
    pub request_by_crank: bool,
    pub deal_slot: u64,
    pub deal_unix: i64,
    pub street: u8,
    pub target: i64,
    pub prices: [i64; MAX_SEATS],
    pub publish_times: [i64; MAX_SEATS],
}

#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Default)]
pub struct CaptureRec {
    pub seq: u32,
    pub target: i64,
    pub publish_time: i64,
    /// Program clock and slot when the window was resolved.
    pub clock: i64,
    pub slot: u64,
    /// `s6_advance` calls in the whole window, and from the target second on.
    pub calls: u16,
    pub calls_due: u16,
    /// Largest program clock minus feed publish_time seen in the window.
    pub max_lag: i16,
    pub outcome: u8,
    pub by_crank: bool,
}

/// Public stand-in for `HouseLedger`; also holds the measurements.
#[account]
#[derive(InitSpace)]
pub struct S6House {
    pub table: Pubkey,
    pub hands: u32,
    pub deals: u32,
    pub stuck: u32,
    pub abandoned: u32,
    pub too_few: u32,
    pub calls: u64,
    pub crank_calls: u64,
    pub captured: u32,
    pub missed: u32,
    pub window_calls: u16,
    pub window_calls_due: u16,
    pub window_max_lag: i16,
    /// Program clock minus publish_time, in seconds, over every call in a window:
    /// below 0, 0, 1, 2, 3 or more, unreadable.
    pub lag_counts: [u32; 6],
    pub ring: [CaptureRec; RING],
    pub note: [u8; 32],
    /// Result of the last `s6_read_probe`: 1 no match, 2 match.
    pub probe: u8,
}

#[account]
#[derive(InitSpace)]
pub struct S6Deck {
    pub table: Pubkey,
    pub hand_number: u64,
    pub cards: [i8; deck::DECK_LEN],
    pub next: u8,
    pub seed: [u8; 32],
}

#[account]
#[derive(InitSpace)]
pub struct S6Cards {
    pub table: Pubkey,
    pub seat: u8,
    pub cards: [i8; 2],
    /// Unique bytes per deal. Two card bytes turn up in any response by chance; these
    /// 16 cannot, so finding them proves the account's contents leaked.
    pub tag: [u8; 16],
    pub hand_number: u64,
}

#[account]
#[derive(InitSpace)]
pub struct S6Entropy {
    pub table: Pubkey,
    pub seat: u8,
    pub bytes: [u8; 32],
    pub hand_number: u64,
}

// ---------- Base layer ----------

#[derive(Accounts)]
#[instruction(id: u64)]
pub struct S6InitTable<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + S6Table::INIT_SPACE, seeds = [S6_TABLE_SEED, authority.key().as_ref(), &id.to_le_bytes()], bump)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(init, payer = authority, space = 8 + S6Hand::INIT_SPACE, seeds = [S6_HAND_SEED, table.key().as_ref()], bump)]
    pub hand: Box<Account<'info, S6Hand>>,
    #[account(init, payer = authority, space = 8 + S6House::INIT_SPACE, seeds = [S6_HOUSE_SEED, table.key().as_ref()], bump)]
    pub house: Box<Account<'info, S6House>>,
    #[account(init, payer = authority, space = 8 + S6Deck::INIT_SPACE, seeds = [S6_DECK_SEED, table.key().as_ref()], bump)]
    pub deck: Box<Account<'info, S6Deck>>,
    pub system_program: Program<'info, System>,
}

/// Rent for a permission with one member (members can come and go without a top-up).
fn permission_rent() -> u64 {
    ephemeral_rent(EphemeralPermission::size_of(1) as u32)
}

fn fund<'info>(
    system_program: &Program<'info, System>,
    from: &Signer<'info>,
    to: AccountInfo<'info>,
    lamports: u64,
) -> Result<()> {
    let accounts = Transfer {
        from: from.to_account_info(),
        to,
    };
    transfer(CpiContext::new(system_program.key(), accounts), lamports)
}

pub(crate) fn init_table(ctx: Context<S6InitTable>, id: u64) -> Result<()> {
    let a = ctx.accounts;
    let key = a.table.key();
    a.table.authority = a.authority.key();
    a.table.id = id;
    a.table.bump = ctx.bumps.table;
    a.hand.table = key;
    a.house.table = key;
    a.deck.table = key;

    let crank = crank_account_size(region_len_for(ADVANCE_ACCOUNTS, 8)) as u32;
    fund(
        &a.system_program,
        &a.authority,
        a.table.to_account_info(),
        ephemeral_rent(crank) * CRANKS_FUNDED,
    )?;
    fund(
        &a.system_program,
        &a.authority,
        a.deck.to_account_info(),
        permission_rent(),
    )
}

#[derive(Accounts)]
#[instruction(seat: u8)]
pub struct S6InitSeat<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(has_one = authority)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(init, payer = authority, space = 8 + S6Cards::INIT_SPACE, seeds = [S6_CARDS_SEED, table.key().as_ref(), &[seat]], bump)]
    pub cards: Box<Account<'info, S6Cards>>,
    #[account(init, payer = authority, space = 8 + S6Entropy::INIT_SPACE, seeds = [S6_ENTROPY_SEED, table.key().as_ref(), &[seat]], bump)]
    pub entropy: Box<Account<'info, S6Entropy>>,
    pub system_program: Program<'info, System>,
}

pub(crate) fn init_seat(ctx: Context<S6InitSeat>, seat: u8) -> Result<()> {
    require!(usize::from(seat) < MAX_SEATS, SpikeError::BadArgument);
    let a = ctx.accounts;
    let key = a.table.key();
    a.cards.table = key;
    a.cards.seat = seat;
    a.entropy.table = key;
    a.entropy.seat = seat;
    fund(
        &a.system_program,
        &a.authority,
        a.cards.to_account_info(),
        permission_rent(),
    )?;
    fund(
        &a.system_program,
        &a.authority,
        a.entropy.to_account_info(),
        permission_rent(),
    )
}

/// Which account `s6_delegate` or `s6_init_permission` works on.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum S6Kind {
    Table,
    Hand,
    House,
    Deck,
    Cards,
    Entropy,
}

impl S6Kind {
    fn seed(self) -> &'static [u8] {
        match self {
            Self::Table => S6_TABLE_SEED,
            Self::Hand => S6_HAND_SEED,
            Self::House => S6_HOUSE_SEED,
            Self::Deck => S6_DECK_SEED,
            Self::Cards => S6_CARDS_SEED,
            Self::Entropy => S6_ENTROPY_SEED,
        }
    }

    /// Bit in `S6Table.permissions`; `None` for public accounts.
    fn permission_bit(self, seat: u8) -> Option<u16> {
        match self {
            Self::Deck => Some(1),
            Self::Cards if usize::from(seat) < MAX_SEATS => Some(1 << (1 + seat)),
            Self::Entropy if usize::from(seat) < MAX_SEATS => Some(1 << (5 + seat)),
            _ => None,
        }
    }
}

#[delegate]
#[derive(Accounts)]
pub struct S6Delegate<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    /// CHECK: the delegation CPI signs with seeds built from `authority` in the handler
    #[account(mut, del)]
    pub target: UncheckedAccount<'info>,
}

/// Base: delegate one of the table's accounts to the validator in the first remaining account.
pub(crate) fn delegate_account(
    ctx: Context<S6Delegate>,
    id: u64,
    kind: S6Kind,
    seat: u8,
) -> Result<()> {
    let a = &ctx.accounts;
    let authority = a.authority.key();
    let id = id.to_le_bytes();
    let table_seeds: &[&[u8]] = &[S6_TABLE_SEED, authority.as_ref(), &id];
    let table = Pubkey::find_program_address(table_seeds, &crate::ID).0;
    let seat = [seat];
    let seeds: &[&[u8]] = match kind {
        S6Kind::Table => table_seeds,
        S6Kind::Cards | S6Kind::Entropy => &[kind.seed(), table.as_ref(), &seat],
        _ => &[kind.seed(), table.as_ref()],
    };
    let config = DelegateConfig {
        validator: ctx.remaining_accounts.first().map(|v| v.key()),
        ..Default::default()
    };
    a.delegate_target(&a.authority, seeds, config)?;
    Ok(())
}

// ---------- PER: permissions and seats ----------

#[derive(Accounts)]
pub struct S6InitPermission<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [S6_TABLE_SEED, table.authority.as_ref(), &table.id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, S6Table>>,
    /// CHECK: address checked against the seeds in the handler
    #[account(mut)]
    pub target: UncheckedAccount<'info>,
    /// CHECK: ephemeral permission PDA of `target`
    #[account(mut, seeds = [PERMISSION_SEED, target.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

/// Anyone: make a private account readable by the program only. Idempotent. No hand can
/// start, and no seat can be taken, until all nine exist.
pub(crate) fn init_permission(
    ctx: Context<S6InitPermission>,
    kind: S6Kind,
    seat: u8,
) -> Result<()> {
    let a = ctx.accounts;
    let bit = kind.permission_bit(seat).ok_or(SpikeError::BadArgument)?;
    let table = a.table.key();
    let seat = [seat];
    let seeds: &[&[u8]] = match kind {
        S6Kind::Deck => &[kind.seed(), table.as_ref()],
        _ => &[kind.seed(), table.as_ref(), &seat],
    };
    let (expected, bump) = Pubkey::find_program_address(seeds, &crate::ID);
    require_keys_eq!(a.target.key(), expected, SpikeError::WrongAccount);
    if a.permission.data_is_empty() || *a.permission.owner != PERMISSION_PROGRAM_ID {
        let bump = [bump];
        let signed = [seeds, &[&bump]].concat();
        CreateEphemeralPermissionCpi {
            payer: a.target.to_account_info(),
            permissioned_account: a.target.to_account_info(),
            permission: a.permission.to_account_info(),
            vault: a.ephemeral_vault.to_account_info(),
            magic_program: a.magic_program.to_account_info(),
            permission_program: a.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members: vec![],
            },
        }
        .invoke_signed(&[&signed])?;
    }
    a.table.permissions |= bit;
    Ok(())
}

#[derive(Accounts)]
pub struct S6SetSeat<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(constraint = hand.table == table.key() @ SpikeError::WrongAccount)]
    pub hand: Box<Account<'info, S6Hand>>,
    #[account(mut, seeds = [S6_CARDS_SEED, table.key().as_ref(), &[cards.seat]], bump)]
    pub cards: Box<Account<'info, S6Cards>>,
    /// CHECK: ephemeral permission PDA of `cards`
    #[account(mut, seeds = [PERMISSION_SEED, cards.key().as_ref()], bump, seeds::program = PERMISSION_PROGRAM_ID)]
    pub permission: UncheckedAccount<'info>,
    /// CHECK: permission program
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: ephemeral rent vault
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: magic program
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

/// Seat a player, or clear the seat with `None`. Stands in for `sit` and `leave`.
/// `flags` are the member's transaction-visibility flags.
pub(crate) fn set_seat(ctx: Context<S6SetSeat>, player: Option<Pubkey>, flags: u8) -> Result<()> {
    let a = ctx.accounts;
    require!(
        a.table.permissions == ALL_PERMISSIONS,
        SpikeError::NoPermissions
    );
    require!(
        a.hand.state == WAITING && a.table.deals_left == 0,
        SpikeError::WrongState
    );

    // The old cards are gone before the new member can read the account.
    clear_cards(&mut a.cards);
    a.cards.exit(&crate::ID)?;

    let seat = a.cards.seat;
    let index = usize::from(seat);
    a.table.players[index] = player.unwrap_or_default();
    a.table.stacks[index] = if player.is_some() {
        Config::default().stack
    } else {
        0
    };
    let bit = 1u8 << seat;
    a.table.occupied = if player.is_some() {
        a.table.occupied | bit
    } else {
        a.table.occupied & !bit
    };

    let table = a.table.key();
    let cards = a.cards.to_account_info();
    UpdateEphemeralPermissionCpi {
        payer: cards.clone(),
        permissioned_account: cards.clone(),
        permission: a.permission.to_account_info(),
        vault: a.ephemeral_vault.to_account_info(),
        magic_program: a.magic_program.to_account_info(),
        permission_program: a.permission_program.to_account_info(),
        authority: cards,
        authority_is_signer: false,
        args: EphemeralMembersArgs {
            is_private: true,
            members: player
                .map(|pubkey| Member { flags, pubkey })
                .into_iter()
                .collect(),
        },
    }
    .invoke_signed(&[&[S6_CARDS_SEED, table.as_ref(), &[seat], &[ctx.bumps.cards]]])?;
    Ok(())
}

#[derive(Accounts)]
pub struct S6SetRun<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(mut, constraint = house.table == table.key() @ SpikeError::WrongAccount)]
    pub house: Box<Account<'info, S6House>>,
}

/// Queue work for the crank and reset the counters. Zeros stop the table after the
/// current hand or window.
pub(crate) fn set_run(
    ctx: Context<S6SetRun>,
    deals: u16,
    captures: u16,
    hold_secs: u8,
) -> Result<()> {
    let a = ctx.accounts;
    a.table.deals_left = deals;
    a.table.captures_left = captures;
    a.table.hold_secs = hold_secs;
    let h = &mut a.house;
    (h.hands, h.deals, h.stuck, h.abandoned, h.too_few) = (0, 0, 0, 0, 0);
    (h.calls, h.crank_calls, h.captured, h.missed) = (0, 0, 0, 0);
    h.lag_counts = [0; 6];
    h.ring = [CaptureRec::default(); RING];
    Ok(())
}

// ---------- PER: entropy ----------

#[derive(Accounts)]
pub struct S6SubmitEntropy<'info> {
    pub player: Signer<'info>,
    #[account(seeds = [S6_TABLE_SEED, table.authority.as_ref(), &table.id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(mut, constraint = hand.table == table.key() @ SpikeError::WrongAccount)]
    pub hand: Box<Account<'info, S6Hand>>,
    #[account(mut, constraint = entropy.table == table.key() @ SpikeError::WrongAccount)]
    pub entropy: Box<Account<'info, S6Entropy>>,
}

/// Write-once per hand. A retried deal keeps the entropy it already has, so nothing is
/// accepted once the window closes or a deal has failed.
pub(crate) fn submit_entropy(ctx: Context<S6SubmitEntropy>, bytes: [u8; 32]) -> Result<()> {
    let a = ctx.accounts;
    let seat = a.entropy.seat;
    let bit = 1u8 << seat;
    require!(
        a.table.permissions == ALL_PERMISSIONS,
        SpikeError::NoPermissions
    );
    require!(a.table.occupied & bit != 0, SpikeError::NotPlayer);
    require_keys_eq!(
        a.table.players[usize::from(seat)],
        a.player.key(),
        SpikeError::NotPlayer
    );
    let open = a.hand.state == SEEDING
        && a.hand.failed_deals == 0
        && Clock::get()?.unix_timestamp < a.hand.deadline;
    require!(open && a.hand.submitted & bit == 0, SpikeError::WrongState);
    a.entropy.bytes = bytes;
    a.entropy.hand_number = a.hand.hand_number;
    a.hand.submitted |= bit;
    Ok(())
}

// ---------- PER: advance ----------

/// The fixed account list of the crank (G1). Addresses of the private accounts are
/// bound by the `table` and `seat` written into them at creation, which is cheaper than
/// deriving eleven PDAs on every call.
#[derive(Accounts)]
pub struct S6Advance<'info> {
    #[account(mut, seeds = [S6_TABLE_SEED, table.authority.as_ref(), &table.id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(mut, constraint = hand.table == table.key() @ SpikeError::WrongAccount)]
    pub hand: Box<Account<'info, S6Hand>>,
    #[account(mut, constraint = house.table == table.key() @ SpikeError::WrongAccount)]
    pub house: Box<Account<'info, S6House>>,
    #[account(mut, constraint = deck.table == table.key() @ SpikeError::WrongAccount)]
    pub deck: Box<Account<'info, S6Deck>>,
    #[account(mut, constraint = cards0.table == table.key() && cards0.seat == 0 @ SpikeError::WrongAccount)]
    pub cards0: Box<Account<'info, S6Cards>>,
    #[account(mut, constraint = cards1.table == table.key() && cards1.seat == 1 @ SpikeError::WrongAccount)]
    pub cards1: Box<Account<'info, S6Cards>>,
    #[account(mut, constraint = cards2.table == table.key() && cards2.seat == 2 @ SpikeError::WrongAccount)]
    pub cards2: Box<Account<'info, S6Cards>>,
    #[account(mut, constraint = cards3.table == table.key() && cards3.seat == 3 @ SpikeError::WrongAccount)]
    pub cards3: Box<Account<'info, S6Cards>>,
    #[account(mut, constraint = entropy0.table == table.key() && entropy0.seat == 0 @ SpikeError::WrongAccount)]
    pub entropy0: Box<Account<'info, S6Entropy>>,
    #[account(mut, constraint = entropy1.table == table.key() && entropy1.seat == 1 @ SpikeError::WrongAccount)]
    pub entropy1: Box<Account<'info, S6Entropy>>,
    #[account(mut, constraint = entropy2.table == table.key() && entropy2.seat == 2 @ SpikeError::WrongAccount)]
    pub entropy2: Box<Account<'info, S6Entropy>>,
    #[account(mut, constraint = entropy3.table == table.key() && entropy3.seat == 3 @ SpikeError::WrongAccount)]
    pub entropy3: Box<Account<'info, S6Entropy>>,
    /// CHECK: pinned address and owner; contents are checked in `read_feed`
    #[account(address = SOL_USD_FEED, owner = ORACLE_PROGRAM_ID)]
    pub feed: UncheckedAccount<'info>,
    /// CHECK: instructions sysvar
    #[account(address = INSTRUCTIONS_ID)]
    pub instructions_sysvar: UncheckedAccount<'info>,
    /// CHECK: this program's identity PDA, which signs VRF requests
    #[account(address = PROGRAM_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    /// CHECK: one of the SDK's ephemeral queues
    #[account(mut, constraint = oracle_queue.key() == DEFAULT_EPHEMERAL_QUEUE || oracle_queue.key() == DEFAULT_EPHEMERAL_TEST_QUEUE @ SpikeError::WrongAccount)]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: VRF program
    #[account(address = VRF_PROGRAM_ID)]
    pub vrf_program: UncheckedAccount<'info>,
    /// CHECK: slot hashes sysvar
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// Anyone: run the step that is due, or do nothing. Returns `Ok` whenever the accounts
/// are right, because Hydra only moves a crank's next slot forward on success.
/// The one exception is the VRF program refusing the request, which cannot be caught.
pub(crate) fn advance(ctx: Context<S6Advance>) -> Result<()> {
    let a = ctx.accounts;
    let clock = Clock::get()?;
    let now = clock.unix_timestamp;
    let by_crank =
        hydra_crank_caller(&a.instructions_sysvar, 0).ok().flatten() == Some(a.table.crank);
    a.house.calls = a.house.calls.saturating_add(1);

    match a.hand.state {
        WAITING if now >= a.hand.deadline => {
            let ready =
                a.table.permissions == ALL_PERMISSIONS && a.table.occupied.count_ones() >= 2;
            if a.table.deals_left > 0 && ready {
                a.start_hand(now);
            } else if a.table.captures_left > 0 {
                a.open_window(now);
            }
        }
        SEEDING => {
            let all_in = a.hand.submitted == a.table.occupied;
            if all_in || now >= a.hand.deadline {
                if a.hand.submitted.count_ones() < 2 {
                    a.house.too_few = a.house.too_few.saturating_add(1);
                    a.wait(now);
                } else {
                    a.request_deal(&clock, by_crank)?;
                }
            }
        }
        DEALING if now >= a.hand.deadline => {
            a.house.stuck = a.house.stuck.saturating_add(1);
            a.hand.failed_deals = a.hand.failed_deals.saturating_add(1);
            if a.hand.failed_deals >= MAX_FAILED_DEALS {
                a.house.abandoned = a.house.abandoned.saturating_add(1);
                a.wait(now);
            } else {
                // The entropy window has already closed, so the next call requests again.
                a.hand.state = SEEDING;
            }
        }
        DEALT if now >= a.hand.deadline => {
            a.house.deals = a.house.deals.saturating_add(1);
            a.clear_private();
            a.hand.state = WAITING;
        }
        WINDOW => a.capture(&clock, by_crank),
        _ => {}
    }

    if by_crank {
        a.house.crank_calls = a.house.crank_calls.saturating_add(1);
    }
    Ok(())
}

impl<'info> S6Advance<'info> {
    fn wait(&mut self, now: i64) {
        self.hand.state = WAITING;
        self.hand.deadline = now.saturating_add(RETRY_SECS);
    }

    fn clear_private(&mut self) {
        for c in [
            &mut self.cards0,
            &mut self.cards1,
            &mut self.cards2,
            &mut self.cards3,
        ] {
            clear_cards(c);
        }
        for e in [
            &mut self.entropy0,
            &mut self.entropy1,
            &mut self.entropy2,
            &mut self.entropy3,
        ] {
            e.bytes = [0; 32];
            e.hand_number = 0;
        }
        self.deck.cards = [0; deck::DECK_LEN];
        self.deck.seed = [0; 32];
        self.deck.next = 0;
    }

    fn start_hand(&mut self, now: i64) {
        self.clear_private();
        self.table.deals_left -= 1; // the caller checked it is above zero
        self.house.hands = self.house.hands.saturating_add(1);
        // The spike never plays a hand out, so every hand starts from full stacks.
        for seat in 0..MAX_SEATS {
            let occupied = self.table.occupied & (1 << seat) != 0;
            self.table.stacks[seat] = if occupied { Config::default().stack } else { 0 };
        }
        let h = &mut self.hand;
        h.hand_number = h.hand_number.saturating_add(1);
        h.state = SEEDING;
        h.deadline = now.saturating_add(ENTROPY_WINDOW_SECS);
        (h.failed_deals, h.submitted, h.dealt_in) = (0, 0, 0);
        h.committed = [0; MAX_SEATS];
        h.commitment = [0; 32];
    }

    /// The table PDA pays and the program identity signs, so the SDK's `invoke_signed_vrf`
    /// (which signs with the identity only) cannot be used.
    fn request_deal(&mut self, clock: &Clock, by_crank: bool) -> Result<()> {
        let request_no = self.hand.request_no.saturating_add(1);
        let table = self.table.key();
        let meta = |pubkey: Pubkey, is_writable: bool| SerializableAccountMeta {
            pubkey,
            is_signer: false,
            is_writable,
        };
        let request = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: table,
                oracle_queue: self.oracle_queue.key(),
                callback_program_id: crate::ID,
                callback_discriminator: crate::instruction::S6DealCallback::DISCRIMINATOR.to_vec(),
                caller_seed: hashv(&[
                    table.as_ref(),
                    &self.hand.hand_number.to_le_bytes(),
                    &request_no.to_le_bytes(),
                ])
                .to_bytes(),
                // Same order as `S6DealCallback`, after the identity the VRF program adds.
                accounts_metas: Some(vec![
                    meta(table, true),
                    meta(self.hand.key(), true),
                    meta(self.deck.key(), true),
                    meta(self.cards0.key(), true),
                    meta(self.cards1.key(), true),
                    meta(self.cards2.key(), true),
                    meta(self.cards3.key(), true),
                    meta(self.entropy0.key(), false),
                    meta(self.entropy1.key(), false),
                    meta(self.entropy2.key(), false),
                    meta(self.entropy3.key(), false),
                ]),
                callback_args: Some(request_no.to_le_bytes().to_vec()),
            },
            PROGRAM_IDENTITY,
        );
        let (authority, id, bump) = (
            self.table.authority,
            self.table.id.to_le_bytes(),
            [self.table.bump],
        );
        invoke_signed(
            &request,
            &[
                self.table.to_account_info(),
                self.program_identity.to_account_info(),
                self.oracle_queue.to_account_info(),
                self.system_program.to_account_info(),
                self.slot_hashes.to_account_info(),
            ],
            &[
                &[S6_TABLE_SEED, authority.as_ref(), &id, &bump],
                &[IDENTITY, &[IDENTITY_PDA.1]],
            ],
        )?;

        let h = &mut self.hand;
        h.request_no = request_no;
        h.dealt_in = h.submitted;
        h.state = DEALING;
        h.deadline = clock.unix_timestamp.saturating_add(DEAL_DEADLINE_SECS);
        h.request_slot = clock.slot;
        h.request_unix = clock.unix_timestamp;
        h.request_by_crank = by_crank;
        Ok(())
    }

    fn open_window(&mut self, now: i64) {
        self.hand.state = WINDOW;
        self.hand.target = now.saturating_add(CAPTURE_DELAY_SECS);
        self.house.window_calls = 0;
        self.house.window_calls_due = 0;
        self.house.window_max_lag = i16::MIN;
    }

    /// Doc 03: store the first price with publish_time in `[target, target + 1]`; from
    /// `target + 2` on the program clock the hand is void, whatever the feed says.
    fn capture(&mut self, clock: &Clock, by_crank: bool) {
        let now = clock.unix_timestamp;
        let target = self.hand.target;
        let house = &mut self.house;
        house.window_calls = house.window_calls.saturating_add(1);
        if now >= target {
            house.window_calls_due = house.window_calls_due.saturating_add(1);
        }

        let key = self.feed.key();
        let feed = self
            .feed
            .try_borrow_data()
            .ok()
            .and_then(|d| read_feed(&d, &key).ok());
        let bucket = match feed {
            None => 5,
            Some((_, publish_time, _)) => {
                let lag = now.saturating_sub(publish_time);
                let clamped = lag.clamp(i16::MIN.into(), i16::MAX.into()) as i16;
                house.window_max_lag = house.window_max_lag.max(clamped);
                match lag {
                    i64::MIN..=-1 => 0,
                    0 => 1,
                    1 => 2,
                    2 => 3,
                    _ => 4,
                }
            }
        };
        house.lag_counts[bucket] = house.lag_counts[bucket].saturating_add(1);

        let in_window = |t: i64| t >= target && t <= target.saturating_add(1);
        let publish_time = feed.map_or(0, |f| f.1);
        let outcome = if now >= target.saturating_add(2) {
            match feed {
                Some((_, t, _)) if t < target => MISSED_FEED_BEHIND,
                Some((_, t, _)) if in_window(t) => MISSED_FEED_IN_WINDOW,
                _ => MISSED_FEED_PAST,
            }
        } else if let Some((price, t, _)) = feed.filter(|f| in_window(f.1)) {
            let street = usize::from(self.hand.street) % MAX_SEATS;
            self.hand.prices[street] = price;
            self.hand.publish_times[street] = t;
            CAPTURED
        } else {
            return; // not due yet
        };

        let seq = house.captured.saturating_add(house.missed);
        if outcome == CAPTURED {
            house.captured = house.captured.saturating_add(1);
        } else {
            house.missed = house.missed.saturating_add(1);
        }
        house.ring[seq as usize % RING] = CaptureRec {
            seq,
            target,
            publish_time,
            clock: now,
            slot: clock.slot,
            calls: house.window_calls,
            calls_due: house.window_calls_due,
            max_lag: house.window_max_lag,
            outcome,
            by_crank,
        };
        self.hand.street = (self.hand.street + 1) % MAX_SEATS as u8;
        self.table.captures_left = self.table.captures_left.saturating_sub(1);
        if self.table.captures_left > 0 {
            self.open_window(now);
        } else {
            self.hand.state = WAITING;
            self.hand.deadline = now;
        }
    }
}

fn clear_cards(c: &mut S6Cards) {
    c.cards = [0; 2];
    c.tag = [0; 16];
    c.hand_number = 0;
}

// ---------- PER: VRF callback ----------

#[vrf_callback]
#[derive(Accounts)]
pub struct S6DealCallback<'info> {
    #[account(mut)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(mut, constraint = hand.table == table.key() @ SpikeError::WrongAccount)]
    pub hand: Box<Account<'info, S6Hand>>,
    #[account(mut, constraint = deck.table == table.key() @ SpikeError::WrongAccount)]
    pub deck: Box<Account<'info, S6Deck>>,
    #[account(mut, constraint = cards0.table == table.key() && cards0.seat == 0 @ SpikeError::WrongAccount)]
    pub cards0: Box<Account<'info, S6Cards>>,
    #[account(mut, constraint = cards1.table == table.key() && cards1.seat == 1 @ SpikeError::WrongAccount)]
    pub cards1: Box<Account<'info, S6Cards>>,
    #[account(mut, constraint = cards2.table == table.key() && cards2.seat == 2 @ SpikeError::WrongAccount)]
    pub cards2: Box<Account<'info, S6Cards>>,
    #[account(mut, constraint = cards3.table == table.key() && cards3.seat == 3 @ SpikeError::WrongAccount)]
    pub cards3: Box<Account<'info, S6Cards>>,
    #[account(constraint = entropy0.table == table.key() && entropy0.seat == 0 @ SpikeError::WrongAccount)]
    pub entropy0: Box<Account<'info, S6Entropy>>,
    #[account(constraint = entropy1.table == table.key() && entropy1.seat == 1 @ SpikeError::WrongAccount)]
    pub entropy1: Box<Account<'info, S6Entropy>>,
    #[account(constraint = entropy2.table == table.key() && entropy2.seat == 2 @ SpikeError::WrongAccount)]
    pub entropy2: Box<Account<'info, S6Entropy>>,
    #[account(constraint = entropy3.table == table.key() && entropy3.seat == 3 @ SpikeError::WrongAccount)]
    pub entropy3: Box<Account<'info, S6Entropy>>,
}

/// The VRF program sends `discriminator || randomness[32] || callback_args`, so the
/// request number comes second. A stale or repeated callback changes nothing.
pub(crate) fn deal_callback(
    ctx: Context<S6DealCallback>,
    randomness: [u8; 32],
    request_no: u64,
) -> Result<()> {
    let a = ctx.accounts;
    if a.hand.state != DEALING || a.hand.request_no != request_no {
        return Ok(());
    }
    let rules = |_| error!(SpikeError::Rules);
    let sha256 = |parts: &[&[u8]]| hashv(parts).to_bytes();

    // Doc 03, "Seed, exactly".
    let table = a.table.key();
    let hand_number = a.hand.hand_number;
    let number = hand_number.to_le_bytes();
    let dealt_in = SeatMask::from_bits(a.hand.dealt_in).map_err(rules)?;
    let mut parts: [&[u8]; MAX_SEATS + 3] = [&[]; MAX_SEATS + 3];
    parts[0] = &randomness;
    for (i, e) in [&a.entropy0, &a.entropy1, &a.entropy2, &a.entropy3]
        .into_iter()
        .enumerate()
    {
        if dealt_in.contains(i as u8) {
            require!(e.hand_number == hand_number, SpikeError::WrongState);
            parts[1 + i] = &e.bytes; // an empty slice adds nothing to the hash
        }
    }
    parts[MAX_SEATS + 1] = table.as_ref();
    parts[MAX_SEATS + 2] = &number;
    let seed = sha256(&parts);

    let order = deck::shuffled_deck(&seed, &sha256).map_err(rules)?;
    let button = next_button(dealt_in, a.table.button).map_err(rules)?;
    let hands = deck::deal(&order, dealt_in, button).map_err(rules)?;
    // Posts the blinds, as the game's callback will.
    let started = betting::Hand::start(
        Config::default(),
        dealt_in,
        button,
        a.table.stacks,
        [0; MAX_SEATS],
    )
    .map_err(rules)?;

    for (i, c) in [&mut a.cards0, &mut a.cards1, &mut a.cards2, &mut a.cards3]
        .into_iter()
        .enumerate()
    {
        clear_cards(c);
        if let Some(cards) = hands[i] {
            c.cards = cards;
            c.hand_number = hand_number;
            c.tag
                .copy_from_slice(&sha256(&[b"s6_tag", &seed, &[i as u8]])[..16]);
        }
    }
    a.deck.hand_number = hand_number;
    a.deck.cards = order;
    a.deck.next = 2 * dealt_in.len() as u8;
    a.deck.seed = seed;

    a.table.button = button;
    a.table.stacks = started.stacks;
    let clock = Clock::get()?;
    let h = &mut a.hand;
    h.button = button;
    h.actor = started.actor.unwrap_or(u8::MAX);
    h.committed = started.committed_hand;
    h.commitment = deck::commitment(&order, &seed, &sha256);
    h.state = DEALT;
    h.deadline = clock
        .unix_timestamp
        .saturating_add(a.table.hold_secs.into());
    h.deal_slot = clock.slot;
    h.deal_unix = clock.unix_timestamp;
    Ok(())
}

// ---------- PER: crank ----------

#[derive(Accounts)]
pub struct S7Schedule<'info> {
    pub authority: Signer<'info>,
    /// The accounts the crank will pass to `s6_advance`, checked the same way.
    pub advance: S6Advance<'info>,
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

/// The table PDA is both sponsor and cancel authority, so a cancel returns the rent to it.
/// `remaining` goes to Hydra as given: zero means forever.
pub(crate) fn schedule(
    ctx: Context<S7Schedule>,
    seed: [u8; 32],
    interval_slots: u64,
    remaining: u64,
    cu_limit: u32,
) -> Result<()> {
    let a = ctx.accounts;
    let v = &mut a.advance;
    let table = v.table.key();
    require_keys_eq!(v.table.authority, a.authority.key(), SpikeError::NotPlayer);
    let (expected, _) = find_ephemeral_crank_pda(&table.to_bytes(), &seed);
    require!(
        a.crank.key().to_bytes() == expected.to_bytes(),
        SpikeError::WrongAccount
    );

    let metas: Vec<SchedMeta> = crate::accounts::S6Advance {
        table,
        hand: v.hand.key(),
        house: v.house.key(),
        deck: v.deck.key(),
        cards0: v.cards0.key(),
        cards1: v.cards1.key(),
        cards2: v.cards2.key(),
        cards3: v.cards3.key(),
        entropy0: v.entropy0.key(),
        entropy1: v.entropy1.key(),
        entropy2: v.entropy2.key(),
        entropy3: v.entropy3.key(),
        feed: v.feed.key(),
        instructions_sysvar: v.instructions_sysvar.key(),
        program_identity: v.program_identity.key(),
        oracle_queue: v.oracle_queue.key(),
        vrf_program: v.vrf_program.key(),
        slot_hashes: v.slot_hashes.key(),
        system_program: v.system_program.key(),
    }
    .to_account_metas(None)
    .into_iter()
    .map(|m| SchedMeta {
        pubkey: m.pubkey.to_bytes(),
        is_writable: m.is_writable,
    })
    .collect();
    let data = anchor_lang::InstructionData::data(&crate::instruction::S6Advance {});

    let (authority, id, bump) = (v.table.authority, v.table.id.to_le_bytes(), [v.table.bump]);
    hydra_cpi::create(
        &v.table.to_account_info(),
        &a.crank,
        &a.vault,
        &a.magic_program,
        &CreateArgs {
            seed,
            authority: table.to_bytes(),
            start_slot: Clock::get()?.slot.saturating_add(interval_slots),
            interval_slots,
            remaining,
            priority_tip: 0,
            cu_limit,
            scheduled: &[ScheduledIx {
                program_id: crate::ID.to_bytes(),
                metas: &metas,
                data: &data,
            }],
        },
        &[&[S6_TABLE_SEED, authority.as_ref(), &id, &bump]],
    )?;
    v.table.crank = a.crank.key();
    Ok(())
}

#[derive(Accounts)]
pub struct S7Cancel<'info> {
    pub authority: Signer<'info>,
    #[account(mut, has_one = authority)]
    pub table: Box<Account<'info, S6Table>>,
    /// CHECK: Hydra checks that the table is its cancel authority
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

pub(crate) fn cancel(ctx: Context<S7Cancel>) -> Result<()> {
    let a = ctx.accounts;
    let table = a.table.to_account_info();
    let (authority, id, bump) = (a.table.authority, a.table.id.to_le_bytes(), [a.table.bump]);
    hydra_cpi::cancel(
        &table,
        &a.crank,
        &table,
        &a.vault,
        &a.magic_program,
        &[&[S6_TABLE_SEED, authority.as_ref(), &id, &bump]],
    )?;
    if a.table.crank == a.crank.key() {
        a.table.crank = Pubkey::default();
    }
    Ok(())
}

// ---------- PER: privacy test helpers ----------

#[derive(Accounts)]
pub struct S6PublicNote<'info> {
    pub player: Signer<'info>,
    #[account(seeds = [S6_TABLE_SEED, table.authority.as_ref(), &table.id.to_le_bytes()], bump = table.bump)]
    pub table: Box<Account<'info, S6Table>>,
    #[account(mut, constraint = house.table == table.key() @ SpikeError::WrongAccount)]
    pub house: Box<Account<'info, S6House>>,
}

/// Positive control: the same shape as `s6_submit_entropy`, but the account is public and
/// the bytes are logged. If a stranger's search cannot find these, it proves nothing.
pub(crate) fn public_note(ctx: Context<S6PublicNote>, bytes: [u8; 32]) -> Result<()> {
    ctx.accounts.house.note = bytes;
    sol_log_data(&[&bytes]);
    Ok(())
}

#[derive(Accounts)]
pub struct S6ReadProbe<'info> {
    pub signer: Signer<'info>,
    /// CHECK: any account; only a yes or no about its bytes is written out
    pub target: UncheckedAccount<'info>,
    #[account(mut)]
    pub house: Box<Account<'info, S6House>>,
}

/// Can a program called by a stranger read a private account it is given? Stands in for an
/// attacker's own program. It stores only whether a hash matched, never the bytes.
pub(crate) fn read_probe(
    ctx: Context<S6ReadProbe>,
    offset: u16,
    len: u16,
    expected: [u8; 32],
) -> Result<()> {
    let a = ctx.accounts;
    let start = usize::from(offset);
    let hit = a
        .target
        .try_borrow_data()?
        .get(start..start + usize::from(len))
        .is_some_and(|b| hashv(&[b]).to_bytes() == expected);
    a.house.probe = 1 + u8::from(hit);
    Ok(())
}
