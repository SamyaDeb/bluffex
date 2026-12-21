//! Player moves, the timed steps of a hand in progress, and settlement.
use super::advance::Advance;
use crate::{
    auth::require_player,
    constants::*,
    convert,
    errors::GameError,
    oracle::Quote,
    rules::{
        betting::{self, Action, Phase, PriceKey},
        hands::is_valid_card,
        payout::{self, End},
        scoring::earliest_lock,
        MAX_SEATS,
    },
    seal::{lock_commitment, open_commitment, Salt, CHOICE_HOLD, CHOICE_LOCK},
    season::net_of,
    state::*,
};
use anchor_lang::prelude::*;
use session_keys::SessionTokenV2;

// ---------- Player moves ----------

/// `rules::betting::Action` as an instruction argument; `rules/` knows nothing of Anchor.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlayerAction {
    Fold,
    Check,
    Call,
    Bet,
    Raise,
}

impl From<PlayerAction> for Action {
    fn from(a: PlayerAction) -> Self {
        match a {
            PlayerAction::Fold => Self::Fold,
            PlayerAction::Check => Self::Check,
            PlayerAction::Call => Self::Call,
            PlayerAction::Bet => Self::Bet,
            PlayerAction::Raise => Self::Raise,
        }
    }
}

/// Public accounts only, and the session token.
#[derive(Accounts)]
pub struct Act<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, constraint = hand.table == table.key() @ GameError::WrongAccount)]
    pub hand: Box<Account<'info, Hand>>,
    pub session_token: Option<Box<Account<'info, SessionTokenV2>>>,
}

impl Act<'_> {
    /// The signer plays for `seat`, in `state`, and in time.
    fn check(&self, seat: u8, state: u8) -> Result<()> {
        require!(self.hand.state == state, GameError::WrongState);
        let place = self
            .table
            .seats
            .get(usize::from(seat))
            .ok_or(GameError::WrongAccount)?;
        require_player(
            &self.signer,
            &place.wallet,
            &place.session,
            self.session_token.as_deref(),
        )?;
        require!(
            Clock::get()?.unix_timestamp < self.hand.deadline,
            GameError::TooLate
        );
        Ok(())
    }
}

/// `lock_commit` rides on every action, whatever the player chose, so a lock cannot be told
/// from a hold (doc 03, "Cash Out"). It is kept on the flop and the turn and ignored on the
/// other streets.
pub fn act(ctx: Context<Act>, action: PlayerAction, lock_commit: [u8; 32]) -> Result<()> {
    let a = ctx.accounts;
    let seat = a.hand.actor;
    a.check(seat, STATE_BETTING)?;
    let action = action.into();
    let street = a.hand.street;
    let before = convert::load(&a.table, &a.hand)?;
    let after = before.apply(seat, action).map_err(GameError::from)?.hand;
    moved(&after, &mut a.table, &mut a.hand, seat, action, 0)?;
    record_lock(&mut a.hand, street, seat, lock_commit);
    Ok(())
}

/// Keeps the latest commitment of a flop or turn action and counts the action. The count
/// is what the client hashes next time: stored count + 1.
fn record_lock(hand: &mut Hand, street: u8, seat: u8, commit: [u8; 32]) {
    let k = match street {
        1 => 0,
        2 => 1,
        _ => return,
    };
    let n = usize::from(seat);
    if let (Some(c), Some(q)) = (
        hand.lock_commits[k].get_mut(n),
        hand.lock_seqs[k].get_mut(n),
    ) {
        *q = q.saturating_add(1);
        *c = commit;
    }
}

/// Shows a hand at showdown. `cards` and `salt` are what the player's client opened from
/// the sealed `HoleCards` (G9, G10); `choices` opens the seat's flop and turn Cash Out
/// commitments (0 hold, 1 lock). A choice that does not open its commitment is treated
/// exactly like wrong cards.
pub fn reveal(
    ctx: Context<Act>,
    seat: u8,
    cards: [i8; 2],
    salt: Salt,
    choices: [u8; 2],
) -> Result<()> {
    let a = ctx.accounts;
    a.check(seat, STATE_REVEAL)?;
    let hand = &mut a.hand;
    let active = hand.dealt_in & !hand.folded;
    require!(active & bit(seat) != 0, GameError::NotEligible);
    require!(hand.revealed & bit(seat) == 0, GameError::AlreadyUsed);
    let table = hand.table.to_bytes();
    let open = open_commitment(&table, hand.hand_number, seat, cards, &salt);
    let n = usize::from(seat);
    require!(
        open == hand.open[n] && cards.into_iter().all(is_valid_card),
        GameError::WrongCards
    );
    let mut locked = [false; 2];
    for (k, (&choice, lock)) in choices.iter().zip(locked.iter_mut()).enumerate() {
        require!(
            choice == CHOICE_HOLD || choice == CHOICE_LOCK,
            GameError::WrongCards
        );
        let stored = hand.lock_commits[k][n];
        // No commitment (the clock acted) opens only as hold.
        let opens = if stored == [0; 32] {
            choice == CHOICE_HOLD
        } else {
            let street = (k as u8).saturating_add(1);
            let seq = hand.lock_seqs[k][n];
            lock_commitment(&table, hand.hand_number, seat, street, seq, choice, &salt) == stored
        };
        require!(opens, GameError::WrongCards);
        *lock = choice == CHOICE_LOCK;
    }
    hand.cards[n] = cards;
    hand.locks[n] = earliest_lock(locked);
    hand.revealed |= bit(seat);
    Ok(())
}

