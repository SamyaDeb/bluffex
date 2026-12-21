//! Who controls the crank, and what happens to seats that do not play (G22-G24).
mod common;

use common::{game::*, *};
use {
    market_holdem::{
        instruction,
        instructions::PlayerAction::*,
        state::*,
    },
    solana_instruction::Instruction,
    solana_keypair::Keypair,
};

fn bosses(g: &Game) -> [Keypair; 2] {
    [g.host.as_ref().unwrap().insecure_clone(), g.admin.insecure_clone()]
}

fn schedule_ix(g: &Game, who: &Keypair, n: u8) -> Instruction {
    ix(instruction::Schedule { seed: [n; 32] }, g.schedule_accounts(pk(who), &[n; 32]))
}

/// Neither the host nor the admin can touch the crank now, and trying changes nothing.
fn locked(g: &mut Game, state: u8) {
    assert_eq!(g.hand().state, state);
    let crank = g.tab().crank;
    assert!(crank != NO_KEY);
    for who in bosses(g) {
        let i = g.cancel_ix(&who, crank);
        g.refuse(ER, &[&who], i, "WrongState");
        // Up to the last second before the recovery time.
        let (now, deadline) = (g.now(), g.hand().deadline);
        for at in [now, deadline, deadline + 29] {
            g.time(at.max(now));
            let i = schedule_ix(g, &who, 99);
            g.refuse(ER, &[&who], i, "WrongState");
        }
        g.time(now);
    }
    assert!(g.tab().crank == crank && g.hand().state == state);
}

/// G22. Cancelling in a losing hand used to void it and hand the chips back.
#[test]
fn nobody_stops_the_crank_during_a_hand() {
    let mut g = seated(&[0, 1]);
    g.svm.set_vrf_randomness(Some([1; 32]));
    g.advance();
    locked(&mut g, STATE_SEEDING);
    for s in [0, 1] {
        g.submit(s, entropy(1)[usize::from(s)]).unwrap();
    }
    g.advance();
    locked(&mut g, STATE_DEALING);
    g.tick();
    for street in 0..4u8 {
        assert_eq!(g.hand().street, street);
        locked(&mut g, STATE_BETTING);
        g.passive();
        g.passive();
        if street < 3 {
            locked(&mut g, STATE_CAPTURE);
            g.capture(15_000_000_000);
            if street == 0 {
                locked(&mut g, STATE_CAPTURE); // now waiting for P1
                g.capture(15_100_000_000);
            }
        }
    }
    locked(&mut g, STATE_REVEAL);
    g.reveal(0).unwrap();
    g.reveal(1).unwrap();
    g.advance();
    assert_eq!(g.hand().state, STATE_SETTLED);

    // A fold win, before it settles.
    g.deal(&[0, 1], 2);
    let actor = g.hand().actor;
    g.act(actor, Fold).unwrap();
    locked(&mut g, STATE_FOLD_WIN);
}

#[test]
fn between_hands_the_host_and_the_admin_manage_the_crank() {
    let mut g = seated(&[0, 1]);
    let allowed = |g: &mut Game, state: u8| {
        for (n, who) in bosses(g).into_iter().enumerate() {
            assert_eq!(g.hand().state, state);
            let i = schedule_ix(g, &who, 10 + n as u8);
            g.send(ER, &[&who], &[i]).unwrap();
            assert!(g.tab().crank == g.crank_key(&[10 + n as u8; 32]));
            let i = g.cancel_ix(&who, g.tab().crank);
            g.send(ER, &[&who], &[i]).unwrap();
            assert!(g.tab().crank == NO_KEY);
            g.ensure_crank();
        }
    };
    allowed(&mut g, STATE_WAITING);
    g.deal(&[0, 1], 1);
    let actor = g.hand().actor;
    g.act(actor, Fold).unwrap();
    g.advance();
    allowed(&mut g, STATE_SETTLED);

    // Another table's hand says nothing about this table.
    let host = bosses(&g)[0].insecure_clone();
    let mut i = g.cancel_ix(&host, g.tab().crank);
    let hand = ad(&hand_key(&g.table));
    i.accounts.iter_mut().find(|m| m.pubkey == hand).expect("the hand is checked").pubkey = ad(&g.table);
    assert!(g.send(ER, &[&host], &[i]).is_err());
}

