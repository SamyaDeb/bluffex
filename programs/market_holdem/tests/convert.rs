//! Rules state -> accounts -> rules state, for every step of random hands.
use anchor_lang::{AccountDeserialize, AccountSerialize, Space};
use market_holdem::{
    convert::{load, store},
    rules::{
        betting::{self, Action, Phase},
        Config, SeatMask,
    },
    state::{Hand, Table},
};
use proptest::prelude::*;

/// Accounts start as zeros, as on chain.
fn blank<T: AccountDeserialize + Space>() -> T {
    T::try_deserialize_unchecked(&mut vec![0; 8 + T::INIT_SPACE].as_slice()).unwrap()
}

/// Through bytes as well, so nothing depends on what is only in memory.
fn saved<T: AccountSerialize + AccountDeserialize>(value: &T) -> T {
    let mut bytes = vec![];
    value.try_serialize(&mut bytes).unwrap();
    T::try_deserialize(&mut bytes.as_slice()).unwrap()
}

fn check(h: &betting::Hand, table: &mut Table, hand: &mut Hand) {
    let outside = |t: &Table| {
        t.seats
            .iter()
            .enumerate()
            .filter(|(n, _)| !h.dealt_in.contains(*n as u8))
            .map(|(_, s)| (s.stack, s.timeouts))
            .collect::<Vec<_>>()
    };
    let before = outside(table);
    store(h, table, hand).unwrap();
    (*table, *hand) = (saved(table), saved(hand));
    assert_eq!(
        outside(table),
        before,
        "seats outside the hand are untouched"
    );
    let back = load(table, hand).unwrap();
    let mut want = *h;
    for n in 0..4 {
        if !h.dealt_in.contains(n as u8) {
            (want.stacks[n], want.timeouts[n]) = (table.seats[n].stack, table.seats[n].timeouts);
        }
    }
    assert_eq!(back, want);
}

proptest! {
    #[test]
    fn every_step_survives_the_round_trip(
        bits in 0u8..16,
        turn in 0u8..4,
        stacks in prop::array::uniform4(24_000_000u64..90_000_000),
        timeouts in prop::array::uniform4(0u8..2),
        moves in prop::collection::vec((0u8..7, 1i64..i64::MAX), 60),
    ) {
        let dealt_in = SeatMask::from_bits(bits).unwrap();
        prop_assume!(dealt_in.len() >= 2);
        let button = dealt_in.next_after(turn).unwrap();
        let (mut table, mut hand): (Table, Hand) = (blank(), blank());
        table.limits = Config::default().into();
        for n in 0..4 {
            table.seats[n].stack = 7 + n as u64; // whoever sits outside the hand
        }
        let mut h = betting::Hand::start(Config::default(), dealt_in, button, stacks, timeouts).unwrap();
        check(&h, &mut table, &mut hand);
        for (pick, price) in moves {
            h = match h.phase {
                Phase::Betting => {
                    let action = [Action::Fold, Action::Check, Action::Call, Action::Bet, Action::Raise];
                    let r = match action.get(usize::from(pick)) {
                        Some(&a) => h.apply(h.actor.unwrap(), a),
                        None => h.timeout(),
                    };
                    match r {
                        Ok(next) => next.hand,
                        Err(_) => continue,
                    }
                }
                Phase::Capture => h.capture(h.next_capture().unwrap(), price).unwrap(),
                _ => break,
            };
            check(&h, &mut table, &mut hand);
        }
    }
}
