//! Sealed cards (doc 03, "Sealed cards, exactly", G9).
//!
//! The callback encrypts each hand to the Ristretto key its player registered, so no
//! account ever holds a plaintext card, salt, seed or deck.

// The crate warns that its interface may change in later versions; ours is pinned.
#![allow(deprecated)]

use crate::rules::hands::Card;
use solana_curve25519::{
    ristretto::{multiply_ristretto, validate_ristretto, PodRistrettoPoint},
    scalar::PodScalar,
};
use solana_sha256_hasher::hashv;

const TAG_R: &[u8; 16] = b"bluffex/v1/ephem";
const TAG_SALT: &[u8; 16] = b"bluffex/v1/salt_";
const TAG_PAD: &[u8; 16] = b"bluffex/v1/pad__";
const TAG_OPEN: &[u8; 16] = b"bluffex/v1/open_";
const TAG_LOCK: &[u8; 16] = b"bluffex/v1/lock_";

/// Cash Out choices inside a lock commitment.
pub const CHOICE_HOLD: u8 = 0;
pub const CHOICE_LOCK: u8 = 1;

/// The Ristretto basepoint G, compressed.
const G: PodRistrettoPoint = PodRistrettoPoint([
    0xe2, 0xf2, 0xae, 0x0a, 0x6a, 0xbc, 0x4e, 0x71, 0xa8, 0x84, 0xa9, 0x61, 0xc5, 0x00, 0x51, 0x5f,
    0x58, 0xe3, 0x0b, 0x6a, 0xa5, 0x82, 0xdd, 0x8d, 0xb6, 0xa6, 0x59, 0x45, 0xe0, 0x8d, 0x2d, 0x76,
]);

pub type Salt = [u8; 30];

/// What a seat's hand turns into. Everything here may become known to anyone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SealedHand {
    /// `R_i`
    pub ephemeral_key: [u8; 32],
    pub sealed: [u8; 32],
    /// `open_i`
    pub open: [u8; 32],
}

/// A valid Ristretto point other than the identity, which encodes as 32 zero bytes.
/// Checked when a player sits, so that the callback cannot fail on it.
pub fn is_valid_key(key: &[u8; 32]) -> bool {
    *key != [0; 32] && validate_ristretto(&PodRistrettoPoint(*key))
}

fn card_bytes(cards: [Card; 2]) -> [u8; 2] {
    cards.map(|c| c.to_le_bytes()[0])
}

/// Commitment to a seat's cards. Public; the 30-byte salt is what hides the cards.
pub fn open_commitment(
    table: &[u8; 32],
    hand_number: u64,
    seat: u8,
    cards: [Card; 2],
    salt: &Salt,
) -> [u8; 32] {
    let number = hand_number.to_le_bytes();
    hashv(&[TAG_OPEN, table, &number, &[seat], &card_bytes(cards), salt]).to_bytes()
}

/// Cash Out commitment sent with every flop and turn action (doc 03, "Cash Out").
/// `street` is 1 for the flop and 2 for the turn; `seq` is the seat's action counter on that
/// street, so two actions never share a hash even with the same choice. The 30-byte salt is
/// what hides the one-bit choice; it is never published unless the player reveals.
pub fn lock_commitment(
    table: &[u8; 32],
    hand_number: u64,
    seat: u8,
    street: u8,
    seq: u8,
    choice: u8,
    salt: &Salt,
) -> [u8; 32] {
    let number = hand_number.to_le_bytes();
    hashv(&[
        TAG_LOCK,
        table,
        &number,
        &[seat],
        &[street],
        &[seq],
        &[choice],
        salt,
    ])
    .to_bytes()
}

/// `None` only if the key is not a valid point.
pub fn seal(
    seed: &[u8; 32],
    table: &[u8; 32],
    hand_number: u64,
    seat: u8,
    key: &[u8; 32],
    cards: [Card; 2],
) -> Option<SealedHand> {
    let mut r = hashv(&[TAG_R, seed, &[seat]]).to_bytes();
    r[31] &= 0x0f; // below 2^252, so below the group order and canonical
    let r = PodScalar(r);
    let ephemeral_key = multiply_ristretto(&r, &G)?.0;
    let shared = multiply_ristretto(&r, &PodRistrettoPoint(*key))?.0;

    let mut salt: Salt = [0; 30];
    salt.copy_from_slice(&hashv(&[TAG_SALT, seed, &[seat]]).to_bytes()[..30]);

    let number = hand_number.to_le_bytes();
    let mut sealed = hashv(&[
        TAG_PAD,
        &shared,
        &ephemeral_key,
        key,
        table,
        &number,
        &[seat],
    ])
    .to_bytes();
    for (byte, plain) in sealed
        .iter_mut()
        .zip(card_bytes(cards).into_iter().chain(salt))
    {
        *byte ^= plain;
    }
    Some(SealedHand {
        ephemeral_key,
        sealed,
        open: open_commitment(table, hand_number, seat, cards, &salt),
    })
}
