//! Replays fixtures/rules-cross-check.json, random hands played by the TypeScript
//! rules, and compares the state after every step.
//! Regenerate with: pnpm --filter web export:rules
mod common;

use common::*;
use market_holdem::rules::betting::{Hand, LegalActions, Phase, PriceKey, Street, Uncalled};
use market_holdem::rules::hands::SeatCards;
use market_holdem::rules::payout::{self, End};
use market_holdem::rules::scoring::{earliest_lock, LOCK_FLOP, LOCK_TURN};
use market_holdem::rules::Config;
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Deserialize)]
struct File {
    hands: Vec<TsHand>,
}

#[derive(Deserialize)]
struct TsHand {
    seats: Vec<u8>,
    button: u8,
    sb: u8,
    bb: u8,
    stacks: [u64; 4],
    cards: HashMap<u8, [i8; 2]>,
    /// Seats that reached showdown and did not reveal.
    mucked: Vec<u8>,
    start: Snapshot,
    steps: Vec<Step>,
    end: TsEnd,
}

#[derive(Deserialize)]
struct Step {
    r#do: String,
    seat: Option<u8>,
    add: Option<u64>,
    key: Option<String>,
    price: Option<i64>,
    /// Cash Out choice sent with this action (flop and turn); false for hold.
    #[serde(default)]
    lock: bool,
    after: Snapshot,
}

type Legal = (bool, bool, Option<u64>, Option<u64>, Option<u64>);

#[derive(Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    phase: String,
    street: String,
    actor: Option<u8>,
    current_bet: u64,
    bets: u8,
    hand: [u64; 4],
    round: [u64; 4],
    folded: Vec<u8>,
    legal: Option<Legal>,
    next_capture: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TsEnd {
    kind: String,
    active: Vec<u8>,
    uncalled: Option<TsUncalled>,
    contributions: HashMap<u8, u64>,
    pot: u64,
    rake: u64,
    scores: HashMap<u8, i128>,
    revealed: Vec<u8>,
    winners: Vec<u8>,
    payouts: HashMap<u8, u64>,
    refunds: HashMap<u8, u64>,
    net: HashMap<u8, i64>,
    odd_unit_to: Option<u8>,
    /// Lock street of revealed seats that locked; nothing for anyone else.
    #[serde(default)]
    locks: HashMap<u8, u8>,
}

#[derive(Deserialize)]
struct TsUncalled {
    seat: u8,
    amount: u64,
}

const KEYS: [(PriceKey, &str); 4] = [
    (PriceKey::P0, "p0"),
    (PriceKey::P1, "p1"),
    (PriceKey::P2, "p2"),
    (PriceKey::P3, "p3"),
];

fn snapshot(h: &Hand) -> Snapshot {
    // Nobody but the actor may ever have a legal action.
    for seat in (0..4).filter(|&s| h.actor != Some(s)) {
        assert_eq!(h.legal_actions(seat), Ok(LegalActions::default()));
    }
    Snapshot {
        phase: match h.phase {
            Phase::Betting => "betting",
            Phase::Capture => "capture",
            Phase::Showdown => "showdown",
            Phase::FoldWin => "foldWin",
            Phase::Void => "void",
        }
        .into(),
        street: street_name(h.street).into(),
        actor: h.actor,
        current_bet: h.current_bet,
        bets: h.bets_this_round,
        hand: h.committed_hand,
        round: h.committed_round,
        folded: seats(h.folded),
        legal: h.actor.map(|a| {
            let l = h.legal_actions(a).unwrap();
            (l.fold, l.check, l.call, l.bet, l.raise)
        }),
        next_capture: h
            .next_capture()
            .map(|k| KEYS.iter().find(|(key, _)| *key == k).unwrap().1.into()),
    }
}

fn amounts(m: &HashMap<u8, u64>) -> [u64; 4] {
    std::array::from_fn(|s| m.get(&(s as u8)).copied().unwrap_or(0))
}

