//! Showdown scores, Cash Out locks and winners.

use super::betting::Prices;
use super::{Result, RulesError, SeatMask, MAX_SEATS};

/// Where a seat cashed out (doc 02, "Cash Out"). Only a revealed seat's lock is ever known.
pub const LOCK_NONE: u8 = 0;
/// Locked at the flop price P1.
pub const LOCK_FLOP: u8 = 1;
/// Locked at the turn price P2.
pub const LOCK_TURN: u8 = 2;

/// Each seat's lock street, `LOCK_*`.
pub type SeatLocks = [u8; MAX_SEATS];

/// The earliest street the player locked on: `choices` is the opened flop and turn choice.
pub const fn earliest_lock(choices: [bool; 2]) -> u8 {
    match choices {
        [true, _] => LOCK_FLOP,
        [false, true] => LOCK_TURN,
        [false, false] => LOCK_NONE,
    }
}

/// The price a seat's score runs to: P1 or P2 if it locked there, else the close P3.
pub fn end_price(prices: &Prices, lock: u8) -> Result<i64> {
    let price = match lock {
        LOCK_NONE => prices.p3,
        LOCK_FLOP => prices.p1,
        LOCK_TURN => prices.p2,
        _ => return Err(RulesError::InvalidLock),
    };
    price.ok_or(RulesError::HandNotFinished)
}

/// Net position times the move from open to the seat's end price (P3, or the lock
/// price). Scores are only compared, never divided.
pub fn score(net: i8, p0: i64, p_end: i64) -> Result<i128> {
    i128::from(p_end)
        .checked_sub(i128::from(p0))
        .and_then(|change| change.checked_mul(i128::from(net)))
        .ok_or(RulesError::Overflow)
}

/// Every seat with the highest score. `None` marks seats not at showdown.
pub fn winners(scores: &[Option<i128>; MAX_SEATS]) -> SeatMask {
    let best = scores.iter().flatten().max();
    (0u8..)
        .zip(scores)
        .filter(|(_, score)| score.is_some() && score.as_ref() == best)
        .fold(SeatMask::EMPTY, |mask, (seat, _)| mask.with(seat))
}
