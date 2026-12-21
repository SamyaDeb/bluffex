//! Phase 5: whole hands through real instructions.
mod common;

use common::{game::*, *};
use {
    anchor_lang::prelude::Pubkey,
    market_holdem::{
        accounts,
        instruction,
        instructions::PlayerAction::{self, *},
        seal::{lock_commitment, open_commitment},
        state::*,
    },
    serde::Deserialize,
    solana_clock::Clock,
    solana_instruction::{AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_message::Message,
    solana_sha256_hasher::hashv,
    solana_signer::Signer,
    solana_transaction::Transaction,
    std::collections::HashMap,
};

/// Small deterministic generator for the random tests.
struct Rng(u64);
impl Rng {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) % n
    }
}

fn settled(g: &Game, end: u8) -> LastResult {
    let h = g.hand();
    assert_eq!((h.state, h.last_result.end), (STATE_SETTLED, end));
    assert_eq!(h.last_result.hand_number, h.hand_number);
    assert_eq!(h.committed_hand, [0; 4]);
    for s in 0..4 {
        assert!(g.cards(s).sealed == [0; 32], "cards cleared");
        assert!(g.get::<Entropy>(&entropy_key(&g.table, s)).bytes == [0; 32], "entropy cleared");
    }
    h.last_result
}

// ---------- Doc 08, integration 1-4 and 7 ----------

#[test]
fn a_full_hand_from_deposit_to_withdrawal() {
    let mut g = seated(&[0, 1, 2]);
    let callback = g.deal(&[0, 1, 2], 1);
    g.act(g.hand().actor, Raise).unwrap();
    let mut worst = [0u64; 4]; // advance: capture, settle; act; reveal
    let mut price = 15_000_000_000;
    while g.hand().state != STATE_REVEAL {
        if g.hand().state == STATE_CAPTURE {
            price += 7_000_000;
            worst[0] = worst[0].max(g.capture(price));
        } else {
            let seat = g.hand().actor;
            let h = g.hand();
            let action = if h.current_bet > h.committed_round[usize::from(seat)] { Call } else { Check };
            worst[2] = worst[2].max(g.act(seat, action).unwrap());
        }
    }
    let h = g.hand();
    assert_eq!(h.target, h.publish_times[3], "the last target");
    let shown: Vec<_> = (0..3).map(|s| g.open(s).0).collect();
    for s in 0..3 {
        assert_eq!(g.hand().state, STATE_REVEAL);
        g.advance();
        assert_eq!(g.hand().state, STATE_REVEAL, "waits for the others");
        worst[3] = worst[3].max(g.reveal(s).unwrap());
    }
    worst[1] = g.advance();
    let r = settled(&g, END_SHOWDOWN);
    assert_eq!((r.pot, r.rake, r.revealed), (6 * USDC, 300_000, 0b0111));
    assert_eq!(g.get::<HouseLedger>(&house_key()).accrued, 300_000);
    let net = |c: [i8; 2]| i32::from(c[0] + c[1]);
    let best = shown.iter().map(|c| net(*c)).max().unwrap(); // the price rose
    for s in 0..3usize {
        assert_eq!(r.cards[s], shown[s]);
        assert_eq!(r.winners & bit(s as u8) != 0, net(shown[s]) == best);
        assert_eq!(g.stack(s as u8), 30 * USDC - 2 * USDC + r.payouts[s]);
    }
    println!("callback {callback}, capture {}, settle {}, act {}, reveal {} CU", worst[0], worst[1], worst[2], worst[3]);

    // History, once.
    for s in 0..3u8 {
        let (p, i) = (g.at(s), g.record_ix(&g.at(s)));
        g.send(ER, &[&p.session], &[i.clone()]).unwrap();
        let once = g.raw(&ledger_key(&p.key()));
        let l: PlayerLedger = g.get(&ledger_key(&p.key()));
        let net = r.payouts[usize::from(s)] as i64 - 2 * USDC as i64;
        assert_eq!((l.history[0].table, l.history[0].hand_number, l.history[0].net), (g.table, 1, net));
        assert_eq!(l.history_next, 1);
        g.send(ER, &[&p.session], &[i]).unwrap();
        assert!(g.raw(&ledger_key(&p.key())) == once, "recording twice is a no-op");
    }
    // Nobody writes into somebody else's history, or one they did not play.
    let (a, b, outsider) = (g.at(0), g.at(1), g.player(0));
    let mut i = g.record_ix(&a);
    i.accounts[1].pubkey = ad(&ledger_key(&b.key()));
    g.refuse(ER, &[&a.session], i, "Unauthorized");
    let i = g.record_ix(&outsider);
    g.refuse(ER, &[&outsider.session], i, "NotEligible");

    // Everybody leaves, and one of them takes the money out.
    for s in 0..3 {
        let p = g.leave(s).unwrap();
        let n = usize::from(s);
        assert_eq!(g.available(&p), 98 * USDC + r.payouts[n]);
    }
    let all = g.available(&a);
    g.withdraw_all(&a, all);
}

#[test]
fn a_fold_win_reveals_nothing() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 2);
    let (cards, salt) = g.open(1);
    let first = g.hand().actor;
    g.act(first, Raise).unwrap();
    g.act(1 - first, Fold).unwrap();
    let h = g.hand();
    assert_eq!((h.state, h.deadline), (STATE_FOLD_WIN, g.now()));
    let i = g.reveal_ix(1, cards, salt, [0, 0]);
    let p = g.at(1);
    g.refuse(ER, &[&p.session], i, "WrongState");
    g.advance(); // at once
    let r = settled(&g, END_FOLD_WIN);
    assert_eq!((r.rake, r.revealed, r.cards, r.winners), (0, 0, [[0; 2]; 4], bit(first)));
    assert_eq!((r.pot, r.payouts[usize::from(first)]), (2 * USDC, 2 * USDC));
    let h = g.hand();
    assert_eq!((h.revealed, h.cards), (0, [[0; 2]; 4]));
    assert_eq!((g.stack(first), g.stack(1 - first)), (31 * USDC, 29 * USDC));
    let (other, cards) = (g.at(0), cards_key(&g.table, 1));
    for who in [Some(&other.wallet), None] {
        assert!(!g.can_read(who, &cards));
    }
}