#[test]
fn rust_matches_typescript_after_every_step() {
    let file: File = read_fixture(
        "rules-cross-check.json",
        "Run: pnpm --filter web export:rules",
    );
    assert!(file.hands.len() >= 1000);
    let mut seen: BTreeMap<String, u32> = BTreeMap::new();
    for (i, ts) in file.hands.iter().enumerate() {
        for tag in replay(i, ts) {
            *seen.entry(tag).or_default() += 1;
        }
    }
    println!("{seen:#?}");
    // The file must keep covering what doc 14 asks for.
    for (tag, least) in [
        ("2 players", 100),
        ("3 players", 100),
        ("4 players", 50),
        ("seats with a gap", 100),
        ("showdown", 100),
        ("foldWin", 100),
        ("foldWin before the flop", 10),
        ("void at p0", 20),
        ("void at p1", 20),
        ("void at p2", 20),
        ("void at p3", 20),
        ("split", 20),
        ("split with an odd unit", 5),
        ("split on an equal close", 10),
        ("round raised to the cap", 50),
        ("timeout", 50),
        ("uncalled bet", 50),
        ("rake capped", 20),
        ("some hands mucked", 50),
        ("best hand mucked", 20),
        ("void because nobody revealed", 20),
        ("lock at flop shown", 50),
        ("lock at turn shown", 50),
        ("lock changed the winner", 20),
        ("locked seat mucked", 20),
        ("locked seat folded", 50),
        ("locked fold win", 20),
        ("lock then hold on one street", 20),
    ] {
        let n = seen.get(tag).copied().unwrap_or(0);
        assert!(n >= least, "only {n} hands cover: {tag}");
    }
}

