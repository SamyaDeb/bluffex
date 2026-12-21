//! Phase 4: tables, seats and the sealed deal.
mod common;

use common::{game::*, *};
use {
    anchor_lang::prelude::Pubkey,
    ephemeral_rollups_sdk::vrf::consts::DEFAULT_EPHEMERAL_TEST_QUEUE,
    market_holdem::{
        accounts, instruction,
        rules::{betting, deck, next_button, SeatMask},
        state::*,
    },
    solana_keypair::Keypair,
    solana_sha256_hasher::hashv,
    solana_signer::Signer,
};

fn mask(seats: &[u8]) -> SeatMask {
    seats.iter().fold(SeatMask::EMPTY, |m, &s| m.with(s))
}

/// Recomputes a deal from doc 03 and the rules, and compares everything on chain.
fn check_deal(g: &Game, vrf: &[u8; 32], entropy: &[[u8; 32]; 4], seats: &[u8], previous_button: u8) {
    let sha = |p: &[&[u8]]| hashv(p).to_bytes();
    let (h, t) = (g.hand(), g.tab());
    assert_eq!(h.state, STATE_BETTING);
    let mut bytes = vrf.to_vec();
    for &s in seats {
        bytes.extend(entropy[usize::from(s)]);
    }
    bytes.extend(g.table.as_ref());
    bytes.extend(h.hand_number.to_le_bytes());
    let seed = sha(&[&bytes]);
    let order = deck::shuffled_deck(&seed, &sha).unwrap();
    let dealt = mask(seats);
    let button = next_button(dealt, previous_button).unwrap();
    let hands = deck::deal(&order, dealt, button).unwrap();
    assert!(h.commitment == deck::commitment(&order, &seed, &sha));
    assert_eq!((h.button, t.button, h.dealt_in), (button, button, dealt.bits()));

    // Buttons and blinds, from the rules.
    let start = betting::Hand::start(Default::default(), dealt, button, [60 * USDC; 4], [0; 4]).unwrap();
    assert_eq!((h.small_blind_seat, h.big_blind_seat, Some(h.actor)), (start.small_blind_seat, start.big_blind_seat, start.actor));
    assert_eq!(h.committed_hand, start.committed_hand);
    assert_eq!(h.deadline, g.now() + 6);

    for s in 0..4u8 {
        let n = usize::from(s);
        if !seats.contains(&s) {
            assert!(h.open[n] == [0; 32] && g.cards(s).sealed == [0; 32], "nothing for seat {s}");
            continue;
        }
        // Each player's own client opens exactly the cards the rules dealt.
        let (cards, salt) = g.open(s);
        assert!(Some(cards) == hands[n], "seat {s} opened the wrong cards");
        assert!(salt[..] == sha(&[b"bluffex/v1/salt_", &seed, &[s]])[..30]);
        // Nobody else's key opens them.
        for &other in seats.iter().filter(|&&o| o != s) {
            let (_, wrong) = g.at(other).open(&g.table, &g.cards(s));
            assert!(wrong != salt, "seat {other} opened seat {s}");
        }
        no_plaintext(g, &seed, &order, cards, &salt);
    }
}

/// No byte range of any account equals the seed, the deck, a salt, or cards with a salt.
fn no_plaintext(g: &Game, seed: &[u8; 32], order: &[i8; 20], cards: [i8; 2], salt: &[u8; 30]) {
    let deck: Vec<u8> = order.iter().map(|c| *c as u8).collect();
    let opened = [&[cards[0] as u8, cards[1] as u8][..], salt].concat();
    let mut keys = vec![g.table, hand_key(&g.table), house_key(), config_key()];
    for s in 0..4 {
        keys.extend([cards_key(&g.table, s), entropy_key(&g.table, s)]);
    }
    for p in g.seats.iter().flatten() {
        keys.push(ledger_key(&p.key()));
    }
    for k in keys {
        let data = g.raw(&k).unwrap();
        for secret in [&seed[..], &deck, &opened, &salt[..]] {
            assert!(!data.windows(secret.len()).any(|w| w == secret), "a secret is in plain sight");
            // Nor a recognisable part of one.
            assert!(!data.windows(16).any(|w| w == &secret[..16]));
        }
    }
}

