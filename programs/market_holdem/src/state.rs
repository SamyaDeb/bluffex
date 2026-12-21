//! Every account of the game (doc 07).
use crate::{
    constants::HISTORY_LEN,
    rules::{self, MAX_SEATS},
};
use anchor_lang::prelude::*;

/// `rules::Config` in a form that can be stored.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    pub stack: u64,
    pub min_to_deal: u64,
    pub small_blind: u64,
    pub big_blind: u64,
    pub small_bet: u64,
    pub big_bet: u64,
    pub max_bets_per_round: u8,
    pub rake_bps: u16,
    pub rake_cap: u64,
}

impl From<rules::Config> for Limits {
    fn from(c: rules::Config) -> Self {
        Self {
            stack: c.stack,
            min_to_deal: c.min_to_deal,
            small_blind: c.small_blind,
            big_blind: c.big_blind,
            small_bet: c.small_bet,
            big_bet: c.big_bet,
            max_bets_per_round: c.max_bets_per_round,
            rake_bps: c.rake_bps,
            rake_cap: c.rake_cap,
        }
    }
}

impl From<Limits> for rules::Config {
    fn from(c: Limits) -> Self {
        Self {
            stack: c.stack,
            min_to_deal: c.min_to_deal,
            small_blind: c.small_blind,
            big_blind: c.big_blind,
            small_bet: c.small_bet,
            big_bet: c.big_bet,
            max_bets_per_round: c.max_bets_per_round,
            rake_bps: c.rake_bps,
            rake_cap: c.rake_cap,
        }
    }
}

/// Doc 03, "Timing", in seconds.
#[derive(AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Timers {
    pub entropy: u16,
    pub retry: u16,
    pub deal: u16,
    pub action: u16,
    pub reveal: u16,
    pub settled: u16,
    pub evict: u16,
}

impl Default for Timers {
    fn default() -> Self {
        Self {
            entropy: 3,
            retry: 3,
            deal: 5,
            action: 6,
            reveal: 5,
            settled: 5,
            evict: 300,
        }
    }
}

/// Lives on base. The PER reads a copy.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// Must co-sign every `sit_bot` (G20).
    pub bot_operator: Pubkey,
    pub mint: Pubkey,
    /// The only validator any account is delegated to (G11).
    pub validator: Pubkey,
    /// The only VRF queue the game uses (G12).
    pub oracle_queue: Pubkey,
    pub limits: Limits,
    pub timers: Timers,
    pub paused: bool,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct HouseLedger {
    /// Rake not yet swept.
    pub accrued: u64,
    /// Rake moved into sweeps so far.
    pub swept: u64,
}

#[account]
#[derive(InitSpace)]
pub struct RakeSweep {
    pub nonce: u64,
    pub amount: u64,
    pub paid: bool,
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
    /// Zero until `request_withdrawal`.
    pub amount: u64,
    pub paid: bool,
}

#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub struct HandRecord {
    pub table: Pubkey,
    pub hand_number: u64,
    pub net: i64,
}

/// Private to the wallet and its session key. Never committed to base.
#[account]
#[derive(InitSpace)]
pub struct PlayerLedger {
    pub wallet: Pubkey,
    /// The registered session key; all zeros for none.
    pub session: Pubkey,
    pub available: u64,
    /// Where the wallet sits; all zeros if nowhere.
    pub table: Pubkey,
    pub seat: u8,
    pub history: [HandRecord; HISTORY_LEN],
    pub history_next: u8,
    pub bump: u8,
}

#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub struct Seat {
    /// All zeros if the seat is empty.
    pub wallet: Pubkey,
    pub session: Pubkey,
    /// Ristretto public key the player's cards are sealed to (G9).
    pub seal_key: [u8; 32],
    /// Chips behind. Live during a hand.
    pub stack: u64,
    pub is_bot: bool,
    pub sat_out: bool,
    pub sat_out_since: i64,
    /// Timeouts in a row, across hands.
    pub timeouts: u8,
    /// Entropy windows missed in a row (G23).
    pub missed: u8,
}

impl Seat {
    pub fn is_empty(&self) -> bool {
        self.wallet == Pubkey::default()
    }

    /// Only the player can undo this, with `sit_in`. After a while anyone may evict them.
    pub fn sit_out(&mut self, now: i64) {
        self.sat_out = true;
        self.sat_out_since = now;
        self.timeouts = 0;
        self.missed = 0;
    }
}

