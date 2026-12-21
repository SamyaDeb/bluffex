//! Replays every hand in fixtures/demo-hands.json, the same file the web tests use.
mod common;

use common::*;
use market_holdem::rules::betting::{Hand, Phase, PriceKey, Street, Uncalled};
use market_holdem::rules::payout::{self, End};
use market_holdem::rules::scoring::earliest_lock;
use market_holdem::rules::Config;
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize)]
struct File {
    config: FileConfig,
    hands: Vec<FixtureHand>,
}

#[derive(Deserialize)]
struct FileConfig {
    stack: u64,
    min_to_deal: u64,
    small_blind: u64,
    big_blind: u64,
    small_bet: u64,
    big_bet: u64,
    max_bets_per_round: u8,
    rake_bps: u16,
    rake_cap: u64,
}

#[derive(Deserialize)]
struct FixtureHand {
    id: String,
    seats: Vec<u8>,
    button: u8,
    small_blind_seat: u8,
    big_blind_seat: u8,
    cards: HashMap<u8, [i8; 2]>,
    /// Seats that reach showdown but do not reveal.
    #[serde(default)]
    mucked: Vec<u8>,
    prices: HashMap<String, Option<i64>>,
    streets: HashMap<String, Vec<Step>>,
    #[serde(default)]
    events: Vec<Event>,
    expected: Expected,
}

#[derive(Deserialize)]
struct Step {
    seat: u8,
    action: String,
    add: u64,
    /// Cash Out: this flop or turn action carried a lock choice (doc 02).
    #[serde(default)]
    lock: bool,
}

#[derive(Deserialize)]
struct Event {
    r#type: String,
    street: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Expected {
    end: String,
    #[serde(default)]
    uncalled_returned: HashMap<u8, u64>,
    contributions: HashMap<u8, u64>,
    pot: u64,
    rake: u64,
    #[serde(default)]
    scores: HashMap<u8, i128>,
    revealed_seats: Vec<u8>,
    #[serde(default)]
    winners: Vec<u8>,
    odd_unit_to: Option<u8>,
    #[serde(default)]
    payouts: HashMap<u8, u64>,
    #[serde(default)]
    refunds: HashMap<u8, u64>,
    net: HashMap<u8, i64>,
    stacks_after: HashMap<u8, u64>,
    /// Lock street of revealed seats that locked (1 flop, 2 turn). Nobody else's is shown.
    #[serde(default)]
    locks: HashMap<u8, u8>,
}

fn by_seat<T: Copy + Default>(m: &HashMap<u8, T>) -> [T; 4] {
    std::array::from_fn(|s| m.get(&(s as u8)).copied().unwrap_or_default())
}

#[test]
fn every_fixture_hand_settles_exactly() {
    let file: File = read_fixture("demo-hands.json", "");
    let c = file.config;
    let config = Config {
        stack: c.stack,
        min_to_deal: c.min_to_deal,
        small_blind: c.small_blind,
        big_blind: c.big_blind,
        small_bet: c.small_bet,
        big_bet: c.big_bet,
        max_bets_per_round: c.max_bets_per_round,
        rake_bps: c.rake_bps,
        rake_cap: c.rake_cap,
    };
    assert_eq!(config, Config::default(), "doc 02 defaults");
    assert_eq!(file.hands.len(), 12);
    for fixture in &file.hands {
        replay(config, fixture);
    }
}

fn replay(config: Config, f: &FixtureHand) {
    let id = &f.id;
    let mut stacks = [0; 4];
    for &s in &f.seats {
        stacks[s as usize] = config.stack;
    }
    let mut h = Hand::start(config, mask(&f.seats), f.button, stacks, [0; 4]).unwrap();
    assert_eq!(h.small_blind_seat, f.small_blind_seat, "{id}");
    assert_eq!(h.big_blind_seat, f.big_blind_seat, "{id}");

    let mut streets_played = 0;
    let mut choices = [[false; 2]; 4];
    loop {
        let street = street_name(h.street);
        for step in &f.streets[street] {
            assert_eq!(h.actor, Some(step.seat), "{id} {street} actor");
            match h.street {
                Street::Flop => choices[step.seat as usize][0] = step.lock,
                Street::Turn => choices[step.seat as usize][1] = step.lock,
                _ => assert!(!step.lock, "{id}: no lock before the flop or on the river"),
            }
            let r = h.apply(step.seat, action(&step.action)).unwrap();
            assert_eq!(r.added, step.add, "{id} {street} {}", step.action);
            h = r.hand;
        }
        streets_played += 1;
        while let Some(key) = h.next_capture() {
            let (name, street) = match key {
                PriceKey::P0 => ("P0", "open"),
                PriceKey::P1 => ("P1", "flop"),
                PriceKey::P2 => ("P2", "turn"),
                PriceKey::P3 => ("P3", "river"),
            };
            match f.prices[name] {
                Some(price) => h = h.capture(key, price).unwrap(),
                None => {
                    assert!(f
                        .events
                        .iter()
                        .any(|e| e.r#type == "capture_missed" && e.street == street));
                    h = h.void().unwrap();
                }
            }
        }
        if h.phase != Phase::Betting {
            break;
        }
    }
    assert_eq!(streets_played, f.streets.len(), "{id} streets");

    let cards = std::array::from_fn(|s| {
        let seat = s as u8;
        f.cards
            .get(&seat)
            .copied()
            .filter(|_| !f.mucked.contains(&seat))
    });
    let locks: [u8; 4] = choices.map(earliest_lock);
    let s = payout::settle(&h, &cards, &locks).unwrap();
    let e = &f.expected;
    let end = match s.end {
        End::Showdown => "showdown",
        End::FoldWin => "fold_win",
        End::Void => "void",
    };
    assert_eq!(end, e.end, "{id}");
    let uncalled = e.uncalled_returned.iter().next();
    assert_eq!(
        h.uncalled,
        uncalled.map(|(&seat, &amount)| Uncalled { seat, amount }),
        "{id}"
    );
    assert_eq!(s.contributions, by_seat(&e.contributions), "{id}");
    assert_eq!((s.pot, s.rake), (e.pot, e.rake), "{id}");
    for seat in 0..4u8 {
        assert_eq!(
            s.scores[seat as usize],
            e.scores.get(&seat).copied(),
            "{id} score {seat}"
        );
    }
    assert_eq!(seats(s.revealed), e.revealed_seats, "{id}");
    let winners: Vec<u8> = s.winners.clockwise_from(f.button).collect();
    assert_eq!(winners, e.winners, "{id}");
    assert_eq!(s.odd_unit_to, e.odd_unit_to, "{id}");
    assert_eq!(s.payouts, by_seat(&e.payouts), "{id}");
    assert_eq!(s.refunds, by_seat(&e.refunds), "{id}");
    assert_eq!(s.stacks_after, by_seat(&e.stacks_after), "{id}");
    assert_eq!(s.locks, by_seat(&e.locks), "{id} locks");
    for &seat in &f.seats {
        let i = seat as usize;
        assert_eq!(
            s.stacks_after[i] as i64 - stacks[i] as i64,
            e.net[&seat],
            "{id} net {seat}"
        );
    }
}
