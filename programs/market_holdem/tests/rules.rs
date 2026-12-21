//! The rules table in doc 08: blinds, betting, timeouts, captures, scoring, pay.
mod common;

use common::*;
use market_holdem::rules::betting::Action::{Bet, Call, Check, Fold, Raise};
use market_holdem::rules::betting::{Hand, LegalActions, Phase, PriceKey, Street, Uncalled};
use market_holdem::rules::hands::SeatCards;
use market_holdem::rules::payout::{rake, End};
use market_holdem::rules::scoring::{score, winners};
use market_holdem::rules::{next_button, Config, RulesError, SeatMask};

const CARDS: SeatCards = [Some([3, 1]), Some([-2, -1]), Some([2, -2]), Some([1, -2])];

// ---------- blinds and order ----------

#[test]
fn blinds_and_first_actor() {
    // Dealt in, then: button, small blind, big blind, first pre-flop, first after.
    type Case = (&'static [u8], u8, u8, u8, u8, u8);
    let cases: [Case; 8] = [
        (&[0, 1], 0, 0, 1, 0, 1),
        (&[0, 1], 1, 1, 0, 1, 0),
        (&[1, 3], 3, 3, 1, 3, 1),
        (&[0, 1, 2], 0, 1, 2, 0, 1),
        (&[0, 2, 3], 0, 2, 3, 0, 2),
        (&[0, 2, 3], 3, 0, 2, 3, 0),
        (&[0, 1, 2, 3], 0, 1, 2, 3, 1),
        (&[0, 1, 2, 3], 3, 0, 1, 2, 0),
    ];
    for (dealt, button, sb, bb, pre, post) in cases {
        let h = start(dealt, button);
        assert_eq!(
            (h.small_blind_seat, h.big_blind_seat),
            (sb, bb),
            "{dealt:?}"
        );
        assert_eq!(h.committed_hand[sb as usize], USDC / 2);
        assert_eq!(h.committed_hand[bb as usize], USDC);
        assert_eq!(h.stacks[bb as usize], 29 * USDC);
        assert_eq!(h.actor, Some(pre), "{dealt:?} pre-flop");
        let limps = vec![Call; dealt.len() - 1];
        let h = next_street(play(play(h, &limps), &[Check]), P0);
        assert_eq!(h.actor, Some(post), "{dealt:?} flop");
        // Heads-up the button is last after the flop.
        if dealt.len() == 2 {
            assert_eq!(play(h, &[Check]).actor, Some(button));
        }
    }
}

#[test]
fn button_skips_seats_that_are_not_dealt_in() {
    assert_eq!(next_button(mask(&[0, 2, 3]), 0), Ok(2));
    assert_eq!(next_button(mask(&[0, 2, 3]), 3), Ok(0));
    assert_eq!(next_button(mask(&[0, 3]), 1), Ok(3)); // previous button sat out
    assert_eq!(
        next_button(SeatMask::EMPTY, 0),
        Err(RulesError::NotEnoughPlayers)
    );
    assert_eq!(next_button(mask(&[0, 1]), 4), Err(RulesError::InvalidSeat));
}

#[test]
fn first_actor_after_the_flop_skips_folded_seats() {
    let h = play(start(&[0, 1, 2, 3], 0), &[Call, Call, Fold, Check]);
    assert_eq!(next_street(h, P0).actor, Some(2));
}

#[test]
fn a_hand_needs_two_players_a_dealt_in_button_and_24_usdc_each() {
    let go = |dealt: &[u8], button, stacks| {
        Hand::start(Config::default(), mask(dealt), button, stacks, [0; 4]).map(|_| ())
    };
    let full = [30 * USDC; 4];
    assert_eq!(go(&[2], 2, full), Err(RulesError::NotEnoughPlayers));
    assert_eq!(go(&[0, 1], 2, full), Err(RulesError::ButtonNotDealtIn));
    assert_eq!(go(&[0, 1], 0, [24 * USDC, 24 * USDC, 0, 0]), Ok(()));
    assert_eq!(
        go(&[0, 1], 0, [24 * USDC, 24 * USDC - 1, 0, 0]),
        Err(RulesError::StackTooSmall)
    );
    assert_eq!(SeatMask::from_bits(16), Err(RulesError::InvalidSeat));
}

// ---------- betting ----------

#[test]
fn check_around_closes_the_round() {
    let h = next_street(play(start(&[0, 1, 2], 0), &[Call, Call, Check]), P0);
    assert_eq!(h.street, Street::Flop);
    let h = play(h, &[Check, Check]);
    assert_eq!(h.phase, Phase::Betting);
    let h = play(h, &[Check]);
    assert_eq!((h.phase, h.actor), (Phase::Capture, None));
}

#[test]
fn bet_and_calls_close_the_round() {
    let h = next_street(play(start(&[0, 1, 2], 0), &[Call, Call, Check]), P0);
    let h = play(h, &[Check, Bet, Call]);
    assert_eq!((h.phase, h.actor), (Phase::Betting, Some(1))); // still owes 1
    let h = play(h, &[Call]);
    assert_eq!(h.phase, Phase::Capture);
    assert_eq!(h.pot(), Ok(6 * USDC));
}

#[test]
fn big_blind_gets_the_option_when_all_limp() {
    let h = play(start(&[0, 1, 2], 0), &[Call, Call]);
    assert_eq!(h.actor, Some(2));
    assert_eq!(
        h.legal_actions(2),
        Ok(LegalActions {
            fold: true,
            check: true,
            call: None,
            bet: None,
            raise: Some(2 * USDC),
        })
    );
    // Using the option reopens the action for both limpers.
    let h = play(h, &[Raise]);
    assert_eq!(h.actor, Some(0));
    let h = play(h, &[Call]);
    assert_eq!((h.phase, h.actor), (Phase::Betting, Some(1)));
    assert_eq!(play(h, &[Call]).phase, Phase::Capture);
}

#[test]
fn a_raise_reopens_action_for_players_who_already_called() {
    let h = next_street(
        play(start(&[0, 1, 2, 3], 0), &[Call, Call, Call, Check]),
        P0,
    );
    let h = play(h, &[Bet, Call, Call, Raise]); // seat 0 raises last
    assert_eq!(h.actor, Some(1));
    let h = play(h, &[Call, Call]);
    assert_eq!(h.phase, Phase::Betting);
    assert_eq!(play(h, &[Call]).phase, Phase::Capture);
}

#[test]
fn four_bets_per_round_and_the_big_blind_is_the_first() {
    let h = play(start(&[0, 1], 0), &[Raise, Raise, Raise]);
    assert_eq!((h.current_bet, h.bets_this_round), (4 * USDC, 4));
    assert_eq!(h.legal_actions(1).unwrap().raise, None);
    assert_eq!(h.apply(1, Raise), Err(RulesError::IllegalAction));
    let h = next_street(play(h, &[Call]), P0);
    let h = play(h, &[Bet, Raise, Raise, Raise]); // a bet and three raises
    assert_eq!(h.apply(1, Raise), Err(RulesError::IllegalAction));
    assert_eq!(h.legal_actions(1).unwrap().call, Some(USDC));
}

#[test]
fn bet_sizes_double_on_the_turn_and_river() {
    let mut h = play(start(&[0, 1], 0), &[Call, Check]);
    for size in [1, 2, 2] {
        h = next_street(h, P0);
        assert_eq!(h.legal_actions(1).unwrap().bet, Some(size * USDC));
        let bet = play(h, &[Bet]);
        assert_eq!(bet.legal_actions(0).unwrap().raise, Some(2 * size * USDC));
        h = play(h, &[Check, Check]);
    }
    assert_eq!(h.phase, Phase::Showdown);
}

#[test]
fn illegal_actions_are_errors() {
    let h = start(&[0, 1, 2], 0);
    assert_eq!(h.apply(0, Check), Err(RulesError::IllegalAction)); // facing the blind
    assert_eq!(h.apply(0, Bet), Err(RulesError::IllegalAction)); // already a bet
    assert_eq!(h.apply(1, Call), Err(RulesError::NotYourTurn));
    assert_eq!(h.apply(3, Fold), Err(RulesError::NotYourTurn)); // not dealt in
    assert_eq!(h.apply(200, Fold), Err(RulesError::NotYourTurn));
    assert_eq!(h.legal_actions(1), Ok(LegalActions::default()));
    let flop = next_street(play(h, &[Call, Call, Check]), P0);
    assert_eq!(flop.apply(1, Call), Err(RulesError::IllegalAction)); // nothing to call
    assert_eq!(flop.apply(1, Raise), Err(RulesError::IllegalAction)); // nothing to raise
    let closed = check_round(flop);
    assert_eq!(closed.apply(1, Check), Err(RulesError::BettingClosed));
    assert_eq!(closed.timeout(), Err(RulesError::BettingClosed));
}

#[test]
fn most_a_player_can_commit_is_24() {
    assert_eq!(Config::default().max_commitment(), Ok(24 * USDC));
    let mut h = start(&[0, 1, 2, 3], 2);
    for street in 0..4 {
        if street > 0 {
            h = next_street(h, P0);
        }
        while h.phase == Phase::Betting {
            let legal = h.legal_actions(h.actor.unwrap()).unwrap();
            let a = match (legal.bet, legal.raise) {
                (Some(_), _) => Bet,
                (_, Some(_)) => Raise,
                _ => Call,
            };
            h = play(h, &[a]);
        }
    }
    assert_eq!(h.committed_hand, [24 * USDC; 4]);
    assert_eq!(h.stacks, [6 * USDC; 4]);
}

#[test]
fn configs_that_could_run_a_player_out_of_chips_are_rejected() {
    let d = Config::default();
    assert_eq!(d.validate(), Ok(()));
    let bad = [
        Config {
            min_to_deal: 24 * USDC - 1,
            ..d
        },
        Config {
            max_bets_per_round: 0,
            ..d
        },
        Config {
            max_bets_per_round: 5,
            ..d
        },
        Config {
            small_blind: 2 * USDC,
            ..d
        },
        Config {
            small_blind: 0,
            ..d
        },
        Config {
            rake_bps: 10_001,
            ..d
        },
        Config {
            stack: 20 * USDC,
            ..d
        },
    ];
    for c in bad {
        assert_eq!(c.validate(), Err(RulesError::InvalidConfig), "{c:?}");
    }
    assert_eq!(
        Config {
            big_bet: u64::MAX,
            ..d
        }
        .validate(),
        Err(RulesError::Overflow)
    );
}

// ---------- timeouts ----------

#[test]
fn timeout_checks_if_it_can_and_folds_if_it_cannot() {
    let h = start(&[0, 1, 2], 0).timeout().unwrap();
    assert_eq!(h.added, 0);
    assert!(h.hand.folded.contains(0));
    let h = play(h.hand, &[Call]).timeout().unwrap().hand; // big blind option
    assert!(h.folded == mask(&[0]) && h.phase == Phase::Capture);
}

#[test]
fn two_timeouts_in_a_row_sit_the_player_out_after_the_hand() {
    let h = next_street(play(start(&[0, 1], 0), &[Call, Check]), P0);
    let h = h.timeout().unwrap().hand; // seat 1, first
    let h = next_street(play(h, &[Check]), P0);
    assert!(h.sit_out.is_empty());
    let h = h.timeout().unwrap().hand; // seat 1, second
    assert_eq!(h.sit_out, mask(&[1]));
    assert!(h.active().contains(1)); // still plays this hand

    // An action in between resets the count.
    let h = next_street(play(start(&[0, 1], 0), &[Call, Check]), P0);
    let h = play(h.timeout().unwrap().hand, &[Bet, Call]);
    let h = next_street(h, P0).timeout().unwrap().hand;
    assert!(h.sit_out.is_empty());
    assert_eq!(h.timeouts, [0, 1, 0, 0]);
}

#[test]
fn the_timeout_count_carries_into_the_next_hand() {
    let first = start(&[0, 1, 2], 0).timeout().unwrap().hand; // auto-fold
    assert_eq!(first.timeouts, [1, 0, 0, 0]);
    let second = Hand::start(
        Config::default(),
        mask(&[0, 1, 2]),
        0,
        [30 * USDC; 4],
        first.timeouts,
    )
    .unwrap();
    assert_eq!(second.timeout().unwrap().hand.sit_out, mask(&[0]));
}

// ---------- fold wins ----------

#[test]
fn preflop_fold_win_takes_no_rake_and_reveals_nothing() {
    let h = play(start(&[0, 1], 0), &[Fold]);
    assert_eq!(h.phase, Phase::FoldWin);
    assert_eq!(
        h.uncalled,
        Some(Uncalled {
            seat: 1,
            amount: USDC / 2
        })
    );
    let s = settle(&h, &CARDS).unwrap();
    assert_eq!((s.end, s.pot, s.rake), (End::FoldWin, USDC, 0));
    assert_eq!(s.revealed, SeatMask::EMPTY);
    assert_eq!(s.scores, [None; 4]);
    assert_eq!(s.stacks_after, [29_500_000, 30_500_000, 0, 0]);
    // Cards are not even needed.
    assert_eq!(settle(&h, &[None; 4]), Ok(s));
}

#[test]
fn uncalled_bet_counts_chips_from_players_who_folded() {
    // Seat 0 raises to 2, seat 1 raises to 3, seat 2 folds, seat 0 folds.
    // Seat 1 gets back 1 (above seat 0's 2), not 2 (above seat 2's 1).
    let h = play(start(&[0, 1, 2], 0), &[Raise, Raise, Fold, Fold]);
    assert_eq!(
        h.uncalled,
        Some(Uncalled {
            seat: 1,
            amount: USDC
        })
    );
    assert_eq!(h.committed_hand, [2 * USDC, 2 * USDC, USDC, 0]);
    assert_eq!(h.stacks[1], 28 * USDC);
}

#[test]
fn fold_win_with_a_matched_bet_returns_nothing() {
    let h = next_street(play(start(&[0, 1, 2], 0), &[Call, Call, Check]), P0);
    let h = play(h, &[Bet, Call, Fold]);
    assert_eq!(h.phase, Phase::Capture);
    let h = play(next_street(h, P0), &[Fold]); // gives up with nothing to call
    assert_eq!((h.phase, h.uncalled), (Phase::FoldWin, None));
}

#[test]
fn rake_on_a_fold_win_only_after_the_flop() {
    let flop = next_street(play(start(&[0, 1], 0), &[Call, Check]), P0);
    let s = settle(&play(flop, &[Bet, Fold]), &CARDS).unwrap();
    assert_eq!((s.pot, s.rake), (2 * USDC, USDC / 10)); // the uncalled 1 is not raked
}

// ---------- captures and voids ----------

#[test]
fn captures_are_write_once_in_order_and_only_when_betting_is_closed() {
    use PriceKey::*;
    let h = start(&[0, 1], 0);
    assert_eq!(h.capture(P0, 1), Err(RulesError::NotAwaitingCapture));
    let h = play(h, &[Call, Check]);
    assert_eq!(h.capture(P1, 1), Err(RulesError::CaptureOutOfOrder));
    assert_eq!(h.capture(P0, 0), Err(RulesError::InvalidPrice));
    assert_eq!(h.capture(P0, -5), Err(RulesError::InvalidPrice));
    let h = h.capture(P0, 100).unwrap();
    assert_eq!((h.phase, h.actor), (Phase::Capture, None)); // still waiting for P1
    assert_eq!(h.capture(P0, 200), Err(RulesError::PriceAlreadyCaptured));
    assert_eq!(h.capture(P2, 200), Err(RulesError::CaptureOutOfOrder));
    let h = h.capture(P1, 110).unwrap();
    assert_eq!((h.street, h.phase), (Street::Flop, Phase::Betting));
    assert_eq!(h.capture(P1, 120), Err(RulesError::PriceAlreadyCaptured));
    assert_eq!(h.capture(P2, 120), Err(RulesError::NotAwaitingCapture));
    let h = check_round(h).capture(P2, 120).unwrap();
    let h = check_round(h).capture(P3, 130).unwrap();
    assert_eq!(h.street, Street::River);
    let h = check_round(h);
    assert_eq!((h.phase, h.next_capture()), (Phase::Showdown, None));
    assert_eq!(h.prices.p0, Some(100));
    assert_eq!(h.prices.p3, Some(130));
}

#[test]
fn void_at_every_capture_refunds_exact_contributions() {
    for captured in 0..4 {
        let mut h = play(start(&[0, 2, 3], 0), &[Raise, Call, Fold]);
        assert_eq!(h.void().map(|v| v.phase), Ok(Phase::Void));
        for _ in 0..captured {
            h = h.capture(h.next_capture().unwrap(), P0).unwrap();
            if h.phase == Phase::Betting {
                assert_eq!(h.void(), Err(RulesError::NotAwaitingCapture));
                h = play(h, &[Bet, Call]);
            }
        }
        let void = h.void().unwrap();
        let s = settle(&void, &CARDS).unwrap();
        assert_eq!((s.end, s.rake), (End::Void, 0), "{captured} captured");
        assert_eq!(s.refunds, h.committed_hand);
        assert_eq!(s.payouts, [0; 4]);
        assert_eq!(s.stacks_after, [30 * USDC, 0, 30 * USDC, 30 * USDC]);
        assert_eq!((s.revealed, s.winners), (SeatMask::EMPTY, SeatMask::EMPTY));
        assert_eq!(void.void(), Err(RulesError::NotAwaitingCapture));
    }
}

#[test]
fn unfinished_hands_do_not_settle() {
    let h = start(&[0, 1], 0);
    assert_eq!(settle(&h, &CARDS), Err(RulesError::HandNotFinished));
    let h = play(h, &[Call, Check]);
    assert_eq!(settle(&h, &CARDS), Err(RulesError::HandNotFinished));
}

// ---------- scoring, splits and rake ----------

/// Everyone limps and checks down; the close is `p3`.
fn showdown(dealt: &[u8], button: u8, p3: i64) -> Hand {
    let h = play(start(dealt, button), &vec![Call; dealt.len() - 1]);
    let mut h = play(h, &[Check]);
    for price in [P0, P0 + 7, p3] {
        h = check_round(next_street(h, price));
    }
    assert_eq!(h.phase, Phase::Showdown);
    h
}

#[test]
fn long_wins_a_rise_short_wins_a_fall_and_flat_scores_zero() {
    // Seat 0 is Long 4x, seat 1 Short 3x, seat 2 Flat.
    let up = settle(&showdown(&[0, 1, 2], 0, P0 + 10), &CARDS).unwrap();
    assert_eq!(up.scores, [Some(40), Some(-30), Some(0), None]);
    assert_eq!(up.winners, mask(&[0]));
    assert_eq!(up.revealed, mask(&[0, 1, 2]));
    let down = settle(&showdown(&[0, 1, 2], 0, P0 - 10), &CARDS).unwrap();
    assert_eq!(down.scores, [Some(-40), Some(30), Some(0), None]);
    assert_eq!(down.winners, mask(&[1]));
}

#[test]
fn equal_close_splits_and_the_odd_unit_goes_left_of_the_button() {
    for (button, first) in [(0, 1), (1, 2), (2, 0)] {
        let mut h = showdown(&[0, 1, 2], button, P0);
        h.committed_hand[0] += 1; // force an amount that does not divide by three
        let s = settle(&h, &CARDS).unwrap();
        assert_eq!(s.winners, mask(&[0, 1, 2]));
        let prize = s.pot - s.rake;
        assert_ne!(prize % 3, 0);
        assert_eq!(s.odd_unit_to, Some(first));
        for seat in 0..3u8 {
            let extra = if seat == first { prize % 3 } else { 0 };
            assert_eq!(s.payouts[seat as usize], prize / 3 + extra);
        }
    }
}

#[test]
fn equal_hands_tie_when_the_price_moved() {
    let cards = [Some([3, 1]), None, Some([2, 2]), Some([1, 1])];
    let s = settle(&showdown(&[0, 2, 3], 2, P0 + 50), &cards).unwrap();
    assert_eq!(s.winners, mask(&[0, 2]));
    assert_eq!(s.odd_unit_to, None);
}

#[test]
fn a_mucked_hand_gets_no_score_and_cannot_win() {
    // Seat 0 (Long 4x) would win this rise, but does not reveal.
    let h = showdown(&[0, 1, 2], 0, P0 + 10);
    let s = settle(&h, &[None, CARDS[1], CARDS[2], None]).unwrap();
    assert_eq!(s.end, End::Showdown);
    assert_eq!(s.scores, [None, Some(-30), Some(0), None]);
    assert_eq!((s.revealed, s.winners), (mask(&[1, 2]), mask(&[2])));
    assert_eq!(s.payouts, [0, 0, s.pot - s.rake, 0]);
    assert!(s.rake > 0);
    // The only hand shown wins, even with the worst score.
    let s = settle(&h, &[None, CARDS[1], None, None]).unwrap();
    assert_eq!((s.revealed, s.winners), (mask(&[1]), mask(&[1])));
}

#[test]
fn the_hand_is_void_if_nobody_reveals() {
    let h = showdown(&[0, 1, 2], 0, P0 + 10);
    // Cards of a seat that is not in the hand change nothing.
    let s = settle(&h, &[None, None, None, Some([5, 5])]).unwrap();
    assert_eq!((s.end, s.rake), (End::Void, 0));
    assert_eq!((s.refunds, s.payouts), (h.committed_hand, [0; 4]));
    assert_eq!(s.stacks_after, [30 * USDC, 30 * USDC, 30 * USDC, 0]);
    assert_eq!((s.revealed, s.winners), (SeatMask::EMPTY, SeatMask::EMPTY));
    assert_eq!(s.scores, [None; 4]);
}

#[test]
fn showdown_rejects_invalid_cards() {
    let h = showdown(&[0, 1], 0, P0);
    assert_eq!(
        settle(&h, &[Some([1, 1]), Some([0, 0]), None, None]),
        Err(RulesError::InvalidCard)
    );
}

#[test]
fn scores_do_not_overflow() {
    assert_eq!(
        score(-10, 1, i64::MAX),
        Ok(-10 * (i128::from(i64::MAX) - 1))
    );
    assert!(score(i8::MIN, i64::MIN, i64::MAX).is_ok());
    assert_eq!(winners(&[None; 4]), SeatMask::EMPTY);
    assert_eq!(
        winners(&[Some(-5), None, Some(-5), Some(-6)]),
        mask(&[0, 2])
    );
}

#[test]
fn rake_is_five_percent_floored_capped_and_zero_before_the_flop() {
    let c = Config::default();
    assert_eq!(rake(&c, 15 * USDC, true), Ok(750_000));
    assert_eq!(rake(&c, 19, true), Ok(0));
    assert_eq!(rake(&c, 39, true), Ok(1));
    assert_eq!(rake(&c, 20 * USDC - 20, true), Ok(USDC - 1));
    assert_eq!(rake(&c, 20 * USDC, true), Ok(USDC));
    assert_eq!(rake(&c, 96 * USDC, true), Ok(USDC));
    assert_eq!(rake(&c, u64::MAX, true), Ok(USDC));
    assert_eq!(rake(&c, 96 * USDC, false), Ok(0));
}

// ---------- Cash Out (doc 02) ----------

#[test]
fn the_earliest_locked_street_counts() {
    use market_holdem::rules::scoring::{earliest_lock, LOCK_FLOP, LOCK_NONE, LOCK_TURN};
    assert_eq!(earliest_lock([false, false]), LOCK_NONE);
    assert_eq!(earliest_lock([true, false]), LOCK_FLOP);
    assert_eq!(earliest_lock([true, true]), LOCK_FLOP);
    assert_eq!(earliest_lock([false, true]), LOCK_TURN);
}

#[test]
fn a_lock_picks_its_street_price() {
    use market_holdem::rules::betting::Prices;
    use market_holdem::rules::scoring::{end_price, score};
    let p = Prices {
        p0: Some(P0),
        p1: Some(P0 + 40),
        p2: Some(P0 - 10),
        p3: Some(P0 - 30),
    };
    assert_eq!(end_price(&p, 0), Ok(P0 - 30));
    assert_eq!(end_price(&p, 1), Ok(P0 + 40));
    assert_eq!(end_price(&p, 2), Ok(P0 - 10));
    assert_eq!(end_price(&p, 3), Err(RulesError::InvalidLock));
    assert_eq!(
        end_price(&Prices { p2: None, ..p }, 2),
        Err(RulesError::HandNotFinished)
    );
    // Long 3x locked at the flop: 3 × +40; held to the close: 3 × −30.
    assert_eq!(score(3, P0, end_price(&p, 1).unwrap()), Ok(120));
    assert_eq!(score(3, P0, end_price(&p, 0).unwrap()), Ok(-90));
}

#[test]
fn locks_of_folded_and_mucked_seats_are_never_shown() {
    use market_holdem::rules::payout;
    let h = showdown(&[0, 1, 2], 0, P0 + 10);
    // Seat 2 mucks while locked; seat 1 is locked at the turn and shows.
    let s = payout::settle(&h, &[CARDS[0], CARDS[1], None, None], &[0, 2, 1, 0]).unwrap();
    assert_eq!(s.locks, [0, 2, 0, 0]);
    let fold = play(start(&[0, 1], 0), &[Raise, Fold]);
    let s = payout::settle(&fold, &CARDS, &[1, 2, 0, 0]).unwrap();
    assert_eq!(s.end, End::FoldWin);
    assert_eq!(s.locks, [0; 4]);
}
