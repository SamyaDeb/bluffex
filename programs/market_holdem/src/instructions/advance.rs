//! The one instruction a crank needs: look at the state and run the step that is due.
use super::play::in_window;
use crate::{
    constants::*,
    errors::GameError,
    oracle::{self, Quote},
    season::Season,
    state::*,
};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::vrf::consts::{program_identity_pda, VRF_PROGRAM_ID};

/// Derived at compile time; doing it at run time costs too much compute.
pub const IDENTITY_PDA: ([u8; 32], u8) = program_identity_pda(&crate::ID);
pub const PROGRAM_IDENTITY: Pubkey = Pubkey::new_from_array(IDENTITY_PDA.0);

/// Number of accounts below. Sizes the crank.
pub const ADVANCE_ACCOUNTS: usize = 19;

/// The fixed account list of the crank (G1). Private accounts are bound by the table and
/// seat written into them at creation, which is cheaper than deriving nine PDAs per call.
/// There is only one `Config`, one `HouseLedger` and one `Season`, so their type is enough.
#[derive(Accounts)]
pub struct Advance<'info> {
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, constraint = hand.table == table.key() @ GameError::WrongAccount)]
    pub hand: Box<Account<'info, Hand>>,
    #[account(mut)]
    pub house: Box<Account<'info, HouseLedger>>,
    #[account(mut)]
    pub season: AccountLoader<'info, Season>,
    #[account(mut, constraint = cards0.table == table.key() && cards0.seat == 0 @ GameError::WrongAccount)]
    pub cards0: Box<Account<'info, HoleCards>>,
    #[account(mut, constraint = cards1.table == table.key() && cards1.seat == 1 @ GameError::WrongAccount)]
    pub cards1: Box<Account<'info, HoleCards>>,
    #[account(mut, constraint = cards2.table == table.key() && cards2.seat == 2 @ GameError::WrongAccount)]
    pub cards2: Box<Account<'info, HoleCards>>,
    #[account(mut, constraint = cards3.table == table.key() && cards3.seat == 3 @ GameError::WrongAccount)]
    pub cards3: Box<Account<'info, HoleCards>>,
    #[account(mut, constraint = entropy0.table == table.key() && entropy0.seat == 0 @ GameError::WrongAccount)]
    pub entropy0: Box<Account<'info, Entropy>>,
    #[account(mut, constraint = entropy1.table == table.key() && entropy1.seat == 1 @ GameError::WrongAccount)]
    pub entropy1: Box<Account<'info, Entropy>>,
    #[account(mut, constraint = entropy2.table == table.key() && entropy2.seat == 2 @ GameError::WrongAccount)]
    pub entropy2: Box<Account<'info, Entropy>>,
    #[account(mut, constraint = entropy3.table == table.key() && entropy3.seat == 3 @ GameError::WrongAccount)]
    pub entropy3: Box<Account<'info, Entropy>>,
    /// CHECK: pinned address. `oracle::read` checks the owner and contents, and a bad feed
    /// is a missed price, not an error: an error would keep the hand from being voided.
    #[account(address = SOL_USD_FEED)]
    pub feed: UncheckedAccount<'info>,
    /// CHECK: this program's identity PDA, which signs VRF requests
    #[account(address = PROGRAM_IDENTITY)]
    pub program_identity: UncheckedAccount<'info>,
    /// CHECK: the one queue named in `Config` (G12)
    #[account(mut, address = config.oracle_queue)]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: pinned address
    #[account(address = VRF_PROGRAM_ID)]
    pub vrf_program: UncheckedAccount<'info>,
    /// CHECK: pinned address
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Nothing,
    /// The table stays empty-handed for now.
    Idle,
    StartHand,
    /// Too few players submitted, or the VRF program keeps refusing the request.
    GiveUpSeeding,
    RequestDeal,
    DealTimedOut,
    ActionTimedOut,
    Capture(Quote),
    Void,
    Settle,
}

/// Anyone. With the right accounts it returns `Ok` even if nothing is due, because Hydra
/// moves a crank on only after a success. The one error it cannot avoid is the VRF
/// program refusing a request, and `GiveUpSeeding` ends that.
pub fn advance(ctx: Context<Advance>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let step = ctx.accounts.due(now);
    ctx.accounts.run(step, now)
}

/// The wrappers run the same code, but only if `wanted` is the step that is due.
pub fn advance_if(ctx: Context<Advance>, wanted: fn(Step) -> bool) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let step = ctx.accounts.due(now);
    if wanted(step) {
        ctx.accounts.run(step, now)?;
    }
    Ok(())
}

