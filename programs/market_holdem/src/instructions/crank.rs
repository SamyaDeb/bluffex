//! The Hydra crank that calls `advance` (doc 05, spike S7).
use super::advance::*;
use crate::{constants::*, errors::GameError, state::*};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::{
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID},
    crank::hydra::{ephemeral as hydra_cpi, find_ephemeral_crank_pda, CreateArgs},
};
use hydra_api::{
    instruction::{SchedMeta, ScheduledIx},
    state::Crank,
};

#[derive(Accounts)]
pub struct CrankPrograms<'info> {
    /// CHECK: pinned address
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub vault: UncheckedAccount<'info>,
    /// CHECK: pinned address
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
    /// CHECK: pinned address
    #[account(address = hydra_api::ephemeral::ID)]
    pub hydra_program: UncheckedAccount<'info>,
}

pub fn require_host(signer: &Signer, table: &Table, config: &Config) -> Result<()> {
    let key = signer.key();
    require!(
        key == table.host || key == config.admin,
        GameError::Unauthorized
    );
    Ok(())
}

pub fn is_live(crank: &UncheckedAccount) -> bool {
    crank.owner.to_bytes() == hydra_api::ephemeral::ID.to_bytes() && !crank.data_is_empty()
}

/// Cancels the crank the table has on record, if it still exists. Its rent goes back to
/// the table.
pub fn cancel_current<'info>(
    table: &mut Account<'info, Table>,
    crank: Option<&UncheckedAccount<'info>>,
    programs: &CrankPrograms<'info>,
) -> Result<()> {
    if table.crank == Pubkey::default() {
        return Ok(());
    }
    let crank = crank.ok_or(GameError::WrongAccount)?;
    require_keys_eq!(crank.key(), table.crank, GameError::WrongAccount);
    if is_live(crank) {
        let info = table.to_account_info();
        let (id, bump) = (table.id.to_le_bytes(), [table.bump]);
        hydra_cpi::cancel(
            &info,
            crank,
            &info,
            &programs.vault,
            &programs.magic_program,
            &[&[TABLE_SEED, &id, &bump]],
        )?;
    }
    table.crank = Pubkey::default();
    Ok(())
}

/// Calls the table has left on its crank; `None` if the crank does not exist.
fn remaining(crank: &UncheckedAccount) -> Option<u64> {
    if !is_live(crank) {
        return None;
    }
    let data = crank.try_borrow_data().ok()?;
    let at = core::mem::offset_of!(Crank, remaining);
    let word = data.get(at..at.checked_add(8)?)?.try_into().ok()?;
    Some(u64::from_le_bytes(word))
}

#[derive(Accounts)]
pub struct Schedule<'info> {
    pub signer: Signer<'info>,
    /// The accounts the crank will pass to `advance`, checked the same way.
    pub advance: Advance<'info>,
    /// CHECK: the table's crank so far, if it has one; checked in `cancel_current`
    #[account(mut)]
    pub old_crank: Option<UncheckedAccount<'info>>,
    /// CHECK: the new crank's PDA, checked in `create`
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    pub programs: CrankPrograms<'info>,
}

/// Host or admin. Replaces the table's crank, between hands or when the hand is stuck:
/// either of them may be playing, and a hand without a crank is void (G22).
pub fn schedule(ctx: Context<Schedule>, seed: [u8; 32]) -> Result<()> {
    let a = ctx.accounts;
    require_host(&a.signer, &a.advance.table, &a.advance.config)?;
    let hand = &a.advance.hand;
    let stuck_from = hand.deadline.saturating_add(STUCK_AFTER_SECS);
    require!(
        hand.between_hands() || Clock::get()?.unix_timestamp >= stuck_from,
        GameError::WrongState
    );
    a.replace(seed)
}