#[test]
fn deals_match_the_rules_and_only_the_owner_opens_them() {
    let mut worst = 0;
    for seats in [&[0u8, 1][..], &[1, 3], &[0, 2, 3], &[0, 1, 2, 3]] {
        let mut g = seated(seats);
        for n in 0..3u8 {
            let previous = g.tab().button;
            let vrf = hashv(&[b"test vrf", &[n]]).to_bytes();
            let cu = g.deal(seats, n);
            check_deal(&g, &vrf, &entropy(n), seats, previous);
            worst = worst.max(cu);
            if n == 0 {
                println!("{} seats: callback {cu} CU", seats.len());
            }
            abandon(&mut g);
        }
    }
    assert!(worst <= 200_000, "the callback uses {worst} CU");
}

/// Ends the hand by hand, as a void would: contributions back, then Waiting. Phase 5
/// tests play hands out properly.
fn abandon(g: &mut Game) {
    let (mut t, mut h) = (g.tab(), g.hand());
    for s in 0..4 {
        t.seats[s].stack += h.committed_hand[s];
    }
    h.reset();
    let (tk, hk) = (g.table, hand_key(&g.table));
    g.poke(&tk, &t);
    g.poke(&hk, &h);
}

#[test]
fn nobody_sits_until_every_permission_exists() {
    let mut g = bare_table(false);
    let p = g.player(100 * USDC);
    for s in 0..4 {
        let i = g.sit_ix(0, &p, p.seal_key());
        g.refuse(ER, &[&p.session], i, "TableNotReady");
        let i = g.permissions_ix(s);
        g.on_per(i.clone()).unwrap();
        g.on_per(i).expect("a second call is a no-op");
    }
    g.sit(0, p).unwrap();
    assert_eq!((g.stack(0), g.available(&g.at(0))), (30 * USDC, 70 * USDC));
    // Seat 4 does not exist, on base or on the PER.
    let i = create_seat_ix(&g, 7, 4);
    assert!(g.on_base(i).is_err());
    let i = g.permissions_ix(4);
    assert!(g.on_per(i).is_err());
}

#[test]
fn sitting_checks_the_key_the_seat_and_the_money() {
    let mut g = table(false);
    let (p, poor) = (g.player(100 * USDC), g.player(29 * USDC));
    let mut negative = [0; 32];
    negative[0] = 1;
    for bad in [[0; 32], [0xff; 32], negative] {
        let i = g.sit_ix(0, &p, bad);
        g.refuse(ER, &[&p.session], i, "BadKey");
    }
    let i = g.sit_ix(1, &poor, poor.seal_key());
    g.refuse(ER, &[&poor.session], i, "InsufficientBalance");

    g.sit(0, p.copy()).unwrap();
    let i = g.sit_ix(1, &p, p.seal_key());
    g.refuse(ER, &[&p.session], i, "AlreadySeated");
    let q = g.player(100 * USDC);
    let i = g.sit_ix(0, &q, q.seal_key());
    g.refuse(ER, &[&q.session], i, "SeatTaken");
    // Someone else's ledger cannot pay for a seat.
    let mut i = g.sit_ix(1, &q, q.seal_key());
    let rich = g.player(100 * USDC);
    i.accounts[3].pubkey = ad(&ledger_key(&rich.key()));
    g.refuse(ER, &[&q.session], i, "Unauthorized");
}