#[test]
fn a_missed_price_voids_the_hand() {
    for street in 0..4u8 {
        let mut g = seated(&[0, 1, 2]);
        g.deal(&[0, 1, 2], street);
        // Street 0 misses P0, 1 misses P1, and so on.
        if street == 0 {
            g.play_to(STATE_CAPTURE, 0);
        } else {
            g.play_to(STATE_CAPTURE, street - 1);
            if street == 1 {
                g.capture(15_000_000_000);
                assert_eq!((g.hand().state, g.hand().street, g.hand().prices[0]), (STATE_CAPTURE, 0, 15_000_000_000));
            }
        }
        let target = g.hand().target;
        // The last good second passes with an old price in the feed. Even a good price
        // is too late after that.
        g.feed(15_000_000_000, target - 1);
        g.time(target + 1);
        g.advance();
        assert_eq!(g.hand().state, STATE_CAPTURE);
        g.feed(15_000_000_000, target + 1);
        g.time(target + 2);
        g.advance();
        let r = settled(&g, END_VOID);
        assert_eq!((r.rake, r.refunds, r.payouts, r.revealed), (0, r.contributions, [0; 4], 0));
        assert!((0..3).all(|s| g.stack(s) == 30 * USDC));
        assert_eq!(g.get::<HouseLedger>(&house_key()).accrued, 0);
    }
}

#[test]
fn a_hand_with_no_player_actions_finishes_on_its_own() {
    let mut g = seated(&[0, 1, 2, 3]);
    for n in 1..=2 {
        g.deal(&[0, 1, 2, 3], n);
        let blinds = g.hand();
        for _ in 0..3 {
            assert_eq!(g.hand().state, STATE_BETTING);
            g.advance();
            assert_eq!(g.hand().state, STATE_BETTING, "not yet");
            g.pass(6);
            g.advance();
        }
        assert_eq!(g.hand().last_actions.iter().filter(|a| **a == ACTION_FOLD | ACTION_TIMEOUT).count(), 3);
        g.advance();
        let r = settled(&g, END_FOLD_WIN);
        assert_eq!(r.winners, bit(blinds.big_blind_seat), "everyone folded to the big blind");
    }
    // Timed out twice in a row: sat out. A big blind never had to act, so it stays at
    // what it had.
    let t = g.tab();
    let out: Vec<u8> = (0..4).filter(|&s| t.seats[usize::from(s)].sat_out).collect();
    assert_eq!(out.len(), 2, "two seats had to act in both hands");
    for &s in &out {
        assert_eq!((t.seats[usize::from(s)].sat_out_since, t.seats[usize::from(s)].timeouts), (g.now(), 0));
    }
    g.pass(5);
    g.advance();
    let h = g.hand();
    assert_eq!((h.state, h.eligible & (bit(out[0]) | bit(out[1]))), (STATE_SEEDING, 0));
    g.pass(300);
    g.evict(out[0]).unwrap();
}

/// Everyone calls, then nobody shows: the clock ends it, as a void.
#[test]
fn nobody_revealing_voids_the_hand() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 3);
    g.play_to(STATE_REVEAL, 3);
    g.pass(4);
    g.advance();
    assert_eq!(g.hand().state, STATE_REVEAL);
    g.pass(1);
    g.advance();
    let r = settled(&g, END_VOID);
    assert_eq!((r.rake, r.refunds), (0, [USDC, USDC, 0, 0]));
}

#[test]
fn only_the_real_feed_and_the_exact_second_count() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 4);
    g.play_to(STATE_CAPTURE, 0);
    let target = g.hand().target;
    assert_eq!(target, g.now() + 1);
    g.time(target);

    // Another account in the feed's place.
    let mut i = g.advance_ix();
    swap(&mut i, &market_holdem::constants::SOL_USD_FEED, &pk(&Keypair::new()));
    assert!(g.on_per(i).unwrap_err().contains("ConstraintAddress"));

    let good = {
        g.feed(15_000_000_000, target);
        g.svm.ephemeral().get_account(&ad(&market_holdem::constants::SOL_USD_FEED)).unwrap().data
    };
    let nothing = |g: &mut Game, why: &str| {
        g.advance();
        assert_eq!((g.hand().state, g.hand().prices), (STATE_CAPTURE, [0; 4]), "{why}");
    };
    for (at, byte, why) in [(40, 0, "not verified"), (41, 9, "another feed"), (80, 0xff, "negative price")] {
        let mut d = good.clone();
        d[at] = byte;
        g.feed_data(d);
        nothing(&mut g, why);
    }
    for (from, to, why) in [(73, 81, "zero price"), (125, 133, "never posted")] {
        let mut d = good.clone();
        d[from..to].fill(0);
        g.feed_data(d);
        nothing(&mut g, why);
    }
    for len in [0, 8, 40, 72, 100, 132] {
        g.feed_data(good[..len].to_vec());
        nothing(&mut g, "too short");
    }
    g.feed(15_000_000_000, target - 1);
    nothing(&mut g, "stale");
    g.feed(15_000_000_000, target + 2);
    nothing(&mut g, "past the window");
    // The right address under another owner is no price, and no error either.
    g.feed_owned(good, &Keypair::new().pubkey().to_bytes().into());
    nothing(&mut g, "wrong owner");

    // The stored exponent does not matter. Then the same second again is a no-op.
    g.feed(15_012_345_678, target + 1);
    g.advance();
    let h = g.hand();
    assert_eq!((h.prices[0], h.publish_times[0]), (15_012_345_678, target + 1));
    assert_eq!((h.target, h.deadline), (target + 6, target + 8), "P1 is due 5 s after P0's own time");
    g.feed(16_000_000_000, target + 1);
    g.advance();
    assert_eq!(g.hand().prices, [15_012_345_678, 0, 0, 0]);
    g.capture(15_100_000_000);
    let h = g.hand();
    assert_eq!((h.state, h.street, h.prices[1]), (STATE_BETTING, 1, 15_100_000_000));
    g.feed(16_000_000_000, target + 6);
    g.advance();
    assert_eq!(g.hand().prices[1], 15_100_000_000, "written once");
    // P2 waits 6 s after betting ends.
    g.passive();
    g.pass(2);
    g.passive();
    assert_eq!((g.hand().state, g.hand().target), (STATE_CAPTURE, g.now() + 6));
}

// ---------- The fixture hands ----------

#[derive(Deserialize)]
struct File {
    hands: Vec<FixtureHand>,
}
#[derive(Deserialize)]
struct FixtureHand {
    id: String,
    seats: Vec<u8>,
    button: u8,
    small_blind_seat: u8,
    big_blind_seat: u8,
    cards: HashMap<u8, [i8; 2]>,
    #[serde(default)]
    mucked: Vec<u8>,
    prices: HashMap<String, Option<i64>>,
    streets: HashMap<String, Vec<Move>>,
    expected: Expected,
}
#[derive(Deserialize)]
struct Move {
    seat: u8,
    action: String,
    add: u64,
    #[serde(default)]
    lock: bool,
}
#[derive(Deserialize)]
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
    #[serde(default)]
    payouts: HashMap<u8, u64>,
    #[serde(default)]
    refunds: HashMap<u8, u64>,
    net: HashMap<u8, i64>,
    stacks_after: HashMap<u8, u64>,
    #[serde(default)]
    locks: HashMap<u8, u8>,
}