impl Advance<'_> {
    pub fn due(&self, now: i64) -> Step {
        let hand = &self.hand;
        let late = now >= hand.deadline;
        match hand.state {
            STATE_WAITING | STATE_SETTLED if late => {
                // Without a crank the host could start a hand and abandon it when
                // losing (G22). `ensure_crank` is open to anyone.
                let ready = !self.config.paused
                    && !self.table.closed
                    && self.table.crank != Pubkey::default()
                    && self.table.permissions == ALL_PERMISSIONS
                    && self.table.eligible().count_ones() >= 2;
                if ready {
                    Step::StartHand
                } else if hand.state == STATE_SETTLED {
                    Step::Idle
                } else {
                    Step::Nothing
                }
            }
            STATE_SEEDING if late || hand.submitted == hand.eligible => {
                let expired = now >= hand.deadline.saturating_add(REQUEST_PATIENCE_SECS);
                if hand.submitted.count_ones() < 2 || expired {
                    Step::GiveUpSeeding
                } else {
                    Step::RequestDeal
                }
            }
            STATE_DEALING if late => Step::DealTimedOut,
            STATE_BETTING if late => Step::ActionTimedOut,
            STATE_CAPTURE if late => Step::Void,
            STATE_CAPTURE => match in_window(hand.target, oracle::read(&self.feed)) {
                Some(quote) => Step::Capture(quote),
                None => Step::Nothing,
            },
            // Everyone left has shown, or had the time to.
            STATE_REVEAL if late || hand.revealed == hand.dealt_in & !hand.folded => Step::Settle,
            STATE_FOLD_WIN => Step::Settle,
            _ => Step::Nothing,
        }
    }

    pub fn run(&mut self, step: Step, now: i64) -> Result<()> {
        match step {
            Step::Nothing => {}
            Step::Idle => {
                self.hand.state = STATE_WAITING;
                self.hand.deadline = now;
            }
            Step::StartHand => self.start_hand(now),
            Step::GiveUpSeeding => {
                self.count_missed(now);
                self.give_up(now);
            }
            Step::RequestDeal => {
                self.count_missed(now);
                self.request_deal(now)?;
            }
            Step::DealTimedOut => {
                self.hand.failed_deals = self.hand.failed_deals.saturating_add(1);
                if self.hand.failed_deals >= MAX_FAILED_DEALS {
                    self.give_up(now);
                } else {
                    // The entropy window is over, so the next call requests again.
                    self.hand.state = STATE_SEEDING;
                    self.hand.deadline = now;
                }
            }
            Step::ActionTimedOut => self.time_out()?,
            Step::Capture(quote) => self.capture(quote, now)?,
            Step::Void => self.void(now)?,
            Step::Settle => self.settle(now)?,
        }
        Ok(())
    }

    fn start_hand(&mut self, now: i64) {
        self.clear_private();
        let eligible = self.table.eligible();
        let wait = self.table.timers.entropy.into();
        let h = &mut self.hand;
        h.reset();
        h.hand_number = h.hand_number.saturating_add(1);
        h.eligible = eligible;
        h.state = STATE_SEEDING;
        h.deadline = now.saturating_add(wait);
    }

    /// The entropy window is over. Runs once per hand, because a retried deal comes back
    /// here with `failed_deals` set.
    fn count_missed(&mut self, now: i64) {
        let h = &self.hand;
        if h.failed_deals > 0 {
            return;
        }
        for (n, seat) in self.table.seats.iter_mut().enumerate() {
            if h.submitted & bit(n as u8) != 0 {
                seat.missed = 0;
            } else if h.eligible & bit(n as u8) != 0 && !seat.is_empty() {
                seat.missed = seat.missed.saturating_add(1);
                if seat.missed >= MAX_MISSED {
                    seat.sit_out(now);
                }
            }
        }
    }

    /// Back to waiting. No chips are at risk: blinds are posted only in the callback.
    fn give_up(&mut self, now: i64) {
        self.clear_private();
        let wait = self.table.timers.retry.into();
        self.hand.reset();
        self.hand.deadline = now.saturating_add(wait);
    }

    /// Nothing private outlives its hand.
    pub fn clear_private(&mut self) {
        for c in [
            &mut self.cards0,
            &mut self.cards1,
            &mut self.cards2,
            &mut self.cards3,
        ] {
            c.clear();
        }
        for e in [
            &mut self.entropy0,
            &mut self.entropy1,
            &mut self.entropy2,
            &mut self.entropy3,
        ] {
            e.clear();
        }
    }
}

impl Table {
    /// Seats that can play the next hand: taken, not sat out, with enough chips.
    pub fn eligible(&self) -> u8 {
        let mut seats = 0;
        for (n, s) in self.seats.iter().enumerate() {
            if !s.is_empty() && !s.sat_out && s.stack >= self.limits.min_to_deal {
                seats |= bit(n as u8);
            }
        }
        seats
    }
}
