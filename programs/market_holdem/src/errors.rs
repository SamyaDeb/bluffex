use crate::rules::RulesError;
use anchor_lang::prelude::*;

/// Messages never mention private values. Append only, so codes stay stable.
#[error_code]
pub enum GameError {
    #[msg("only the program's upgrade authority may do this")]
    NotUpgradeAuthority,
    #[msg("not allowed for this signer")]
    Unauthorized,
    #[msg("the session token is missing, expired or not for this key")]
    BadSession,
    #[msg("wrong account")]
    WrongAccount,
    #[msg("this instruction takes no extra accounts")]
    UnexpectedAccount,
    #[msg("the mint must be the configured one, with six decimals")]
    WrongMint,
    #[msg("invalid amount")]
    BadAmount,
    #[msg("not enough balance")]
    InsufficientBalance,
    #[msg("already used")]
    AlreadyUsed,
    #[msg("already paid")]
    AlreadyPaid,
    #[msg("the private permission does not exist yet")]
    NoPermission,
    #[msg("paused")]
    Paused,
    #[msg("the rules rejected this")]
    Rules,
    #[msg("arithmetic overflow")]
    Overflow,
    #[msg("the seated player's table accounts are required")]
    SeatAccountsRequired,
    #[msg("the table is closed")]
    TableClosed,
    #[msg("the table's permissions are not all there yet")]
    TableNotReady,
    #[msg("every seat must be empty")]
    TableNotEmpty,
    #[msg("the seat is taken")]
    SeatTaken,
    #[msg("the wallet already sits at a table")]
    AlreadySeated,
    #[msg("the seat is in the current hand")]
    SeatBusy,
    #[msg("not a valid sealing key")]
    BadKey,
    #[msg("this table allows no bots")]
    BotsNotAllowed,
    #[msg("too early")]
    TooEarly,
    #[msg("too late")]
    TooLate,
    #[msg("not possible in this state")]
    WrongState,
    #[msg("the seat is not eligible for this hand")]
    NotEligible,
    #[msg("these are not the cards that were dealt")]
    WrongCards,
    #[msg("the stack is below the minimum; top up first")]
    StackTooSmall,
}

impl From<RulesError> for GameError {
    fn from(_: RulesError) -> Self {
        Self::Rules
    }
}
