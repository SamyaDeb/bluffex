//! Who may act for a player: the wallet, or the session key registered for it.
use crate::errors::GameError;
use anchor_lang::prelude::*;
use session_keys::SessionTokenV2;

/// Accepts the wallet itself, or `session` with an unexpired token. Any other session
/// key is refused even if its token is valid, so replacing the key cuts it off at once.
pub fn require_player(
    signer: &Signer,
    wallet: &Pubkey,
    session: &Pubkey,
    token: Option<&Account<SessionTokenV2>>,
) -> Result<()> {
    require_keys_neq!(*wallet, Pubkey::default(), GameError::Unauthorized);
    if signer.key() == *wallet {
        return Ok(());
    }
    require_keys_neq!(*session, Pubkey::default(), GameError::Unauthorized);
    require_keys_eq!(signer.key(), *session, GameError::Unauthorized);
    let token = token.ok_or(GameError::BadSession)?;
    let ok = token.authority == *wallet
        && token.target_program == crate::ID
        && token.session_signer == *session
        && !token.is_expired()?;
    require!(ok, GameError::BadSession);
    Ok(())
}
