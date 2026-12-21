//! The on-chain season (docs 07 and 08). `World::check_season` already compares the season
//! with the public results after every transaction of every test, here and in the other files
//! (fixture hands with splits and voids, random play); these tests cover what that cannot.
mod common;

use common::{game::*, *};
use anchor_lang::prelude::Pubkey;
use market_holdem::{
    constants::{SEASON_LEN, SEASON_MIN_HANDS},
    instruction,
    instructions::PlayerAction::*,
    season::SeasonPlayer,
    state::*,
};
use {solana_keypair::Keypair, solana_message::Message, solana_transaction::Transaction};

/// A table with a crank: people in `people`, labelled bots in `bots`.
fn mixed(people: &[u8], bots: &[u8]) -> Game {
    let mut g = table(true);
    for &s in people {
        let p = g.player(100 * USDC);
        g.sit(s, p).unwrap();
    }
    for &s in bots {
        let p = g.player(100 * USDC);
        g.sit_bot(s, p);
    }
    g.ensure_crank();
    g
}

fn showdown(g: &mut Game) -> u64 {
    g.play_to(STATE_REVEAL, 3);
    for s in 0..4u8 {
        if g.hand().dealt_in & bit(s) != 0 {
            g.reveal(s).unwrap();
        }
    }
    let used = g.advance();
    assert_eq!((g.hand().state, g.hand().last_result.end), (STATE_SETTLED, END_SHOWDOWN));
    used
}

/// Everybody else folds to `winner`.
fn fold_to(g: &mut Game, winner: u8) {
    while g.hand().state == STATE_BETTING {
        let a = g.hand().actor;
        if a == winner { g.passive() } else { g.act(a, Fold).map(|_| ()).unwrap() }
    }
    g.advance();
    assert_eq!((g.hand().state, g.hand().last_result.end), (STATE_SETTLED, END_FOLD_WIN));
}

fn stranger(n: usize) -> SeasonPlayer {
    let mut wallet = [9; 32];
    wallet[..8].copy_from_slice(&(n as u64).to_le_bytes());
    SeasonPlayer { wallet: Pubkey::new_from_array(wallet), net: 1, hands: 1, seen: n as u32 }
}

#[test]
fn it_counts_people_once_and_never_bots_or_void_hands() {
    let mut g = mixed(&[0, 1], &[2, 3]);
    let seats = [0, 1, 2, 3];
    g.deal(&seats, 1);
    showdown(&mut g);
    let r = g.hand().last_result;
    let (me, other) = (g.at(0).key(), g.at(1).key());
    let net = |r: &LastResult, n: usize| (r.payouts[n] + r.refunds[n]) as i64 - r.contributions[n] as i64;
    let p = g.ranked(&me).unwrap();
    assert_eq!((p.hands, p.net), (1, net(&r, 0)));
    assert!(g.ranked(&other).is_some());
    for bot in [2, 3] {
        assert!(g.ranked(&g.at(bot).key()).is_none(), "a bot is never in the season");
    }

    // Asking again for the same settlement changes nothing.
    let before = g.raw(&season_key());
    for i in [ix(instruction::Settle {}, g.advance_accounts()), ix(instruction::VoidHand {}, g.advance_accounts()), g.advance_ix()] {
        g.on_per(i).unwrap();
    }
    assert!(g.raw(&season_key()) == before, "a hand counts once");

    // Won by a person without a showdown.
    g.deal(&seats, 2);
    fold_to(&mut g, 0);
    let first = net(&r, 0);
    let r = g.hand().last_result;
    let p = g.ranked(&me).unwrap();
    assert_eq!((p.hands, p.net), (2, first + net(&r, 0)));
    assert!(net(&r, 0) > 0);

    // A missed price: everybody is refunded and nobody has played a hand.
    g.deal(&seats, 3);
    g.play_to(STATE_CAPTURE, 0);
    g.pass(60);
    let before = g.raw(&season_key());
    g.advance();
    assert_eq!(g.hand().last_result.end, END_VOID);
    assert!(g.raw(&season_key()) == before, "a void hand does not count");
}

#[test]
fn a_full_list_and_extreme_numbers_never_stop_a_hand() {
    let seats = [0, 1, 2, 3];
    let mut g = seated(&seats);
    // Full of people who have not qualified, the four players not among them.
    g.poke_season(|s| (s.clock, s.players) = (SEASON_LEN as u32, std::array::from_fn(stranger)));
    g.deal(&seats, 1);
    let replaced = showdown(&mut g);
    let s = g.season();
    assert_eq!(s.turned_away, 0);
    for n in 0..4 {
        assert!(g.ranked(&g.at(n as u8).key()).is_some());
        assert!(s.players.iter().all(|p| p.wallet != stranger(n).wallet), "the four away the longest made room");
    }

    // Full of qualified people: the hand still ends, and nobody loses a place.
    g.poke_season(|s| {
        s.players = std::array::from_fn(|n| SeasonPlayer { hands: SEASON_MIN_HANDS, ..stranger(n) });
    });
    g.deal(&seats, 2);
    let refused = showdown(&mut g);
    let s = g.season();
    assert_eq!(s.turned_away, 4);
    assert!((0..SEASON_LEN).all(|n| s.players[n].wallet == stranger(n).wallet && s.players[n].hands == SEASON_MIN_HANDS));

    // The players hold the last places, with every number at its limit.
    let keys = seats.map(|n| g.at(n).key());
    g.poke_season(|s| {
        (s.clock, s.turned_away) = (u32::MAX, u32::MAX);
        for (n, wallet) in keys.into_iter().enumerate() {
            let net = if n % 2 == 0 { i64::MAX } else { i64::MIN };
            s.players[SEASON_LEN - 1 - n] = SeasonPlayer { wallet, net, hands: u32::MAX, seen: u32::MAX };
        }
    });
    g.deal(&seats, 3);
    let updated = showdown(&mut g);
    for wallet in keys {
        assert_eq!(g.ranked(&wallet).unwrap().hands, u32::MAX);
    }
    println!("settle with a full list: {replaced} CU replacing, {refused} CU turned away, {updated} CU updating the last places");
    for cu in [replaced, refused, updated] {
        assert!(cu <= market_holdem::constants::CRANK_CU_LIMIT.into());
    }
}