/// Public.
#[account]
#[derive(InitSpace)]
pub struct Table {
    pub id: u64,
    pub host: Pubkey,
    pub bots_allowed: bool,
    pub closed: bool,
    /// Copied from `Config` at creation, so later changes cannot touch a hand.
    pub limits: Limits,
    pub timers: Timers,
    pub seats: [Seat; MAX_SEATS],
    pub button: u8,
    /// Bits 0-3: `HoleCards` permissions; bits 4-7: `Entropy` permissions.
    pub permissions: u8,
    /// The live Hydra crank; all zeros for none.
    pub crank: Pubkey,
    pub bump: u8,
}

/// What happened in the last finished hand. Kept until the next deal callback.
#[derive(
    AnchorSerialize, AnchorDeserialize, InitSpace, Clone, Copy, Debug, Default, PartialEq, Eq,
)]
pub struct LastResult {
    /// Zero if there is no result.
    pub hand_number: u64,
    /// `END_*`
    pub end: u8,
    pub dealt_in: u8,
    /// Wallets of the dealt-in seats.
    pub players: [Pubkey; MAX_SEATS],
    pub prices: [i64; 4],
    pub contributions: [u64; MAX_SEATS],
    pub pot: u64,
    pub rake: u64,
    /// Seats that showed their cards.
    pub revealed: u8,
    pub cards: [[i8; 2]; MAX_SEATS],
    /// Only meaningful for seats in `revealed`.
    pub scores: [i128; MAX_SEATS],
    pub winners: u8,
    pub payouts: [u64; MAX_SEATS],
    pub refunds: [u64; MAX_SEATS],
    /// Cash Out street of each revealed seat: 0 none, 1 flop, 2 turn (doc 02). Written only
    /// for revealed seats; a folded or mucked seat's choice is never shown and stays 0.
    pub locks: [u8; MAX_SEATS],
}

/// Public state of the hand in progress.
#[account]
#[derive(InitSpace)]
pub struct Hand {
    pub table: Pubkey,
    pub hand_number: u64,
    /// `STATE_*`
    pub state: u8,
    /// When the current state ends, in unix seconds.
    pub deadline: i64,
    /// VRF request number. Never reused.
    pub request_no: u64,
    pub failed_deals: u8,
    /// Seats that may join this hand, fixed when `Seeding` starts (G15).
    pub eligible: u8,
    pub submitted: u8,
    pub dealt_in: u8,
    pub folded: u8,
    pub acted: u8,
    pub sit_out: u8,
    pub button: u8,
    pub small_blind_seat: u8,
    pub big_blind_seat: u8,
    /// 0 pre-flop, 1 flop, 2 turn, 3 river.
    pub street: u8,
    /// `NOBODY` if nobody is to act.
    pub actor: u8,
    pub current_bet: u64,
    pub bets_this_round: u8,
    pub committed_hand: [u64; MAX_SEATS],
    pub committed_round: [u64; MAX_SEATS],
    /// `ACTION_*` per seat in this round, plus `ACTION_TIMEOUT` if the clock chose it.
    pub last_actions: [u8; MAX_SEATS],
    /// `NOBODY` if no bet was returned.
    pub uncalled_seat: u8,
    pub uncalled_amount: u64,
    /// Publish time the next capture waits for.
    pub target: i64,
    /// P0-P3 with exponent -8. Zero until captured.
    pub prices: [i64; 4],
    pub publish_times: [i64; 4],
    pub commitment: [u8; 32],
    /// Commitment to each dealt-in seat's cards and salt (G9).
    pub open: [[u8; 32]; MAX_SEATS],
    /// Seats that have revealed, and their cards.
    pub revealed: u8,
    pub cards: [[i8; 2]; MAX_SEATS],
    /// Cash Out commitments (doc 03, "Cash Out"): per street (0 flop, 1 turn) and seat, the
    /// latest `lock_commit` sent with an action. All zeros: none, or the clock acted (hold).
    /// Hashes only; the choice inside opens at `reveal`.
    pub lock_commits: [[[u8; 32]; MAX_SEATS]; 2],
    /// The action counter each stored commitment was made with, per street and seat.
    pub lock_seqs: [[u8; MAX_SEATS]; 2],
    /// Opened lock street of each revealed seat, `LOCK_*`.
    pub locks: [u8; MAX_SEATS],
    pub last_result: LastResult,
}

