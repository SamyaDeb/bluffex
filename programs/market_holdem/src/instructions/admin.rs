//! Setup and pause. Base layer.
use super::Delegate;
use crate::{
    constants::*, errors::GameError, program::MarketHoldem, rules, season::Season, state::*,
};
use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, Token, TokenAccount};

#[derive(Accounts)]
pub struct InitConfig<'info> {
    /// The program's upgrade authority, which becomes the admin (G19).
    pub authority: Signer<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ GameError::NotUpgradeAuthority)]
    pub program: Program<'info, MarketHoldem>,
    #[account(constraint = program_data.upgrade_authority_address == Some(authority.key()) @ GameError::NotUpgradeAuthority)]
    pub program_data: Box<Account<'info, ProgramData>>,
    #[account(init, payer = payer, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(constraint = mint.decimals == MINT_DECIMALS @ GameError::WrongMint)]
    pub mint: Box<Account<'info, Mint>>,
    /// Holds every player's tokens. It is its own authority and is never delegated.
    #[account(init, payer = payer, seeds = [ESCROW_SEED], bump, token::mint = mint, token::authority = escrow)]
    pub escrow: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = payer, seeds = [HOUSE_VAULT_SEED], bump, token::mint = mint, token::authority = authority)]
    pub house_vault: Box<Account<'info, TokenAccount>>,
    #[account(init, payer = payer, space = 8 + HouseLedger::INIT_SPACE, seeds = [HOUSE_SEED], bump)]
    pub house: Box<Account<'info, HouseLedger>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn init_config(
    ctx: Context<InitConfig>,
    bot_operator: Pubkey,
    validator: Pubkey,
    oracle_queue: Pubkey,
) -> Result<()> {
    for key in [bot_operator, validator, oracle_queue] {
        require_keys_neq!(key, Pubkey::default(), GameError::WrongAccount);
    }
    let limits = rules::Config::default();
    limits.validate().map_err(GameError::from)?;
    ctx.accounts.config.set_inner(Config {
        admin: ctx.accounts.authority.key(),
        bot_operator,
        mint: ctx.accounts.mint.key(),
        validator,
        oracle_queue,
        limits: limits.into(),
        timers: Timers::default(),
        paused: false,
        bump: ctx.bumps.config,
    });
    Ok(())
}

pub fn delegate_house<'info>(ctx: Context<'info, Delegate<'info>>) -> Result<()> {
    Delegate::run(&ctx, &[HOUSE_SEED])
}

#[derive(Accounts)]
pub struct InitSeason<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(init, payer = payer, space = Season::SPACE, seeds = [SEASON_SEED], bump)]
    pub season: AccountLoader<'info, Season>,
    pub system_program: Program<'info, System>,
}

/// Anyone, once: there is one season, and it starts empty.
pub fn init_season(ctx: Context<InitSeason>) -> Result<()> {
    ctx.accounts.season.load_init()?;
    Ok(())
}

pub fn delegate_season<'info>(ctx: Context<'info, Delegate<'info>>) -> Result<()> {
    Delegate::run(&ctx, &[SEASON_SEED])
}

#[derive(Accounts)]
pub struct SetPause<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ GameError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
}

/// Stops new tables and new hands. Settling and withdrawing keep working.
pub fn set_pause(ctx: Context<SetPause>, paused: bool) -> Result<()> {
    ctx.accounts.config.paused = paused;
    Ok(())
}
