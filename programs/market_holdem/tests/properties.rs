//! Random legal and illegal inputs: nothing panics, chips are conserved, and every
//! hand ends.
mod common;

use common::{settle, USDC};
use market_holdem::rules::betting::{Action, Hand, Phase, PriceKey};
use market_holdem::rules::hands::net_position;
use market_holdem::rules::payout;
use market_holdem::rules::scoring::{LOCK_FLOP, LOCK_NONE, LOCK_TURN};
use market_holdem::rules::{Config, RulesError, SeatMask};
use proptest::prelude::*;

#[derive(Clone, Copy, Debug)]
enum Input {
    /// Seat 4 means "whoever is to act".
    Act(u8, Action),
    Timeout,
    Capture(PriceKey, i64),
    /// The capture the hand is waiting for.
    CaptureNext(i64),
    Void,
    Settle,
}

fn inputs() -> impl Strategy<Value = Vec<Input>> {
    let action = prop_oneof![
        1 => Just(Action::Fold),
        4 => Just(Action::Check),
        4 => Just(Action::Call),
        4 => Just(Action::Bet),
        4 => Just(Action::Raise),
    ];
    let key = prop_oneof![
        Just(PriceKey::P0),
        Just(PriceKey::P1),
        Just(PriceKey::P2),
        Just(PriceKey::P3)
    ];
    let input = prop_oneof![
        20 => action.clone().prop_map(|a| Input::Act(4, a)),
        5 => (0u8..4, action).prop_map(|(s, a)| Input::Act(s, a)),
        1 => Just(Input::Timeout),
        2 => (key, any::<i64>()).prop_map(|(k, p)| Input::Capture(k, p)),
        12 => (1i64..i64::MAX).prop_map(Input::CaptureNext),
        1 => Just(Input::Void),
        1 => Just(Input::Settle),
    ];
    prop::collection::vec(input, 0..200)
}

fn deal() -> impl Strategy<Value = (SeatMask, u8, [u64; 4])> {
    let stack = 24 * USDC..60 * USDC;
    (
        0u8..16,
        0u8..4,
        [stack.clone(), stack.clone(), stack.clone(), stack],
    )
        .prop_filter_map(
            "two players and a dealt-in button",
            |(bits, button, stacks)| {
                let dealt = SeatMask::from_bits(bits).ok()?;
                (dealt.len() >= 2 && dealt.contains(button)).then_some((dealt, button, stacks))
            },
        )
}

const CARDS: [Option<[i8; 2]>; 4] = [Some([5, 4]), Some([-3, 2]), Some([1, -1]), Some([-1, 2])];

fn check(h: &Hand, start: &[u64; 4]) {
    for (s, &before) in start.iter().enumerate() {
        assert_eq!(h.stacks[s] + h.committed_hand[s], before);
        assert!(h.committed_hand[s] <= 24 * USDC);
        assert!(h.committed_round[s] <= h.committed_hand[s]);
    }
    assert_eq!(h.actor.is_some(), h.phase == Phase::Betting);
    if let Some(a) = h.actor {
        assert!(h.active().contains(a));
    }
}

/// Settles if the hand is over, checking that stacks + rake is what came in.
fn check_settlement(h: &Hand, start: &[u64; 4]) {
    for mucked in 0..16u8 {
        check_settlement_with(h, start, mucked);
    }
}

fn check_settlement_with(h: &Hand, start: &[u64; 4], mucked: u8) {
    let mut cards = CARDS;
    for (s, c) in cards.iter_mut().enumerate() {
        if mucked & (1 << s) != 0 {
            *c = None;
        }
    }
    // Cash Out locks vary with the mucked pattern, so every settle also runs with locks.
    let locks: [u8; 4] = std::array::from_fn(|s| (mucked >> s) % 3);
    for result in [settle(h, &cards), payout::settle(h, &cards, &locks)] {
        check_result(h, start, result);
    }
}

