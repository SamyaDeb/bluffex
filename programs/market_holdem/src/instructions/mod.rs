pub mod admin;
pub mod advance;
pub mod crank;
pub mod custody;
pub mod deal;
pub mod play;
pub mod table;

pub use admin::*;
pub use advance::*;
pub use crank::*;
pub use custody::*;
pub use deal::*;
pub use play::*;
pub use table::*;

use crate::{constants::CONFIG_SEED, errors::GameError, state::Config};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::{anchor::delegate, cpi::DelegateConfig};

/// Every delegation. The validator comes from `Config` and nowhere else (G11).
#[delegate]
#[derive(Accounts)]
pub struct Delegate<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: `run` checks the address against the seeds of one of this program's PDAs
    #[account(mut, del)]
    pub target: UncheckedAccount<'info>,
}

impl<'info> Delegate<'info> {
    fn run(ctx: &Context<'info, Self>, seeds: &[&[u8]]) -> Result<()> {
        require!(
            ctx.remaining_accounts.is_empty(),
            GameError::UnexpectedAccount
        );
        let a = &ctx.accounts;
        let (expected, _) = Pubkey::find_program_address(seeds, &crate::ID);
        require_keys_eq!(a.target.key(), expected, GameError::WrongAccount);
        let config = DelegateConfig {
            // Never commit on a timer: that would publish private accounts.
            commit_frequency_ms: u32::MAX,
            validator: Some(a.config.validator),
        };
        a.delegate_target(&a.payer, seeds, config)?;
        Ok(())
    }
}