/// After a move, by the player or by the clock.
fn moved(
    after: &betting::Hand,
    table: &mut Table,
    hand: &mut Hand,
    seat: u8,
    action: Action,
    by: u8,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    convert::store(after, table, hand)?;
    let code = match action {
        Action::Fold => ACTION_FOLD,
        Action::Check => ACTION_CHECK,
        Action::Call => ACTION_CALL,
        Action::Bet => ACTION_BET,
        Action::Raise => ACTION_RAISE,
    };
    if let Some(last) = hand.last_actions.get_mut(usize::from(seat)) {
        *last = code | by;
    }
    hand.deadline = match after.phase {
        Phase::Betting => now.saturating_add(table.timers.action.into()),
        Phase::Capture => {
            let wait = match after.next_capture() {
                Some(PriceKey::P0) => OPEN_AFTER_SECS,
                _ => STREET_AFTER_SECS,
            };
            hand.target = now.saturating_add(wait);
            capture_deadline(hand.target)
        }
        Phase::Showdown => now.saturating_add(table.timers.reveal.into()),
        Phase::FoldWin | Phase::Void => now,
    };
    Ok(())
}

/// From this second on, the capture is missed.
pub fn capture_deadline(target: i64) -> i64 {
    target
        .saturating_add(CAPTURE_TOLERANCE_SECS)
        .saturating_add(1)
}

/// The feed's price, if its publish time is in the window.
pub fn in_window(target: i64, quote: Option<Quote>) -> Option<Quote> {
    let last = target.saturating_add(CAPTURE_TOLERANCE_SECS);
    quote.filter(|q| q.publish_time >= target && q.publish_time <= last)
}

// ---------- Timed steps ----------

