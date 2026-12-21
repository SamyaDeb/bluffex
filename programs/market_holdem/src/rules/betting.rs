//! Blinds, turn order, legal actions, rounds, price captures and timeouts.

use super::{add, get, set, sub, Config, Result, RulesError, SeatMask, MAX_SEATS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Street {
    Preflop,
    Flop,
    Turn,
    River,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Action {
    Fold,
    Check,
    Call,
    Bet,
    Raise,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    /// A betting round is open.
    Betting,
    /// Betting is closed until the next price is captured.
    Capture,
    Showdown,
    FoldWin,
    Void,
}

/// P0 is the open, P3 the close.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PriceKey {
    P0,
    P1,
    P2,
    P3,
}

/// Captured prices, as integers with exponent -8.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Prices {
    pub p0: Option<i64>,
    pub p1: Option<i64>,
    pub p2: Option<i64>,
    pub p3: Option<i64>,
}

impl Prices {
    pub const fn get(&self, key: PriceKey) -> Option<i64> {
        match key {
            PriceKey::P0 => self.p0,
            PriceKey::P1 => self.p1,
            PriceKey::P2 => self.p2,
            PriceKey::P3 => self.p3,
        }
    }
}

/// What the seat to act may do. All false or `None` for anyone else.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct LegalActions {
    pub fold: bool,
    pub check: bool,
    /// Amount the call adds.
    pub call: Option<u64>,
    /// Round total after betting.
    pub bet: Option<u64>,
    /// Round total after raising ("Raise to n").
    pub raise: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Uncalled {
    pub seat: u8,
    pub amount: u64,
}

/// Two timeouts in a row sit a player out after the hand.
pub const TIMEOUTS_TO_SIT_OUT: u8 = 2;

/// One hand from the blinds to the end of betting. `payout::settle` pays it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Hand {
    pub config: Config,
    pub dealt_in: SeatMask,
    pub folded: SeatMask,
    /// Seats that have acted since the last bet or raise.
    pub acted: SeatMask,
    pub button: u8,
    pub small_blind_seat: u8,
    pub big_blind_seat: u8,
    pub street: Street,
    pub phase: Phase,
    /// Seat to act while betting is open.
    pub actor: Option<u8>,
    /// Highest round contribution.
    pub current_bet: u64,
    pub bets_this_round: u8,
    /// Chips behind, not counting this hand's contributions.
    pub stacks: [u64; MAX_SEATS],
    pub committed_hand: [u64; MAX_SEATS],
    pub committed_round: [u64; MAX_SEATS],
    pub prices: Prices,
    /// Part of the winner's bet that nobody called, already back in their stack.
    pub uncalled: Option<Uncalled>,
    /// Timeouts in a row per seat. Carries over from one hand to the next.
    pub timeouts: [u8; MAX_SEATS],
    /// Seats that timed out twice in a row and sit out after this hand.
    pub sit_out: SeatMask,
}

/// A successful action: the new state and the chips it moved from stack to pot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Applied {
    pub hand: Hand,
    pub added: u64,
}

impl Hand {
    /// Posts the blinds and opens pre-flop betting. `timeouts` comes from the
    /// previous hand's state, or zeros.
    pub fn start(
        config: Config,
        dealt_in: SeatMask,
        button: u8,
        stacks: [u64; MAX_SEATS],
        timeouts: [u8; MAX_SEATS],
    ) -> Result<Self> {
        config.validate()?;
        if dealt_in.len() < 2 {
            return Err(RulesError::NotEnoughPlayers);
        }
        if !dealt_in.contains(button) {
            return Err(RulesError::ButtonNotDealtIn);
        }
        for seat in dealt_in.clockwise_from(button) {
            if get(&stacks, seat)? < config.min_to_deal {
                return Err(RulesError::StackTooSmall);
            }
        }
        let next = |from| {
            dealt_in
                .next_after(from)
                .ok_or(RulesError::NotEnoughPlayers)
        };
        // Heads-up the button posts the small blind, so it also acts first pre-flop.
        let small_blind_seat = if dealt_in.len() == 2 {
            button
        } else {
            next(button)?
        };
        let big_blind_seat = next(small_blind_seat)?;
        let mut hand = Self {
            config,
            dealt_in,
            folded: SeatMask::EMPTY,
            acted: SeatMask::EMPTY,
            button,
            small_blind_seat,
            big_blind_seat,
            street: Street::Preflop,
            phase: Phase::Betting,
            actor: Some(next(big_blind_seat)?),
            current_bet: config.big_blind,
            bets_this_round: 1, // the big blind
            stacks,
            committed_hand: [0; MAX_SEATS],
            committed_round: [0; MAX_SEATS],
            prices: Prices::default(),
            uncalled: None,
            timeouts,
            sit_out: SeatMask::EMPTY,
        };
        hand.commit(small_blind_seat, config.small_blind)?;
        hand.commit(big_blind_seat, config.big_blind)?;
        Ok(hand)
    }