fn check_result(
    h: &Hand,
    start: &[u64; 4],
    result: market_holdem::rules::Result<payout::Settlement>,
) {
    match result {
        Ok(s) => {
            let after: u64 = s.stacks_after.iter().sum();
            assert_eq!(after + s.rake, start.iter().sum::<u64>());
            assert!(s.rake <= USDC);
            for seat in 0..4u8 {
                assert!(s.revealed.contains(seat) || s.locks[seat as usize] == LOCK_NONE);
            }
        }
        Err(e) => {
            assert_eq!(e, RulesError::HandNotFinished);
            assert!(matches!(h.phase, Phase::Betting | Phase::Capture));
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 4096, failure_persistence: None, ..ProptestConfig::default() })]

    #[test]
    fn any_inputs_conserve_chips_and_the_hand_ends((dealt, button, stacks) in deal(), inputs in inputs()) {
        let config = Config::default();
        let mut h = Hand::start(config, dealt, button, stacks, [0; 4]).unwrap();
        check(&h, &stacks);
        let mut steps = 0;
        for input in inputs {
            let before = h;
            let next = match input {
                Input::Act(4, a) => h.apply(h.actor.unwrap_or(0), a).map(|r| r.hand),
                Input::Act(s, a) => h.apply(s, a).map(|r| r.hand),
                Input::Timeout => h.timeout().map(|r| r.hand),
                Input::Capture(k, p) => h.capture(k, p),
                Input::CaptureNext(p) => h.next_capture().map_or(Err(RulesError::NotAwaitingCapture), |k| h.capture(k, p)),
                Input::Void => h.void(),
                Input::Settle => { check_settlement(&h, &stacks); continue }
            };
            prop_assert_eq!(h, before); // the input state is never touched
            if let Ok(next) = next {
                prop_assert_ne!(next, h);
                h = next;
                steps += 1;
            }
            check(&h, &stacks);
        }
        // With nobody acting, timeouts and captures alone finish the hand.
        while matches!(h.phase, Phase::Betting | Phase::Capture) {
            h = match h.next_capture() {
                Some(k) => h.capture(k, 1).unwrap(),
                None => h.timeout().unwrap().hand,
            };
            steps += 1;
            check(&h, &stacks);
            prop_assert!(steps <= MAX_STEPS);
        }
        prop_assert!(settle(&h, &CARDS).is_ok());
        check_settlement(&h, &stacks);
    }

    /// Any legal choice at every turn also stays inside the bound.
    #[test]
    fn legal_play_always_ends((dealt, button, stacks) in deal(), picks in prop::collection::vec(0usize..100, MAX_STEPS)) {
        let mut h = Hand::start(Config::default(), dealt, button, stacks, [0; 4]).unwrap();
        let mut picks = picks.into_iter();
        while matches!(h.phase, Phase::Betting | Phase::Capture) {
            let pick = picks.next().expect("hand did not end within the bound");
            h = if let Some(k) = h.next_capture() {
                h.capture(k, 1 + pick as i64).unwrap()
            } else {
                let seat = h.actor.unwrap();
                let l = h.legal_actions(seat).unwrap();
                let mut legal = vec![];
                if l.check { legal.push(Action::Check) }
                if l.call.is_some() { legal.push(Action::Call) }
                if l.bet.is_some() { legal.push(Action::Bet) }
                if l.raise.is_some() { legal.push(Action::Raise) }
                if pick >= 95 { legal = vec![Action::Fold] }
                h.apply(seat, legal[pick % legal.len()]).unwrap().hand
            };
            check(&h, &stacks);
        }
        check_settlement(&h, &stacks);
    }

    /// Cash Out: a revealed seat's score is exactly `net × (P_lock − P0)` (P3 with no lock),
    /// only revealed seats show a lock, chips are conserved, and a lock outside 0..=2 is
    /// refused rather than scored.
    #[test]
    fn locked_scores_are_exact(
        (dealt, button, stacks) in deal(),
        picks in prop::collection::vec(0usize..100, MAX_STEPS),
        prices in prop::array::uniform4(1i64..30_000_000_000),
        locks in prop::array::uniform4(0u8..3),
        cards in prop::array::uniform4((-5i8..=5, -5i8..=5)),
        mucked in 0u8..16,
        bad_seat in 0u8..4,
    ) {
        let mut h = Hand::start(Config::default(), dealt, button, stacks, [0; 4]).unwrap();
        let mut picks = picks.into_iter();
        let mut next_price = prices.into_iter();
        while matches!(h.phase, Phase::Betting | Phase::Capture) {
            let pick = picks.next().expect("hand did not end within the bound");
            h = if let Some(k) = h.next_capture() {
                h.capture(k, next_price.next().unwrap()).unwrap()
            } else {
                let seat = h.actor.unwrap();
                let l = h.legal_actions(seat).unwrap();
                let mut legal = vec![];
                if l.check { legal.push(Action::Check) }
                if l.call.is_some() { legal.push(Action::Call) }
                if l.bet.is_some() { legal.push(Action::Bet) }
                if l.raise.is_some() { legal.push(Action::Raise) }
                if pick >= 97 { legal = vec![Action::Fold] }
                h.apply(seat, legal[pick % legal.len()]).unwrap().hand
            };
        }
        let seat_cards: [Option<[i8; 2]>; 4] = std::array::from_fn(|s| {
            let (a, b) = cards[s];
            let fix = |c: i8| if c == 0 { 1 } else { c };
            (mucked & (1 << s) == 0).then_some([fix(a), fix(b)])
        });
        let result = payout::settle(&h, &seat_cards, &locks);
        check_result(&h, &stacks, result);
        let s = result.unwrap();
        if h.phase == Phase::Showdown {
            let p = h.prices;
            for seat in s.revealed.clockwise_from(0) {
                let i = seat as usize;
                let end = match locks[i] { LOCK_FLOP => p.p1, LOCK_TURN => p.p2, _ => p.p3 }.unwrap();
                let net = net_position(seat_cards[i].unwrap()).unwrap();
                prop_assert_eq!(s.scores[i], Some(i128::from(net) * (i128::from(end) - i128::from(p.p0.unwrap()))));
                prop_assert_eq!(s.locks[i], locks[i]);
            }
            let mut bad = locks;
            bad[bad_seat as usize] = 3;
            let r = payout::settle(&h, &seat_cards, &bad);
            if s.revealed.contains(bad_seat) {
                prop_assert_eq!(r, Err(RulesError::InvalidLock));
            } else {
                prop_assert!(r.is_ok());
            }
        } else {
            prop_assert_eq!(s.locks, [LOCK_NONE; 4]); // a fold win or void shows no lock
        }
    }

    /// A seat acts a second time on a street only when it owes chips after somebody else's bet
    /// or raise, so the clock can only fold it. A Cash Out choice already sent on that street
    /// is therefore never replaced by a clock check (doc 02, "Cash Out").
    #[test]
    fn a_second_turn_on_a_street_always_owes_chips((dealt, button, stacks) in deal(), picks in prop::collection::vec(0usize..100, MAX_STEPS)) {
        let mut h = Hand::start(Config::default(), dealt, button, stacks, [0; 4]).unwrap();
        let mut picks = picks.into_iter();
        let mut acted = SeatMask::EMPTY; // seats that have acted on this street
        while matches!(h.phase, Phase::Betting | Phase::Capture) {
            let pick = picks.next().expect("hand did not end within the bound");
            h = if let Some(k) = h.next_capture() {
                acted = SeatMask::EMPTY;
                h.capture(k, 1 + pick as i64).unwrap()
            } else {
                let seat = h.actor.unwrap();
                let l = h.legal_actions(seat).unwrap();
                if acted.contains(seat) {
                    prop_assert!(!l.check && l.call.is_some());
                    prop_assert!(h.timeout().unwrap().hand.folded.contains(seat));
                }
                acted = acted.with(seat);
                let mut legal = vec![];
                if l.check { legal.push(Action::Check) }
                if l.call.is_some() { legal.push(Action::Call) }
                if l.bet.is_some() { legal.push(Action::Bet) }
                if l.raise.is_some() { legal.push(Action::Raise) }
                if pick >= 90 { legal = vec![Action::Fold] }
                h.apply(seat, legal[pick % legal.len()]).unwrap().hand
            };
        }
    }

    /// Odd configurations are rejected or work; they never panic.
    #[test]
    fn any_config_is_safe(v in prop::array::uniform7(any::<u64>()), bets: u8, bps: u16, stacks: [u64; 4], timeouts: [u8; 4], bits in 0u8..16, button: u8) {
        let config = Config {
            stack: v[0], min_to_deal: v[1] , small_blind: v[2], big_blind: v[3],
            small_bet: v[4], big_bet: v[5], max_bets_per_round: bets, rake_bps: bps, rake_cap: v[6],
        };
        let _ = config.validate();
        let _ = Hand::start(config, SeatMask::from_bits(bits).unwrap(), button, stacks, timeouts);
    }
}

/// Per round at most 4 bets, each answered by at most 3 others, plus 4 checks
/// before the first; four rounds; and four captures.
const MAX_STEPS: usize = 4 * (4 + 4 * 4) + 4;
