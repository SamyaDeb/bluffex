//! The SOL/USD feed on the PER (doc 05). Its exponent is -8 by definition; the one stored
//! in the account is wrong and ignored.
use crate::constants::{ORACLE_PROGRAM_ID, SOL_USD_FEED};
use anchor_lang::prelude::*;

const VERIFICATION: usize = 40;
const VERIFICATION_FULL: u8 = 1;
const FEED_ID: usize = 41;
const PRICE: usize = 73;
const PUBLISH_TIME: usize = 93;
const POSTED_SLOT: usize = 125;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Quote {
    pub price: i64,
    pub publish_time: i64,
}

/// `None` for anything that is not a verified, filled SOL/USD price. The caller then waits,
/// and the hand is void if nothing better comes in time.
pub fn read(feed: &AccountInfo) -> Option<Quote> {
    if *feed.key != SOL_USD_FEED || *feed.owner != ORACLE_PROGRAM_ID {
        return None;
    }
    parse(&feed.try_borrow_data().ok()?, &SOL_USD_FEED)
}

pub fn parse(data: &[u8], key: &Pubkey) -> Option<Quote> {
    let word = |at: usize| -> Option<[u8; 8]> { data.get(at..at.checked_add(8)?)?.try_into().ok() };
    let verified = *data.get(VERIFICATION)? == VERIFICATION_FULL;
    let named = data.get(FEED_ID..PRICE)? == key.as_ref();
    let price = i64::from_le_bytes(word(PRICE)?);
    let publish_time = i64::from_le_bytes(word(PUBLISH_TIME)?);
    let posted_slot = u64::from_le_bytes(word(POSTED_SLOT)?);
    (verified && named && price > 0 && posted_slot > 0).then_some(Quote {
        price,
        publish_time,
    })
}
