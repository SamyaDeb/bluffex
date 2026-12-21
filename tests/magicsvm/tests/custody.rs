//! Phase 3: config, custody and sessions. Doc 08 integration items 5 and 6.
mod common;

use common::*;
use {
    anchor_lang::{prelude::Pubkey, system_program},
    magicsvm::{MagicSVM, TransactionTarget},
    market_holdem::{accounts, instruction, state::*},
    solana_instruction::{AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_native_token::LAMPORTS_PER_SOL,
    solana_signer::Signer,
};

#[test]
fn only_the_upgrade_authority_creates_the_config() {
    let mut w = boot();
    let (admin, sponsor, stranger) = (w.admin.insecure_clone(), w.sponsor.insecure_clone(), Keypair::new());
    let i = w.init_config_ix(&pk(&stranger));
    w.refuse(BASE, &[&sponsor, &stranger], i, "NotUpgradeAuthority");

    // ProgramData of another program, with the stranger as its authority.
    let mut i = w.init_config_ix(&pk(&stranger));
    let mut fake = w.svm.base().get_account(&ad(&program_data_key())).unwrap();
    fake.data[13..45].copy_from_slice(stranger.pubkey().as_ref());
    let key = Keypair::new().pubkey();
    w.svm.base_mut().set_account(key, fake).unwrap();
    i.accounts[3].pubkey = key;
    w.refuse(BASE, &[&sponsor, &stranger], i, "NotUpgradeAuthority");

    // A program that can no longer be upgraded has no authority at all.
    set_upgrade_authority(&mut w.svm, None);
    let i = w.init_config_ix(&pk(&admin));
    w.refuse(BASE, &[&sponsor, &admin], i, "NotUpgradeAuthority");
    set_upgrade_authority(&mut w.svm, Some(pk(&admin)));

    let good_mint = w.mint;
    w.mint = w.new_mint(9);
    let i = w.init_config_ix(&pk(&admin));
    w.refuse(BASE, &[&sponsor, &admin], i, "WrongMint");
    w.mint = good_mint;

    let i = w.init_config_ix(&pk(&admin));
    w.send(BASE, &[&sponsor, &admin], &[i.clone()]).unwrap();
    let c: Config = w.get(&config_key());
    assert_eq!((c.admin, c.mint, c.paused), (pk(&admin), good_mint, false));
    assert_eq!(c.limits, market_holdem::rules::Config::default().into());
    assert!(w.send(BASE, &[&sponsor, &admin], &[i]).is_err(), "once only");

    // The house vault belongs to the admin, the escrow to itself.
    let owner = |w: &World, k: &Pubkey| w.svm.base().get_account(&ad(k)).unwrap().data[32..64].to_vec();
    assert_eq!(owner(&w, &vault_key()), pk(&admin).as_ref());
    assert_eq!(owner(&w, &escrow_key()), escrow_key().as_ref());
}

#[test]
fn only_the_admin_pauses_and_custody_ignores_it() {
    let mut w = world();
    let (sponsor, stranger) = (w.sponsor.insecure_clone(), Keypair::new());
    let i = ix(instruction::SetPause { paused: true }, accounts::SetPause { admin: pk(&stranger), config: config_key() });
    w.refuse(BASE, &[&sponsor, &stranger], i, "Unauthorized");
    w.pause(true);
    let p = w.player(10 * USDC);
    withdraw(&mut w, &p, 10 * USDC);
    w.pause(false);
    assert!(!w.get::<Config>(&config_key()).paused);
}

/// Request, commit and pay; returns the nonce.
fn withdraw(w: &mut World, p: &Player, amount: u64) -> u64 {
    let nonce = w.init_withdrawal(p);
    let i = w.request_withdrawal_ix(&p.key(), &p.key(), nonce, amount);
    w.send(ER, &[&p.wallet], &[i]).unwrap();
    let i = w.pay_withdrawal_ix(&p.key(), nonce);
    w.on_base(i).unwrap();
    nonce
}

#[test]
fn deposits_credit_once_and_only_a_private_ledger() {
    let mut w = world();
    let p = Player::new();
    w.init_ledger(&p);
    let mint = w.mint;
    w.set_tokens(&p.key(), &mint, 100 * USDC);
    let nonce = w.deposit(&p, 70 * USDC);

    // Lamports sent to the permission's address must not pass for a permission.
    let permission = perm(&ledger_key(&p.key()));
    w.svm.airdrop(&ad(&permission), LAMPORTS_PER_SOL).unwrap();
    let credit = w.credit_ix(&p.key(), nonce);
    match w.on_per(credit.clone()) {
        Err(e) => assert!(e.contains("NoPermission"), "{e}"),
        Ok(_) => panic!("credited a public ledger"),
    }
    assert_eq!(w.available(&p), 0);
    // MagicSVM cannot create an ephemeral account at an address that holds lamports on
    // base. Whether the PER can is a Phase 6 check (doc 14).
    w.svm.base_mut().set_account(ad(&permission), Default::default()).unwrap();
    w.svm.ephemeral_mut().set_account(ad(&permission), Default::default()).unwrap();

    let permit = w.ledger_permission_ix(&p.key());
    w.on_per(permit.clone()).unwrap();
    w.on_per(permit).expect("a second call is a no-op");
    w.on_per(credit.clone()).unwrap();
    assert_eq!(w.available(&p), 70 * USDC);
    w.on_per(credit).expect("a second credit is a no-op");
    assert_eq!(w.available(&p), 70 * USDC);

    // Another wallet's ledger cannot receive the ticket.
    let q = w.player(0);
    let nonce = w.deposit(&p, 5 * USDC);
    let mut theft = w.credit_ix(&p.key(), nonce);
    let other = ledger_key(&q.key());
    theft.accounts[1].pubkey = ad(&other);
    theft.accounts[2].pubkey = ad(&perm(&other));
    assert!(w.on_per(theft).unwrap_err().contains("ConstraintSeeds"));
    assert_eq!(w.available(&q), 0);
}

#[test]
fn deposits_need_the_right_mint_wallet_and_amount() {
    let mut w = world();
    let p = w.player(0);
    let (sponsor, mint, other) = (w.sponsor.insecure_clone(), w.mint, w.new_mint(6));
    w.set_tokens(&p.key(), &mint, 10 * USDC);
    w.set_tokens(&p.key(), &other, 10 * USDC);
    let good = w.deposit_ix(&p.key(), USDC, 900);

    let mut i = good.clone();
    i.accounts[3].pubkey = ad(&other);
    i.accounts[4].pubkey = ad(&ata(&p.key(), &other));
    w.refuse(BASE, &[&sponsor, &p.wallet], i, "WrongMint");
    let mut i = good.clone();
    i.accounts[4].pubkey = ad(&ata(&p.key(), &other));
    w.refuse(BASE, &[&sponsor, &p.wallet], i, "ConstraintTokenMint");
    let mut i = good.clone();
    i.accounts[0].is_signer = false;
    assert!(w.send(BASE, &[&sponsor], &[i]).is_err(), "the wallet must sign");
    let i = w.deposit_ix(&p.key(), 0, 901);
    w.refuse(BASE, &[&sponsor, &p.wallet], i, "BadAmount");
    let i = w.deposit_ix(&p.key(), 11 * USDC, 902);
    assert!(w.send(BASE, &[&sponsor, &p.wallet], &[i]).is_err(), "more than it has");

    w.tickets.push(ticket_key(&p.key(), 900));
    w.send(BASE, &[&sponsor, &p.wallet], &[good.clone()]).unwrap();
    assert!(w.send(BASE, &[&sponsor, &p.wallet], &[good]).is_err(), "a nonce works once");
}

#[test]
fn withdrawals_pay_exactly_once() {
    let mut w = world();
    let p = w.player(50 * USDC);
    let (mint, stranger) = (w.mint, Keypair::new());
    let nonce = w.init_withdrawal(&p);
    let request = |w: &World, amount| w.request_withdrawal_ix(&p.key(), &p.key(), nonce, amount);

    let i = w.pay_withdrawal_ix(&p.key(), nonce);
    assert!(w.on_base(i).is_err(), "nothing to pay while it is on the PER");
    let i = request(&w, 50 * USDC + 1);
    w.refuse(ER, &[&p.wallet], i, "InsufficientBalance");
    let i = request(&w, 0);
    w.refuse(ER, &[&p.wallet], i, "BadAmount");
    let i = w.request_withdrawal_ix(&pk(&stranger), &p.key(), nonce, USDC);
    assert!(w.send(ER, &[&stranger], &[i]).is_err(), "only the owner");

    let i = request(&w, 20 * USDC);
    w.send(ER, &[&p.wallet], &[i]).unwrap();
    assert_eq!(w.available(&p), 30 * USDC);
    assert!(!w.delegated(&request_key(&p.key(), nonce)), "committed and back on base");

    // It holds an amount, so it cannot go back to the PER, paid or not.
    let again = w.delegate_withdrawal_ix(&p.key(), nonce);
    let sponsor = w.sponsor.insecure_clone();
    w.refuse(BASE, &[&sponsor], again.clone(), "AlreadyUsed");

    // Only the wallet's own token account can be paid.
    let thief = pk(&stranger);
    w.set_tokens(&thief, &mint, 0);
    let mut i = w.pay_withdrawal_ix(&p.key(), nonce);
    i.accounts[5].pubkey = ad(&ata(&thief, &mint));
    assert!(w.on_base(i).is_err());
    let mut i = w.pay_withdrawal_ix(&p.key(), nonce);
    i.accounts[2].pubkey = ad(&thief);
    i.accounts[5].pubkey = ad(&ata(&thief, &mint));
    assert!(w.on_base(i).is_err());

    let i = w.pay_withdrawal_ix(&p.key(), nonce);
    w.on_base(i.clone()).unwrap();
    assert_eq!(w.balance(&ata(&p.key(), &mint)), 20 * USDC);
    w.refuse(BASE, &[&sponsor], i, "AlreadyPaid");
    w.refuse(BASE, &[&sponsor], again, "AlreadyUsed");
    assert_eq!(w.balance(&ata(&p.key(), &mint)), 20 * USDC);

    withdraw(&mut w, &p, 30 * USDC);
    assert_eq!((w.available(&p), w.balance(&escrow_key())), (0, 0));
}

#[test]
fn strangers_cannot_read_a_ledger_and_it_never_reaches_base() {
    let mut w = world();
    let (p, q) = (w.player(40 * USDC), w.player(0));
    let ledger = ledger_key(&p.key());
    for (who, sees) in [(Some(&p.wallet), true), (Some(&p.session), true), (Some(&q.wallet), false), (Some(&q.session), false), (None, false)] {
        assert_eq!(w.can_read(who, &ledger), sees);
    }
    withdraw(&mut w, &p, USDC);
    let base = w.svm.get_account_for(BASE, &ad(&ledger)).unwrap().data;
    assert_eq!(base[72..80], [0; 8], "the base copy still shows the balance it was created with");
}

#[test]
fn a_session_key_cannot_withdraw_or_change_keys_and_loses_access_when_replaced() {
    let mut w = world();
    let p = w.player(40 * USDC);
    let (ledger, next) = (ledger_key(&p.key()), Keypair::new());

    // As the signer in the wallet's place, with every other account right.
    let nonce = w.init_withdrawal(&p);
    let i = w.request_withdrawal_ix(&p.skey(), &p.key(), nonce, USDC);
    w.refuse(ER, &[&p.session], i, "ConstraintSeeds");
    let mut i = w.viewer_ix(&p.key(), pk(&next), None);
    i.accounts[0].pubkey = p.session.pubkey();
    w.refuse(ER, &[&p.session], i, "ConstraintSeeds");

    let i = w.viewer_ix(&p.key(), pk(&next), None);
    w.send(ER, &[&p.wallet], &[i]).unwrap();
    assert!(!w.can_read(Some(&p.session), &ledger), "the old key is cut off");
    assert!(w.can_read(Some(&next), &ledger) && w.can_read(Some(&p.wallet), &ledger));

    // All zeros revokes; naming the wallet itself adds nobody.
    for session in [NO_KEY, p.key()] {
        let i = w.viewer_ix(&p.key(), session, None);
        w.send(ER, &[&p.wallet], &[i]).unwrap();
        assert!(!w.can_read(Some(&next), &ledger) && w.can_read(Some(&p.wallet), &ledger));
    }
    assert_eq!(w.available(&p), 40 * USDC);
}

#[test]
fn no_caller_can_choose_the_validator() {
    let mut w = world();
    let p = Player::new();
    let sponsor = w.sponsor.insecure_clone();
    let (wallet, ledger) = (p.key(), ledger_key(&p.key()));
    w.wallets.push(wallet);
    let init = ix(
        instruction::InitLedger { session: p.skey() },
        accounts::InitLedger { wallet, payer: pk(&sponsor), ledger, system_program: system_program::ID },
    );
    w.send(BASE, &[&sponsor, &p.wallet], &[init]).unwrap();

    let good = ix(instruction::DelegateLedger { wallet }, w.delegate_accounts(ledger));
    let mine = Keypair::new().pubkey();
    let mut extra = good.clone();
    extra.accounts.push(AccountMeta::new_readonly(mine, false));
    w.refuse(BASE, &[&sponsor], extra, "UnexpectedAccount");
    // A look-alike config naming another validator.
    let mut fake = w.svm.base().get_account(&ad(&config_key())).unwrap();
    fake.data[8 + 96..8 + 128].copy_from_slice(mine.as_ref());
    let key = Keypair::new().pubkey();
    w.svm.base_mut().set_account(key, fake).unwrap();
    let mut other = good.clone();
    other.accounts[1].pubkey = key;
    w.refuse(BASE, &[&sponsor], other, "ConstraintSeeds");
    assert!(!w.delegated(&ledger));

    w.on_base(good).unwrap();
    let record = w.svm.base().get_account(&ad(&w.delegate_accounts(ledger).delegation_record_target)).unwrap();
    assert_eq!(record.data[8..40], w.svm.validator_identity().to_bytes(), "the configured validator");
}

#[test]
fn delegation_targets_must_match_their_seeds() {
    let mut w = world();
    let (p, q) = (w.player(0), w.player(0));
    let sponsor = w.sponsor.insecure_clone();
    let nonce = w.nonce();
    let i = ix(
        instruction::InitWithdrawal { nonce },
        accounts::InitWithdrawal { wallet: p.key(), payer: pk(&sponsor), request: request_key(&p.key(), nonce), system_program: system_program::ID },
    );
    w.send(BASE, &[&sponsor, &p.wallet], &[i]).unwrap();
    // Right account, wrong wallet argument; and an account that is not ours.
    let i = ix(instruction::DelegateWithdrawal { wallet: q.key(), nonce }, w.delegate_accounts(request_key(&p.key(), nonce)));
    w.refuse(BASE, &[&sponsor], i, "WrongAccount");
    let i = ix(instruction::DelegateWithdrawal { wallet: p.key(), nonce }, w.delegate_accounts(escrow_key()));
    w.refuse(BASE, &[&sponsor], i, "WrongAccount");
    let i = ix(instruction::DelegateLedger { wallet: p.key() }, w.delegate_accounts(config_key()));
    w.refuse(BASE, &[&sponsor], i, "WrongAccount");
}

#[test]
fn rake_sweeps_move_everything_once() {
    let mut w = world();
    let (sponsor, stranger) = (w.sponsor.insecure_clone(), Keypair::new());
    let nonce = w.init_sweep();
    let i = w.sweep_ix(&pk(&stranger), nonce);
    w.refuse(ER, &[&stranger], i, "BadAmount");

    // Rake needs a played hand (Phase 5), so here 3 USDC are moved by hand from a
    // player's balance to the house.
    let p = w.player(10 * USDC);
    accrue(&mut w, &p, 3 * USDC);
    let i = w.sweep_ix(&pk(&stranger), nonce);
    w.send(ER, &[&stranger], &[i]).unwrap();
    let h: HouseLedger = w.get(&house_key());
    assert_eq!((h.accrued, h.swept), (0, 3 * USDC));
    assert_eq!(w.get::<RakeSweep>(&sweep_key(nonce)).amount, 3 * USDC);

    let again = w.delegate_sweep_ix(nonce);
    w.refuse(BASE, &[&sponsor], again.clone(), "AlreadyUsed");
    let pay = w.pay_sweep_ix(nonce);
    let mut theft = pay.clone();
    let mint = w.mint;
    w.set_tokens(&pk(&stranger), &mint, 0);
    theft.accounts[2].pubkey = ad(&ata(&pk(&stranger), &mint));
    assert!(w.on_base(theft).is_err(), "only the house vault can be paid");
    w.on_base(pay.clone()).unwrap();
    assert_eq!(w.balance(&vault_key()), 3 * USDC);
    w.refuse(BASE, &[&sponsor], pay, "AlreadyPaid");
    w.refuse(BASE, &[&sponsor], again, "AlreadyUsed");

    // A filled sweep cannot take a second amount; a new one can.
    accrue(&mut w, &p, USDC);
    let next = w.init_sweep();
    let i = w.sweep_ix(&pk(&stranger), next);
    w.send(ER, &[&stranger], &[i]).unwrap();
    let i = w.pay_sweep_ix(next);
    w.on_base(i).unwrap();
    assert_eq!(w.balance(&vault_key()), 4 * USDC);
}

fn accrue(w: &mut World, p: &Player, amount: u64) {
    let key = ledger_key(&p.key());
    let (mut l, mut h): (PlayerLedger, HouseLedger) = (w.get(&key), w.get(&house_key()));
    l.available -= amount;
    h.accrued += amount;
    w.poke(&key, &l);
    w.poke(&house_key(), &h);
    w.conserve();
}

/// Wallets and session keys never hold a lamport (G16).
#[test]
fn wallets_need_no_sol() {
    let mut w = world();
    let p = w.player(10 * USDC);
    withdraw(&mut w, &p, 10 * USDC);
    for k in [&p.wallet, &p.session] {
        assert_eq!(w.svm.get_balance(&k.pubkey()).unwrap_or(0), 0);
    }
}

/// PER instructions do nothing useful on base, and base ones nothing on the PER.
#[test]
fn instructions_stay_on_their_layer() {
    let mut w = world();
    let p = w.player(10 * USDC);
    let mint = w.mint;
    w.set_tokens(&p.key(), &mint, 10 * USDC);
    let nonce = w.deposit(&p, 10 * USDC);
    let tries: Vec<(TransactionTarget, Vec<&Keypair>, Instruction)> = vec![
        (BASE, vec![], w.credit_ix(&p.key(), nonce)),
        (BASE, vec![], w.ledger_permission_ix(&p.key())),
        (BASE, vec![&p.wallet], w.viewer_ix(&p.key(), NO_KEY, None)),
        (ER, vec![&p.wallet], w.deposit_ix(&p.key(), USDC, 77)),
    ];
    let sponsor = w.sponsor.insecure_clone();
    for (n, (t, signers, i)) in tries.into_iter().enumerate() {
        let all: Vec<&Keypair> = std::iter::once(&sponsor).chain(signers).collect();
        assert!(w.send(t, &all, &[i]).is_err(), "case {n}");
    }
    assert_eq!(w.available(&p), 10 * USDC);
}

#[test]
fn the_conservation_check_can_fail() {
    // Guards the harness: the conservation check must be able to fail.
    let mut w = world();
    let p = w.player(10 * USDC);
    let mut l: PlayerLedger = w.get(&ledger_key(&p.key()));
    l.available += 1;
    w.poke(&ledger_key(&p.key()), &l);
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| w.conserve()));
    assert!(r.is_err());
    let _: &MagicSVM = &w.svm;
}
