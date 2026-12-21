//! Shuffle, deal and commitment (doc 03), and the 190 card pairs (doc 02).
mod common;

use common::{mask, read_fixture};
use market_holdem::rules::deck::{commitment, deal, shuffled_deck, Deck, STARTING_ORDER};
use market_holdem::rules::hands::net_position;
use market_holdem::rules::{RulesError, SeatMask};
use proptest::prelude::*;
use sha2::{Digest, Sha256};
use std::cell::RefCell;
use std::collections::HashMap;

fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

fn sorted(mut deck: Deck) -> Deck {
    deck.sort_unstable();
    deck
}

#[test]
fn deck_has_two_of_each_card() {
    for card in (-5..=5).filter(|&c| c != 0) {
        assert_eq!(STARTING_ORDER.iter().filter(|&&c| c == card).count(), 2);
    }
}

#[test]
fn all_190_pairs_have_the_documented_odds() {
    let (mut pairs, mut flat, mut same_side, mut long9, mut short9) = (0, 0, 0, 0, 0);
    for (i, &a) in STARTING_ORDER.iter().enumerate() {
        for &b in &STARTING_ORDER[i + 1..] {
            let net = net_position([a, b]).unwrap();
            assert_eq!(i32::from(net), i32::from(a) + i32::from(b));
            assert_eq!(net_position([b, a]), Ok(net));
            pairs += 1;
            flat += u32::from(net == 0);
            same_side += u32::from((a > 0) == (b > 0));
            long9 += u32::from(net >= 9);
            short9 += u32::from(net <= -9);
        }
    }
    assert_eq!((pairs, flat, same_side, long9, short9), (190, 20, 90, 5, 5));
}

#[test]
fn invalid_cards_are_rejected() {
    for bad in [0, 6, -6, i8::MAX, i8::MIN] {
        assert_eq!(net_position([bad, 1]), Err(RulesError::InvalidCard));
        assert_eq!(net_position([1, bad]), Err(RulesError::InvalidCard));
    }
}

#[derive(serde::Deserialize)]
struct Vectors {
    vectors: Vec<Vector>,
}

#[derive(serde::Deserialize)]
struct Vector {
    name: String,
    seed: String,
    deck: Deck,
    commitment: String,
    bytes_rejected: u32,
    deal: Deal,
}

#[derive(serde::Deserialize)]
struct Deal {
    button: u8,
    cards: HashMap<u8, [i8; 2]>,
}

#[test]
fn matches_golden_vectors_from_the_node_script() {
    let file: Vectors = read_fixture(
        "deck-vectors.json",
        "Run: node programs/market_holdem/tests/deck-vectors.mjs > fixtures/deck-vectors.json",
    );
    assert!(file.vectors.len() >= 3);
    assert!(file.vectors.iter().any(|v| v.bytes_rejected > 0));
    for v in file.vectors {
        let mut seed = [0; 32];
        for (i, byte) in seed.iter_mut().enumerate() {
            *byte = u8::from_str_radix(&v.seed[2 * i..2 * i + 2], 16).unwrap();
        }
        let deck = shuffled_deck(&seed, &sha256).unwrap();
        assert_eq!(deck, v.deck, "{}", v.name);
        let hex: String = commitment(&deck, &seed, &sha256)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(hex, v.commitment, "{}", v.name);
        let dealt: Vec<u8> = v.deal.cards.keys().copied().collect();
        let cards = deal(&deck, mask(&dealt), v.deal.button).unwrap();
        for seat in 0..4u8 {
            assert_eq!(cards[seat as usize], v.deal.cards.get(&seat).copied());
        }
    }
}

/// The shuffle with j given directly, to check what a byte stream should produce.
fn shuffle_with(mut draws: impl FnMut(usize) -> usize) -> Deck {
    let mut deck = STARTING_ORDER;
    for i in (1..20).rev() {
        deck.swap(i, draws(i));
    }
    deck
}

#[test]
fn rejected_bytes_are_skipped_across_blocks() {
    // Block 0 is all 255, which is at or above 240 = floor(256 / 20) * 20, so the
    // first draw drops 32 bytes and continues in block 1, which is all zeros.
    let asked = RefCell::new(Vec::new());
    let hash = |parts: &[&[u8]]| {
        let k = u32::from_le_bytes(parts[1].try_into().unwrap());
        asked.borrow_mut().push(k);
        [if k == 0 { 255 } else { 0 }; 32]
    };
    assert_eq!(shuffled_deck(&[7; 32], &hash), Ok(shuffle_with(|_| 0)));
    assert_eq!(*asked.borrow(), [0, 1]);
}

#[test]
fn rejection_limit_is_exact_for_every_draw() {
    // For each n, feed the first rejected byte (if any), then the last accepted one,
    // which must give j = n - 1 (no swap). Any off-by-one shifts the whole stream.
    let mut bytes = Vec::new();
    let mut rejected = 0;
    for n in (2..=20u16).rev() {
        let limit = 256 / n * n;
        if limit < 256 {
            bytes.push(limit as u8);
            rejected += 1;
        }
        bytes.push((limit - 1) as u8);
    }
    assert_eq!(rejected, 15); // all but 2, 4, 8 and 16
    bytes.resize(64, 0);
    let hash = |parts: &[&[u8]]| {
        let k = u32::from_le_bytes(parts[1].try_into().unwrap()) as usize;
        bytes[32 * k..32 * (k + 1)].try_into().unwrap()
    };
    assert_eq!(shuffled_deck(&[0; 32], &hash), Ok(STARTING_ORDER));
}

#[test]
fn a_hash_that_never_yields_a_usable_byte_is_an_error() {
    assert_eq!(
        shuffled_deck(&[0; 32], &|_: &[&[u8]]| [255; 32]),
        Err(RulesError::ShuffleStreamExhausted)
    );
}

#[test]
fn deals_two_rounds_clockwise_from_the_left_of_the_button() {
    let deck: Deck = STARTING_ORDER;
    let cards = deal(&deck, mask(&[0, 1, 2, 3]), 1).unwrap();
    // Order: 2, 3, 0, 1.
    assert_eq!(cards[2], Some([deck[0], deck[4]]));
    assert_eq!(cards[3], Some([deck[1], deck[5]]));
    assert_eq!(cards[0], Some([deck[2], deck[6]]));
    assert_eq!(cards[1], Some([deck[3], deck[7]]));
    let two = deal(&deck, mask(&[1, 3]), 3).unwrap();
    assert_eq!(
        two,
        [
            None,
            Some([deck[0], deck[2]]),
            None,
            Some([deck[1], deck[3]])
        ]
    );
    assert_eq!(
        deal(&deck, SeatMask::EMPTY.with(2), 2),
        Err(RulesError::NotEnoughPlayers)
    );
}

proptest! {
    #[test]
    fn shuffle_is_a_deterministic_permutation(seed: [u8; 32], bit in 0usize..256) {
        let deck = shuffled_deck(&seed, &sha256).unwrap();
        prop_assert_eq!(sorted(deck), sorted(STARTING_ORDER));
        prop_assert_eq!(shuffled_deck(&seed, &sha256).unwrap(), deck);
        // Changing any entropy bit changes the order and the commitment.
        let mut other = seed;
        other[bit / 8] ^= 1 << (bit % 8);
        let other_deck = shuffled_deck(&other, &sha256).unwrap();
        prop_assert_ne!(other_deck, deck);
        prop_assert_ne!(commitment(&other_deck, &other, &sha256), commitment(&deck, &seed, &sha256));
    }
}