/// Anyone. Acts only if the table's crank is missing or has run out.
pub fn ensure_crank(ctx: Context<Schedule>, seed: [u8; 32]) -> Result<()> {
    let a = ctx.accounts;
    let current = a.advance.table.crank;
    if current != Pubkey::default() {
        let old = a.old_crank.as_ref().ok_or(GameError::WrongAccount)?;
        require_keys_eq!(old.key(), current, GameError::WrongAccount);
        if remaining(old).is_some_and(|n| n > 0) {
            return Ok(());
        }
    }
    a.replace(seed)
}

impl Schedule<'_> {
    /// The table PDA is both payer and cancel authority, so a cancel returns the rent to
    /// it. Hydra binds the crank's address to its payer, so nobody can take a seed first.
    fn replace(&mut self, seed: [u8; 32]) -> Result<()> {
        let v = &mut self.advance;
        require!(!v.table.closed, GameError::TableClosed);
        cancel_current(&mut v.table, self.old_crank.as_ref(), &self.programs)?;

        let table = v.table.key();
        let (expected, _) = find_ephemeral_crank_pda(&table.to_bytes(), &seed);
        require!(
            self.crank.key().to_bytes() == expected.to_bytes(),
            GameError::WrongAccount
        );
        let metas: Vec<SchedMeta> = crate::accounts::Advance {
            config: v.config.key(),
            table,
            hand: v.hand.key(),
            house: v.house.key(),
            season: v.season.key(),
            cards0: v.cards0.key(),
            cards1: v.cards1.key(),
            cards2: v.cards2.key(),
            cards3: v.cards3.key(),
            entropy0: v.entropy0.key(),
            entropy1: v.entropy1.key(),
            entropy2: v.entropy2.key(),
            entropy3: v.entropy3.key(),
            feed: v.feed.key(),
            program_identity: v.program_identity.key(),
            oracle_queue: v.oracle_queue.key(),
            vrf_program: v.vrf_program.key(),
            slot_hashes: v.slot_hashes.key(),
            system_program: v.system_program.key(),
        }
        .to_account_metas(None)
        .into_iter()
        .map(|m| SchedMeta {
            pubkey: m.pubkey.to_bytes(),
            is_writable: m.is_writable,
        })
        .collect();
        let (id, bump) = (v.table.id.to_le_bytes(), [v.table.bump]);
        hydra_cpi::create(
            &v.table.to_account_info(),
            &self.crank,
            &self.programs.vault,
            &self.programs.magic_program,
            &CreateArgs {
                seed,
                authority: table.to_bytes(),
                start_slot: Clock::get()?.slot.saturating_add(CRANK_INTERVAL_SLOTS),
                interval_slots: CRANK_INTERVAL_SLOTS,
                remaining: 0, // Hydra reads this as "until cancelled"
                priority_tip: 0,
                cu_limit: CRANK_CU_LIMIT,
                scheduled: &[ScheduledIx {
                    program_id: crate::ID.to_bytes(),
                    metas: &metas,
                    data: crate::instruction::Advance::DISCRIMINATOR,
                }],
            },
            &[&[TABLE_SEED, &id, &bump]],
        )?;
        v.table.crank = self.crank.key();
        Ok(())
    }
}

#[derive(Accounts)]
pub struct CancelCrank<'info> {
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut)]
    pub table: Box<Account<'info, Table>>,
    #[account(constraint = hand.table == table.key() @ GameError::WrongAccount)]
    pub hand: Box<Account<'info, Hand>>,
    /// CHECK: checked in `cancel_current`
    #[account(mut)]
    pub crank: UncheckedAccount<'info>,
    pub programs: CrankPrograms<'info>,
}

/// Host or admin, between hands only (G22).
pub fn cancel_crank(ctx: Context<CancelCrank>) -> Result<()> {
    let a = ctx.accounts;
    require_host(&a.signer, &a.table, &a.config)?;
    require!(a.hand.between_hands(), GameError::WrongState);
    cancel_current(&mut a.table, Some(&a.crank), &a.programs)
}
