//! Sealed cards against vectors made by an independent Node script (doc 03, G9).
mod common;

use common::read_fixture;
use market_holdem::seal::{is_valid_key, open_commitment, seal};
use serde::Deserialize;

#[derive(Deserialize)]
struct File {
    vectors: Vec<Vector>,
}

#[derive(Deserialize)]
struct Vector {
    seed: String,
    table: String,
    hand_number: String,
    seat: u8,
    cards: [i8; 2],
    key: String,
    ephemeral_key: String,
    sealed: String,
    salt: String,
    open: String,
}

fn bytes<const N: usize>(hex: &str) -> [u8; N] {
    assert_eq!(hex.len(), 2 * N);
    std::array::from_fn(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap())
}

fn vectors() -> Vec<Vector> {
    let hint =
        "Run: node programs/market_holdem/tests/seal-vectors.mjs > fixtures/seal-vectors.json";
    read_fixture::<File>("seal-vectors.json", hint).vectors
}

#[test]
fn matches_golden_vectors_from_the_node_script() {
    let all = vectors();
    assert_eq!(all.len(), 4);
    for v in &all {
        let number = v.hand_number.parse().unwrap();
        let (table, key) = (bytes(&v.table), bytes(&v.key));
        let s = seal(&bytes(&v.seed), &table, number, v.seat, &key, v.cards).unwrap();
        assert_eq!(s.ephemeral_key, bytes(&v.ephemeral_key), "seat {}", v.seat);
        assert_eq!(s.sealed, bytes(&v.sealed), "seat {}", v.seat);
        assert_eq!(s.open, bytes(&v.open), "seat {}", v.seat);
        let open = open_commitment(&table, number, v.seat, v.cards, &bytes(&v.salt));
        assert_eq!(open, s.open);
    }
}

#[test]
fn every_input_changes_the_result() {
    let v = &vectors()[1];
    let (seed, table, key) = (bytes(&v.seed), bytes(&v.table), bytes(&v.key));
    let other = bytes(&vectors()[2].key);
    let base = seal(&seed, &table, 7, 1, &key, [1, 2]).unwrap();
    for changed in [
        seal(&table, &table, 7, 1, &key, [1, 2]),
        seal(&seed, &seed, 7, 1, &key, [1, 2]),
        seal(&seed, &table, 8, 1, &key, [1, 2]),
        seal(&seed, &table, 7, 2, &key, [1, 2]),
        seal(&seed, &table, 7, 1, &other, [1, 2]),
        seal(&seed, &table, 7, 1, &key, [2, 1]),
    ] {
        assert_ne!(changed.unwrap().sealed, base.sealed);
    }
}

#[test]
fn bad_keys_are_rejected() {
    assert!(is_valid_key(&bytes(&vectors()[0].key)));
    assert!(!is_valid_key(&[0; 32]), "the identity");
    assert!(!is_valid_key(&[0xff; 32]), "not canonical");
    let mut negative = [0; 32];
    negative[0] = 1;
    assert!(!is_valid_key(&negative), "negative encoding");
    assert_eq!(seal(&[1; 32], &[2; 32], 1, 0, &[0xff; 32], [1, 1]), None);
}
