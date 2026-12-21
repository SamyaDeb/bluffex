//! The season table: people ranked by what they win per hand (doc 07, "Season").
//!
//! Written by `settle` from public results only. Nothing here can fail, because an error
//! would stop the hand: numbers saturate, and a full list is a normal case.
use crate::constants::{SEASON_LEN, SEASON_MIN_HANDS};
use anchor_lang::prelude::*;

/// 48 bytes, no padding, so the Borsh layout in the IDL is the same.
#[zero_copy]
#[derive(Debug, Default, PartialEq, Eq)]
pub struct SeasonPlayer {
    /// All zeros if the place is free.
    pub wallet: Pubkey,
    /// Payouts and refunds minus contributions, over all counted hands.
    pub net: i64,
    pub hands: u32,
    /// `Season::clock` when this player last finished a hand.
    pub seen: u32,
}

/// Public. Zero-copy: the crank passes it on every call and must not pay to decode it.
#[account(zero_copy)]
pub struct Season {
    /// Counts recorded results. Orders the players by when they last played.
    pub clock: u32,
    /// Results that found no place, because every place was held by a qualified player.
    pub turned_away: u32,
    pub players: [SeasonPlayer; SEASON_LEN],
}

impl SeasonPlayer {
    pub fn qualified(&self) -> bool {
        self.hands >= SEASON_MIN_HANDS
    }
}

impl Season {
    pub const SPACE: usize = 8 + core::mem::size_of::<Self>();

    /// Adds one finished hand. A newcomer takes a free place, or else the place of whoever
    /// has not qualified and has been away the longest. A qualified player is never removed,
    /// so a flood of new wallets costs at most the unqualified places, oldest first.
    pub fn record(&mut self, wallet: &Pubkey, net: i64) {
        self.clock = self.clock.saturating_add(1);
        let (mut free, mut known) = (None, None);
        for (n, p) in self.players.iter().enumerate() {
            if p.wallet == *wallet {
                known = Some(n);
                break;
            }
            // Places fill in order and are only ever replaced, so the rest are free too.
            if p.wallet == Pubkey::default() {
                free = Some(n);
                break;
            }
        }
        let place = known.or(free).or_else(|| {
            let waiting = self
                .players
                .iter()
                .enumerate()
                .filter(|(_, p)| !p.qualified());
            waiting.min_by_key(|(_, p)| p.seen).map(|(n, _)| n)
        });
        let Some(p) = place.and_then(|n| self.players.get_mut(n)) else {
            self.turned_away = self.turned_away.saturating_add(1);
            return;
        };
        if known.is_none() {
            *p = SeasonPlayer {
                wallet: *wallet,
                ..SeasonPlayer::default()
            };
        }
        p.hands = p.hands.saturating_add(1);
        p.net = p.net.saturating_add(net);
        p.seen = self.clock;
    }
}

/// `payout + refund - contribution`, held inside `i64`.
pub fn net_of(payout: u64, refund: u64, contribution: u64) -> i64 {
    let net = i128::from(payout)
        .saturating_add(refund.into())
        .saturating_sub(contribution.into());
    net.clamp(i64::MIN.into(), i64::MAX.into()) as i64
}

#[cfg(test)]
mod tests {
    use super::*;

    fn empty() -> Box<Season> {
        Box::new(Season {
            clock: 0,
            turned_away: 0,
            players: [SeasonPlayer::default(); SEASON_LEN],
        })
    }
    /// A different wallet for every number.
    fn wallet(n: u32) -> Pubkey {
        let mut b = [7; 32];
        b[..4].copy_from_slice(&n.to_le_bytes());
        Pubkey::new_from_array(b)
    }
    fn find(s: &Season, n: u32) -> Option<SeasonPlayer> {
        s.players.iter().find(|p| p.wallet == wallet(n)).copied()
    }

    #[test]
    fn fits_one_account_without_padding() {
        assert_eq!(core::mem::size_of::<SeasonPlayer>(), 48);
        assert_eq!(Season::SPACE, 9_616);
        assert!(Season::SPACE < 10_240);
    }

    #[test]
    fn adds_up_hands_and_net() {
        let mut s = empty();
        for net in [500, -200, -200] {
            s.record(&wallet(1), net);
        }
        s.record(&wallet(2), -7);
        let p = find(&s, 1).unwrap();
        assert_eq!((p.hands, p.net, p.seen), (3, 100, 3));
        assert_eq!(find(&s, 2).unwrap().net, -7);
        assert_eq!(s.players.iter().filter(|p| p.hands > 0).count(), 2);
    }

    #[test]
    fn extreme_numbers_saturate() {
        assert_eq!(net_of(u64::MAX, u64::MAX, 0), i64::MAX);
        assert_eq!(net_of(0, 0, u64::MAX), i64::MIN);
        assert_eq!(net_of(5, 3, 10), -2);
        let mut s = empty();
        (s.clock, s.turned_away) = (u32::MAX, u32::MAX);
        s.record(&wallet(1), i64::MAX);
        s.record(&wallet(1), i64::MAX);
        s.players[0].hands = u32::MAX;
        s.record(&wallet(1), i64::MAX);
        let p = find(&s, 1).unwrap();
        assert_eq!((p.net, p.hands, p.seen), (i64::MAX, u32::MAX, u32::MAX));
        s.players[0].net = i64::MIN;
        s.record(&wallet(1), i64::MIN);
        assert_eq!(find(&s, 1).unwrap().net, i64::MIN);
    }

    #[test]
    fn a_full_list_replaces_the_unqualified_player_away_the_longest() {
        let mut s = empty();
        for n in 0..SEASON_LEN as u32 {
            s.record(&wallet(n), 1);
        }
        s.record(&wallet(0), 1); // back again, so number 1 is now the longest away
        s.record(&wallet(1_000), 1);
        assert!(find(&s, 0).is_some() && find(&s, 1).is_none());
        assert_eq!(find(&s, 1_000).unwrap().hands, 1);
        assert_eq!(s.turned_away, 0);
    }

    #[test]
    fn a_flood_of_burners_never_removes_a_qualified_player() {
        let mut s = empty();
        for n in 0..50 {
            for _ in 0..SEASON_MIN_HANDS {
                s.record(&wallet(n), 10);
            }
        }
        let before: Vec<_> = (0..50).map(|n| find(&s, n).unwrap()).collect();
        // Somebody still short of qualifying keeps playing while the flood runs.
        for round in 0..SEASON_MIN_HANDS {
            s.record(&wallet(9_999), 3);
            for n in 0..100 {
                s.record(&wallet(10_000 + round * 100 + n), 1);
            }
        }
        for n in 0..10_000 {
            s.record(&wallet(20_000 + n), i64::MAX);
        }
        let after: Vec<_> = (0..50).map(|n| find(&s, n).unwrap()).collect();
        assert_eq!(before, after);
        let p = find(&s, 9_999).unwrap();
        assert_eq!(
            (p.hands, p.net),
            (SEASON_MIN_HANDS, 3 * i64::from(SEASON_MIN_HANDS))
        );
    }

    #[test]
    fn a_list_of_qualified_players_turns_newcomers_away_and_still_counts_its_own() {
        let mut s = empty();
        for n in 0..SEASON_LEN as u32 {
            for _ in 0..SEASON_MIN_HANDS {
                s.record(&wallet(n), 1);
            }
        }
        s.record(&wallet(5_000), 1);
        assert!(find(&s, 5_000).is_none());
        assert_eq!(s.turned_away, 1);
        s.record(&wallet(0), 1);
        assert_eq!(find(&s, 0).unwrap().hands, SEASON_MIN_HANDS + 1);
    }
}
