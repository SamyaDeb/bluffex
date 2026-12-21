//! Bluffex rules as pure Rust.
//!
//! This code runs inside the program, so it uses no floats, heap, `unsafe`, or
//! anything that can panic; the lints below enforce that. It knows nothing about
//! clocks, signers or accounts: a timeout or a price is just an input. Every
//! transition takes a state and returns a new one or a [`RulesError`], so a failed
//! call leaves the caller's state as it was.
#![forbid(unsafe_code)]
#![deny(
    clippy::arithmetic_side_effects,
    clippy::cast_possible_truncation,
    clippy::expect_used,
    clippy::float_arithmetic,
    clippy::indexing_slicing,
    clippy::panic,
    clippy::unreachable,
    clippy::unwrap_used
)]

pub mod betting;
pub mod deck;
pub mod hands;
pub mod payout;
pub mod scoring;

/// Seats at a table. Every per-seat array has this length.
pub const MAX_SEATS: usize = 4;
const SEAT_COUNT: u8 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RulesError {
    InvalidConfig,
    /// Seat number outside 0..4, or a mask with bits beyond the four seats.
    InvalidSeat,
    NotEnoughPlayers,
    ButtonNotDealtIn,
    StackTooSmall,
    BettingClosed,
    NotYourTurn,
    IllegalAction,
    NotAwaitingCapture,
    PriceAlreadyCaptured,
    CaptureOutOfOrder,
    InvalidPrice,
    InvalidCard,
    /// A lock street other than none, flop or turn.
    InvalidLock,
    HandNotFinished,
    ShuffleStreamExhausted,
    Overflow,
}

pub type Result<T> = core::result::Result<T, RulesError>;

/// Limits and sizes in base units (1 USDC = 1,000,000). The default is what house tables use.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Config {
    /// What a player brings when sitting down or topping up.
    pub stack: u64,
    pub min_to_deal: u64,
    pub small_blind: u64,
    pub big_blind: u64,
    /// Pre-flop and flop bet size.
    pub small_bet: u64,
    /// Turn and river bet size.
    pub big_bet: u64,
    /// Pre-flop the big blind counts as the first.
    pub max_bets_per_round: u8,
    pub rake_bps: u16,
    pub rake_cap: u64,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            stack: 30_000_000,
            min_to_deal: 24_000_000,
            small_blind: 500_000,
            big_blind: 1_000_000,
            small_bet: 1_000_000,
            big_bet: 2_000_000,
            max_bets_per_round: 4,
            rake_bps: 500,
            rake_cap: 1_000_000,
        }
    }
}

impl Config {
    /// The most one player can put into one hand: every round raised to the cap.
    pub fn max_commitment(&self) -> Result<u64> {
        let bets = u64::from(self.max_bets_per_round);
        let raises_preflop = bets.checked_sub(1).ok_or(RulesError::InvalidConfig)?;
        let preflop = mul(raises_preflop, self.small_bet)?;
        let flop = mul(bets, self.small_bet)?;
        let turn_and_river = mul(mul(bets, self.big_bet)?, 2)?;
        add(add(add(self.big_blind, preflop)?, flop)?, turn_and_river)
    }

    /// Rejects settings under which a dealt-in player could run out of chips mid-hand.
    pub fn validate(&self) -> Result<()> {
        let ok = self.small_blind > 0
            && self.small_blind <= self.big_blind
            && self.small_bet > 0
            && self.big_bet > 0
            && self.rake_bps <= 10_000
            && self.stack >= self.min_to_deal
            && self.min_to_deal >= self.max_commitment()?;
        if ok {
            Ok(())
        } else {
            Err(RulesError::InvalidConfig)
        }
    }
}

/// A set of seats, one bit per seat (bit 0 = seat 0).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct SeatMask(u8);

impl SeatMask {
    pub const EMPTY: Self = Self(0);

    pub fn from_bits(bits: u8) -> Result<Self> {
        if bits < 16 {
            Ok(Self(bits))
        } else {
            Err(RulesError::InvalidSeat)
        }
    }

    pub const fn bits(self) -> u8 {
        self.0
    }

    pub const fn contains(self, seat: u8) -> bool {
        self.0 & Self::bit(seat) != 0
    }

    pub const fn len(self) -> u32 {
        self.0.count_ones()
    }

    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }

    #[must_use]
    pub const fn with(self, seat: u8) -> Self {
        Self(self.0 | Self::bit(seat))
    }

    #[must_use]
    pub const fn without(self, other: Self) -> Self {
        Self(self.0 & !other.0)
    }

    const fn bit(seat: u8) -> u8 {
        match seat {
            0 => 1,
            1 => 2,
            2 => 4,
            3 => 8,
            _ => 0,
        }
    }

    /// Seats in this set, clockwise, starting with the one after `from`. `from`
    /// itself comes last if it is in the set.
    pub fn clockwise_from(self, from: u8) -> impl Iterator<Item = u8> {
        let from = from % SEAT_COUNT;
        (1..=SEAT_COUNT)
            .map(move |step| from.wrapping_add(step) % SEAT_COUNT)
            .filter(move |&seat| self.contains(seat))
    }

    /// The first seat of this set clockwise after `from`.
    pub fn next_after(self, from: u8) -> Option<u8> {
        self.clockwise_from(from).next()
    }
}

/// The button moves one dealt-in seat clockwise each hand, skipping everyone else.
pub fn next_button(dealt_in: SeatMask, previous: u8) -> Result<u8> {
    if previous >= SEAT_COUNT {
        return Err(RulesError::InvalidSeat);
    }
    dealt_in
        .next_after(previous)
        .ok_or(RulesError::NotEnoughPlayers)
}

// ---------- checked helpers ----------

fn get<T: Copy>(seats: &[T; MAX_SEATS], seat: u8) -> Result<T> {
    seats
        .get(usize::from(seat))
        .copied()
        .ok_or(RulesError::InvalidSeat)
}

fn set<T>(seats: &mut [T; MAX_SEATS], seat: u8, value: T) -> Result<()> {
    *seats
        .get_mut(usize::from(seat))
        .ok_or(RulesError::InvalidSeat)? = value;
    Ok(())
}

fn add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or(RulesError::Overflow)
}

fn sub(a: u64, b: u64) -> Result<u64> {
    a.checked_sub(b).ok_or(RulesError::Overflow)
}

fn mul(a: u64, b: u64) -> Result<u64> {
    a.checked_mul(b).ok_or(RulesError::Overflow)
}
