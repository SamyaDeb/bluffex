//! Local (MagicSVM) runs of spikes S0–S3. These prove program logic only:
//! MagicSVM is fee-free on the ephemeral side and filters reads only through
//! `get_account_for`, so the real S0/S3 proofs must be repeated on devnet-tee.

use {
    anchor_lang::{prelude::Pubkey, system_program, AccountDeserialize, Id, InstructionData, ToAccountMetas},
    ephemeral_rollups_sdk::{
        access_control::structs::EphemeralPermission,
        anchor::DelegationProgram,
        consts::{EPHEMERAL_VAULT_ID, MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
        pda::{
            delegate_buffer_pda_from_delegated_account_and_owner_program,
            delegation_metadata_pda_from_delegated_account,
            delegation_record_pda_from_delegated_account,
        },
        vrf::consts::{DEFAULT_EPHEMERAL_QUEUE, VRF_PROGRAM_ID},
    },
    magicsvm::{MagicSVM, TransactionTarget},
    per_spike::{accounts, instruction, Capture, Seat, CAPTURE_SEED, ORACLE_PROGRAM_ID, SEAT_SEED, SOL_USD_FEED},
    solana_account::Account,
    solana_address::Address,
    solana_clock::Clock,
    solana_instruction::{AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_message::Message,
    solana_native_token::LAMPORTS_PER_SOL,
    solana_signer::Signer,
    solana_transaction::Transaction,
    std::path::PathBuf,
};

const BASE: TransactionTarget = TransactionTarget::Base;
const ER: TransactionTarget = TransactionTarget::Ephemeral;
const SESSION_KEYS_ID: Pubkey = anchor_lang::pubkey!("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
const SLOT_HASHES: Pubkey = anchor_lang::pubkey!("SysvarS1otHashes111111111111111111111111111");

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
}
fn pk(a: &Address) -> Pubkey {
    Pubkey::new_from_array(a.to_bytes())
}
fn ad(p: &Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}
fn pid() -> Pubkey {
    per_spike::ID
}

fn ix(data: impl InstructionData, accs: impl ToAccountMetas, extra: Vec<AccountMeta>) -> Instruction {
    let mut metas: Vec<AccountMeta> = accs
        .to_account_metas(None)
        .into_iter()
        .map(|m| AccountMeta { pubkey: ad(&m.pubkey), is_signer: m.is_signer, is_writable: m.is_writable })
        .collect();
    metas.extend(extra);
    Instruction { program_id: ad(&pid()), accounts: metas, data: data.data() }
}

fn send(svm: &mut MagicSVM, t: TransactionTarget, signers: &[&Keypair], ixs: &[Instruction]) -> Result<(), String> {
    let bh = svm.latest_blockhash_for(t);
    let tx = Transaction::new(signers, Message::new(ixs, Some(&signers[0].pubkey())), bh);
    let r = svm.send_transaction_to(t, tx).map(|_| ()).map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs));
    svm.expire_blockhash_for(t);
    r
}

fn ok(svm: &mut MagicSVM, t: TransactionTarget, signers: &[&Keypair], ixs: &[Instruction], label: &str) {
    if let Err(e) = send(svm, t, signers, ixs) {
        panic!("{label} failed on {t:?}: {e}");
    }
}

fn read<T: AccountDeserialize>(svm: &MagicSVM, t: TransactionTarget, key: &Pubkey) -> Option<T> {
    svm.get_account_for(t, &ad(key)).map(|a| T::try_deserialize(&mut a.data.as_slice()).unwrap())
}

fn seat_pda(owner: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[SEAT_SEED, owner.as_ref()], &pid()).0
}
fn capture_pda(auth: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[CAPTURE_SEED, auth.as_ref()], &pid()).0
}

fn boot() -> MagicSVM {
    let mut svm = MagicSVM::new();
    svm.add_program_from_file(ad(&pid()), root().join("target/deploy/per_spike.so")).unwrap();
    svm.add_program_from_file(ad(&SESSION_KEYS_ID), root().join("fixtures/session_keys.so")).unwrap();
    svm
}

