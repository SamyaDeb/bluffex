//! Addresses, seeds and times. Money and rules defaults live in `rules::Config`.
use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
#[constant]
pub const ESCROW_SEED: &[u8] = b"escrow";
#[constant]
pub const HOUSE_SEED: &[u8] = b"house";
#[constant]
pub const HOUSE_VAULT_SEED: &[u8] = b"house_vault";
#[constant]
pub const LEDGER_SEED: &[u8] = b"ledger";
#[constant]
pub const DEPOSIT_SEED: &[u8] = b"deposit";
#[constant]
pub const WITHDRAW_SEED: &[u8] = b"withdraw";
#[constant]
pub const SWEEP_SEED: &[u8] = b"sweep";
#[constant]
pub const TABLE_SEED: &[u8] = b"table";
#[constant]
pub const HAND_SEED: &[u8] = b"hand";
#[constant]
pub const CARDS_SEED: &[u8] = b"cards";
#[constant]
pub const ENTROPY_SEED: &[u8] = b"entropy";
#[constant]
pub const SEASON_SEED: &[u8] = b"season";

/// People the season table can hold, and the hands it takes to be ranked in it.
pub const SEASON_LEN: usize = 200;
#[constant]
pub const SEASON_MIN_HANDS: u32 = 5;

/// Test USDC has six decimals; every amount in the rules assumes it.
pub const MINT_DECIMALS: u8 = 6;

/// Results kept in a player's ledger.
pub const HISTORY_LEN: usize = 20;

/// Crank rents a table is funded for: the live one, its replacement and a spare.
pub const CRANKS_FUNDED: u64 = 3;
/// All eight table permissions exist.
pub const ALL_PERMISSIONS: u8 = 0xFF;

/// How often the crank calls `advance`, and its compute limit (spike S7).
pub const CRANK_INTERVAL_SLOTS: u64 = 26;
pub const CRANK_CU_LIMIT: u32 = 250_000;

/// A capture accepts a publish time in `[target, target + 1]`, and the hand is void from
/// `target + 2` on.
pub const CAPTURE_TOLERANCE_SECS: i64 = 1;
/// P0 is captured this long after pre-flop betting ends; it only opens the chart.
pub const OPEN_AFTER_SECS: i64 = 1;
/// P1 comes this long after P0's own publish time (G13).
pub const FLOP_AFTER_SECS: i64 = 5;
/// P2 and P3 come this long after betting ends.
pub const STREET_AFTER_SECS: i64 = 6;

/// A deal is given up after this many unanswered VRF requests.
pub const MAX_FAILED_DEALS: u8 = 3;
/// If a deal still cannot be requested this many seconds after its entropy window
/// closed, the hand is given up, so seats are never held for long.
pub const REQUEST_PATIENCE_SECS: i64 = 15;

/// A seat that misses this many entropy windows in a row is sat out (G23).
pub const MAX_MISSED: u8 = 2;
/// A hand this long past its deadline has lost its crank, and the host may replace it (G22).
pub const STUCK_AFTER_SECS: i64 = 30;

/// MagicBlock's SOL/USD feed on the PER (doc 05).
pub const SOL_USD_FEED: Pubkey = pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu");
pub const ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");
pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");