fn by_seat<T: Copy + Default>(m: &HashMap<u8, T>) -> [T; 4] {
    std::array::from_fn(|s| m.get(&(s as u8)).copied().unwrap_or_default())
}

#[test]
fn every_fixture_hand_plays_out_exactly() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/demo-hands.json");
    let file: File = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert_eq!(file.hands.len(), 12);
    for f in &file.hands {
        play_fixture(f);
    }
}

fn play_fixture(f: &FixtureHand) {
    let id = &f.id;
    let mut g = seated(&f.seats);
    // The button moves to the next dealt-in seat, so start it one seat before.
    let (mut t, key) = (g.tab(), g.table);
    t.button = (f.button + 3) % 4;
    g.poke(&key, &t);
    g.deal(&f.seats, 9);
    let mut h = g.hand();
    assert_eq!((h.button, h.small_blind_seat, h.big_blind_seat), (f.button, f.small_blind_seat, f.big_blind_seat), "{id}");

    // The only thing the test sets: which cards the published commitments stand for.
    let salt = |s: u8| [s + 1; 30];
    for &s in &f.seats {
        h.open[usize::from(s)] = open_commitment(&g.table.to_bytes(), h.hand_number, s, f.cards[&s], &salt(s));
    }
    let hk = hand_key(&g.table);
    g.poke(&hk, &h);
    // Cash Out: every action sends a commitment made with the fixture's salt; the latest
    // choice per street is what the reveal opens.
    let mut choices = [[0u8; 2]; 4];

    for (n, street) in ["preflop", "flop", "turn", "river"].into_iter().enumerate() {
        let Some(moves) = f.streets.get(street) else { break };
        assert_eq!((g.hand().state, usize::from(g.hand().street)), (STATE_BETTING, n), "{id} {street}");
        for m in moves {
            let action: PlayerAction = match m.action.as_str() {
                "fold" => Fold,
                "check" => Check,
                "call" => Call,
                "bet" => Bet,
                "raise" => Raise,
                other => panic!("{other}"),
            };
            assert_eq!(g.hand().actor, m.seat, "{id} {street}");
            let before = g.stack(m.seat);
            let returned = f.expected.uncalled_returned.get(&m.seat).copied().unwrap_or(0);
            let h = g.hand();
            let choice = u8::from(m.lock);
            let commit = match h.street {
                1 | 2 => {
                    let k = usize::from(h.street - 1);
                    choices[usize::from(m.seat)][k] = choice;
                    let seq = h.lock_seqs[k][usize::from(m.seat)] + 1;
                    lock_commitment(&g.table.to_bytes(), h.hand_number, m.seat, h.street, seq, choice, &salt(m.seat))
                }
                _ => [0; 32],
            };
            let (p, i) = (g.at(m.seat), g.act_ix(m.seat, action, commit));
            g.send(ER, &[&p.session], &[i]).unwrap_or_else(|e| panic!("{id} {street}: {e}"));
            let moved = before - g.stack(m.seat);
            assert!(moved == m.add || moved + returned == m.add, "{id} {street}");
        }
        let captures: &[&str] = match n {
            0 => &["P0", "P1"],
            1 => &["P2"],
            2 => &["P3"],
            _ => &[],
        };
        for name in captures {
            if g.hand().state != STATE_CAPTURE {
                break;
            }
            match f.prices[*name] {
                Some(price) => {
                    g.capture(price);
                }
                None => {
                    let missed = g.hand().target + 2;
                    g.time(missed);
                    g.advance();
                }
            }
        }
    }
    if g.hand().state == STATE_REVEAL {
        let active = g.hand().dealt_in & !g.hand().folded;
        for &s in f.seats.iter().filter(|&&s| active & bit(s) != 0 && !f.mucked.contains(&s)) {
            let (p, i) = (g.at(s), g.reveal_ix(s, f.cards[&s], salt(s), choices[usize::from(s)]));
            let cu = g.send(ER, &[&p.session], &[i]).unwrap();
            println!("{id}: reveal seat {s} {cu} CU");
        }
        if !f.mucked.is_empty() {
            g.advance();
            assert_eq!(g.hand().state, STATE_REVEAL, "{id}: waits for the muckers");
            g.pass(5);
        }
    }
    if g.hand().state != STATE_SETTLED {
        g.advance();
    }

    let e = &f.expected;
    let end = match e.end.as_str() {
        "showdown" => END_SHOWDOWN,
        "fold_win" => END_FOLD_WIN,
        _ => END_VOID,
    };
    let r = settled(&g, end);
    let mask = |seats: &[u8]| seats.iter().fold(0, |m, s| m | bit(*s));
    assert_eq!(r.contributions, by_seat(&e.contributions), "{id}");
    assert_eq!((r.pot, r.rake), (e.pot, e.rake), "{id}");
    assert_eq!(r.scores, by_seat(&e.scores), "{id}");
    assert_eq!((r.revealed, r.winners), (mask(&e.revealed_seats), mask(&e.winners)), "{id}");
    assert_eq!((r.payouts, r.refunds), (by_seat(&e.payouts), by_seat(&e.refunds)), "{id}");
    assert_eq!(r.locks, by_seat(&e.locks), "{id}: only revealed seats show a lock");
    assert_eq!(g.get::<HouseLedger>(&house_key()).accrued, e.rake, "{id}");
    for &s in &f.seats {
        let shown = if e.revealed_seats.contains(&s) { f.cards[&s] } else { [0; 2] };
        assert_eq!(r.cards[usize::from(s)], shown, "{id}: only revealed cards are public");
        assert_eq!(g.stack(s), e.stacks_after[&s], "{id}");
        let (p, i) = (g.at(s), g.record_ix(&g.at(s)));
        g.send(ER, &[&p.session], &[i]).unwrap();
        assert_eq!(g.get::<PlayerLedger>(&ledger_key(&p.key())).history[0].net, e.net[&s], "{id}");
    }
}

// ---------- Moves, reveals and timing ----------