fn delegate_metas(pda: &Pubkey) -> (Pubkey, Pubkey, Pubkey) {
    (
        delegate_buffer_pda_from_delegated_account_and_owner_program(pda, &pid()),
        delegation_record_pda_from_delegated_account(pda),
        delegation_metadata_pda_from_delegated_account(pda),
    )
}

fn validator_meta(svm: &MagicSVM) -> Vec<AccountMeta> {
    vec![AccountMeta::new_readonly(svm.validator_identity(), false)]
}

fn perm_accounts(signer: Pubkey, seat: Pubkey) -> accounts::SeatPermission {
    accounts::SeatPermission {
        signer,
        seat,
        permission: EphemeralPermission::find_pda(&seat).0,
        permission_program: PERMISSION_PROGRAM_ID,
        ephemeral_vault: EPHEMERAL_VAULT_ID,
        magic_program: MAGIC_PROGRAM_ID,
    }
}

/// Session-keys `create_session_v2(top_up, valid_until, lamports)` on the base layer.
fn create_session_ix(authority: &Pubkey, session: &Pubkey, fee_payer: &Pubkey) -> (Instruction, Pubkey) {
    let token = Pubkey::find_program_address(
        &[b"session_token_v2", pid().as_ref(), session.as_ref(), authority.as_ref()],
        &SESSION_KEYS_ID,
    )
    .0;
    let mut data = vec![0xdf, 0xe9, 0x6c, 0x07, 0x41, 0xc2, 0xeb, 0x26];
    data.extend([1, 0]); // top_up: Some(false)
    data.push(0); // valid_until: None (default 1 h)
    data.push(0); // lamports: None
    let ix = Instruction {
        program_id: ad(&SESSION_KEYS_ID),
        accounts: vec![
            AccountMeta::new(ad(&token), false),
            AccountMeta::new(ad(session), true),
            AccountMeta::new(ad(fee_payer), true),
            AccountMeta::new_readonly(ad(authority), true),
            AccountMeta::new_readonly(ad(&pid()), false),
            AccountMeta::new_readonly(ad(&system_program::ID), false),
        ],
        data,
    };
    (ix, token)
}