#[test]
fn only_the_registered_unexpired_session_key_acts() {
    let mut g = seated(&[0, 1]);
    let p = g.at(0);
    g.advance();
    let token = token_key(&p.skey(), &p.key());

    // No token; another wallet's token; a key nobody registered; a v1-style stranger.
    let i = g.submit_ix(p.skey(), 0, None, [1; 32]);
    g.refuse(ER, &[&p.session], i, "BadSession");
    let q = g.at(1);
    let i = g.submit_ix(p.skey(), 0, Some(token_key(&q.skey(), &q.key())), [1; 32]);
    g.refuse(ER, &[&p.session], i, "BadSession");
    let i = g.submit_ix(q.skey(), 0, Some(token_key(&q.skey(), &q.key())), [1; 32]);
    g.refuse(ER, &[&q.session], i, "Unauthorized");
    // A valid token for a key the player has not registered is not enough.
    let second = Keypair::new();
    g.create_session(&p.wallet, &second, None);
    let second_token = token_key(&pk(&second), &p.key());
    let i = g.submit_ix(pk(&second), 0, Some(second_token), [1; 32]);
    g.refuse(ER, &[&second], i.clone(), "Unauthorized");

    // Replacing the key in the middle of things cuts the old one off at once, for acting
    // and for reading, and lets the new one in.
    let cards = cards_key(&g.table, 0);
    assert!(g.can_read(Some(&p.session), &cards) && !g.can_read(Some(&second), &cards));
    let mut missing = g.viewer_ix(&p.key(), pk(&second), None);
    g.refuse(ER, &[&p.wallet], missing.clone(), "SeatAccountsRequired");
    missing = g.viewer_ix(&p.key(), pk(&second), Some((g.table, 1)));
    g.refuse(ER, &[&p.wallet], missing, "WrongAccount");
    let change = g.viewer_ix(&p.key(), pk(&second), Some((g.table, 0)));
    g.send(ER, &[&p.wallet], &[change]).unwrap();
    assert!(!g.can_read(Some(&p.session), &cards) && g.can_read(Some(&second), &cards));
    let old = g.submit_ix(p.skey(), 0, Some(token), [1; 32]);
    g.refuse(ER, &[&p.session], old, "Unauthorized");

    // Expired. Session tokens last one hour by default.
    let hour = g.now() + 3600;
    let mut h = g.hand();
    h.deadline = hour + 10; // keep the entropy window open
    let hk = hand_key(&g.table);
    g.poke(&hk, &h);
    g.time(hour);
    g.refuse(ER, &[&second], i.clone(), "BadSession");
    g.time(hour - 1);
    g.send(ER, &[&second], &[i]).unwrap();
    // The wallet itself needs no token.
    let i = g.submit_ix(q.key(), 1, None, [2; 32]);
    g.send(ER, &[&q.wallet], &[i]).unwrap();
}

#[test]
fn bots_need_the_operator_and_a_table_that_allows_them() {
    let bot_ix = |g: &Game, p: &Player, operator: &Keypair| {
        let token = Some(token_key(&p.skey(), &p.key()));
        let accs = accounts::SitBot { sit: g.seat_accounts(0, p.skey(), &p.key(), token), bot_operator: pk(operator), config: config_key() };
        ix(instruction::SitBot { seat: 0, seal_key: p.seal_key() }, accs)
    };
    let mut g = table(false);
    let (bot, operator) = (g.player(100 * USDC), g.bot_operator.insecure_clone());
    let i = bot_ix(&g, &bot, &operator);
    g.refuse(ER, &[&bot.session, &operator], i, "BotsNotAllowed");

    let mut g = table(true);
    let (bot, operator, stranger) = (g.player(100 * USDC), g.bot_operator.insecure_clone(), Keypair::new());
    let i = bot_ix(&g, &bot, &stranger);
    g.refuse(ER, &[&bot.session, &stranger], i, "Unauthorized");
    let mut i = bot_ix(&g, &bot, &operator);
    i.accounts.iter_mut().find(|m| m.pubkey == operator.pubkey()).unwrap().is_signer = false;
    g.refuse(ER, &[&bot.session], i, "AccountNotSigner");
    // The operator alone cannot seat somebody else's wallet.
    let mut i = bot_ix(&g, &bot, &operator);
    i.accounts[0].pubkey = operator.pubkey();
    g.refuse(ER, &[&operator], i, "Unauthorized");
    let i = bot_ix(&g, &bot, &operator);
    g.send(ER, &[&bot.session, &operator], &[i]).unwrap();
    assert!(g.tab().seats[0].is_bot);
    let human = g.player(100 * USDC);
    g.sit(1, human).unwrap();
    assert!(!g.tab().seats[1].is_bot);
}