    /// Seats still in the hand.
    pub fn active(&self) -> SeatMask {
        self.dealt_in.without(self.folded)
    }

    pub fn pot(&self) -> Result<u64> {
        self.committed_hand
            .iter()
            .try_fold(0, |sum, &c| add(sum, c))
    }

    fn bet_size(&self) -> u64 {
        match self.street {
            Street::Preflop | Street::Flop => self.config.small_bet,
            Street::Turn | Street::River => self.config.big_bet,
        }
    }

    pub fn legal_actions(&self, seat: u8) -> Result<LegalActions> {
        if self.phase != Phase::Betting || self.actor != Some(seat) {
            return Ok(LegalActions::default());
        }
        let to_call = sub(self.current_bet, get(&self.committed_round, seat)?)?;
        let next_total = add(self.current_bet, self.bet_size())?;
        let opened = self.bets_this_round > 0;
        let capped = self.bets_this_round >= self.config.max_bets_per_round;
        Ok(LegalActions {
            fold: true,
            check: to_call == 0,
            call: (to_call > 0).then_some(to_call),
            bet: (!opened).then_some(next_total),
            raise: (opened && !capped).then_some(next_total),
        })
    }

    /// An action the player chose. It ends their run of timeouts.
    pub fn apply(&self, seat: u8, action: Action) -> Result<Applied> {
        let mut applied = self.act(seat, action)?;
        set(&mut applied.hand.timeouts, seat, 0)?;
        Ok(applied)
    }

    /// The actor's time ran out: check if that is legal, otherwise fold.
    pub fn timeout(&self) -> Result<Applied> {
        let seat = self.actor.ok_or(RulesError::BettingClosed)?;
        let action = if self.legal_actions(seat)?.check {
            Action::Check
        } else {
            Action::Fold
        };
        let mut applied = self.act(seat, action)?;
        let count = get(&self.timeouts, seat)?.saturating_add(1);
        set(&mut applied.hand.timeouts, seat, count)?;
        if count >= TIMEOUTS_TO_SIT_OUT {
            applied.hand.sit_out = applied.hand.sit_out.with(seat);
        }
        Ok(applied)
    }

    fn act(&self, seat: u8, action: Action) -> Result<Applied> {
        if self.phase != Phase::Betting {
            return Err(RulesError::BettingClosed);
        }
        if self.actor != Some(seat) {
            return Err(RulesError::NotYourTurn);
        }
        let legal = self.legal_actions(seat)?;
        let mut hand = *self;
        let mut added = 0;
        match action {
            Action::Fold => hand.folded = hand.folded.with(seat),
            Action::Check if legal.check => {}
            Action::Check => return Err(RulesError::IllegalAction),
            Action::Call => added = legal.call.ok_or(RulesError::IllegalAction)?,
            Action::Bet | Action::Raise => {
                let total = if action == Action::Bet {
                    legal.bet
                } else {
                    legal.raise
                }
                .ok_or(RulesError::IllegalAction)?;
                added = sub(total, get(&self.committed_round, seat)?)?;
                hand.current_bet = total;
                hand.bets_this_round = hand
                    .bets_this_round
                    .checked_add(1)
                    .ok_or(RulesError::Overflow)?;
                hand.acted = SeatMask::EMPTY; // everyone else must act again
            }
        }
        hand.commit(seat, added)?;
        hand.acted = hand.acted.with(seat);
        hand.advance_turn(seat)?;
        Ok(Applied { hand, added })
    }