/// S0 + S1 + S3 (local): delegate, private permission, session-key action with a
/// zero-balance key, VRF callback writing the private seat, read filtering, revocation.
#[test]
fn s0_s1_s3_private_seat_flow() {
    let mut svm = boot();
    let owner = Keypair::new();
    let session = Keypair::new(); // never funded
    let stranger = Keypair::new();
    svm.airdrop(&owner.pubkey(), 2 * LAMPORTS_PER_SOL).unwrap();
    svm.airdrop(&stranger.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let o = pk(&owner.pubkey());
    let s = pk(&session.pubkey());
    let seat = seat_pda(&o);

    // Base: seat + session token (owner pays; session key stays at 0 lamports).
    ok(&mut svm, BASE, &[&owner], &[ix(instruction::InitSeat { session_signer: s }, accounts::InitSeat { owner: o, seat, system_program: system_program::ID }, vec![])], "init_seat");
    let (session_ix, token) = create_session_ix(&o, &s, &o);
    ok(&mut svm, BASE, &[&owner, &session], &[session_ix], "create_session_v2");
    assert_eq!(svm.get_balance(&session.pubkey()).unwrap_or(0), 0, "session key must hold no SOL");

    let (buffer_seat, delegation_record_seat, delegation_metadata_seat) = delegate_metas(&seat);
    let vmeta = validator_meta(&svm);
    ok(&mut svm, BASE, &[&owner], &[ix(instruction::DelegateSeat {}, accounts::DelegateSeat {
        owner: o, seat, buffer_seat, delegation_record_seat, delegation_metadata_seat,
        owner_program: pid(), delegation_program: DelegationProgram::id(), system_program: system_program::ID,
    }, vmeta)], "delegate_seat");

    // ER: private permission with owner + session key.
    ok(&mut svm, ER, &[&owner], &[ix(instruction::InitSeatPermission {}, perm_accounts(o, seat), vec![])], "init_seat_permission");
    // idempotent
    ok(&mut svm, ER, &[&owner], &[ix(instruction::InitSeatPermission {}, perm_accounts(o, seat), vec![])], "init_seat_permission again");

    // S0: zero-balance session key signs and pays an ER transaction.
    let touch = |signer: Pubkey, tok: Option<Pubkey>| ix(instruction::Touch {}, accounts::Touch { signer, seat, session_token: tok }, vec![]);
    ok(&mut svm, ER, &[&session], &[touch(s, Some(token))], "touch by session key");
    ok(&mut svm, ER, &[&owner], &[touch(o, None)], "touch by owner");
    assert!(send(&mut svm, ER, &[&stranger], &[touch(pk(&stranger.pubkey()), None)]).is_err(), "stranger must be rejected");

    // S1: VRF request on the ER; fulfilment writes the private seat.
    let program_identity = Pubkey::find_program_address(&[b"identity"], &pid()).0;
    let request = ix(instruction::RequestDeal { caller_seed: [7; 32] }, accounts::RequestDeal {
        payer: o, seat, oracle_queue: DEFAULT_EPHEMERAL_QUEUE, program_identity,
        vrf_program: VRF_PROGRAM_ID, slot_hashes: SLOT_HASHES, system_program: system_program::ID,
    }, vec![]);
    ok(&mut svm, ER, &[&owner], &[request], "request_deal");
    let slot = svm.ephemeral().get_sysvar::<Clock>().slot;
    let results = svm.warp_to_slot(slot + 1);
    assert!(!results.is_empty(), "no VRF fulfilment ran");
    for r in &results {
        if let Err(f) = r {
            panic!("VRF callback failed: {:?} {:#?}", f.err, f.meta.logs);
        }
    }

    // S3: read filtering (MagicSVM emulation of the TEE RPC).
    svm.set_authorized_user(Some(owner.pubkey()));
    let dealt: Seat = read(&svm, ER, &seat).expect("owner must read seat");
    assert_eq!(dealt.deals, 1);
    assert!(dealt.cards[0] >= 1 && dealt.cards[0] <= 20 && dealt.cards[1] >= 1 && dealt.cards[1] <= 20);
    assert_ne!(dealt.cards[0], dealt.cards[1]);
    assert_eq!(dealt.touches, 2);
    svm.set_authorized_user(Some(session.pubkey()));
    assert!(read::<Seat>(&svm, ER, &seat).is_some(), "session key must read seat");
    svm.set_authorized_user(Some(stranger.pubkey()));
    assert!(read::<Seat>(&svm, ER, &seat).is_none(), "second wallet must not read seat");
    svm.set_authorized_user(None);
    assert!(read::<Seat>(&svm, ER, &seat).is_none(), "unauthenticated must not read seat");

    // Only the owner may change members; then revoke the session key.
    assert!(send(&mut svm, ER, &[&session], &[ix(instruction::SetSeatMembers { keep_session: false }, perm_accounts(s, seat), vec![])]).is_err(), "session key must not edit members");
    ok(&mut svm, ER, &[&owner], &[ix(instruction::SetSeatMembers { keep_session: false }, perm_accounts(o, seat), vec![])], "revoke session");
    svm.set_authorized_user(Some(session.pubkey()));
    assert!(read::<Seat>(&svm, ER, &seat).is_none(), "revoked session key must lose read access");
    svm.set_authorized_user(Some(owner.pubkey()));
    assert!(read::<Seat>(&svm, ER, &seat).is_some(), "owner keeps access");

    // The seat is never committed: base copy still holds the undealt state.
    let base_seat = svm.get_account_for(BASE, &ad(&seat)).unwrap();
    assert_eq!(&base_seat.data[8 + 64..8 + 66], &[0, 0], "private cards must not reach the base layer");
    eprintln!("S0/S1/S3 local: dealt slots ok, ER fee payer = zero-balance session key, read filtering ok");
}

fn feed_account(price: i64, publish_time: i64, posted_slot: u64) -> Account {
    let mut d = std::fs::read(root().join("fixtures/sol_usd_feed_tee.bin")).unwrap();
    d[73..81].copy_from_slice(&price.to_le_bytes());
    d[93..101].copy_from_slice(&publish_time.to_le_bytes());
    d[125..133].copy_from_slice(&posted_slot.to_le_bytes());
    Account { lamports: 1_000_000, data: d, owner: ad(&ORACLE_PROGRAM_ID), executable: false, rent_epoch: 0 }
}

fn set_feed(svm: &mut MagicSVM, price: i64, publish_time: i64) {
    let slot = svm.ephemeral().get_sysvar::<Clock>().slot.max(1);
    let a = feed_account(price, publish_time, slot);
    let fork = magicblock_account::Account { lamports: a.lamports, data: a.data, owner: a.owner, executable: false, rent_epoch: 0 };
    svm.ephemeral_mut().set_account(ad(&SOL_USD_FEED), fork).unwrap();
}

/// S2 (local): write-once capture inside [target, target + 1], rejects early and stale.
#[test]
fn s2_capture_window() {
    let mut svm = boot();
    let auth = Keypair::new();
    let cranker = Keypair::new();
    svm.airdrop(&auth.pubkey(), 2 * LAMPORTS_PER_SOL).unwrap();
    svm.airdrop(&cranker.pubkey(), LAMPORTS_PER_SOL).unwrap();
    let a = pk(&auth.pubkey());
    let c = pk(&cranker.pubkey());
    let capture = capture_pda(&a);

    ok(&mut svm, BASE, &[&auth], &[ix(instruction::InitCapture {}, accounts::InitCapture { authority: a, capture, system_program: system_program::ID }, vec![])], "init_capture");
    let (buffer_capture, delegation_record_capture, delegation_metadata_capture) = delegate_metas(&capture);
    let vmeta = validator_meta(&svm);
    ok(&mut svm, BASE, &[&auth], &[ix(instruction::DelegateCapture {}, accounts::DelegateCapture {
        authority: a, capture, buffer_capture, delegation_record_capture, delegation_metadata_capture,
        owner_program: pid(), delegation_program: DelegationProgram::id(), system_program: system_program::ID,
    }, vmeta)], "delegate_capture");

    let target = 1_000_000i64;
    let arm = |street: u8| ix(instruction::ArmCapture { street, target }, accounts::ArmCapture { signer: c, capture }, vec![]);
    let cap = |street: u8| ix(instruction::CapturePrice { street }, accounts::CapturePrice { signer: c, capture, feed: SOL_USD_FEED }, vec![]);
    ok(&mut svm, ER, &[&cranker], &[arm(1)], "arm");

    set_feed(&mut svm, 5_600_000_000, target - 1);
    assert!(send(&mut svm, ER, &[&cranker], &[cap(1)]).is_err(), "early capture must fail");
    set_feed(&mut svm, 5_600_000_000, target + 2);
    assert!(send(&mut svm, ER, &[&cranker], &[cap(1)]).is_err(), "stale capture must fail");
    set_feed(&mut svm, 5_612_345_678, target + 1);
    ok(&mut svm, ER, &[&cranker], &[cap(1)], "capture in window");
    set_feed(&mut svm, 9_999_999_999, target + 1);
    ok(&mut svm, ER, &[&cranker], &[cap(1)], "second capture is a no-op");

    let rec: Capture = read(&svm, ER, &capture).unwrap();
    assert_eq!(rec.prices[1], 5_612_345_678);
    assert_eq!(rec.publish_times[1], target + 1);

    // Wrong feed address rejected.
    let bad = ix(instruction::CapturePrice { street: 2 }, accounts::CapturePrice { signer: c, capture, feed: a }, vec![]);
    assert!(send(&mut svm, ER, &[&cranker], &[bad]).is_err(), "wrong feed must fail");

    // Public record can be committed back to base.
    ok(&mut svm, ER, &[&cranker], &[ix(instruction::UndelegateCapture {}, accounts::UndelegateCapture {
        payer: c, capture, magic_program: MAGIC_PROGRAM_ID, magic_context: MAGIC_CONTEXT_ID,
    }, vec![])], "undelegate_capture");
    let base: Capture = read(&svm, BASE, &capture).unwrap();
    assert_eq!(base.prices[1], 5_612_345_678);
    eprintln!("S2 local: window [target, target+1] enforced, write-once, wrong feed rejected");
}