fn replay(i: usize, ts: &TsHand) -> Vec<String> {
    let mut tags = vec![format!("{} players", ts.seats.len())];
    let gap = ts.seats.windows(2).any(|w| w[1] - w[0] > 1);
    let mut tag = |cond: bool, name: &str| {
        if cond {
            tags.push(name.to_string());
        }
    };
    tag(gap, "seats with a gap");

    let config = Config::default();
    let mut h = Hand::start(config, mask(&ts.seats), ts.button, ts.stacks, [0; 4]).unwrap();
    assert_eq!(
        (h.small_blind_seat, h.big_blind_seat),
        (ts.sb, ts.bb),
        "hand {i}"
    );
    assert_eq!(snapshot(&h), ts.start, "hand {i} start");
    let (mut capped, mut timed_out, mut changed_mind) = (false, false, false);
    // The latest Cash Out choice of each seat on the flop and the turn (doc 02).
    let mut choices = [[false; 2]; 4];
    for (n, step) in ts.steps.iter().enumerate() {
        let at = format!("hand {i} step {n} ({})", step.r#do);
        match step.r#do.as_str() {
            "capture" => {
                let key = step.key.as_deref().unwrap();
                let (key, _) = KEYS.iter().find(|(_, name)| *name == key).unwrap();
                h = h.capture(*key, step.price.unwrap()).unwrap();
            }
            "void" => {
                let (_, key) = KEYS
                    .iter()
                    .find(|(k, _)| Some(*k) == h.next_capture())
                    .unwrap();
                tag(true, &format!("void at {key}"));
                h = h.void().unwrap();
            }
            name => {
                assert_eq!(h.actor, step.seat, "{at}");
                let street = match h.street {
                    Street::Flop => Some(0),
                    Street::Turn => Some(1),
                    _ => None,
                };
                let actor = usize::from(h.actor.unwrap());
                if let Some(k) = street {
                    // The clock's action carries no commitment: it counts as hold.
                    let lock = step.lock && name != "timeout";
                    changed_mind |= choices[actor][k] && !lock;
                    choices[actor][k] = lock;
                } else {
                    assert!(!step.lock, "{at}: no lock before the flop or on the river");
                }
                let r = if name == "timeout" {
                    timed_out = true;
                    h.timeout().unwrap()
                } else {
                    h.apply(step.seat.unwrap(), action(name)).unwrap()
                };
                assert_eq!(Some(r.added), step.add, "{at}");
                h = r.hand;
            }
        }
        assert_eq!(snapshot(&h), step.after, "{at}");
        for s in 0..4 {
            assert_eq!(h.stacks[s] + h.committed_hand[s], ts.stacks[s], "{at}");
        }
        capped |= h.bets_this_round == config.max_bets_per_round;
    }

    let dealt: SeatCards = std::array::from_fn(|s| ts.cards.get(&(s as u8)).copied());
    let mut cards = dealt;
    for &s in &ts.mucked {
        assert!(h.active().contains(s), "hand {i}");
        cards[s as usize] = None;
    }
    let locks: [u8; 4] = choices.map(earliest_lock);
    let s = payout::settle(&h, &cards, &locks).unwrap();
    let e = &ts.end;
    let kind = match s.end {
        End::Showdown => "showdown",
        End::FoldWin => "foldWin",
        End::Void => "void",
    };
    assert_eq!(kind, e.kind, "hand {i}");
    assert_eq!(seats(h.active()), e.active, "hand {i}");
    let uncalled = e.uncalled.as_ref().map(|u| Uncalled {
        seat: u.seat,
        amount: u.amount,
    });
    assert_eq!(h.uncalled, uncalled, "hand {i}");
    assert_eq!(s.contributions, amounts(&e.contributions), "hand {i}");
    assert_eq!((s.pot, s.rake), (e.pot, e.rake), "hand {i}");
    for seat in 0..4u8 {
        assert_eq!(
            s.scores[seat as usize],
            e.scores.get(&seat).copied(),
            "hand {i}"
        );
    }
    let order = |m: market_holdem::rules::SeatMask| m.clockwise_from(ts.button).collect::<Vec<_>>();
    assert_eq!(order(s.revealed), e.revealed, "hand {i}");
    assert_eq!(order(s.winners), e.winners, "hand {i}");
    assert_eq!(s.payouts, amounts(&e.payouts), "hand {i}");
    assert_eq!(s.refunds, amounts(&e.refunds), "hand {i}");
    assert_eq!(s.odd_unit_to, e.odd_unit_to, "hand {i}");
    let shown: HashMap<u8, u8> = (0..4u8)
        .filter(|&x| s.locks[x as usize] != 0)
        .map(|x| (x, s.locks[x as usize]))
        .collect();
    assert_eq!(shown, e.locks, "hand {i} locks");
    for seat in 0..4u8 {
        assert!(
            s.revealed.contains(seat) || s.locks[seat as usize] == 0,
            "hand {i}: an unrevealed seat's lock is never shown"
        );
    }
    for seat in 0..4u8 {
        let net = e.net.get(&seat).copied().unwrap_or(0);
        let i = seat as usize;
        assert_eq!(s.stacks_after[i] as i64 - ts.stacks[i] as i64, net);
    }

    let split = s.winners.len() > 1;
    tag(true, kind);
    tag(
        s.end == End::FoldWin && h.prices.p1.is_none(),
        "foldWin before the flop",
    );
    tag(split, "split");
    tag(s.odd_unit_to.is_some(), "split with an odd unit");
    tag(
        split && h.prices.p0 == h.prices.p3,
        "split on an equal close",
    );
    tag(capped, "round raised to the cap");
    tag(timed_out, "timeout");
    tag(h.uncalled.is_some(), "uncalled bet");
    tag(s.rake == config.rake_cap, "rake capped");
    let locked = |x: u8| locks[x as usize] != 0;
    tag(s.locks.contains(&LOCK_FLOP), "lock at flop shown");
    tag(s.locks.contains(&LOCK_TURN), "lock at turn shown");
    tag(
        (0..4).any(|x| locked(x) && h.folded.contains(x)),
        "locked seat folded",
    );
    tag(
        s.end == End::FoldWin && (0..4).any(|x| locked(x) && h.active().contains(x)),
        "locked fold win",
    );
    tag(changed_mind, "lock then hold on one street");
    if s.end == End::Showdown {
        let held = payout::settle(&h, &cards, &[0; 4]).unwrap();
        tag(held.winners != s.winners, "lock changed the winner");
    }
    if h.phase == Phase::Showdown {
        let nobody = s.revealed.is_empty();
        assert_eq!(nobody, s.end == End::Void, "hand {i}");
        tag(nobody, "void because nobody revealed");
        tag(!nobody && !ts.mucked.is_empty(), "some hands mucked");
        tag(ts.mucked.iter().any(|&x| locked(x)), "locked seat mucked");
        let all = payout::settle(&h, &dealt, &locks).unwrap().winners;
        tag(
            !nobody && all.without(s.revealed) == all,
            "best hand mucked",
        );
    }
    tags
}