    /// After `seat` acted: end the hand, close the round, or pass the turn.
    fn advance_turn(&mut self, seat: u8) -> Result<()> {
        let active = self.active();
        if active.len() == 1 {
            let winner = active.next_after(seat).ok_or(RulesError::InvalidSeat)?;
            return self.win_by_fold(winner);
        }
        let mut round_done = true;
        for s in active.clockwise_from(seat) {
            round_done &=
                self.acted.contains(s) && get(&self.committed_round, s)? == self.current_bet;
        }
        if round_done {
            self.actor = None;
            self.phase = if self.street == Street::River {
                Phase::Showdown
            } else {
                Phase::Capture
            };
        } else {
            self.actor = active.next_after(seat);
        }
        Ok(())
    }

    /// Returns the part of the winner's bet above everyone else's round
    /// contribution, including players who folded.
    fn win_by_fold(&mut self, winner: u8) -> Result<()> {
        let mut matched = 0;
        for s in self
            .dealt_in
            .clockwise_from(winner)
            .filter(|&s| s != winner)
        {
            matched = matched.max(get(&self.committed_round, s)?);
        }
        let bet = get(&self.committed_round, winner)?;
        let amount = bet.saturating_sub(matched);
        if amount > 0 {
            set(&mut self.committed_round, winner, matched)?;
            let in_hand = sub(get(&self.committed_hand, winner)?, amount)?;
            set(&mut self.committed_hand, winner, in_hand)?;
            let stack = add(get(&self.stacks, winner)?, amount)?;
            set(&mut self.stacks, winner, stack)?;
            self.uncalled = Some(Uncalled {
                seat: winner,
                amount,
            });
        }
        self.phase = Phase::FoldWin;
        self.actor = None;
        Ok(())
    }

    fn commit(&mut self, seat: u8, amount: u64) -> Result<()> {
        let stack = get(&self.stacks, seat)?;
        let left = stack.checked_sub(amount).ok_or(RulesError::StackTooSmall)?;
        set(&mut self.stacks, seat, left)?;
        let in_hand = add(get(&self.committed_hand, seat)?, amount)?;
        set(&mut self.committed_hand, seat, in_hand)?;
        let in_round = add(get(&self.committed_round, seat)?, amount)?;
        set(&mut self.committed_round, seat, in_round)
    }

    /// The price the hand is waiting for, if betting is closed for a capture.
    pub fn next_capture(&self) -> Option<PriceKey> {
        if self.phase != Phase::Capture {
            return None;
        }
        match self.street {
            Street::Preflop if self.prices.p0.is_none() => Some(PriceKey::P0),
            Street::Preflop => Some(PriceKey::P1),
            Street::Flop => Some(PriceKey::P2),
            Street::Turn => Some(PriceKey::P3),
            Street::River => None,
        }
    }

    /// Writes a price, once and in order. P0 leaves betting closed; P1, P2 and P3
    /// open flop, turn and river betting.
    pub fn capture(&self, key: PriceKey, price: i64) -> Result<Self> {
        if self.prices.get(key).is_some() {
            return Err(RulesError::PriceAlreadyCaptured);
        }
        let expected = self.next_capture().ok_or(RulesError::NotAwaitingCapture)?;
        if key != expected {
            return Err(RulesError::CaptureOutOfOrder);
        }
        if price <= 0 {
            return Err(RulesError::InvalidPrice);
        }
        let mut hand = *self;
        hand.street = match key {
            PriceKey::P0 => {
                hand.prices.p0 = Some(price);
                return Ok(hand);
            }
            PriceKey::P1 => {
                hand.prices.p1 = Some(price);
                Street::Flop
            }
            PriceKey::P2 => {
                hand.prices.p2 = Some(price);
                Street::Turn
            }
            PriceKey::P3 => {
                hand.prices.p3 = Some(price);
                Street::River
            }
        };
        hand.phase = Phase::Betting;
        hand.current_bet = 0;
        hand.bets_this_round = 0;
        hand.committed_round = [0; MAX_SEATS];
        hand.acted = SeatMask::EMPTY;
        hand.actor = hand.active().next_after(hand.button);
        Ok(hand)
    }

    /// The capture this hand is waiting for was missed.
    pub fn void(&self) -> Result<Self> {
        if self.phase != Phase::Capture {
            return Err(RulesError::NotAwaitingCapture);
        }
        let mut hand = *self;
        hand.phase = Phase::Void;
        Ok(hand)
    }
}
