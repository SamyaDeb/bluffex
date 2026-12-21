//! PER permissions. A permission stops ordinary reads, not guessing (doc 05).
use anchor_lang::{
    prelude::*,
    system_program::{transfer, Transfer},
};
use ephemeral_rollups_sdk::{
    access_control::{
        instructions::{CreateEphemeralPermissionCpi, UpdateEphemeralPermissionCpi},
        structs::{
            EphemeralMembersArgs, EphemeralPermission, Member, TX_BALANCES_FLAG, TX_LOGS_FLAG,
            TX_MESSAGE_FLAG,
        },
    },
    consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
    ephemeral_accounts::rent as ephemeral_rent,
};

/// Programs and vault every permission change needs.
#[derive(Accounts)]
pub struct PermissionPrograms<'info> {
    /// CHECK: pinned address
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: pinned address
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: pinned address
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

/// By owner and data, never by lamports: anyone can send lamports to the address.
pub fn exists(permission: &UncheckedAccount) -> bool {
    *permission.owner == PERMISSION_PROGRAM_ID && !permission.data_is_empty()
}

/// The wallet and its session key, if it has one. With no wallet: nobody.
pub fn members(wallet: &Pubkey, session: &Pubkey) -> Vec<Member> {
    let flags = TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG;
    let mut list = Vec::with_capacity(2);
    for &pubkey in [wallet, session] {
        if pubkey != Pubkey::default() && list.iter().all(|m: &Member| m.pubkey != pubkey) {
            list.push(Member { flags, pubkey });
        }
    }
    list
}

impl<'info> PermissionPrograms<'info> {
    /// `account` pays from the lamports `fund` gave it, and signs with `seeds`.
    pub fn create(
        &self,
        account: AccountInfo<'info>,
        permission: &UncheckedAccount<'info>,
        members: Vec<Member>,
        seeds: &[&[u8]],
    ) -> Result<()> {
        CreateEphemeralPermissionCpi {
            payer: account.clone(),
            permissioned_account: account,
            permission: permission.to_account_info(),
            vault: self.ephemeral_vault.to_account_info(),
            magic_program: self.magic_program.to_account_info(),
            permission_program: self.permission_program.to_account_info(),
            args: EphemeralMembersArgs {
                is_private: true,
                members,
            },
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }

    /// Replaces the whole member list.
    pub fn update(
        &self,
        account: AccountInfo<'info>,
        permission: &UncheckedAccount<'info>,
        members: Vec<Member>,
        seeds: &[&[u8]],
    ) -> Result<()> {
        UpdateEphemeralPermissionCpi {
            payer: account.clone(),
            permissioned_account: account.clone(),
            permission: permission.to_account_info(),
            vault: self.ephemeral_vault.to_account_info(),
            magic_program: self.magic_program.to_account_info(),
            permission_program: self.permission_program.to_account_info(),
            authority: account,
            authority_is_signer: false,
            args: EphemeralMembersArgs {
                is_private: true,
                members,
            },
        }
        .invoke_signed(&[seeds])?;
        Ok(())
    }
}

/// Base: rent for a permission with two members, the owner and the session key.
pub fn fund<'info>(
    system_program: &Program<'info, System>,
    payer: &Signer<'info>,
    account: AccountInfo<'info>,
) -> Result<()> {
    send(
        system_program,
        payer,
        account,
        ephemeral_rent(EphemeralPermission::size_of(2) as u32),
    )
}

pub fn send<'info>(
    system_program: &Program<'info, System>,
    payer: &Signer<'info>,
    to: AccountInfo<'info>,
    lamports: u64,
) -> Result<()> {
    let accounts = Transfer {
        from: payer.to_account_info(),
        to,
    };
    transfer(CpiContext::new(system_program.key(), accounts), lamports)
}