#[test]
fn missed_entropy_sits_out_that_hand_only() {
    let mut g = seated(&[0, 1, 2, 3]);
    let (e, vrf) = (entropy(0), [9; 32]);
    g.svm.set_vrf_randomness(Some(vrf));
    g.seed_hand(&[0, 1, 3], &e);
    g.advance();
    assert_eq!(g.hand().state, STATE_SEEDING, "waits for seat 2");
    g.time(T0 + 3);
    assert!(g.submit(2, e[2]).unwrap_err().contains("TooLate"));
    g.advance();
    g.tick();
    check_deal(&g, &vrf, &e, &[0, 1, 3], 0);
    assert_eq!((g.stack(2), g.tab().seats[2].sat_out), (30 * USDC, false));
    abandon(&mut g);

    // Fewer than two: back to waiting for 3 s, and nobody is held.
    g.seed_hand(&[0], &e);
    let closed = g.hand().deadline;
    g.time(closed);
    g.advance();
    assert_eq!((g.hand().state, g.hand().deadline), (STATE_WAITING, closed + 3));
    assert_eq!(g.get::<Entropy>(&entropy_key(&g.table, 0)).bytes, [0; 32], "entropy cleared");
    g.advance();
    assert_eq!(g.hand().state, STATE_WAITING);
    g.time(closed + 3);
    g.advance();
    assert_eq!((g.hand().state, g.hand().eligible), (STATE_SEEDING, 0b1011), "seat 2 missed two in a row (G23)");
}

#[test]
fn entropy_is_write_once_private_and_only_for_eligible_seats() {
    let mut g = seated(&[0, 1, 2]);
    let e = entropy(0);
    assert!(g.submit(0, e[0]).unwrap_err().contains("WrongState"), "not seeding yet");
    g.advance();
    let late = g.player(100 * USDC);
    g.sit(3, late).unwrap();
    assert!(g.submit(3, e[3]).unwrap_err().contains("NotEligible"), "sat down after the snapshot");
    g.submit(0, e[0]).unwrap();
    assert!(g.submit(0, e[1]).unwrap_err().contains("AlreadyUsed"));
    let key = entropy_key(&g.table, 0);
    assert!(g.get::<Entropy>(&key).bytes == e[0]);
    let p = g.at(0);
    for who in [Some(&p.wallet), Some(&p.session), None] {
        assert!(!g.can_read(who, &key), "nobody reads entropy, not even its owner");
    }
    // Another seat's entropy account.
    let q = g.at(1);
    let i = g.submit_ix(q.skey(), 2, Some(token_key(&q.skey(), &q.key())), e[1]);
    g.refuse(ER, &[&q.session], i, "Unauthorized");
}