impl Advance<'_> {
    /// The actor's time ran out: check if that is free, otherwise fold.
    pub(super) fn time_out(&mut self) -> Result<()> {
        let seat = self.hand.actor;
        let street = self.hand.street;
        let before = convert::load(&self.table, &self.hand)?;
        let after = before.timeout().map_err(GameError::from)?.hand;
        let action = if after.folded.contains(seat) {
            Action::Fold
        } else {
            Action::Check
        };
        moved(
            &after,
            &mut self.table,
            &mut self.hand,
            seat,
            action,
            ACTION_TIMEOUT,
        )?;
        // The clock sends no commitment: zeros, which open only as hold.
        record_lock(&mut self.hand, street, seat, [0; 32]);
        Ok(())
    }

    /// Writes one price, once. P0 opens the chart; the others open the next round.
    pub(super) fn capture(&mut self, quote: Quote, now: i64) -> Result<()> {
        let before = convert::load(&self.table, &self.hand)?;
        let key = before.next_capture().ok_or(GameError::WrongState)?;
        let after = before.capture(key, quote.price).map_err(GameError::from)?;
        convert::store(&after, &mut self.table, &mut self.hand)?;
        let n = match key {
            PriceKey::P0 => 0,
            PriceKey::P1 => 1,
            PriceKey::P2 => 2,
            PriceKey::P3 => 3,
        };
        let h = &mut self.hand;
        h.publish_times[n] = quote.publish_time;
        if after.phase == Phase::Capture {
            h.target = quote.publish_time.saturating_add(FLOP_AFTER_SECS);
            h.deadline = capture_deadline(h.target);
        } else {
            h.last_actions = [ACTION_NONE; MAX_SEATS];
            h.deadline = now.saturating_add(self.table.timers.action.into());
        }
        Ok(())
    }

    /// The capture was missed: everybody gets their chips back.
    pub(super) fn void(&mut self, now: i64) -> Result<()> {
        let hand = convert::load(&self.table, &self.hand)?;
        self.finish(hand.void().map_err(GameError::from)?, now)
    }

    /// A fold win, or a showdown where everyone has revealed or run out of time.
    pub(super) fn settle(&mut self, now: i64) -> Result<()> {
        let hand = convert::load(&self.table, &self.hand)?;
        self.finish(hand, now)
    }

    fn finish(&mut self, hand: betting::Hand, now: i64) -> Result<()> {
        let mut cards = [None; MAX_SEATS];
        let mut locks = [0; MAX_SEATS];
        for (n, (c, l)) in cards.iter_mut().zip(locks.iter_mut()).enumerate() {
            if self.hand.revealed & bit(n as u8) != 0 {
                *c = Some(self.hand.cards[n]);
                *l = self.hand.locks[n];
            }
        }
        let s = payout::settle(&hand, &cards, &locks).map_err(GameError::from)?;

        // Seats outside the hand may have changed since the deal; leave them alone.
        let minimum = self.table.limits.min_to_deal;
        let mut players = [Pubkey::default(); MAX_SEATS];
        // The ranking is worth less than the hand: if it cannot be opened, settle anyway.
        let mut season = match s.end {
            End::Void => None,
            End::Showdown | End::FoldWin => self.season.load_mut().ok(),
        };
        for (n, seat) in self.table.seats.iter_mut().enumerate() {
            if !hand.dealt_in.contains(n as u8) {
                continue;
            }
            players[n] = seat.wallet;
            // People only, by the program's own flag, and never a void hand. Runs once per
            // hand, because the state is `Settled` afterwards.
            if let (Some(season), false) = (&mut season, seat.is_bot) {
                season.record(
                    &seat.wallet,
                    net_of(s.payouts[n], s.refunds[n], s.contributions[n]),
                );
            }
            seat.stack = s.stacks_after[n];
            // A short stack cannot be dealt in, so it must be evictable too (G24).
            if hand.sit_out.contains(n as u8) || seat.stack < minimum {
                seat.sit_out(now);
            }
        }
        drop(season);
        self.house.accrued = self
            .house
            .accrued
            .checked_add(s.rake)
            .ok_or(GameError::Overflow)?;

        let wait = self.table.timers.settled.into();
        let h = &mut self.hand;
        h.last_result = LastResult {
            hand_number: h.hand_number,
            end: match s.end {
                End::Showdown => END_SHOWDOWN,
                End::FoldWin => END_FOLD_WIN,
                End::Void => END_VOID,
            },
            dealt_in: h.dealt_in,
            players,
            prices: h.prices,
            contributions: s.contributions,
            pot: s.pot,
            rake: s.rake,
            revealed: s.revealed.bits(),
            cards: h.cards,
            scores: s.scores.map(|x| x.unwrap_or(0)),
            winners: s.winners.bits(),
            payouts: s.payouts,
            refunds: s.refunds,
            locks: s.locks,
        };
        h.committed_hand = [0; MAX_SEATS];
        h.committed_round = [0; MAX_SEATS];
        h.actor = NOBODY;
        h.state = STATE_SETTLED;
        h.deadline = now.saturating_add(wait);
        self.clear_private();
        Ok(())
    }
}

// ---------- History ----------

#[derive(Accounts)]
pub struct RecordResult<'info> {
    pub signer: Signer<'info>,
    #[account(mut)]
    pub ledger: Box<Account<'info, PlayerLedger>>,
    pub hand: Box<Account<'info, Hand>>,
    pub session_token: Option<Box<Account<'info, SessionTokenV2>>>,
}

/// Copies the player's own result into their private history. Display only: it moves no
/// chips. A repeat is a no-op.
pub fn record_result(ctx: Context<RecordResult>) -> Result<()> {
    let a = ctx.accounts;
    let ledger = &mut a.ledger;
    let wallet = ledger.wallet;
    require_player(
        &a.signer,
        &wallet,
        &ledger.session,
        a.session_token.as_deref(),
    )?;
    let last = &a.hand.last_result;
    require!(last.hand_number != 0, GameError::WrongState);
    let n = last
        .players
        .iter()
        .position(|p| *p == wallet)
        .ok_or(GameError::NotEligible)?;
    let table = a.hand.table;
    if ledger
        .history
        .iter()
        .any(|r| r.table == table && r.hand_number == last.hand_number)
    {
        return Ok(());
    }
    let net = i128::from(last.payouts[n])
        .saturating_add(last.refunds[n].into())
        .saturating_sub(last.contributions[n].into());
    let record = HandRecord {
        table,
        hand_number: last.hand_number,
        net: i64::try_from(net).map_err(|_| GameError::Overflow)?,
    };
    let at = usize::from(ledger.history_next) % HISTORY_LEN;
    ledger.history[at] = record;
    ledger.history_next = ((at + 1) % HISTORY_LEN) as u8;
    Ok(())
}