/// Doc 07, "Season": new wallets cannot push out somebody who has qualified.
#[test]
fn a_burner_flood_cannot_push_out_a_qualified_player() {
    let mut g = seated(&[0, 1]);
    let good = SeasonPlayer { hands: SEASON_MIN_HANDS, seen: 0, ..stranger(77_777) };
    g.poke_season(|s| {
        (s.clock, s.players) = (SEASON_LEN as u32, std::array::from_fn(stranger));
        s.players[5] = good; // away longer than anybody
    });
    for n in 0..4 {
        g.deal(&[0, 1], n);
        fold_to(&mut g, 0);
        for s in [0, 1] {
            g.leave(s).unwrap();
            let p = g.player(100 * USDC);
            g.sit(s, p).unwrap();
        }
    }
    let s = g.season();
    assert_eq!(s.players[5], good);
    assert_eq!(s.players.iter().filter(|p| p.seen > SEASON_LEN as u32 && p.hands == 1).count(), 8, "the burners");
    assert_eq!((0..SEASON_LEN).filter(|n| *n != 5 && s.players[*n].wallet == stranger(*n).wallet).count(), SEASON_LEN - 1 - 8);
}

#[test]
fn two_tables_settle_next_to_each_other() {
    let mut g = seated(&[0, 1]);
    let first = (g.id, g.table, g.at(0).key());
    g.deal(&[0, 1], 1);
    g.play_to(STATE_REVEAL, 3);
    for s in [0, 1] {
        g.reveal(s).unwrap();
    }
    let settle_first = g.advance_ix();

    // A second table in the same world, brought to the same point.
    let Game { w, .. } = g;
    let mut g = bare_table_in(w, 8, false);
    for s in 0..4 {
        let i = g.permissions_ix(s);
        g.on_per(i).unwrap();
    }
    for s in [0, 1] {
        let p = g.player(100 * USDC);
        g.sit(s, p).unwrap();
    }
    g.ensure_crank();
    g.deal(&[0, 1], 2);
    g.play_to(STATE_REVEAL, 3);
    for s in [0, 1] {
        g.reveal(s).unwrap();
    }
    assert!(first.0 != g.id && first.1 != g.table);
    // Both in one transaction: the second must see what the first wrote.
    let (anyone, settle_second) = (Keypair::new(), g.advance_ix());
    let cu = g.send(ER, &[&anyone], &[settle_first, settle_second]);
    println!("two settlements in one transaction: {cu:?}");
    cu.unwrap();
    assert_eq!(g.season().players.iter().filter(|p| p.hands == 1).count(), 4);
    assert_eq!(g.ranked(&first.2).unwrap().hands, 1);
}

#[test]
fn there_is_one_public_season_and_only_settling_writes_it() {
    let mut g = seated(&[0, 1]);
    let sponsor = g.sponsor.insecure_clone();
    let again = ix(
        instruction::InitSeason {},
        market_holdem::accounts::InitSeason { payer: pk(&sponsor), season: season_key(), system_program: anchor_lang::system_program::ID },
    );
    assert!(g.on_base(again).is_err(), "it cannot be created, or emptied, a second time");
    assert!(g.can_read(None, &season_key()), "public, without a login");
    // Another account of ours, or of anybody's, does not pass for it.
    let mut i = g.advance_ix();
    swap(&mut i, &season_key(), &house_key());
    g.refuse(ER, &[&Keypair::new()], i, "AccountDiscriminatorMismatch");
}

/// The replacement crank transaction as the relayer sends it, against the packet limit.
#[test]
fn a_crank_replacement_fits_one_transaction() {
    let g = seated(&[0, 1]);
    let host = g.host.as_ref().unwrap().insecure_clone();
    let seed = [3; 32];
    for (name, i) in [
        ("schedule", ix(instruction::Schedule { seed }, g.schedule_accounts(pk(&host), &seed))),
        ("ensure_crank", ix(instruction::EnsureCrank { seed }, g.schedule_accounts(pk(&host), &seed))),
    ] {
        let tx = Transaction::new(&[&host], Message::new(&[i], Some(&pk_ad(&host))), g.svm.latest_blockhash_for(ER));
        let size = tx.message_data().len() + 65;
        println!("{name} {size} bytes");
        assert!(size <= 1232);
    }
}
fn pk_ad(k: &Keypair) -> solana_address::Address {
    ad(&pk(k))
}