#[test]
fn late_repeated_and_forged_callbacks_change_nothing() {
    let mut g = seated(&[0, 1, 2, 3]);
    let (e, vrf) = (entropy(0), [5; 32]);
    g.seed_hand(&[0, 1, 2, 3], &e);
    g.advance();
    let request = g.hand().request_no;
    let mut keys = vec![g.table, hand_key(&g.table)];
    keys.extend((0..4).map(|s| cards_key(&g.table, s)));
    let snapshot = |g: &Game| keys.iter().map(|k| g.raw(k)).collect::<Vec<_>>();
    let before = snapshot(&g);

    let attacker = Keypair::new();
    let i = g.callback_ix(pk(&attacker), true, [1; 32], request);
    g.refuse(ER, &[&attacker], i, "ConstraintAddress");
    let i = g.callback_ix(vrf_identity(), false, [1; 32], request);
    g.refuse(ER, &[&attacker], i, "AccountNotSigner");
    for number in [request - 1, request + 1, 0, u64::MAX] {
        g.vrf_callback([1; 32], number);
        assert!(snapshot(&g) == before, "request number {number} must be ignored");
    }
    g.vrf_callback(vrf, request);
    check_deal(&g, &vrf, &e, &[0, 1, 2, 3], 0);
    let dealt = snapshot(&g);
    g.vrf_callback([7; 32], request);
    assert!(snapshot(&g) == dealt, "a repeated callback must be ignored");
}

#[test]
fn a_stuck_deal_retries_then_gives_up_then_recovers() {
    let mut g = seated(&[0, 1, 2, 3]);
    let (first, vrf) = (entropy(1), [3; 32]);

    // The first request is never answered, the second is, with the same entropy.
    g.seed_hand(&[0, 1, 2, 3], &first);
    g.advance();
    let r1 = g.hand().request_no;
    g.time(T0 + 4);
    g.advance();
    assert_eq!(g.hand().state, STATE_DEALING);
    g.time(T0 + 5);
    g.advance();
    assert_eq!((g.hand().state, g.hand().failed_deals), (STATE_SEEDING, 1));
    assert!(g.submit(0, [8; 32]).is_err(), "a retry keeps the entropy it has");
    assert!(g.leave(0).unwrap_err().contains("SeatBusy"), "and its players");
    g.advance();
    assert_eq!(g.hand().request_no, r1 + 1);
    g.vrf_callback([1; 32], r1);
    assert_eq!(g.hand().state, STATE_DEALING, "the late answer to request 1 is ignored");
    g.vrf_callback(vrf, r1 + 1);
    check_deal(&g, &vrf, &first, &[0, 1, 2, 3], 0);
    abandon(&mut g);

    // Three failures in a row end in Waiting, with every chip where it was.
    g.seed_hand(&[0, 1, 2, 3], &entropy(2));
    for failure in 1..=3 {
        g.advance();
        assert_eq!(g.hand().state, STATE_DEALING);
        g.pass(5);
        g.advance();
        assert_eq!(g.hand().failed_deals, if failure == 3 { 0 } else { failure });
    }
    assert_eq!((g.hand().state, g.hand().deadline), (STATE_WAITING, g.now() + 3));
    assert!((0..4).all(|s| g.stack(s) == 30 * USDC));
    let left = g.leave(3).expect("nobody is held any more");
    g.sit(3, left).unwrap();

    // All late answers arrive during the next hand and are ignored, then it deals.
    g.pass(3);
    g.svm.set_vrf_randomness(Some(vrf));
    let (button, third) = (g.tab().button, entropy(3));
    g.seed_hand(&[0, 1, 2, 3], &third);
    let late = g.tick();
    assert!(late.len() == 5 && late.iter().all(Result::is_ok) && g.hand().state == STATE_SEEDING);
    g.advance();
    g.tick();
    check_deal(&g, &vrf, &third, &[0, 1, 2, 3], button);
}

/// If the VRF program keeps refusing, `advance` cannot help returning an error. The hand
/// must still end, or its players would be held for good.
#[test]
fn a_refused_vrf_request_cannot_hold_the_table() {
    let mut g = seated(&[0, 1]);
    g.seed_hand(&[0, 1], &entropy(0));
    let closed = g.hand().deadline;
    g.time(closed + 14);
    g.advance();
    assert_eq!(g.hand().state, STATE_DEALING, "still worth trying");
    g.pass(5);
    g.advance();
    assert_eq!(g.hand().state, STATE_SEEDING);
    g.pass(15);
    g.advance();
    assert_eq!(g.hand().state, STATE_WAITING);
    g.leave(0).unwrap();
}