#[test]
fn moves_need_the_right_player_the_right_turn_and_time() {
    let mut g = seated(&[0, 1, 2]);
    g.deal(&[0, 1, 2], 5);
    let actor = g.hand().actor;
    let next = (actor + 1) % 3;
    assert!(g.act(next, Call).unwrap_err().contains("Unauthorized"), "not their turn");
    assert!(g.act(actor, Check).unwrap_err().contains("Error Code: Rules"));
    assert!(g.act(actor, Bet).unwrap_err().contains("Error Code: Rules"));
    // No token.
    let p = g.at(actor);
    let mut accs = g.play_accounts(actor);
    accs.session_token = None;
    g.refuse(ER, &[&p.session], ix(instruction::Act { action: Call, lock_commit: [0; 32] }, accs), "BadSession");

    // The session key can be replaced mid-hand, and the new one plays on.
    let fresh = Keypair::new();
    g.create_session(&p.wallet, &fresh, None);
    let i = g.viewer_ix(&p.key(), pk(&fresh), Some((g.table, actor)));
    g.send(ER, &[&p.wallet], &[i]).unwrap();
    assert!(g.act(actor, Call).unwrap_err().contains("Unauthorized"), "the old key is cut off");
    g.seats[usize::from(actor)] = Some(Player { wallet: p.wallet, session: fresh, secret: p.secret });
    let deadline = g.hand().deadline;
    g.time(deadline - 1);
    g.act(actor, Call).unwrap();
    assert_eq!(g.hand().last_actions[usize::from(actor)], ACTION_CALL);

    // At the deadline the clock owns the turn, even if nobody has called advance yet.
    let (seat, deadline) = (g.hand().actor, g.hand().deadline);
    assert_eq!(deadline, g.now() + 6);
    g.time(deadline);
    assert!(g.act(seat, Call).unwrap_err().contains("TooLate"));
    g.advance();
    assert_eq!(g.hand().last_actions[usize::from(seat)], ACTION_FOLD | ACTION_TIMEOUT);
    assert_eq!(g.tab().seats[usize::from(seat)].timeouts, 1);
}

#[test]
fn reveals_are_checked_against_the_published_commitment() {
    let mut g = seated(&[0, 1, 2]);
    g.deal(&[0, 1, 2], 6);
    let opened: Vec<_> = (0..3).map(|s| g.open(s)).collect();
    let try_reveal = |g: &mut Game, signer: u8, seat: u8, cards, salt| {
        let p = g.at(signer);
        let mut i = g.reveal_ix(seat, cards, salt, [0, 0]);
        i.accounts[0].pubkey = ad(&p.skey());
        i.accounts[3].pubkey = ad(&token_key(&p.skey(), &p.key()));
        g.send(ER, &[&p.session], &[i])
    };
    let folded = g.hand().actor;
    g.act(folded, Fold).unwrap();
    let (a, b) = ((folded + 1) % 3, (folded + 2) % 3);
    let (cards, salt) = opened[usize::from(a)];
    assert!(try_reveal(&mut g, a, a, cards, salt).unwrap_err().contains("WrongState"), "too early");
    g.play_to(STATE_REVEAL, 3);
    assert_eq!(g.hand().deadline, g.now() + 5);

    let mut other = cards;
    other[0] = if cards[0] == 5 { 4 } else { cards[0] + 1 };
    if other[0] == 0 {
        other[0] = 1;
    }
    assert!(try_reveal(&mut g, a, a, other, salt).unwrap_err().contains("WrongCards"));
    assert!(try_reveal(&mut g, a, a, [cards[1], cards[0]], salt).is_err() || cards[0] == cards[1]);
    let mut bad = salt;
    bad[29] ^= 1;
    assert!(try_reveal(&mut g, a, a, cards, bad).unwrap_err().contains("WrongCards"));
    let (c2, s2) = opened[usize::from(b)];
    assert!(try_reveal(&mut g, a, a, c2, s2).unwrap_err().contains("WrongCards"), "another seat's cards");
    assert!(try_reveal(&mut g, a, b, c2, s2).unwrap_err().contains("Unauthorized"), "for another seat");
    let (c3, s3) = opened[usize::from(folded)];
    assert!(try_reveal(&mut g, folded, folded, c3, s3).unwrap_err().contains("NotEligible"), "folded");
    assert_eq!(g.hand().revealed, 0);

    g.reveal(a).unwrap();
    assert!(g.reveal(a).unwrap_err().contains("AlreadyUsed"), "twice");
    let late = g.hand().deadline;
    g.time(late);
    assert!(g.reveal(b).unwrap_err().contains("TooLate"));
    g.advance();
    let r = settled(&g, END_SHOWDOWN);
    assert_eq!((r.revealed, r.winners), (bit(a), bit(a)), "a mucked hand cannot win");
    assert_eq!((r.cards[usize::from(b)], r.cards[usize::from(folded)]), ([0; 2], [0; 2]));
}

/// Otherwise a player could call, look at the result, and undo the call if they lost.
#[test]
fn a_final_call_and_advance_together_show_nothing() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 7);
    g.play_to(STATE_BETTING, 3);
    let first = g.hand().actor;
    g.act(first, Bet).unwrap();
    let last = g.hand().actor;
    let p = g.at(last);
    let ixs = [g.act_ix(last, Call, [0; 32]), g.advance_ix(), g.advance_ix()];
    g.send(ER, &[&p.session], &ixs).unwrap();
    let h = g.hand();
    assert_eq!((h.state, h.revealed, h.cards), (STATE_REVEAL, 0, [[0; 2]; 4]));
    assert_eq!(h.last_result.hand_number, 0);
    // The same for every earlier round: the next price lies in the future.
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 8);
    for street in 0..3 {
        g.play_to(STATE_BETTING, street);
        g.passive();
        let (p, seat) = (g.at(g.hand().actor), g.hand().actor);
        let now = g.now();
        g.feed(15_500_000_000, now);
        let before = g.hand().prices;
        let h = g.hand();
        let action = if h.current_bet > h.committed_round[usize::from(seat)] { Call } else { Check };
        let ixs = [g.act_ix(seat, action, g.lock_commit(seat, 0)), g.advance_ix()];
        g.send(ER, &[&p.session], &ixs).unwrap();
        assert_eq!((g.hand().state, g.hand().prices), (STATE_CAPTURE, before));
    }
}

#[test]
fn chips_of_seats_outside_the_hand_survive_settlement() {
    let mut g = seated(&[0, 1, 2]);
    let e = entropy(1);
    g.svm.set_vrf_randomness(Some([1; 32]));
    g.seed_hand(&[0, 1], &e);
    g.pass(3);
    g.advance();
    g.tick();
    assert_eq!(g.hand().dealt_in, 0b0011);
    g.play_to(STATE_BETTING, 2);
    let gone = g.leave(2).unwrap();
    let (q, r) = (g.player(44 * USDC), g.player(31 * USDC));
    g.sit(2, q).unwrap();
    g.sit(3, r).unwrap();
    g.play_to(STATE_REVEAL, 3);
    g.reveal(0).unwrap();
    g.reveal(1).unwrap();
    g.advance();
    settled(&g, END_SHOWDOWN);
    assert_eq!((g.stack(2), g.stack(3), g.available(&gone)), (30 * USDC, 30 * USDC, 100 * USDC));
    assert_eq!(g.stack(0) + g.stack(1), 60 * USDC - 100_000);
}

