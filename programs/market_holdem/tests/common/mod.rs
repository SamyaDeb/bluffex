//! Helpers shared by the rules tests.
#![allow(dead_code)]

use market_holdem::rules::betting::{Action, Hand, Phase, PriceKey, Street};
use market_holdem::rules::{Config, SeatMask};

pub const USDC: u64 = 1_000_000;
pub const P0: i64 = 15_000_000_000;

pub fn mask(seats: &[u8]) -> SeatMask {
    seats.iter().fold(SeatMask::EMPTY, |m, &s| m.with(s))
}

pub fn seats(m: SeatMask) -> Vec<u8> {
    (0..4).filter(|&s| m.contains(s)).collect()
}

pub fn start(dealt_in: &[u8], button: u8) -> Hand {
    let mut stacks = [0; 4];
    for &s in dealt_in {
        stacks[s as usize] = 30 * USDC;
    }
    Hand::start(Config::default(), mask(dealt_in), button, stacks, [0; 4]).unwrap()
}

/// Applies actions in turn order, whoever is next.
pub fn play(mut hand: Hand, actions: &[Action]) -> Hand {
    for &a in actions {
        hand = hand.apply(hand.actor.unwrap(), a).unwrap().hand;
    }
    hand
}

/// Captures the next price (and P1 right after P0), opening the next street.
pub fn next_street(mut hand: Hand, price: i64) -> Hand {
    loop {
        let key = hand.next_capture().unwrap();
        hand = hand.capture(key, price).unwrap();
        if key != PriceKey::P0 {
            return hand;
        }
    }
}

pub fn check_round(mut hand: Hand) -> Hand {
    while hand.phase == Phase::Betting {
        hand = play(hand, &[Action::Check]);
    }
    hand
}

pub fn action(name: &str) -> Action {
    match name {
        "fold" => Action::Fold,
        "check" => Action::Check,
        "call" => Action::Call,
        "bet" => Action::Bet,
        "raise" => Action::Raise,
        other => panic!("unknown action {other}"),
    }
}

pub fn street_name(street: Street) -> &'static str {
    match street {
        Street::Preflop => "preflop",
        Street::Flop => "flop",
        Street::Turn => "turn",
        Street::River => "river",
    }
}

pub fn read_fixture<T: serde::de::DeserializeOwned>(name: &str, hint: &str) -> T {
    let path = format!("{}/../../fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}. {hint}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// Settles with no Cash Out lock at any seat: the rules as they were before locks.
pub fn settle(
    h: &Hand,
    cards: &market_holdem::rules::hands::SeatCards,
) -> market_holdem::rules::Result<market_holdem::rules::payout::Settlement> {
    market_holdem::rules::payout::settle(h, cards, &[0; 4])
}