impl Hand {
    /// Forgets the last hand, except its result and the counters.
    pub fn reset(&mut self) {
        let (table, hand_number, request_no, last_result) = (
            self.table,
            self.hand_number,
            self.request_no,
            self.last_result,
        );
        *self = Self {
            table,
            hand_number,
            state: STATE_WAITING,
            deadline: 0,
            request_no,
            failed_deals: 0,
            eligible: 0,
            submitted: 0,
            dealt_in: 0,
            folded: 0,
            acted: 0,
            sit_out: 0,
            button: 0,
            small_blind_seat: 0,
            big_blind_seat: 0,
            street: 0,
            actor: NOBODY,
            current_bet: 0,
            bets_this_round: 0,
            committed_hand: [0; MAX_SEATS],
            committed_round: [0; MAX_SEATS],
            last_actions: [0; MAX_SEATS],
            uncalled_seat: NOBODY,
            uncalled_amount: 0,
            target: 0,
            prices: [0; 4],
            publish_times: [0; 4],
            commitment: [0; 32],
            open: [[0; 32]; MAX_SEATS],
            revealed: 0,
            cards: [[0; 2]; MAX_SEATS],
            lock_commits: [[[0; 32]; MAX_SEATS]; 2],
            lock_seqs: [[0; MAX_SEATS]; 2],
            locks: [0; MAX_SEATS],
            last_result,
        };
    }

    /// No hand is being played, so nobody gains by stopping the crank now (G22).
    pub fn between_hands(&self) -> bool {
        matches!(self.state, STATE_WAITING | STATE_SETTLED)
    }

    /// The seat submitted entropy for the current hand, or is dealt into it. Its stack
    /// and owner must not change until the hand is over (G15).
    pub fn holds(&self, seat: u8) -> bool {
        let seats = match self.state {
            STATE_SEEDING | STATE_DEALING => self.submitted,
            STATE_BETTING | STATE_CAPTURE | STATE_REVEAL | STATE_FOLD_WIN => self.dealt_in,
            _ => 0,
        };
        seats & bit(seat) != 0
    }
}

/// Bit of a seat in the masks above; zero for a seat that does not exist.
pub fn bit(seat: u8) -> u8 {
    if usize::from(seat) < MAX_SEATS {
        1 << seat
    } else {
        0
    }
}

pub const ACTION_NONE: u8 = 0;
pub const ACTION_FOLD: u8 = 1;
pub const ACTION_CHECK: u8 = 2;
pub const ACTION_CALL: u8 = 3;
pub const ACTION_BET: u8 = 4;
pub const ACTION_RAISE: u8 = 5;
/// Added to the action when the clock chose it.
pub const ACTION_TIMEOUT: u8 = 0x80;

pub const STATE_WAITING: u8 = 0;
pub const STATE_SEEDING: u8 = 1;
pub const STATE_DEALING: u8 = 2;
pub const STATE_BETTING: u8 = 3;
pub const STATE_CAPTURE: u8 = 4;
pub const STATE_REVEAL: u8 = 5;
pub const STATE_FOLD_WIN: u8 = 6;
pub const STATE_SETTLED: u8 = 7;

pub const END_SHOWDOWN: u8 = 1;
pub const END_FOLD_WIN: u8 = 2;
pub const END_VOID: u8 = 3;

pub const NOBODY: u8 = u8::MAX;

/// One seat's cards, sealed to its player (G9). Private as well, as a second layer.
#[account]
#[derive(InitSpace)]
pub struct HoleCards {
    pub table: Pubkey,
    pub seat: u8,
    pub hand_number: u64,
    /// `R_i`
    pub ephemeral_key: [u8; 32],
    /// Two cards and a 30-byte salt, encrypted.
    pub sealed: [u8; 32],
}

impl HoleCards {
    pub fn clear(&mut self) {
        self.hand_number = 0;
        self.ephemeral_key = [0; 32];
        self.sealed = [0; 32];
    }
}

/// One seat's share of the shuffle seed. Nobody may read it.
#[account]
#[derive(InitSpace)]
pub struct Entropy {
    pub table: Pubkey,
    pub seat: u8,
    pub hand_number: u64,
    pub bytes: [u8; 32],
}

impl Entropy {
    pub fn clear(&mut self) {
        self.hand_number = 0;
        self.bytes = [0; 32];
    }
}