#[test]
fn results_last_until_the_next_deal_and_pause_waits_for_the_end() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 1);
    g.pause(true);
    g.play_to(STATE_REVEAL, 3);
    g.reveal(0).unwrap();
    g.reveal(1).unwrap();
    g.advance();
    settled(&g, END_SHOWDOWN);
    assert_eq!(g.hand().deadline, g.now() + 5);
    g.pass(5);
    g.advance();
    assert_eq!(g.hand().state, STATE_WAITING, "paused: the hand ended, no new one starts");
    g.advance();
    assert_eq!(g.hand().state, STATE_WAITING);
    let withdrawn = g.at(0);
    g.leave(0).unwrap();
    let all = g.available(&withdrawn);
    g.withdraw_all(&withdrawn, all);
    g.pause(false);
    let p = g.player(50 * USDC);
    g.sit(0, p).unwrap();

    g.seed_hand(&[0, 1], &entropy(2));
    assert_eq!((g.hand().hand_number, g.hand().last_result.hand_number), (2, 1), "still there while seeding");
    g.svm.set_vrf_randomness(Some([2; 32]));
    g.advance();
    assert_eq!(g.hand().last_result.hand_number, 1);
    g.tick();
    assert_eq!((g.hand().state, g.hand().last_result.hand_number), (STATE_BETTING, 0));
}

/// The wrappers run the same code, and only their own step.
#[test]
fn wrappers_run_only_their_own_step() {
    let mut g = seated(&[0, 1]);
    let call = |g: &mut Game, which: &str| {
        let a = g.advance_accounts();
        let i = match which {
            "request_deal" => ix(instruction::RequestDeal {}, a),
            "timeout" => ix(instruction::Timeout {}, a),
            "capture_price" => ix(instruction::CapturePrice {}, a),
            "void_hand" => ix(instruction::VoidHand {}, a),
            _ => ix(instruction::Settle {}, a),
        };
        g.on_per(i).unwrap();
    };
    const ALL: [&str; 5] = ["request_deal", "timeout", "capture_price", "void_hand", "settle"];
    let only = |g: &mut Game, right: &str| {
        let before = g.raw(&hand_key(&g.table));
        for which in ALL.into_iter().filter(|w| *w != right) {
            call(g, which);
            assert!(g.raw(&hand_key(&g.table)) == before, "{which} ran instead of {right}");
        }
        if !right.is_empty() {
            call(g, right);
            assert!(g.raw(&hand_key(&g.table)) != before, "{right} did nothing");
        }
    };
    only(&mut g, "");
    g.svm.set_vrf_randomness(Some([1; 32]));
    g.seed_hand(&[0, 1], &entropy(0));
    only(&mut g, "request_deal");
    g.tick();
    g.passive();
    g.passive();
    let target = g.hand().target;
    g.time(target);
    g.feed(15_000_000_000, target);
    only(&mut g, "capture_price");
    g.capture(15_000_000_000);
    g.pass(6);
    only(&mut g, "timeout");
    g.passive();
    g.pass(8);
    only(&mut g, "void_hand");
    settled(&g, END_VOID);

    g.deal(&[0, 1], 3);
    g.play_to(STATE_REVEAL, 3);
    g.reveal(0).unwrap();
    g.reveal(1).unwrap();
    only(&mut g, "settle");
    settled(&g, END_SHOWDOWN);
}

// ---------- Random play ----------

/// Players, clock, feed, VRF and cranks in any order. `advance` never errors, the G18
/// equation holds after every transaction, and the table always gets out again.
#[test]
fn random_play_never_jams_the_table() {
    let mut ends = [0u32; 4];
    let mut advances = 0;
    for seed in 1..=40u64 {
        let mut rng = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let mut g = seated(&[0, 1, 2, 3]);
        let mut last = 0;
        let mut price = 15_000_000_000i64;
        for step in 0..700u64 {
            let h = g.hand();
            if h.last_result.hand_number > last {
                last = h.last_result.hand_number;
                ends[usize::from(h.last_result.end)] += 1;
            }
            let seat = rng.below(4) as u8;
            let there = g.seats[usize::from(seat)].is_some();
            match rng.below(20) {
                0..=5 => {
                    g.advance();
                    advances += 1;
                }
                6 | 7 => g.pass(1),
                8 => {
                    let by = [1, 2, 2, 3, 3, 6, 6, 40][rng.below(8) as usize];
                    g.pass(by);
                }
                9 | 10 => {
                    price += rng.below(40_000_000) as i64 - 20_000_000;
                    let t = g.now() - rng.below(8).saturating_sub(5) as i64;
                    g.feed(price, t);
                }
                11 if rng.below(8) == 0 => g.feed_data(vec![0; rng.below(134) as usize]),
                11 | 12 => {
                    g.svm.set_vrf_randomness(Some(hashv(&[&step.to_le_bytes(), &seed.to_le_bytes()]).to_bytes()));
                    for r in g.tick() {
                        r.expect("a callback must not fail");
                    }
                }
                // Moves that may be refused; they must then change nothing.
                13 | 14 => {
                    for s in 0..4u8 {
                        if h.state == STATE_SEEDING && h.eligible & bit(s) != 0 && rng.below(6) > 0 {
                            let _ = g.submit(s, hashv(&[&[s], &step.to_le_bytes()]).to_bytes());
                        }
                    }
                }
                15..=17 if h.state == STATE_BETTING => {
                    let action = [Fold, Check, Call, Call, Call, Bet, Raise][rng.below(7) as usize];
                    if g.act(h.actor, action).is_err() && g.now() < h.deadline {
                        g.passive(); // an illegal pick
                    }
                }
                15..=17 if h.state == STATE_REVEAL => {
                    let live = h.dealt_in & !h.folded & !h.revealed;
                    for s in (0..4u8).filter(|s| live & bit(*s) != 0) {
                        if rng.below(3) > 0 {
                            g.reveal(s).map_or_else(|e| assert!(e.contains("TooLate")), |_| ());
                        }
                    }
                }
                // A feed that works, most of the time.
                15..=17 if h.state == STATE_CAPTURE && rng.below(8) > 0 => {
                    price += rng.below(40_000_000) as i64 - 20_000_000;
                    let now = g.now().max(h.target);
                    g.time(now);
                    g.feed(price, h.target + rng.below(2) as i64);
                }
                18 if there => {
                    let _ = match rng.below(5) {
                        0 => g.leave(seat).map(|_| 0),
                        1 | 2 => g.sit_in(seat),
                        3 => g.top_up(seat),
                        _ => {
                            let gone = g.evict(seat);
                            if gone.is_ok() {
                                g.seats[usize::from(seat)] = None;
                            }
                            gone
                        }
                    };
                }
                // The host tries to stop or replace the crank; it only works between hands.
                19 if there => {
                    let (host, live) = (g.host.as_ref().unwrap().insecure_clone(), g.tab().crank);
                    let allowed = h.state == STATE_WAITING || h.state == STATE_SETTLED;
                    let i = g.cancel_ix(&host, live);
                    assert_eq!(g.send(ER, &[&host], &[i]).is_ok(), allowed);
                    if allowed {
                        g.pass(6);
                        g.advance();
                        assert_eq!(g.hand().state, STATE_WAITING, "no hand starts without a crank");
                        g.svm.warp_to_slot(step + 1_000_000); // a fresh seed
                        g.ensure_crank();
                    }
                }
                19 if !there => {
                    let p = g.player(40 * USDC);
                    g.sit(seat, p).unwrap();
                }
                _ => {}
            }
        }
        // Left alone, with nothing but a clock and cranks, every seat becomes free.
        for _ in 0..40 {
            g.pass(6);
            g.advance();
        }
        for s in 0..4 {
            if g.seats[s].is_some() {
                g.leave(s as u8).unwrap();
            }
        }
    }
    println!("{advances} random advances; showdowns {}, fold wins {}, voids {}", ends[1], ends[2], ends[3]);
    assert!(ends[1] >= 10 && ends[2] >= 10 && ends[3] >= 10, "{ends:?}");
}