/// If the crank dies without a trace, the host can replace it after 30 s.
#[test]
fn a_stuck_hand_can_get_a_new_crank_after_thirty_seconds() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 1);
    let [host, admin] = bosses(&g);
    let deadline = g.hand().deadline;
    g.time(deadline + 29);
    let i = schedule_ix(&g, &host, 5);
    g.refuse(ER, &[&host], i, "WrongState");
    g.time(deadline + 30);
    for (n, who) in [(5, &host), (6, &admin)] {
        let i = g.cancel_ix(who, g.tab().crank);
        g.refuse(ER, &[who], i, "WrongState");
        let i = schedule_ix(&g, who, n);
        g.send(ER, &[who], &[i]).unwrap();
        assert!(g.tab().crank == g.crank_key(&[n; 32]));
    }
    let stranger = Keypair::new();
    let i = schedule_ix(&g, &stranger, 7);
    g.refuse(ER, &[&stranger], i, "Unauthorized");
}

/// Otherwise a host could cancel between hands, start the next one by hand, and simply
/// stop calling `advance` when losing.
#[test]
fn no_hand_starts_without_a_crank() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 1);
    let actor = g.hand().actor;
    g.act(actor, Fold).unwrap();
    g.advance();
    let host = bosses(&g)[0].insecure_clone();
    let i = g.cancel_ix(&host, g.tab().crank);
    g.send(ER, &[&host], &[i]).unwrap();
    for expected in [STATE_WAITING; 4] {
        g.pass(10);
        g.advance();
        assert_eq!(g.hand().state, expected);
    }
    assert_eq!(g.hand().hand_number, 1);
    // Any stranger brings the table back.
    g.ensure_crank();
    g.advance();
    assert_eq!((g.hand().state, g.hand().hand_number), (STATE_SEEDING, 2));
}

/// Seeding starts, `seats` submit, the window closes and the next step runs.
fn window(g: &mut Game, seats: &[u8], n: u8) {
    let until = g.hand().deadline.max(g.now());
    g.time(until);
    g.svm.set_vrf_randomness(Some([n; 32]));
    g.seed_hand(seats, &entropy(n));
    let until = g.hand().deadline;
    g.time(until);
    g.advance();
}

fn fold_out(g: &mut Game) {
    g.tick();
    while g.hand().state == STATE_BETTING {
        let actor = g.hand().actor;
        g.act(actor, Fold).unwrap();
    }
    g.advance();
    assert_eq!(g.hand().state, STATE_SETTLED);
}

/// G23. A seat that never submits used to slow every hand down for ever.
#[test]
fn an_idle_seat_is_sat_out_after_two_misses_and_then_evicted() {
    let mut g = seated(&[0, 1, 2]);
    let missed = |g: &Game, s: usize| g.tab().seats[s].missed;
    window(&mut g, &[0, 1], 1);
    assert_eq!((g.hand().state, missed(&g, 2), g.tab().seats[2].sat_out), (STATE_DEALING, 1, false));
    assert_eq!((missed(&g, 0), missed(&g, 1), missed(&g, 3)), (0, 0, 0), "empty seats and players do not count");
    fold_out(&mut g);

    // One miss and then a submission starts the count again.
    window(&mut g, &[0, 1, 2], 2);
    assert_eq!(missed(&g, 2), 0);
    fold_out(&mut g);

    window(&mut g, &[0, 1], 3);
    assert!(!g.tab().seats[2].sat_out);
    fold_out(&mut g);
    window(&mut g, &[0, 1], 4);
    let seat = g.tab().seats[2];
    assert_eq!((seat.sat_out, seat.sat_out_since, seat.missed), (true, g.now(), 0));
    let since = g.now();
    fold_out(&mut g);

    // The next hand does not wait for it.
    let until = g.hand().deadline;
    g.time(until);
    g.seed_hand(&[0, 1], &entropy(5));
    assert_eq!(g.hand().eligible, 0b0011);
    g.advance();
    assert_eq!((g.hand().state, g.now()), (STATE_DEALING, until));
    fold_out(&mut g);

    g.time(since + 299);
    assert!(g.evict(2).unwrap_err().contains("TooEarly"));
    g.time(since + 300);
    let p = g.at(2);
    g.evict(2).unwrap();
    assert_eq!(g.available(&p), 100 * USDC, "the exact stack comes back");
}

/// A hand that never starts, for want of players, counts as well; and `sit_in` forgives.
#[test]
fn misses_count_when_the_hand_is_given_up_too() {
    let mut g = seated(&[0, 1]);
    window(&mut g, &[0], 1);
    assert_eq!((g.hand().state, g.tab().seats[1].missed, g.tab().seats[0].missed), (STATE_WAITING, 1, 0));
    window(&mut g, &[0], 2);
    assert!(g.tab().seats[1].sat_out && !g.tab().seats[0].sat_out);
    g.pass(10);
    g.advance();
    assert_eq!(g.hand().state, STATE_WAITING, "nobody to play with");

    g.sit_in(1).unwrap();
    let seat = g.tab().seats[1];
    assert_eq!((seat.sat_out, seat.sat_out_since, seat.missed), (false, 0, 0));
    window(&mut g, &[0], 3);
    assert_eq!((g.tab().seats[1].sat_out, g.tab().seats[1].missed), (false, 1));
}