#[test]
fn only_the_configured_queue_is_used() {
    let mut g = seated(&[0, 1]);
    g.seed_hand(&[0, 1], &entropy(0));
    let mut i = g.advance_ix();
    let queue = g.get::<Config>(&config_key()).oracle_queue;
    swap(&mut i, &queue, &DEFAULT_EPHEMERAL_TEST_QUEUE);
    assert!(g.on_per(i).unwrap_err().contains("ConstraintAddress"));
    assert_eq!(g.hand().state, STATE_SEEDING);
    g.advance();
    assert_eq!(g.hand().state, STATE_DEALING);
}

#[test]
fn seats_are_held_only_while_they_are_in_the_hand() {
    let mut g = seated(&[0, 1, 2, 3]);
    g.advance();
    for s in [0, 1] {
        g.submit(s, entropy(0)[usize::from(s)]).unwrap();
        assert!(g.leave(s).unwrap_err().contains("SeatBusy"));
        assert!(g.top_up(s).unwrap_err().contains("SeatBusy"));
    }
    // Seat 2 has not submitted: it can leave, and its place can be taken, and the hand
    // no longer waits for it.
    let gone = g.leave(2).unwrap();
    assert_eq!(g.available(&gone), 100 * USDC);
    let new = g.player(60 * USDC);
    g.sit(2, new).unwrap();
    assert_eq!(g.hand().eligible, 0b1011);
    g.leave(3).unwrap();
    g.svm.set_vrf_randomness(Some([4; 32]));
    g.advance();
    assert_eq!(g.hand().state, STATE_DEALING, "everyone still eligible has submitted");
    assert!(g.leave(0).unwrap_err().contains("SeatBusy"));
    g.tick();
    assert_eq!(g.hand().dealt_in, 0b0011);
    assert!(g.leave(0).unwrap_err().contains("SeatBusy"));
    assert!(g.leave(1).unwrap_err().contains("SeatBusy"));

    // While seats 0 and 1 play, others sit, top up and leave.
    let pots = g.hand().committed_hand;
    let q = g.player(40 * USDC);
    g.sit(3, q).unwrap();
    let mut t = g.tab();
    t.seats[2].stack -= 10 * USDC; // as if lost in an earlier hand
    let (key, ledger) = (g.table, ledger_key(&g.at(2).key()));
    let mut l: PlayerLedger = g.get(&ledger);
    l.available += 10 * USDC;
    g.poke(&key, &t);
    g.poke(&ledger, &l);
    g.top_up(2).unwrap();
    assert_eq!((g.stack(2), g.available(&g.at(2))), (30 * USDC, 30 * USDC));
    g.top_up(2).expect("topping up a full stack is a no-op");
    g.leave(2).unwrap();
    assert_eq!(g.hand().committed_hand, pots);
    g.leave(3).unwrap();
}

#[test]
fn short_stacks_and_sat_out_seats_are_not_dealt_in() {
    let mut g = seated(&[0, 1, 2, 3]);
    let (mut t, key) = (g.tab(), g.table);
    let ledger = ledger_key(&g.at(2).key());
    let mut l: PlayerLedger = g.get(&ledger);
    t.seats[2].stack = 24 * USDC - 1;
    l.available += 6 * USDC + 1;
    (t.seats[3].sat_out, t.seats[3].sat_out_since, t.seats[3].timeouts) = (true, T0, 2);
    g.poke(&key, &t);
    g.poke(&ledger, &l);
    g.advance();
    assert_eq!(g.hand().eligible, 0b0011);
    assert!(g.submit(2, [1; 32]).unwrap_err().contains("NotEligible"));
    for s in [0, 1] {
        g.submit(s, entropy(0)[usize::from(s)]).unwrap();
    }
    g.svm.set_vrf_randomness(Some([6; 32]));
    g.advance();
    g.tick();
    assert_eq!(g.hand().dealt_in, 0b0011);
    abandon(&mut g);

    // Topping up does not bring a sat-out seat back; only sit_in does.
    g.top_up(2).unwrap();
    g.top_up(3).unwrap();
    g.advance();
    assert_eq!(g.hand().eligible, 0b0111);
    g.sit_in(3).unwrap();
    assert_eq!(g.tab().seats[3].timeouts, 0);
    assert_eq!(g.hand().eligible, 0b0111, "from the next hand on");
    let closed = g.hand().deadline;
    g.time(closed);
    g.advance();
    g.pass(3);
    g.advance();
    assert_eq!(g.hand().eligible, 0b1111);

    // Only the seat's own player can bring it back.
    let (q, token) = (g.at(0), token_key(&g.at(0).skey(), &g.at(0).key()));
    let accs = accounts::SitIn { signer: q.skey(), table: g.table, session_token: Some(token) };
    g.refuse(ER, &[&q.session], ix(instruction::SitIn { seat: 3 }, accs), "Unauthorized");
}