// ---------- The crank ----------

/// The real Hydra program, with this test as the cranker.
#[test]
fn hydra_schedules_triggers_and_cancels_the_table() {
    let mut g = seated_without_crank(&[0, 1, 2, 3]);
    let host = g.host.as_ref().unwrap().insecure_clone();
    let (cranker, stranger) = (Keypair::new(), Keypair::new());
    let (one, two, three) = ([1u8; 32], [2u8; 32], [3u8; 32]);
    let schedule = |g: &Game, who: &Keypair, seed: &[u8; 32]| ix(instruction::Schedule { seed: *seed }, g.schedule_accounts(pk(who), seed));
    let ensure = |g: &Game, who: &Keypair, seed: &[u8; 32]| ix(instruction::EnsureCrank { seed: *seed }, g.schedule_accounts(pk(who), seed));
    let lamports = |g: &Game| g.svm.ephemeral().get_account(&ad(&g.table)).unwrap().lamports;
    let word = |g: &Game, c: &Pubkey, at: usize| {
        let d = g.svm.ephemeral().get_account(&ad(c)).unwrap().data;
        u64::from_le_bytes(d[at..at + 8].try_into().unwrap())
    };
    let gone = |g: &Game, c: &Pubkey| g.svm.ephemeral().get_account(&ad(c)).is_none_or(|x| x.data.is_empty());
    let trigger = |g: &Game, c: &Pubkey| {
        let budget: Pubkey = anchor_lang::pubkey!("ComputeBudget111111111111111111111111111111");
        let sysvar: Pubkey = anchor_lang::pubkey!("Sysvar1nstructions1111111111111111111111111");
        vec![
            Instruction { program_id: ad(&budget), accounts: vec![], data: [&[2u8][..], &250_000u32.to_le_bytes()].concat() },
            Instruction {
                program_id: ad(&HYDRA),
                accounts: vec![AccountMeta::new(ad(c), false), AccountMeta::new(cranker.pubkey(), true), AccountMeta::new_readonly(ad(&sysvar), false)],
                data: vec![1],
            },
            g.advance_ix(),
        ]
    };
    let start = lamports(&g);
    let (c1, c2, c3) = (g.crank_key(&one), g.crank_key(&two), g.crank_key(&three));

    let i = schedule(&g, &stranger, &one);
    g.refuse(ER, &[&stranger], i, "Unauthorized");
    // Anyone may bring back a missing crank, but not touch a live one.
    let i = ensure(&g, &stranger, &one);
    let cu = g.send(ER, &[&stranger], &[i]).unwrap();
    let rent = start - lamports(&g);
    assert_eq!((g.tab().crank, word(&g, &c1, 80), word(&g, &c1, 72)), (c1, u64::MAX, 26));
    let i = ensure(&g, &stranger, &two);
    g.send(ER, &[&stranger], &[i]).expect("a live crank is left alone, without an error");
    assert!(g.tab().crank == c1 && gone(&g, &c2));
    let mut i = ensure(&g, &stranger, &two);
    swap(&mut i, &c1, &c3); // hide the live crank
    g.refuse(ER, &[&stranger], i, "WrongAccount");

    // The cranker's transaction, exactly as Hydra sends it.
    let slot = g.svm.ephemeral().get_sysvar::<Clock>().slot;
    let ixs = trigger(&g, &c1);
    assert!(g.send(ER, &[&cranker], &ixs).is_err(), "not due yet");
    g.svm.warp_to_slot(slot + 26);
    let size = {
        let msg = Message::new(&ixs, Some(&cranker.pubkey()));
        Transaction::new(&[&cranker], msg, g.svm.latest_blockhash_for(ER)).message_data().len() + 65
    };
    assert!(size <= 1232, "the trigger is {size} bytes");
    let used = g.send(ER, &[&cranker], &ixs).unwrap();
    assert_eq!((g.hand().state, word(&g, &c1, 96)), (STATE_SEEDING, 1));
    // Nothing due in the game is still a success, so the crank keeps moving.
    g.svm.warp_to_slot(slot + 52);
    g.send(ER, &[&cranker], &ixs).unwrap();
    assert_eq!(word(&g, &c1, 96), 2);
    println!("schedule {cu} CU, rent {rent} lamports, trigger {used} CU, {size} bytes");

    // The host replaces it once the hand is stuck or over; the old rent comes back first.
    let i = schedule(&g, &host, &two);
    g.refuse(ER, &[&host], i, "WrongState");
    let stuck = g.hand().deadline + 30;
    g.time(stuck);
    let i = schedule(&g, &host, &two);
    g.send(ER, &[&host], &[i]).unwrap();
    assert!(gone(&g, &c1) && g.tab().crank == c2 && lamports(&g) == start - rent);
    assert!(g.send(ER, &[&cranker], &ixs).is_err(), "a cancelled crank cannot run");

    // A finished crank is replaced by anyone. Cancelling refunds its rent, as just shown;
    // it cannot be shown again here, because MagicSVM's `set_account` makes it forget that
    // the crank is an ephemeral account, and it then refunds nothing.
    let mut a = g.svm.ephemeral().get_account(&ad(&c2)).unwrap();
    a.data[80..88].fill(0);
    g.svm.ephemeral_mut().set_account(ad(&c2), a).unwrap();
    let i = ensure(&g, &stranger, &three);
    g.send(ER, &[&stranger], &[i]).unwrap();
    assert!(gone(&g, &c2) && g.tab().crank == c3);
    let start = lamports(&g) + rent;

    // Cancel: host or admin only, between hands. A crank that vanished by itself counts as missing.
    let cancel = |g: &Game, who: &Keypair, crank: Pubkey| {
        g.cancel_ix(who, crank)
    };
    let i = cancel(&g, &stranger, c3);
    g.refuse(ER, &[&stranger], i, "Unauthorized");
    let i = cancel(&g, &host, c3);
    g.refuse(ER, &[&host], i, "WrongState");
    g.advance();
    assert_eq!(g.hand().state, STATE_WAITING, "nobody submitted");
    let i = cancel(&g, &host, c1);
    g.refuse(ER, &[&host], i, "WrongAccount");
    let i = cancel(&g, &host, c3);
    g.send(ER, &[&host], &[i]).unwrap();
    assert!(gone(&g, &c3) && lamports(&g) == start && g.tab().crank == NO_KEY);

    // Closing the table cancels its crank, and no new one can be made.
    let i = ensure(&g, &stranger, &one);
    g.send(ER, &[&stranger], &[i]).expect("a cancelled seed can be used again");
    for s in 0..4 {
        g.leave(s).unwrap();
    }
    assert!(g.close(&host, None).unwrap_err().contains("WrongAccount"), "the crank must be named");
    g.close(&host, Some(c1)).unwrap();
    assert!(gone(&g, &c1) && lamports(&g) == start && g.tab().closed);
    let i = ensure(&g, &stranger, &two);
    g.refuse(ER, &[&stranger], i, "TableClosed");
}

