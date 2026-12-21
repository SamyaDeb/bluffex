//! Between the accounts and `rules::betting::Hand`. Every rule lives in `rules/`; this
//! only moves fields.
use crate::{
    errors::GameError,
    rules::{
        betting::{self, Phase, Prices, Street, Uncalled},
        SeatMask,
    },
    state::*,
};

type Result<T> = core::result::Result<T, GameError>;

pub fn mask(bits: u8) -> Result<SeatMask> {
    Ok(SeatMask::from_bits(bits)?)
}

fn street(n: u8) -> Result<Street> {
    Ok(match n {
        0 => Street::Preflop,
        1 => Street::Flop,
        2 => Street::Turn,
        3 => Street::River,
        _ => return Err(GameError::WrongState),
    })
}

/// The hand as the rules see it. Only valid in the states from `Betting` to `FoldWin`.
pub fn load(table: &Table, hand: &Hand) -> Result<betting::Hand> {
    let phase = match hand.state {
        STATE_BETTING => Phase::Betting,
        STATE_CAPTURE => Phase::Capture,
        STATE_REVEAL => Phase::Showdown,
        STATE_FOLD_WIN => Phase::FoldWin,
        _ => return Err(GameError::WrongState),
    };
    let price = |n: usize| Some(hand.prices[n]).filter(|&p| p != 0);
    Ok(betting::Hand {
        config: table.limits.into(),
        dealt_in: mask(hand.dealt_in)?,
        folded: mask(hand.folded)?,
        acted: mask(hand.acted)?,
        button: hand.button,
        small_blind_seat: hand.small_blind_seat,
        big_blind_seat: hand.big_blind_seat,
        street: street(hand.street)?,
        phase,
        actor: Some(hand.actor).filter(|&a| a != NOBODY),
        current_bet: hand.current_bet,
        bets_this_round: hand.bets_this_round,
        stacks: table.seats.map(|s| s.stack),
        committed_hand: hand.committed_hand,
        committed_round: hand.committed_round,
        prices: Prices {
            p0: price(0),
            p1: price(1),
            p2: price(2),
            p3: price(3),
        },
        uncalled: (hand.uncalled_seat != NOBODY).then_some(Uncalled {
            seat: hand.uncalled_seat,
            amount: hand.uncalled_amount,
        }),
        timeouts: table.seats.map(|s| s.timeouts),
        sit_out: mask(hand.sit_out)?,
    })
}

/// Writes the rules' state back. Stacks and timeouts go only to dealt-in seats: the
/// others may have sat down or topped up since, and their chips are not the hand's.
pub fn store(h: &betting::Hand, table: &mut Table, hand: &mut Hand) -> Result<()> {
    hand.state = match h.phase {
        Phase::Betting => STATE_BETTING,
        Phase::Capture => STATE_CAPTURE,
        Phase::Showdown => STATE_REVEAL,
        Phase::FoldWin => STATE_FOLD_WIN,
        Phase::Void => return Err(GameError::WrongState), // settled in the same step
    };
    hand.dealt_in = h.dealt_in.bits();
    hand.folded = h.folded.bits();
    hand.acted = h.acted.bits();
    hand.button = h.button;
    hand.small_blind_seat = h.small_blind_seat;
    hand.big_blind_seat = h.big_blind_seat;
    hand.street = match h.street {
        Street::Preflop => 0,
        Street::Flop => 1,
        Street::Turn => 2,
        Street::River => 3,
    };
    hand.actor = h.actor.unwrap_or(NOBODY);
    hand.current_bet = h.current_bet;
    hand.bets_this_round = h.bets_this_round;
    hand.committed_hand = h.committed_hand;
    hand.committed_round = h.committed_round;
    hand.prices = [h.prices.p0, h.prices.p1, h.prices.p2, h.prices.p3].map(|p| p.unwrap_or(0));
    (hand.uncalled_seat, hand.uncalled_amount) =
        h.uncalled.map_or((NOBODY, 0), |u| (u.seat, u.amount));
    hand.sit_out = h.sit_out.bits();
    for (n, seat) in table.seats.iter_mut().enumerate() {
        if h.dealt_in.contains(n as u8) {
            seat.stack = h.stacks[n];
            seat.timeouts = h.timeouts[n];
        }
    }
    Ok(())
}
