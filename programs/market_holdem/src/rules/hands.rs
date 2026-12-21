//! Position cards and net positions.

use super::{Result, RulesError, MAX_SEATS};

/// Signed leverage: +1..=+5 is Long, -1..=-5 is Short.
pub type Card = i8;

/// Each seat's two cards; `None` for seats that were not dealt in.
pub type SeatCards = [Option<[Card; 2]>; MAX_SEATS];

pub fn is_valid_card(card: Card) -> bool {
    card != 0 && (-5..=5).contains(&card)
}

/// A hand is the sum of its two cards, from Short 10x to Long 10x.
pub fn net_position(cards: [Card; 2]) -> Result<i8> {
    let [a, b] = cards;
    if !is_valid_card(a) || !is_valid_card(b) {
        return Err(RulesError::InvalidCard);
    }
    a.checked_add(b).ok_or(RulesError::Overflow)
}
