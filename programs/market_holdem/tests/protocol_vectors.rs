//! Accounts and sealed hands as this program writes them, for the TypeScript client
//! (`packages/protocol`). The file must match, or the client decodes something else than
//! what is on chain. Regenerate with `UPDATE_VECTORS=1 cargo test --test protocol_vectors`.
use anchor_lang::{prelude::Pubkey, AccountSerialize, Discriminator};
use market_holdem::{
    rules,
    seal::{lock_commitment, seal},
    season::{Season, SeasonPlayer},
    state::*,
};
use serde_json::{json, Value};

const FILE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../fixtures/protocol-vectors.json"
);

fn key(n: u8) -> Pubkey {
    Pubkey::new_from_array([n; 32])
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn bytes(account: &impl AccountSerialize) -> String {
    let mut data = vec![];
    account.try_serialize(&mut data).unwrap();
    hex(&data)
}

fn seat(n: u8) -> Seat {
    Seat {
        wallet: key(10 + n),
        session: key(20 + n),
        seal_key: [30 + n; 32],
        stack: 30_000_000 - u64::from(n),
        is_bot: n == 1,
        sat_out: n == 2,
        sat_out_since: if n == 2 { 1_700_000_123 } else { 0 },
        timeouts: n,
        missed: 1,
    }
}

/// Every field has a value of its own, so a shifted field cannot go unnoticed.
fn accounts() -> Value {
    let mut seats = [seat(0), seat(1), seat(2), Seat::default()];
    seats[0].missed = 0;
    let table = Table {
        id: 7,
        host: key(1),
        bots_allowed: true,
        closed: false,
        limits: rules::Config::default().into(),
        timers: Timers::default(),
        seats,
        button: 2,
        permissions: 0xff,
        crank: key(2),
        bump: 254,
    };
    let last_result = LastResult {
        hand_number: 41,
        end: END_SHOWDOWN,
        dealt_in: 0b0111,
        players: [key(10), key(11), key(12), Pubkey::default()],
        prices: [
            15_000_000_000,
            15_000_000_001,
            15_000_000_002,
            14_999_999_000,
        ],
        contributions: [6_000_000, 6_000_000, 3_000_000, 0],
        pot: 15_000_000,
        rake: 750_000,
        revealed: 0b0011,
        cards: [[-3, -1], [1, 1], [0, 0], [0, 0]],
        scores: [4_000, -2_000, 0, 0],
        winners: 0b0001,
        payouts: [14_250_000, 0, 0, 0],
        refunds: [0; 4],
        locks: [2, 0, 0, 0],
    };
    let hand = Hand {
        table: key(3),
        hand_number: 42,
        state: STATE_BETTING,
        deadline: 1_700_000_456,
        request_no: 99,
        failed_deals: 1,
        eligible: 0b0111,
        submitted: 0b0011,
        dealt_in: 0b0011,
        folded: 0b0100,
        acted: 0b0001,
        sit_out: 0b1000,
        button: 0,
        small_blind_seat: 0,
        big_blind_seat: 1,
        street: 2,
        actor: 1,
        current_bet: 2_000_000,
        bets_this_round: 1,
        committed_hand: [4_000_000, 2_000_000, 0, 0],
        committed_round: [2_000_000, 0, 0, 0],
        last_actions: [ACTION_BET, ACTION_FOLD | ACTION_TIMEOUT, 0, 0],
        uncalled_seat: NOBODY,
        uncalled_amount: 5,
        target: 1_700_000_400,
        prices: [15_000_000_000, 15_000_000_001, 15_000_000_002, 0],
        publish_times: [1_700_000_100, 1_700_000_105, 1_700_000_200, 0],
        commitment: [4; 32],
        open: [[5; 32], [6; 32], [0; 32], [0; 32]],
        revealed: 0,
        cards: [[0; 2]; 4],
        lock_commits: [
            [[7; 32], [8; 32], [0; 32], [0; 32]],
            [[9; 32], [0; 32], [0; 32], [0; 32]],
        ],
        lock_seqs: [[1, 2, 0, 0], [3, 0, 0, 0]],
        locks: [0, 1, 2, 0],
        last_result,
    };
    let mut history = [HandRecord::default(); market_holdem::constants::HISTORY_LEN];
    history[0] = HandRecord {
        table: key(3),
        hand_number: 41,
        net: -6_000_000,
    };
    let ledger = PlayerLedger {
        wallet: key(11),
        session: key(21),
        available: 69_999_999,
        table: key(3),
        seat: 1,
        history,
        history_next: 1,
        bump: 253,
    };
    json!({ "Table": bytes(&table), "Hand": bytes(&hand), "PlayerLedger": bytes(&ledger), "Season": season() })
}

/// Zero-copy, so the bytes are the struct itself.
fn season() -> String {
    let mut s = Box::new(Season {
        clock: 21,
        turned_away: 3,
        players: [SeasonPlayer::default(); market_holdem::constants::SEASON_LEN],
    });
    let player = |n: u8, hands: u32, net: i64| SeasonPlayer {
        wallet: key(n),
        net,
        hands,
        seen: 20 + u32::from(n) - 10,
    };
    s.players[0] = player(10, 7, -1_500_001);
    s.players[1] = player(11, 5, 14_250_000);
    let mut data = Season::DISCRIMINATOR.to_vec();
    data.extend(bytemuck::bytes_of(&*s));
    hex(&data)
}

/// `secret` belongs to nobody. `hole_cards` is what the callback would store.
fn sealed() -> Value {
    let source = std::fs::read_to_string(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../fixtures/seal-vectors.json"
    ))
    .unwrap();
    let source: Value = serde_json::from_str(&source).unwrap();
    let array = |v: &Value| -> [u8; 32] {
        let text = v.as_str().unwrap();
        std::array::from_fn(|i| u8::from_str_radix(&text[2 * i..2 * i + 2], 16).unwrap())
    };
    source["vectors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| {
            let table = array(&v["table"]);
            let hand_number: u64 = v["hand_number"].as_str().unwrap().parse().unwrap();
            let seat = v["seat"].as_u64().unwrap() as u8;
            let cards: [i8; 2] = std::array::from_fn(|i| v["cards"][i].as_i64().unwrap() as i8);
            let s = seal(
                &array(&v["seed"]),
                &table,
                hand_number,
                seat,
                &array(&v["key"]),
                cards,
            )
            .unwrap();
            let account = HoleCards {
                table: Pubkey::new_from_array(table),
                seat,
                hand_number,
                ephemeral_key: s.ephemeral_key,
                sealed: s.sealed,
            };
            // Cash Out commitments with this hand's salt: flop and turn, two action
            // counts, hold and lock. Every one must differ.
            let salt: [u8; 30] = {
                let text = v["salt"].as_str().unwrap();
                std::array::from_fn(|i| u8::from_str_radix(&text[2 * i..2 * i + 2], 16).unwrap())
            };
            let mut locks = vec![];
            for street in [1u8, 2] {
                for seq in [1u8, 2] {
                    for choice in [0u8, 1] {
                        let c = lock_commitment(&table, hand_number, seat, street, seq, choice, &salt);
                        locks.push(json!({ "street": street, "seq": seq, "choice": choice, "commit": hex(&c) }));
                    }
                }
            }
            json!({
                "secret": v["secret"], "key": v["key"], "cards": cards, "salt": v["salt"],
                "open": hex(&s.open), "hole_cards": bytes(&account), "lock_commits": locks,
            })
        })
        .collect()
}

#[test]
fn the_client_vectors_are_current() {
    let now = json!({
        "description": "Written by programs/market_holdem/tests/protocol_vectors.rs. All keys and hands are made up.",
        "accounts": accounts(),
        "sealed": sealed(),
    });
    let text = serde_json::to_string_pretty(&now).unwrap() + "\n";
    if std::env::var_os("UPDATE_VECTORS").is_some() {
        std::fs::write(FILE, &text).unwrap();
    }
    assert!(
        std::fs::read_to_string(FILE).unwrap_or_default() == text,
        "fixtures/protocol-vectors.json is out of date"
    );
}
