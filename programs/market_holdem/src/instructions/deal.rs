//! Entropy, the VRF request and the sealed deal (doc 03, "Fair dealing").
use super::advance::{Advance, IDENTITY_PDA, PROGRAM_IDENTITY};
use crate::{
    auth::require_player,
    constants::*,
    convert,
    errors::GameError,
    rules::{betting, deck, next_button, MAX_SEATS},
    seal::seal,
    state::*,
};
use anchor_lang::{prelude::*, solana_program::program::invoke_signed};
use ephemeral_rollups_sdk::{
    anchor::vrf_callback,
    vrf::{
        consts::IDENTITY,
        instructions::{create_request_randomness_ix_const, RequestRandomnessParams},
        types::SerializableAccountMeta,
    },
};
use session_keys::SessionTokenV2;
use solana_sha256_hasher::hashv;

// ---------- Entropy ----------

#[derive(Accounts)]
pub struct SubmitEntropy<'info> {
    pub signer: Signer<'info>,
    pub table: Box<Account<'info, Table>>,
    #[account(mut, constraint = hand.table == table.key() @ GameError::WrongAccount)]
    pub hand: Box<Account<'info, Hand>>,
    #[account(mut, constraint = entropy.table == table.key() @ GameError::WrongAccount)]
    pub entropy: Box<Account<'info, Entropy>>,
    pub session_token: Option<Box<Account<'info, SessionTokenV2>>>,
}

/// Once per hand, and only while the window is open. A retried deal keeps the entropy it
/// already has.
pub fn submit_entropy(ctx: Context<SubmitEntropy>, bytes: [u8; 32]) -> Result<()> {
    let a = ctx.accounts;
    let number = a.entropy.seat;
    let seat = a
        .table
        .seats
        .get(usize::from(number))
        .ok_or(GameError::WrongAccount)?;
    require_player(
        &a.signer,
        &seat.wallet,
        &seat.session,
        a.session_token.as_deref(),
    )?;
    require!(
        a.hand.state == STATE_SEEDING && a.hand.failed_deals == 0,
        GameError::WrongState
    );
    require!(
        Clock::get()?.unix_timestamp < a.hand.deadline,
        GameError::TooLate
    );
    require!(a.hand.eligible & bit(number) != 0, GameError::NotEligible);
    require!(a.hand.submitted & bit(number) == 0, GameError::AlreadyUsed);
    a.entropy.bytes = bytes;
    a.entropy.hand_number = a.hand.hand_number;
    a.hand.submitted |= bit(number);
    Ok(())
}

// ---------- VRF request ----------

impl Advance<'_> {
    /// The table PDA pays and the program identity signs, so the SDK's `invoke_signed_vrf`
    /// (which signs with the identity only) cannot be used.
    pub(super) fn request_deal(&mut self, now: i64) -> Result<()> {
        let request_no = self.hand.request_no.saturating_add(1);
        let table = self.table.key();
        let meta = |pubkey: Pubkey, is_writable: bool| SerializableAccountMeta {
            pubkey,
            is_signer: false,
            is_writable,
        };
        let request = create_request_randomness_ix_const(
            RequestRandomnessParams {
                payer: table,
                oracle_queue: self.oracle_queue.key(),
                callback_program_id: crate::ID,
                callback_discriminator: crate::instruction::DealCallback::DISCRIMINATOR.to_vec(),
                caller_seed: hashv(&[
                    table.as_ref(),
                    &self.hand.hand_number.to_le_bytes(),
                    &request_no.to_le_bytes(),
                ])
                .to_bytes(),
                // Same order as `DealCallback`, after the identity the VRF program adds.
                accounts_metas: Some(vec![
                    meta(table, true),
                    meta(self.hand.key(), true),
                    meta(self.cards0.key(), true),
                    meta(self.cards1.key(), true),
                    meta(self.cards2.key(), true),
                    meta(self.cards3.key(), true),
                    meta(self.entropy0.key(), false),
                    meta(self.entropy1.key(), false),
                    meta(self.entropy2.key(), false),
                    meta(self.entropy3.key(), false),
                ]),
                callback_args: Some(request_no.to_le_bytes().to_vec()),
            },
            PROGRAM_IDENTITY,
        );
        let (id, bump) = (self.table.id.to_le_bytes(), [self.table.bump]);
        invoke_signed(
            &request,
            &[
                self.table.to_account_info(),
                self.program_identity.to_account_info(),
                self.oracle_queue.to_account_info(),
                self.system_program.to_account_info(),
                self.slot_hashes.to_account_info(),
            ],
            &[&[TABLE_SEED, &id, &bump], &[IDENTITY, &[IDENTITY_PDA.1]]],
        )?;
        let wait = self.table.timers.deal.into();
        self.hand.request_no = request_no;
        self.hand.state = STATE_DEALING;
        self.hand.deadline = now.saturating_add(wait);
        Ok(())
    }
}

