//! Deck order, shuffle, deal and commitment, exactly as written in doc 03.
//!
//! The hash is a parameter so the program can pass the SHA-256 syscall. It takes
//! the pieces to hash in order, like Solana's `hashv`, and must be SHA-256.

use super::hands::{Card, SeatCards};
use super::{set, Result, RulesError, SeatMask, MAX_SEATS};

pub const DECK_LEN: usize = 20;
pub type Deck = [Card; DECK_LEN];

/// Two copies of each card. For v in 1..=5: +v, +v, -v, -v.
pub const STARTING_ORDER: Deck = [
    1, 1, -1, -1, 2, 2, -2, -2, 3, 3, -3, -3, 4, 4, -4, -4, 5, 5, -5, -5,
];

/// A shuffle needs about 20 bytes. Sixteen blocks are 512, so running out is not
/// possible in practice; the limit keeps the loop bounded whatever the hash does.
const MAX_BLOCKS: u32 = 16;

/// Bytes of SHA-256(seed || k) for k = 0, 1, 2, ...
struct Stream<'a, H> {
    hash: &'a H,
    seed: &'a [u8; 32],
    next_block: u32,
    block: core::array::IntoIter<u8, 32>,
}

impl<'a, H: Fn(&[&[u8]]) -> [u8; 32]> Stream<'a, H> {
    fn new(seed: &'a [u8; 32], hash: &'a H) -> Self {
        let mut block = [0u8; 32].into_iter();
        block.by_ref().for_each(drop); // start empty, so block 0 is hashed on first use
        Self {
            hash,
            seed,
            next_block: 0,
            block,
        }
    }

    fn byte(&mut self) -> Result<u8> {
        if let Some(b) = self.block.next() {
            return Ok(b);
        }
        if self.next_block >= MAX_BLOCKS {
            return Err(RulesError::ShuffleStreamExhausted);
        }
        self.block = (self.hash)(&[self.seed, &self.next_block.to_le_bytes()]).into_iter();
        self.next_block = self.next_block.checked_add(1).ok_or(RulesError::Overflow)?;
        self.block.next().ok_or(RulesError::ShuffleStreamExhausted)
    }

    /// Uniform in 0..n. Bytes at or above the largest multiple of n are dropped,
    /// which removes modulo bias.
    fn below(&mut self, n: u16) -> Result<usize> {
        let limit = 256u16
            .checked_div(n)
            .and_then(|q| q.checked_mul(n))
            .ok_or(RulesError::Overflow)?;
        loop {
            let b = u16::from(self.byte()?);
            if b < limit {
                return b
                    .checked_rem(n)
                    .map(usize::from)
                    .ok_or(RulesError::Overflow);
            }
        }
    }
}

pub fn shuffled_deck<H: Fn(&[&[u8]]) -> [u8; 32]>(seed: &[u8; 32], hash: &H) -> Result<Deck> {
    let mut deck = STARTING_ORDER;
    let mut stream = Stream::new(seed, hash);
    for n in (2..=20u16).rev() {
        let j = stream.below(n)?;
        // Swap the last of the first n cards with card j (j < n, so both exist).
        let (last, rest) = deck
            .get_mut(..usize::from(n))
            .and_then(<[Card]>::split_last_mut)
            .ok_or(RulesError::Overflow)?;
        if let Some(other) = rest.get_mut(j) {
            core::mem::swap(last, other);
        }
    }
    Ok(deck)
}

/// One card each clockwise from the left of the button, then a second round.
pub fn deal(deck: &Deck, dealt_in: SeatMask, button: u8) -> Result<SeatCards> {
    if dealt_in.len() < 2 {
        return Err(RulesError::NotEnoughPlayers);
    }
    let players = dealt_in.clockwise_from(button).count();
    let (first, second) = deck
        .split_at_checked(players)
        .ok_or(RulesError::NotEnoughPlayers)?;
    let mut cards: SeatCards = [None; MAX_SEATS];
    for ((seat, &a), &b) in dealt_in.clockwise_from(button).zip(first).zip(second) {
        set(&mut cards, seat, Some([a, b]))?;
    }
    Ok(cards)
}

/// SHA-256(20 deck bytes || seed), published when the hand is dealt.
pub fn commitment<H: Fn(&[&[u8]]) -> [u8; 32]>(deck: &Deck, seed: &[u8; 32], hash: &H) -> [u8; 32] {
    let bytes = deck.map(|card| u8::from_le_bytes(card.to_le_bytes()));
    hash(&[&bytes, seed])
}