#[test]
fn a_retried_deal_counts_a_miss_once() {
    let mut g = seated(&[0, 1, 2]);
    window(&mut g, &[0, 1], 1);
    for failure in 1..=3 {
        assert_eq!(g.hand().state, STATE_DEALING);
        assert_eq!((g.tab().seats[2].missed, g.tab().seats[2].sat_out), (1, false), "after {failure} requests");
        g.pass(5);
        g.advance(); // timed out
        g.advance(); // requests again, or waits
    }
    assert_eq!((g.hand().state, g.tab().seats[2].missed), (STATE_WAITING, 1));

    // The VRF program refuses until the hand is given up: still one hand, one miss.
    let mut g = seated(&[0, 1, 2]);
    window(&mut g, &[0, 1], 1);
    g.pass(5);
    g.advance();
    assert_eq!(g.hand().state, STATE_SEEDING);
    g.pass(15);
    g.advance();
    assert_eq!((g.hand().state, g.tab().seats[2].missed), (STATE_WAITING, 1));
}

/// Two players who bet as much as they can. The loser is left with 6 USDC.
fn short_stack() -> (Game, u8) {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 1);
    while g.hand().state != STATE_REVEAL {
        if g.hand().state == STATE_CAPTURE {
            g.capture(15_000_000_000);
            continue;
        }
        let actor = g.hand().actor;
        if g.act(actor, Raise).is_err() && g.act(actor, Bet).is_err() {
            g.passive();
        }
    }
    g.reveal(0).unwrap(); // seat 1 mucks and loses
    g.pass(5);
    g.advance();
    assert_eq!((g.hand().state, g.stack(1)), (STATE_SETTLED, 6 * USDC));
    (g, 1)
}

/// G24. A seat below the minimum used to be stuck: not dealt in, and never evicted.
#[test]
fn a_short_stack_is_sat_out_and_can_top_up_and_sit_in() {
    let (mut g, short) = short_stack();
    let seat = g.tab().seats[usize::from(short)];
    assert_eq!((seat.sat_out, seat.sat_out_since), (true, g.now()));
    assert!(!g.tab().seats[0].sat_out);
    assert!(g.sit_in(short).unwrap_err().contains("StackTooSmall"));
    g.top_up(short).unwrap();
    assert!(g.tab().seats[usize::from(short)].sat_out, "topping up is not sitting in");
    g.sit_in(short).unwrap();
    g.pass(5);
    g.advance();
    assert_eq!((g.hand().state, g.hand().eligible), (STATE_SEEDING, 0b11));
}

#[test]
fn a_short_stack_that_stays_away_is_evicted() {
    let (mut g, short) = short_stack();
    let p = g.at(short);
    let before = g.available(&p);
    g.pass(299);
    assert!(g.evict(short).unwrap_err().contains("TooEarly"));
    g.pass(1);
    g.evict(short).unwrap();
    assert_eq!(g.available(&p), before + 6 * USDC);
}

/// Exactly the minimum is enough to stay.
#[test]
fn the_exact_minimum_keeps_its_seat() {
    let mut g = seated(&[0, 1]);
    for (extra, out) in [(0, false), (1, true)] {
        // The small blind folds and is left with 24, then with one base unit less.
        let (mut t, key) = (g.tab(), g.table);
        let deadline = g.hand().deadline;
        let now = g.now().max(deadline);
        g.time(now);
        let small_blind = (t.button + 1) % 2; // heads-up, the button posts it
        let n = usize::from(small_blind);
        let taken = t.seats[n].stack - (24 * USDC + 500_000 - extra);
        t.seats[n].stack -= taken;
        t.seats[n].sat_out = false;
        let ledger = ledger_key(&g.at(small_blind).key());
        let mut l: PlayerLedger = g.get(&ledger);
        l.available += taken;
        g.poke(&key, &t);
        g.poke(&ledger, &l);
        g.deal(&[0, 1], extra as u8 + 1);
        assert_eq!(g.hand().actor, small_blind);
        g.act(small_blind, Fold).unwrap();
        g.advance();
        assert_eq!(g.stack(small_blind), 24 * USDC - extra);
        assert_eq!(g.tab().seats[n].sat_out, out);
    }
}