#[test]
fn evict_returns_the_exact_stack_after_five_minutes() {
    let mut g = seated(&[0, 1]);
    assert!(g.evict(0).unwrap_err().contains("WrongState"), "not sat out");
    let (mut t, key) = (g.tab(), g.table);
    let ledger = ledger_key(&g.at(0).key());
    let mut l: PlayerLedger = g.get(&ledger);
    (t.seats[0].stack, t.seats[0].sat_out, t.seats[0].sat_out_since) = (12_345_678, true, T0);
    l.available += 30 * USDC - 12_345_678;
    g.poke(&key, &t);
    g.poke(&ledger, &l);
    g.time(T0 + 299);
    assert!(g.evict(0).unwrap_err().contains("TooEarly"));
    g.time(T0 + 300);

    // The stack can only go to the seat's owner.
    let (p, thief) = (g.at(0), g.player(0));
    let i = ix(instruction::Evict { seat: 0 }, g.seat_accounts(0, thief.key(), &thief.key(), None));
    g.refuse(ER, &[&thief.wallet], i, "WrongAccount");
    let before = g.available(&p);
    g.evict(0).unwrap();
    assert_eq!(g.available(&p), before + 12_345_678);
    assert!(g.tab().seats[0].is_empty() && g.get::<PlayerLedger>(&ledger).table == NO_KEY);
    let cards = cards_key(&g.table, 0);
    assert!(!g.can_read(Some(&p.wallet), &cards));
    g.sit(0, p).expect("free to sit again");
}

#[test]
fn a_new_player_never_gets_the_last_players_cards() {
    let mut g = seated(&[0, 1]);
    g.deal(&[0, 1], 0);
    let (key, old, other) = (cards_key(&g.table, 0), g.at(0), g.at(1));
    assert!(g.can_read(Some(&old.wallet), &key) && g.can_read(Some(&old.session), &key));
    for who in [Some(&other.wallet), Some(&other.session), None] {
        assert!(!g.can_read(who, &key));
    }
    abandon(&mut g); // leaves the sealed cards in place, the worst case
    assert!(g.cards(0).sealed != [0; 32]);
    g.leave(0).unwrap();
    assert_eq!((g.cards(0).sealed, g.cards(0).ephemeral_key), ([0; 32], [0; 32]));
    assert!(!g.can_read(Some(&old.wallet), &key) && !g.can_read(Some(&old.session), &key));
    let new = g.player(50 * USDC);
    g.sit(0, new.copy()).unwrap();
    assert!(g.can_read(Some(&new.session), &key) && !g.can_read(Some(&old.session), &key));

    // Private accounts never reach base.
    for s in 0..4 {
        for k in [cards_key(&g.table, s), entropy_key(&g.table, s)] {
            let base = g.svm.get_account_for(BASE, &ad(&k)).unwrap().data;
            assert!(base[41..].iter().all(|b| *b == 0));
        }
    }
}