/// Compute of every step at a full table, against the crank's own limit.
#[test]
fn every_step_fits_the_crank_limit() {
    let mut g = seated(&[0, 1, 2, 3]);
    let mut used: Vec<(&str, u64)> = vec![];
    g.svm.set_vrf_randomness(Some([1; 32]));
    used.push(("start hand", g.advance()));
    used.push(("nothing due", g.advance()));
    for s in 0..4 {
        g.submit(s, entropy(1)[usize::from(s)]).unwrap();
    }
    used.push(("request deal", g.advance()));
    g.pass(5);
    used.push(("deal timed out", g.advance()));
    g.pass(15);
    used.push(("give up seeding", g.advance()));
    g.deal(&[0, 1, 2, 3], 1);
    g.pass(6);
    used.push(("action timed out", g.advance()));
    g.play_to(STATE_CAPTURE, 0);
    used.push(("capture P0", g.capture(15_000_000_000)));
    used.push(("capture P1", g.capture(15_000_000_001)));
    g.play_to(STATE_CAPTURE, 1);
    g.pass(8);
    used.push(("void", g.advance()));
    g.deal(&(0..4).filter(|&s| g.tab().seats[usize::from(s)].stack >= 24 * USDC).collect::<Vec<_>>(), 2);
    let first = g.hand().actor;
    g.act(first, Raise).unwrap();
    g.play_to(STATE_REVEAL, 3);
    for s in 0..4 {
        g.reveal(s).unwrap();
    }
    used.push(("settle, showdown", g.advance()));
    g.pause(true);
    g.pass(5);
    used.push(("settled to waiting", g.advance()));
    for (step, cu) in &used {
        println!("{step:20} {cu:>7} CU");
        assert!(*cu <= market_holdem::constants::CRANK_CU_LIMIT.into(), "{step} uses {cu} CU");
    }
}

// ---------- Cash Out (doc 02, doc 03) ----------

/// Heads-up to the turn with seat `locker` locking there; everybody else holds.
fn lock_on_turn(seed: u8) -> (Game, u8, u8) {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], seed);
    g.play_to(STATE_BETTING, 2);
    let locker = g.hand().actor;
    let holder = 1 - locker;
    g.act_choice(locker, Check, 1).unwrap();
    g.act(holder, Check).unwrap();
    (g, locker, holder)
}

fn reveal_with(g: &mut Game, seat: u8, choices: [u8; 2]) -> Result<u64, String> {
    let (cards, salt) = g.open(seat);
    let (p, i) = (g.at(seat), g.reveal_ix(seat, cards, salt, choices));
    g.send(ER, &[&p.session], &[i])
}

#[test]
fn a_lock_opens_only_with_the_choice_that_was_committed() {
    let (mut g, locker, holder) = lock_on_turn(31);
    g.play_to(STATE_REVEAL, 3);
    // Wrong choices are treated exactly like wrong cards.
    for wrong in [[0, 0], [1, 0], [1, 1], [0, 2], [2, 1]] {
        assert!(reveal_with(&mut g, locker, wrong).unwrap_err().contains("WrongCards"), "{wrong:?}");
    }
    assert!(reveal_with(&mut g, holder, [0, 1]).unwrap_err().contains("WrongCards"), "a holder cannot claim a lock");
    assert_eq!(g.hand().revealed, 0);
    let cu = reveal_with(&mut g, locker, [0, 1]).unwrap();
    reveal_with(&mut g, holder, [0, 0]).unwrap();
    assert_eq!(g.hand().locks[usize::from(locker)], 2);
    g.advance();
    let r = settled(&g, END_SHOWDOWN);
    let mut want = [0; 4];
    want[usize::from(locker)] = 2;
    assert_eq!(r.locks, want);
    // The locker's score runs to P2, the holder's to P3.
    let net = |c: [i8; 2]| i128::from(c[0] + c[1]);
    let p = r.prices;
    assert_eq!(r.scores[usize::from(locker)], net(r.cards[usize::from(locker)]) * i128::from(p[2] - p[0]));
    assert_eq!(r.scores[usize::from(holder)], net(r.cards[usize::from(holder)]) * i128::from(p[3] - p[0]));
    println!("reveal with a turn lock: {cu} CU");
}

