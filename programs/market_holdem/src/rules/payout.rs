//! Rake, pot split, void refunds and final stacks.

use super::betting::{Hand, Phase};
use super::hands::{net_position, SeatCards};
use super::scoring::{self, SeatLocks, LOCK_NONE};
use super::{add, get, set, sub, Config, Result, RulesError, SeatMask, MAX_SEATS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum End {
    Showdown,
    FoldWin,
    Void,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Settlement {
    pub end: End,
    pub contributions: [u64; MAX_SEATS],
    pub pot: u64,
    pub rake: u64,
    /// Set only for seats that revealed at showdown.
    pub scores: [Option<i128>; MAX_SEATS],
    /// Lock street (`scoring::LOCK_*`) of seats that revealed at showdown; `LOCK_NONE` for
    /// every other seat, so a folded or mucked seat's choice is never shown.
    pub locks: SeatLocks,
    /// Seats that showed their cards. Empty unless there was a showdown.
    pub revealed: SeatMask,
    pub winners: SeatMask,
    pub payouts: [u64; MAX_SEATS],
    pub refunds: [u64; MAX_SEATS],
    /// Who received the indivisible base units of a split, if there were any.
    pub odd_unit_to: Option<u8>,
    pub stacks_after: [u64; MAX_SEATS],
}

/// Percentage of the pot, rounded down and capped. Zero before P1: no flop, no drop.
pub fn rake(config: &Config, pot: u64, flop_captured: bool) -> Result<u64> {
    if !flop_captured {
        return Ok(0);
    }
    let cut = u128::from(pot)
        .checked_mul(u128::from(config.rake_bps))
        .and_then(|x| x.checked_div(10_000))
        .ok_or(RulesError::Overflow)?;
    Ok(u64::try_from(cut).map_or(config.rake_cap, |cut| cut.min(config.rake_cap)))
}

/// Pays a finished hand. `cards` holds what each seat revealed and `locks` where each
/// cashed out (doc 02, "Cash Out"); both are read only at a showdown, and only for seats
/// that revealed, so a fold win, a void or a mucked seat cannot reveal anything. A seat
/// still in with no cards is mucked: no score, and it cannot win. If every seat is mucked,
/// the hand is void. A revealed seat scores `net × (P_lock − P0)`, with P3 for no lock.
pub fn settle(hand: &Hand, cards: &SeatCards, locks: &SeatLocks) -> Result<Settlement> {
    let pot = hand.pot()?;
    let mut result = Settlement {
        end: End::Void,
        contributions: hand.committed_hand,
        pot,
        rake: 0,
        scores: [None; MAX_SEATS],
        locks: [LOCK_NONE; MAX_SEATS],
        revealed: SeatMask::EMPTY,
        winners: SeatMask::EMPTY,
        payouts: [0; MAX_SEATS],
        refunds: [0; MAX_SEATS],
        odd_unit_to: None,
        stacks_after: hand.stacks,
    };
    match hand.phase {
        Phase::Betting | Phase::Capture => return Err(RulesError::HandNotFinished),
        Phase::Void => {
            result.refunds = hand.committed_hand;
        }
        Phase::FoldWin => {
            result.end = End::FoldWin;
            result.winners = hand.active();
        }
        Phase::Showdown => {
            let (Some(p0), Some(_)) = (hand.prices.p0, hand.prices.p3) else {
                return Err(RulesError::HandNotFinished);
            };
            for seat in hand.active().clockwise_from(hand.button) {
                let Some(pair) = get(cards, seat)? else {
                    continue; // mucked: its lock stays unknown
                };
                let lock = get(locks, seat)?;
                let p_end = scoring::end_price(&hand.prices, lock)?;
                let score = scoring::score(net_position(pair)?, p0, p_end)?;
                set(&mut result.scores, seat, Some(score))?;
                set(&mut result.locks, seat, lock)?;
                result.revealed = result.revealed.with(seat);
            }
            if result.revealed.is_empty() {
                result.refunds = hand.committed_hand;
            } else {
                result.end = End::Showdown;
                result.winners = scoring::winners(&result.scores);
            }
        }
    }
    if result.end != End::Void {
        result.rake = rake(&hand.config, pot, hand.prices.p1.is_some())?;
        split(&mut result, hand.button)?;
    }
    for seat in hand.dealt_in.clockwise_from(hand.button) {
        let back = add(get(&result.payouts, seat)?, get(&result.refunds, seat)?)?;
        let stack = add(get(&hand.stacks, seat)?, back)?;
        set(&mut result.stacks_after, seat, stack)?;
    }
    Ok(result)
}

/// Equal shares; what does not divide goes to the first winner left of the button.
fn split(result: &mut Settlement, button: u8) -> Result<()> {
    let prize = sub(result.pot, result.rake)?;
    let count = u64::from(result.winners.len());
    let share = prize
        .checked_div(count)
        .ok_or(RulesError::NotEnoughPlayers)?;
    let remainder = prize
        .checked_rem(count)
        .ok_or(RulesError::NotEnoughPlayers)?;
    for seat in result.winners.clockwise_from(button) {
        set(&mut result.payouts, seat, share)?;
    }
    if remainder > 0 {
        let first = result
            .winners
            .next_after(button)
            .ok_or(RulesError::NotEnoughPlayers)?;
        set(&mut result.payouts, first, add(share, remainder)?)?;
        result.odd_unit_to = Some(first);
    }
    Ok(())
}