#[test]
fn pause_and_close_stop_new_play_only() {
    let mut g = seated(&[0, 1]);
    g.pause(true);
    let (sponsor, host) = (g.sponsor.insecure_clone(), g.host.as_ref().unwrap().insecure_clone());
    let i = create_table_ix(&g, &pk(&host), 8, false);
    g.refuse(BASE, &[&sponsor, &host], i, "Paused");
    g.advance();
    assert_eq!(g.hand().state, STATE_WAITING, "no new hand while paused");
    g.pause(false);
    g.advance();
    assert_eq!(g.hand().state, STATE_SEEDING);

    let stranger = Keypair::new();
    let crank = g.crank();
    assert!(g.close(&stranger, crank).unwrap_err().contains("Unauthorized"));
    assert!(g.close(&host, crank).unwrap_err().contains("TableNotEmpty"));
    g.leave(0).unwrap();
    assert!(g.close(&host, crank).unwrap_err().contains("TableNotEmpty"));
    g.leave(1).unwrap();
    g.close(&host, crank).unwrap();
    let p = g.player(50 * USDC);
    let i = g.sit_ix(0, &p, p.seal_key());
    g.refuse(ER, &[&p.session], i, "TableClosed");
    g.pass(60);
    g.advance();
    assert!(g.delegated(&cards_key(&g.table, 0)), "private accounts stay on the PER");

    // The admin can close a table too.
    let mut g = table(false);
    let admin = g.admin.insecure_clone();
    g.close(&admin, None).unwrap();
    assert!(g.tab().closed);
}

/// Somebody else delegating the table first must not stop its seats being created.
#[test]
fn creation_cannot_be_blocked_by_an_early_delegation() {
    let mut w = world();
    let (sponsor, host) = (w.sponsor.insecure_clone(), Keypair::new());
    let i = create_table_ix(&w, &pk(&host), 9, false);
    w.send(BASE, &[&sponsor, &host], &[i.clone()]).unwrap();
    assert!(w.send(BASE, &[&sponsor, &host], &[i]).is_err(), "an id works once");
    let table: Pubkey = table_key(9);
    let d = ix(
        instruction::DelegateTableAccount { id: 9, kind: market_holdem::instructions::TableAccount::Table, seat: 0 },
        w.delegate_accounts(table),
    );
    w.on_base(d).unwrap();
    for s in 0..4 {
        let i = create_seat_ix(&w, 9, s);
        w.on_base(i).unwrap();
    }
}

/// Cash Out adds public commitments to `Hand`; the account is created at its new size, a
/// fresh deal starts with none, and the salt a player opens from the seal is what makes them.
#[test]
fn the_hand_account_holds_the_cash_out_commitments() {
    let mut g = seated(&[0, 1]);
    let raw = g.raw(&hand_key(&g.table)).unwrap();
    assert_eq!(raw.len(), 8 + <Hand as anchor_lang::Space>::INIT_SPACE);
    assert_eq!(raw.len(), 1032, "doc 07 records this size");
    println!("Hand account: {} bytes", raw.len());
    g.deal(&[0, 1], 40);
    let h = g.hand();
    assert_eq!((h.lock_commits, h.lock_seqs, h.locks), ([[[0; 32]; 4]; 2], [[0; 4]; 2], [0; 4]));
    g.play_to(STATE_BETTING, 1);
    let seat = g.hand().actor;
    let sent = g.lock_commit(seat, 1);
    g.act_choice(seat, market_holdem::instructions::PlayerAction::Check, 1).unwrap();
    let h = g.hand();
    let (_, salt) = g.open(seat);
    let want = market_holdem::seal::lock_commitment(&g.table.to_bytes(), h.hand_number, seat, 1, 1, 1, &salt);
    assert_eq!((h.lock_commits[0][usize::from(seat)], h.lock_seqs[0][usize::from(seat)]), (want, 1));
    assert_eq!(sent, want);
}