// ---------- VRF callback ----------

#[vrf_callback]
#[derive(Accounts)]
pub struct DealCallback<'info> {
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    #[account(mut, constraint = hand.table == table.key() @ GameError::WrongAccount)]
    pub hand: Box<Account<'info, Hand>>,
    #[account(mut, constraint = cards0.table == table.key() && cards0.seat == 0 @ GameError::WrongAccount)]
    pub cards0: Box<Account<'info, HoleCards>>,
    #[account(mut, constraint = cards1.table == table.key() && cards1.seat == 1 @ GameError::WrongAccount)]
    pub cards1: Box<Account<'info, HoleCards>>,
    #[account(mut, constraint = cards2.table == table.key() && cards2.seat == 2 @ GameError::WrongAccount)]
    pub cards2: Box<Account<'info, HoleCards>>,
    #[account(mut, constraint = cards3.table == table.key() && cards3.seat == 3 @ GameError::WrongAccount)]
    pub cards3: Box<Account<'info, HoleCards>>,
    #[account(constraint = entropy0.table == table.key() && entropy0.seat == 0 @ GameError::WrongAccount)]
    pub entropy0: Box<Account<'info, Entropy>>,
    #[account(constraint = entropy1.table == table.key() && entropy1.seat == 1 @ GameError::WrongAccount)]
    pub entropy1: Box<Account<'info, Entropy>>,
    #[account(constraint = entropy2.table == table.key() && entropy2.seat == 2 @ GameError::WrongAccount)]
    pub entropy2: Box<Account<'info, Entropy>>,
    #[account(constraint = entropy3.table == table.key() && entropy3.seat == 3 @ GameError::WrongAccount)]
    pub entropy3: Box<Account<'info, Entropy>>,
}

/// The VRF program sends `discriminator || randomness[32] || callback_args`, so the
/// request number comes second. A late or repeated callback changes nothing. The seed,
/// deck and salts exist only in this function's memory.
pub fn deal_callback(
    ctx: Context<DealCallback>,
    randomness: [u8; 32],
    request_no: u64,
) -> Result<()> {
    let a = ctx.accounts;
    if a.hand.state != STATE_DEALING || a.hand.request_no != request_no {
        return Ok(());
    }
    let sha256 = |parts: &[&[u8]]| hashv(parts).to_bytes();
    let table = a.table.key().to_bytes();
    let hand_number = a.hand.hand_number;

    // Doc 03, "Seed, exactly".
    let number = hand_number.to_le_bytes();
    let dealt_in = convert::mask(a.hand.submitted)?;
    let mut parts: [&[u8]; MAX_SEATS + 3] = [&[]; MAX_SEATS + 3];
    parts[0] = &randomness;
    for (i, e) in [&a.entropy0, &a.entropy1, &a.entropy2, &a.entropy3]
        .into_iter()
        .enumerate()
    {
        if dealt_in.contains(i as u8) {
            require!(e.hand_number == hand_number, GameError::WrongState);
            parts[1 + i] = &e.bytes; // an empty slice adds nothing to the hash
        }
    }
    parts[MAX_SEATS + 1] = &table;
    parts[MAX_SEATS + 2] = &number;
    let seed = sha256(&parts);

    let order = deck::shuffled_deck(&seed, &sha256).map_err(GameError::from)?;
    let button = next_button(dealt_in, a.table.button).map_err(GameError::from)?;
    let hands = deck::deal(&order, dealt_in, button).map_err(GameError::from)?;
    let started = betting::Hand::start(
        a.table.limits.into(),
        dealt_in,
        button,
        a.table.seats.map(|s| s.stack),
        a.table.seats.map(|s| s.timeouts),
    )
    .map_err(GameError::from)?;

    for (i, c) in [&mut a.cards0, &mut a.cards1, &mut a.cards2, &mut a.cards3]
        .into_iter()
        .enumerate()
    {
        c.clear();
        if let Some(cards) = hands[i] {
            let key = &a.table.seats[i].seal_key;
            let s =
                seal(&seed, &table, hand_number, i as u8, key, cards).ok_or(GameError::BadKey)?;
            c.hand_number = hand_number;
            c.ephemeral_key = s.ephemeral_key;
            c.sealed = s.sealed;
            a.hand.open[i] = s.open;
        }
    }

    convert::store(&started, &mut a.table, &mut a.hand)?;
    a.table.button = button;
    a.hand.commitment = deck::commitment(&order, &seed, &sha256);
    a.hand.last_result = LastResult::default();
    let wait = a.table.timers.action.into();
    a.hand.deadline = Clock::get()?.unix_timestamp.saturating_add(wait);
    Ok(())
}