/// A commitment made with an old action count does not open: a client must hash the stored
/// count + 1, and a replayed earlier commitment is refused the same way.
#[test]
fn a_stale_action_count_does_not_open() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 32);
    g.play_to(STATE_BETTING, 1);
    let seat = g.hand().actor;
    g.act_choice(seat, Bet, 1).unwrap();
    let first = g.hand().lock_commits[0][usize::from(seat)];
    g.act(1 - seat, Raise).unwrap();
    // Seat sends its second flop action with the first action's count (stale).
    let h = g.hand();
    let (_, salt) = g.open(seat);
    let stale = lock_commitment(&g.table.to_bytes(), h.hand_number, seat, 1, h.lock_seqs[0][usize::from(seat)], 1, &salt);
    assert_eq!(stale, first, "same count, same choice: the very commitment already sent");
    let (p, i) = (g.at(seat), g.act_ix(seat, Call, stale));
    g.send(ER, &[&p.session], &[i]).unwrap(); // the program cannot tell; the reveal can
    assert_eq!(g.hand().lock_seqs[0][usize::from(seat)], 2);
    g.sent[usize::from(seat)][0] = 1;
    g.play_to(STATE_REVEAL, 3);
    for choices in [[1, 0], [0, 0]] {
        assert!(reveal_with(&mut g, seat, choices).unwrap_err().contains("WrongCards"), "{choices:?}");
    }
    g.reveal(1 - seat).unwrap();
    let late = g.hand().deadline;
    g.time(late);
    g.advance();
    let r = settled(&g, END_SHOWDOWN);
    assert_eq!((r.revealed, r.locks), (bit(1 - seat), [0; 4]), "the seat is mucked and shows nothing");
}

#[test]
fn the_clock_holds_and_replaces_a_lock_on_the_same_street() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 33);
    g.play_to(STATE_BETTING, 1);
    let seat = g.hand().actor;
    g.act_choice(seat, Bet, 1).unwrap(); // locks on the flop
    assert_ne!(g.hand().lock_commits[0][usize::from(seat)], [0; 32]);
    g.act(1 - seat, Raise).unwrap();
    // Seat's second flop action is the clock's: it owes the raise, so the clock folds it.
    let deadline = g.hand().deadline;
    g.time(deadline);
    g.advance();
    let h = g.hand();
    assert_eq!(h.last_actions[usize::from(seat)], ACTION_FOLD | ACTION_TIMEOUT);
    assert_eq!(h.lock_commits[0][usize::from(seat)], [0; 32], "the clock stores zeros");
    assert_eq!(h.lock_seqs[0][usize::from(seat)], 2);
    assert_eq!(h.state, STATE_FOLD_WIN);
    g.advance();
    let r = settled(&g, END_FOLD_WIN);
    assert_eq!((r.revealed, r.locks), (0, [0; 4]));

    // A clock check on the turn, then showdown: the zero commitment opens only as hold.
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 34);
    g.play_to(STATE_BETTING, 2);
    let seat = g.hand().actor;
    let deadline = g.hand().deadline;
    g.time(deadline);
    g.advance();
    assert_eq!(g.hand().last_actions[usize::from(seat)], ACTION_CHECK | ACTION_TIMEOUT);
    assert_eq!(g.hand().lock_commits[1][usize::from(seat)], [0; 32]);
    g.clock_acted(seat, 2);
    g.play_to(STATE_REVEAL, 3);
    assert!(reveal_with(&mut g, seat, [0, 1]).unwrap_err().contains("WrongCards"));
    reveal_with(&mut g, seat, [0, 0]).unwrap();
    assert_eq!(g.hand().locks[usize::from(seat)], 0);
}

/// Every action stores a different commitment of the same size, whatever the choice, so an
/// observer of the public `Hand` or of the transactions cannot tell a lock from a hold.
#[test]
fn every_action_sends_a_fresh_commitment_of_one_size() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 35);
    g.play_to(STATE_BETTING, 1);
    let a = g.hand().actor;
    let b = 1 - a;
    let hold = g.act_ix(a, Bet, g.lock_commit(a, 0));
    let lock = g.act_ix(a, Bet, g.lock_commit(a, 1));
    assert_eq!(hold.data.len(), lock.data.len());
    assert_eq!(hold.accounts, lock.accounts);
    assert_ne!(hold.data, lock.data);
    let mut seen = vec![];
    let cu_hold = g.act(a, Bet).unwrap();
    seen.push(g.hand().lock_commits[0][usize::from(a)]);
    g.act(b, Raise).unwrap();
    let cu_lock = g.act_choice(a, Raise, 0).unwrap(); // hold again: still a new hash
    seen.push(g.hand().lock_commits[0][usize::from(a)]);
    g.act(b, Raise).unwrap();
    g.act_choice(a, Call, 1).unwrap();
    seen.push(g.hand().lock_commits[0][usize::from(a)]);
    seen.sort();
    seen.dedup();
    assert_eq!(seen.len(), 3, "three actions, three different commitments");
    assert_eq!(g.hand().lock_seqs[0][usize::from(a)], 3);
    println!("act with a commitment: {cu_hold} CU (hold), {cu_lock} CU (second hold); data {} bytes", hold.data.len());
    let tx = Transaction::new_unsigned(Message::new(&[hold], Some(&g.at(a).skey())));
    println!("act transaction: {} bytes", bincode_len(&tx));
    // Pre-flop and river commitments are ignored.
    g.play_to(STATE_BETTING, 3);
    let s = g.hand().actor;
    let (p, i) = (g.at(s), g.act_ix(s, Check, [9; 32]));
    g.send(ER, &[&p.session], &[i]).unwrap();
    let h = g.hand();
    assert!(h.lock_commits.iter().flatten().all(|c| *c != [9; 32]));
}

fn bincode_len(tx: &Transaction) -> usize {
    // signatures (1 byte count + 64 each) plus the serialized message
    1 + 64 * usize::from(tx.message.header.num_required_signatures) + tx.message.serialize().len()
}

#[test]
fn the_next_deal_forgets_the_last_hands_commitments() {
    let (mut g, locker, holder) = lock_on_turn(36);
    g.play_to(STATE_REVEAL, 3);
    reveal_with(&mut g, locker, [0, 1]).unwrap();
    reveal_with(&mut g, holder, [0, 0]).unwrap();
    g.advance();
    assert_eq!(settled(&g, END_SHOWDOWN).locks[usize::from(locker)], 2);
    g.deal(&[0, 1], 37);
    let h = g.hand();
    assert_eq!((h.lock_commits, h.lock_seqs, h.locks), ([[[0; 32]; 4]; 2], [[0; 4]; 2], [0; 4]));
    assert_eq!(h.last_result.locks, [0; 4], "the deal callback clears the last result, locks included");
}
