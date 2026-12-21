//! Local (MagicSVM) runs of spikes S6 and S7.
//!
//! What this does not prove: MagicSVM has no Hydra cranker, no VRF proof check and no
//! TEE filtering of transactions, logs, subscriptions or simulation. Timing, crank
//! cadence, the oracle's real compute use and every privacy claim need devnet-tee.
//! The Hydra test runs the real ephemeral Hydra program (dumped from devnet), but this
//! file plays the cranker.

use {
    anchor_lang::{prelude::Pubkey, system_program, AccountDeserialize, Id, InstructionData, ToAccountMetas},
    ephemeral_rollups_sdk::{
        access_control::structs::EphemeralPermission,
        anchor::DelegationProgram,
        consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
        pda::{
            delegate_buffer_pda_from_delegated_account_and_owner_program,
            delegation_metadata_pda_from_delegated_account, delegation_record_pda_from_delegated_account,
        },
        vrf::consts::{scoped_vrf_identity_const, DEFAULT_EPHEMERAL_QUEUE, VRF_PROGRAM_ID},
    },
    magicsvm::{MagicSVM, TransactionTarget},
    market_holdem::rules::{deck, next_button, SeatMask},
    per_spike::{accounts, instruction, s6_s7::*, ORACLE_PROGRAM_ID, SOL_USD_FEED},
    solana_address::Address,
    solana_clock::Clock,
    solana_instruction::{AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_message::Message,
    solana_native_token::LAMPORTS_PER_SOL,
    solana_sha256_hasher::hashv,
    solana_signer::Signer,
    solana_transaction::Transaction,
    std::path::PathBuf,
};

const BASE: TransactionTarget = TransactionTarget::Base;
const ER: TransactionTarget = TransactionTarget::Ephemeral;
const HYDRA: Pubkey = anchor_lang::pubkey!("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
const SLOT_HASHES: Pubkey = anchor_lang::pubkey!("SysvarS1otHashes111111111111111111111111111");
const IX_SYSVAR: Pubkey = anchor_lang::pubkey!("Sysvar1nstructions1111111111111111111111111");
const COMPUTE_BUDGET: Pubkey = anchor_lang::pubkey!("ComputeBudget111111111111111111111111111111");
const ID: u64 = 7;
const T0: i64 = 1_700_000_000;
/// The oracle's budget for a regular-priority callback, and what proof checking cost in
/// live callbacks on devnet-us.
const ORACLE_CU_LIMIT: u64 = 300_000;
const PROOF_CU: u64 = 40_000;

fn ad(p: &Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}
fn pk(k: &Keypair) -> Pubkey {
    Pubkey::new_from_array(k.pubkey().to_bytes())
}
fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &per_spike::ID).0
}
fn ix(data: impl InstructionData, accs: impl ToAccountMetas, extra: Vec<AccountMeta>) -> Instruction {
    let mut metas: Vec<AccountMeta> = accs
        .to_account_metas(None)
        .into_iter()
        .map(|m| AccountMeta { pubkey: ad(&m.pubkey), is_signer: m.is_signer, is_writable: m.is_writable })
        .collect();
    metas.extend(extra);
    Instruction { program_id: ad(&per_spike::ID), accounts: metas, data: data.data() }
}

struct World {
    svm: MagicSVM,
    authority: Keypair,
    players: Vec<Keypair>,
    table: Pubkey,
}

impl World {
    fn sends(&mut self, t: TransactionTarget, signers: &[&Keypair], ixs: &[Instruction]) -> Result<u64, String> {
        let bh = self.svm.latest_blockhash_for(t);
        let tx = Transaction::new(signers, Message::new(ixs, Some(&signers[0].pubkey())), bh);
        let r = self
            .svm
            .send_transaction_to(t, tx)
            .map(|m| m.compute_units_consumed)
            .map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs));
        self.svm.expire_blockhash_for(t);
        r
    }
    fn key(&self, seed: &[u8]) -> Pubkey {
        pda(&[seed, self.table.as_ref()])
    }
    fn cards(&self, seat: u8) -> Pubkey {
        pda(&[S6_CARDS_SEED, self.table.as_ref(), &[seat]])
    }
    fn entropy(&self, seat: u8) -> Pubkey {
        pda(&[S6_ENTROPY_SEED, self.table.as_ref(), &[seat]])
    }
    /// Reads past the privacy filter: the test is the only reader that may.
    fn peek<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        let a = self.svm.ephemeral().get_account(&ad(key)).unwrap();
        T::try_deserialize(&mut a.data.as_slice()).unwrap()
    }
    fn raw(&self, key: &Pubkey) -> Vec<u8> {
        self.svm.ephemeral().get_account(&ad(key)).unwrap().data
    }
    fn hand(&self) -> S6Hand {
        self.peek(&self.key(S6_HAND_SEED))
    }
    fn house(&self) -> S6House {
        self.peek(&self.key(S6_HOUSE_SEED))
    }
    fn time(&mut self, unix: i64) {
        let mut c = self.svm.ephemeral().get_sysvar::<Clock>();
        c.unix_timestamp = unix;
        self.svm.set_sysvar(&c);
    }
    fn now(&self) -> i64 {
        self.svm.ephemeral().get_sysvar::<Clock>().unix_timestamp
    }
    /// One slot passes; VRF requests from the last slot are answered.
    fn tick(&mut self) -> Vec<Result<u64, String>> {
        let slot = self.svm.ephemeral().get_sysvar::<Clock>().slot;
        self.svm
            .warp_to_slot(slot + 1)
            .into_iter()
            .map(|r| r.map(|m| m.compute_units_consumed).map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs)))
            .collect()
    }
    fn advance_accounts(&self) -> accounts::S6Advance {
        accounts::S6Advance {
            table: self.table,
            hand: self.key(S6_HAND_SEED),
            house: self.key(S6_HOUSE_SEED),
            deck: self.key(S6_DECK_SEED),
            cards0: self.cards(0),
            cards1: self.cards(1),
            cards2: self.cards(2),
            cards3: self.cards(3),
            entropy0: self.entropy(0),
            entropy1: self.entropy(1),
            entropy2: self.entropy(2),
            entropy3: self.entropy(3),
            feed: SOL_USD_FEED,
            instructions_sysvar: IX_SYSVAR,
            program_identity: pda(&[b"identity"]),
            oracle_queue: DEFAULT_EPHEMERAL_QUEUE,
            vrf_program: VRF_PROGRAM_ID,
            slot_hashes: SLOT_HASHES,
            system_program: system_program::ID,
        }
    }
    fn advance(&mut self) -> u64 {
        let i = ix(instruction::S6Advance {}, self.advance_accounts(), vec![]);
        let a = self.authority.insecure_clone();
        self.sends(ER, &[&a], &[i]).expect("advance must not error with the right accounts")
    }
    fn run(&mut self, deals: u16, captures: u16) {
        let accs = accounts::S6SetRun { authority: pk(&self.authority), table: self.table, house: self.key(S6_HOUSE_SEED) };
        let a = self.authority.insecure_clone();
        self.sends(ER, &[&a], &[ix(instruction::S6SetRun { deals, captures, hold_secs: 2 }, accs, vec![])]).unwrap();
    }
    fn set_seat(&mut self, seat: u8, player: Option<Pubkey>) -> Result<u64, String> {
        let cards = self.cards(seat);
        let accs = accounts::S6SetSeat {
            authority: pk(&self.authority),
            table: self.table,
            hand: self.key(S6_HAND_SEED),
            cards,
            permission: EphemeralPermission::find_pda(&cards).0,
            permission_program: PERMISSION_PROGRAM_ID,
            ephemeral_vault: EPHEMERAL_VAULT_ID,
            magic_program: MAGIC_PROGRAM_ID,
        };
        let a = self.authority.insecure_clone();
        self.sends(ER, &[&a], &[ix(instruction::S6SetSeat { player, flags: 14 }, accs, vec![])])
    }
    fn permission_ix(&self, kind: S6Kind, seat: u8, target: Pubkey) -> Instruction {
        let accs = accounts::S6InitPermission {
            signer: pk(&self.authority),
            table: self.table,
            target,
            permission: EphemeralPermission::find_pda(&target).0,
            permission_program: PERMISSION_PROGRAM_ID,
            ephemeral_vault: EPHEMERAL_VAULT_ID,
            magic_program: MAGIC_PROGRAM_ID,
        };
        ix(instruction::S6InitPermission { kind, seat }, accs, vec![])
    }
    fn submit(&mut self, player: usize, seat: u8, bytes: [u8; 32]) -> Result<u64, String> {
        let p = self.players[player].insecure_clone();
        let accs = accounts::S6SubmitEntropy {
            player: pk(&p),
            table: self.table,
            hand: self.key(S6_HAND_SEED),
            entropy: self.entropy(seat),
        };
        self.sends(ER, &[&p], &[ix(instruction::S6SubmitEntropy { bytes }, accs, vec![])])
    }
    fn callback_ix(&self, identity: Pubkey, signs: bool, randomness: [u8; 32], request_no: u64) -> Instruction {
        let v = self.advance_accounts();
        let accs = accounts::S6DealCallback {
            vrf_program_identity: identity,
            table: v.table,
            hand: v.hand,
            deck: v.deck,
            cards0: v.cards0,
            cards1: v.cards1,
            cards2: v.cards2,
            cards3: v.cards3,
            entropy0: v.entropy0,
            entropy1: v.entropy1,
            entropy2: v.entropy2,
            entropy3: v.entropy3,
        };
        let mut i = ix(instruction::S6DealCallback { randomness, request_no }, accs, vec![]);
        i.accounts[0].is_signer = signs;
        i
    }
    /// A callback carrying the real scoped identity as a signer, with signature checks
    /// off. Only the VRF program can do this on a real validator.
    fn vrf_callback(&mut self, randomness: [u8; 32], request_no: u64) {
        let identity = Pubkey::new_from_array(scoped_vrf_identity_const(&per_spike::ID).0);
        let i = self.callback_ix(identity, true, randomness, request_no);
        let er = self.svm.ephemeral_mut();
        er.set_sigverify(false);
        let msg = Message::new_with_blockhash(&[i], Some(&self.authority.pubkey()), &er.latest_blockhash());
        let r = er.send_transaction(Transaction::new_unsigned(msg));
        er.set_sigverify(true);
        er.expire_blockhash();
        r.map(|_| ()).map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs)).expect("the program must accept its VRF identity");
    }
    fn feed(&mut self, price: i64, publish_time: i64) {
        let mut d = std::fs::read(fixture("sol_usd_feed_tee.bin")).unwrap();
        d[73..81].copy_from_slice(&price.to_le_bytes());
        d[93..101].copy_from_slice(&publish_time.to_le_bytes());
        d[125..133].copy_from_slice(&1u64.to_le_bytes());
        self.feed_data(d);
    }
    fn feed_data(&mut self, data: Vec<u8>) {
        let a = magicblock_account::Account { lamports: 1_000_000, data, owner: ad(&ORACLE_PROGRAM_ID), executable: false, rent_epoch: 0 };
        self.svm.ephemeral_mut().set_account(ad(&SOL_USD_FEED), a).unwrap();
    }
    /// Start a hand and submit `entropy[seat]` for every seat in `seats`.
    fn seed_hand(&mut self, seats: &[u8], entropy: &[[u8; 32]; 4]) {
        self.advance();
        assert_eq!(self.hand().state, SEEDING);
        for &s in seats {
            self.submit(s.into(), s, entropy[usize::from(s)]).unwrap();
        }
    }
    /// Recompute the deal from doc 03 and the rules crate and compare every account.
    fn check_deal(&self, vrf: &[u8; 32], entropy: &[[u8; 32]; 4], seats: &[u8], previous_button: u8) {
        let sha = |p: &[&[u8]]| hashv(p).to_bytes();
        let h = self.hand();
        assert_eq!(h.state, DEALT);
        let mut bytes = vrf.to_vec();
        for &s in seats {
            bytes.extend(entropy[usize::from(s)]);
        }
        bytes.extend(self.table.as_ref());
        bytes.extend(h.hand_number.to_le_bytes());
        assert_eq!(bytes.len(), 72 + 32 * seats.len());
        let seed = sha(&[&bytes]);
        let order = deck::shuffled_deck(&seed, &sha).unwrap();
        let mask = seats.iter().fold(SeatMask::EMPTY, |m, &s| m.with(s));
        let button = next_button(mask, previous_button).unwrap();
        let hands = deck::deal(&order, mask, button).unwrap();
        let d: S6Deck = self.peek(&self.key(S6_DECK_SEED));
        assert!(d.cards == order && d.seed == seed, "deck differs from the rules crate");
        assert!(h.commitment == deck::commitment(&order, &seed, &sha), "commitment differs from the rules crate");
        assert_eq!((h.button, h.dealt_in, d.next), (button, mask.bits(), 2 * seats.len() as u8));
        for s in 0..4u8 {
            let c: S6Cards = self.peek(&self.cards(s));
            assert!(c.cards == hands[usize::from(s)].unwrap_or([0, 0]), "seat {s} has the wrong cards");
        }
        assert_eq!(h.committed.iter().sum::<u64>(), 1_500_000, "blinds posted");
    }
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixtures").join(name)
}

/// Base setup and delegation, no permissions yet.
fn world() -> World {
    let mut svm = MagicSVM::new();
    let so = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../target/deploy/per_spike.so");
    svm.add_program_from_file(ad(&per_spike::ID), so).unwrap();
    svm.add_program_from_file(ad(&HYDRA), fixture("hydra_ephemeral.so")).unwrap();
    let authority = Keypair::new();
    svm.airdrop(&authority.pubkey(), 10 * LAMPORTS_PER_SOL).unwrap();
    let auth = pk(&authority);
    let table = pda(&[S6_TABLE_SEED, auth.as_ref(), &ID.to_le_bytes()]);
    let players: Vec<Keypair> = (0..4).map(|_| Keypair::new()).collect(); // never funded
    let mut w = World { svm, authority, players, table };
    let a = w.authority.insecure_clone();

    let init = ix(
        instruction::S6InitTable { id: ID },
        accounts::S6InitTable {
            authority: auth,
            table,
            hand: w.key(S6_HAND_SEED),
            house: w.key(S6_HOUSE_SEED),
            deck: w.key(S6_DECK_SEED),
            system_program: system_program::ID,
        },
        vec![],
    );
    w.sends(BASE, &[&a], &[init]).unwrap();
    let mut targets = vec![(S6Kind::Table, 0, table)];
    for (kind, seed) in [(S6Kind::Hand, S6_HAND_SEED), (S6Kind::House, S6_HOUSE_SEED), (S6Kind::Deck, S6_DECK_SEED)] {
        targets.push((kind, 0, w.key(seed)));
    }
    for seat in 0..4u8 {
        let accs = accounts::S6InitSeat { authority: auth, table, cards: w.cards(seat), entropy: w.entropy(seat), system_program: system_program::ID };
        w.sends(BASE, &[&a], &[ix(instruction::S6InitSeat { seat }, accs, vec![])]).unwrap();
        targets.push((S6Kind::Cards, seat, w.cards(seat)));
        targets.push((S6Kind::Entropy, seat, w.entropy(seat)));
    }
    let validator = AccountMeta::new_readonly(w.svm.validator_identity(), false);
    for (kind, seat, target) in targets {
        let accs = accounts::S6Delegate {
            authority: auth,
            target,
            buffer_target: delegate_buffer_pda_from_delegated_account_and_owner_program(&target, &per_spike::ID),
            delegation_record_target: delegation_record_pda_from_delegated_account(&target),
            delegation_metadata_target: delegation_metadata_pda_from_delegated_account(&target),
            owner_program: per_spike::ID,
            delegation_program: DelegationProgram::id(),
            system_program: system_program::ID,
        };
        w.sends(BASE, &[&a], &[ix(instruction::S6Delegate { id: ID, kind, seat }, accs, vec![validator.clone()])]).unwrap();
    }
    w.time(T0);
    w.feed(5_600_000_000, T0);
    w
}

fn permission_ixs(w: &World) -> Vec<Instruction> {
    let mut v = vec![w.permission_ix(S6Kind::Deck, 0, w.key(S6_DECK_SEED))];
    for s in 0..4 {
        v.push(w.permission_ix(S6Kind::Cards, s, w.cards(s)));
        v.push(w.permission_ix(S6Kind::Entropy, s, w.entropy(s)));
    }
    v
}

/// A table with permissions and the given seats taken.
fn seated(seats: &[u8]) -> World {
    let mut w = world();
    let a = w.authority.insecure_clone();
    for i in permission_ixs(&w) {
        w.sends(ER, &[&a], &[i]).unwrap();
    }
    for &s in seats {
        let p = pk(&w.players[usize::from(s)]);
        w.set_seat(s, Some(p)).unwrap();
    }
    w
}

fn sample_entropy(n: u8) -> [[u8; 32]; 4] {
    [0u8, 1, 2, 3].map(|s| hashv(&[b"test entropy", &[n, s]]).to_bytes())
}

#[test]
fn permissions_come_before_any_private_write() {
    let mut w = world();
    let a = w.authority.insecure_clone();
    let p0 = pk(&w.players[0]);
    let all = permission_ixs(&w);
    for (i, p) in all.iter().enumerate() {
        assert!(w.set_seat(0, Some(p0)).is_err(), "no seat with {i} of 9 permissions");
        w.sends(ER, &[&a], &[p.clone()]).unwrap();
        w.sends(ER, &[&a], &[p.clone()]).expect("creating a permission twice is a no-op");
    }
    // A public account, and a mismatched target, are refused.
    let wrong = w.permission_ix(S6Kind::Deck, 0, w.cards(0));
    assert!(w.sends(ER, &[&a], &[wrong]).is_err());
    let public = w.permission_ix(S6Kind::Hand, 0, w.key(S6_HAND_SEED));
    assert!(w.sends(ER, &[&a], &[public]).is_err());
    w.set_seat(0, Some(p0)).unwrap();
}

#[test]
fn deals_match_the_rules_crate() {
    let mut worst = 0;
    for seats in [&[0u8, 1][..], &[1, 3], &[0, 2, 3], &[0, 1, 2, 3]] {
        let mut w = seated(seats);
        w.run(5, 0);
        for n in 0..5u8 {
            let previous = w.peek::<S6Table>(&w.table).button;
            let (entropy, vrf) = (sample_entropy(n), hashv(&[b"test vrf", &[n]]).to_bytes());
            w.svm.set_vrf_randomness(Some(vrf));
            w.seed_hand(seats, &entropy);
            let cu = w.advance();
            assert_eq!(w.hand().state, DEALING, "all in, so no need to wait out the window");
            let results = w.tick();
            assert_eq!(results.len(), 1);
            let callback_cu = *results[0].as_ref().unwrap();
            worst = worst.max(callback_cu);
            w.check_deal(&vrf, &entropy, seats, previous);
            if n == 0 {
                println!("{} seats: request advance {cu} CU, callback {callback_cu} CU", seats.len());
            }
            // Nothing private is left once the hand ends.
            let until = w.hand().deadline;
            w.time(until);
            w.advance();
            assert_eq!(w.hand().state, WAITING);
            for s in 0..4 {
                assert_eq!(w.raw(&w.cards(s))[41..], [0u8; 26], "cards cleared");
                assert_eq!(w.raw(&w.entropy(s))[41..], [0u8; 40], "entropy cleared");
            }
        }
        assert_eq!((w.house().hands, w.house().deals), (5, 5));
    }
    assert!((worst + PROOF_CU) * 4 <= ORACLE_CU_LIMIT * 3, "less than 25% spare: {worst}");
}

#[test]
fn a_missed_entropy_window_sits_that_seat_out() {
    let mut w = seated(&[0, 1, 2, 3]);
    let (entropy, vrf) = (sample_entropy(0), [9u8; 32]);
    w.svm.set_vrf_randomness(Some(vrf));
    w.run(2, 0);
    w.seed_hand(&[0, 1, 3], &entropy);
    w.advance();
    assert_eq!(w.hand().state, SEEDING, "waits for the window");
    w.time(T0 + ENTROPY_WINDOW_SECS);
    assert!(w.submit(2, 2, entropy[2]).is_err(), "too late");
    w.advance();
    w.tick();
    w.check_deal(&vrf, &entropy, &[0, 1, 3], 0);

    // Fewer than two: back to waiting, then a new hand after 3 s.
    let until = w.hand().deadline;
    w.time(until);
    w.advance();
    w.seed_hand(&[0], &entropy);
    w.time(until + ENTROPY_WINDOW_SECS);
    w.advance();
    assert_eq!((w.hand().state, w.house().too_few), (WAITING, 1));
    assert_eq!(w.hand().deadline, until + ENTROPY_WINDOW_SECS + RETRY_SECS);
}

#[test]
fn entropy_is_accepted_only_from_the_seats_player() {
    let mut w = seated(&[0, 1, 2]);
    let e = sample_entropy(0);
    assert!(w.submit(0, 0, e[0]).is_err(), "not in Seeding");
    w.run(1, 0);
    w.advance();
    assert!(w.submit(1, 0, e[1]).is_err(), "another seat");
    assert!(w.submit(3, 3, e[3]).is_err(), "an empty seat");
    w.submit(0, 0, e[0]).unwrap();
    assert!(w.submit(0, 0, e[1]).is_err(), "write-once");
    assert!(w.peek::<S6Entropy>(&w.entropy(0)).bytes == e[0]);
    assert!(w.peek::<S6Entropy>(&w.entropy(1)).bytes == [0; 32]);
}

#[test]
fn stale_repeated_and_forged_callbacks_change_nothing() {
    let mut w = seated(&[0, 1, 2, 3]);
    let (entropy, vrf) = (sample_entropy(0), [5u8; 32]);
    w.run(1, 0);
    w.seed_hand(&[0, 1, 2, 3], &entropy);
    w.advance();
    let request = w.hand().request_no;
    let keys: Vec<Pubkey> = vec![w.table, w.key(S6_HAND_SEED), w.key(S6_DECK_SEED), w.cards(0), w.cards(1), w.cards(2), w.cards(3)];
    let snapshot = |w: &World| keys.iter().map(|k| w.raw(k)).collect::<Vec<_>>();
    let before = snapshot(&w);

    // Forged: the attacker signs, or names the real identity without its signature.
    let attacker = Keypair::new();
    let identity = Pubkey::new_from_array(scoped_vrf_identity_const(&per_spike::ID).0);
    let signed_by_attacker = w.callback_ix(pk(&attacker), true, [1; 32], request);
    assert!(w.sends(ER, &[&attacker], &[signed_by_attacker]).is_err());
    let unsigned = w.callback_ix(identity, false, [1; 32], request);
    assert!(w.sends(ER, &[&attacker], &[unsigned]).is_err());
    assert!(snapshot(&w) == before);

    // Stale: an old or unknown request number from the real identity.
    for number in [request - 1, request + 1, 0, u64::MAX] {
        w.vrf_callback([1; 32], number);
        assert!(snapshot(&w) == before, "request number {number} must be ignored");
    }
    // Current, then repeated with other randomness.
    w.vrf_callback(vrf, request);
    w.check_deal(&vrf, &entropy, &[0, 1, 2, 3], 0);
    let dealt = snapshot(&w);
    w.vrf_callback([7; 32], request);
    assert!(snapshot(&w) == dealt, "a repeated callback must be ignored");
}

#[test]
fn a_stuck_deal_retries_then_gives_up_then_recovers() {
    let mut w = seated(&[0, 1, 2, 3]);
    let first = sample_entropy(1);
    w.run(3, 0);

    // Hand 1: the first request is never answered, the second is. Same entropy.
    let vrf = [3u8; 32];
    w.seed_hand(&[0, 1, 2, 3], &first);
    w.advance();
    let r1 = w.hand().request_no;
    w.time(T0 + DEAL_DEADLINE_SECS - 1);
    w.advance();
    assert_eq!(w.hand().state, DEALING);
    w.time(T0 + DEAL_DEADLINE_SECS);
    w.advance();
    assert_eq!((w.hand().state, w.hand().failed_deals), (SEEDING, 1));
    assert!(w.submit(0, 0, [8; 32]).is_err(), "a retry keeps the entropy it has");
    w.advance();
    assert_eq!(w.hand().request_no, r1 + 1);
    w.vrf_callback([1; 32], r1);
    assert_eq!(w.hand().state, DEALING, "the late answer to request 1 is ignored");
    w.vrf_callback(vrf, r1 + 1);
    w.check_deal(&vrf, &first, &[0, 1, 2, 3], 0);

    // Hand 2: three failures in a row end in Waiting.
    let t = w.hand().deadline;
    w.time(t);
    w.advance();
    w.seed_hand(&[0, 1, 2, 3], &sample_entropy(2));
    let mut now = t;
    for failure in 1..=MAX_FAILED_DEALS {
        w.advance();
        assert_eq!(w.hand().state, DEALING);
        now += DEAL_DEADLINE_SECS;
        w.time(now);
        w.advance();
        assert_eq!(w.hand().failed_deals, failure);
    }
    assert_eq!((w.hand().state, w.house().abandoned, w.house().stuck), (WAITING, 1, 4));
    assert!(w.hand().commitment == [0; 32]);

    // Hand 3: every late answer arrives first and is ignored, then the deal works.
    w.advance();
    assert_eq!(w.hand().state, WAITING, "waits 3 s first");
    w.time(now + RETRY_SECS);
    w.svm.set_vrf_randomness(Some(vrf));
    let button = w.peek::<S6Table>(&w.table).button;
    let third = sample_entropy(3);
    w.seed_hand(&[0, 1, 2, 3], &third);
    let late = w.tick();
    assert_eq!(late.len(), 5, "all five unanswered requests");
    assert!(late.iter().all(Result::is_ok) && w.hand().state == SEEDING);
    w.advance();
    w.tick();
    w.check_deal(&vrf, &third, &[0, 1, 2, 3], button);
}

#[test]
fn a_new_player_never_reads_the_last_players_cards() {
    let mut w = seated(&[0, 1]);
    w.run(1, 0);
    w.seed_hand(&[0, 1], &sample_entropy(0));
    assert!(w.set_seat(0, None).is_err(), "not during a hand");
    w.advance();
    w.tick();
    let (cards0, deck, entropy0) = (w.cards(0), w.key(S6_DECK_SEED), w.entropy(0));
    let can_read = |w: &mut World, who: Option<usize>, key: &Pubkey| {
        let user = who.map(|i| w.players[i].pubkey());
        w.svm.set_authorized_user(user);
        w.svm.get_account_for(ER, &ad(key)).is_some()
    };
    assert!(can_read(&mut w, Some(0), &cards0));
    for who in [Some(1), Some(2), None] {
        assert!(!can_read(&mut w, who, &cards0));
    }
    for who in [Some(0), Some(1), None] {
        assert!(!can_read(&mut w, who, &deck) && !can_read(&mut w, who, &entropy0));
    }
    assert!(w.raw(&cards0)[41..43] != [0, 0], "dealt");
    let until = w.hand().deadline;
    w.time(until);
    w.advance();
    let p2 = pk(&w.players[2]);
    w.set_seat(0, Some(p2)).unwrap();
    assert_eq!(w.raw(&cards0)[41..], [0u8; 26]);
    assert!(can_read(&mut w, Some(2), &cards0) && !can_read(&mut w, Some(0), &cards0));
    // Private accounts never reach the base layer.
    for k in [cards0, deck, entropy0] {
        let base = w.svm.get_account_for(BASE, &ad(&k)).unwrap().data;
        let zeros = base.len() - if k == deck { 40 } else { 41 };
        assert!(base[base.len() - zeros..].iter().all(|b| *b == 0));
    }
}

#[test]
fn captures_early_in_window_and_missed() {
    let mut w = seated(&[]);
    // (feed second, clock second) pairs relative to the target, and the outcome.
    let cases: [(&[(i64, i64)], u8, i64); 7] = [
        (&[(-1, 0), (0, 0)], CAPTURED, 0),
        (&[(-1, 1), (1, 1)], CAPTURED, 1),
        (&[(0, -1)], CAPTURED, 0), // feed ahead of the clock
        (&[(-1, 0), (-1, 1), (-1, 2)], MISSED_FEED_BEHIND, -1),
        (&[(-1, 1), (0, 2)], MISSED_FEED_IN_WINDOW, 0),
        (&[(-1, 1), (2, 1), (2, 2)], MISSED_FEED_PAST, 2),
        (&[(-1, 1), (3, 3)], MISSED_FEED_PAST, 3),
    ];
    w.run(0, cases.len() as u16);
    w.feed(5_600_000_000, T0);
    w.advance();
    for (i, (steps, outcome, offset)) in cases.into_iter().enumerate() {
        let h = w.hand();
        assert_eq!((h.state, h.target), (WINDOW, w.now() + CAPTURE_DELAY_SECS));
        let prices = h.prices;
        for (n, (feed, clock)) in steps.iter().enumerate() {
            w.feed(5_600_000_000 + i as i64, h.target + feed);
            w.time(h.target + clock);
            w.advance();
            assert_eq!(w.house().captured + w.house().missed, i as u32 + u32::from(n + 1 == steps.len()));
        }
        let r = w.house().ring[i % RING];
        assert_eq!((r.outcome, r.publish_time - r.target, r.calls), (outcome, offset, steps.len() as u16), "case {i}");
        let stored = w.hand().prices[i % 4];
        if outcome == CAPTURED {
            assert_eq!(stored, 5_600_000_000 + i as i64);
        } else {
            assert_eq!(stored, prices[i % 4], "a miss stores nothing");
        }
    }
    assert_eq!((w.house().captured, w.house().missed, w.hand().state), (3, 4, WAITING));
}

#[test]
fn wrong_accounts_are_errors() {
    let mut w = seated(&[0, 1]);
    let a = w.authority.insecure_clone();
    let good = ix(instruction::S6Advance {}, w.advance_accounts(), vec![]);
    for (i, other) in [(1usize, 2usize), (3, 4), (4, 5), (8, 9), (11, 10), (12, 13), (14, 0), (15, 14), (16, 18)] {
        let mut bad = good.clone();
        bad.accounts[i].pubkey = good.accounts[other].pubkey;
        assert!(w.sends(ER, &[&a], &[bad]).is_err(), "account {i} replaced by {other}");
    }
    w.sends(ER, &[&a], &[good]).unwrap();
}

/// Random clock jumps, feeds, submissions and callbacks: advance never errors.
#[test]
fn advance_at_random_never_errors() {
    for round in 0..12u64 {
        let mut w = seated(&[0, 1, 2, 3]);
        w.run(40, 40);
        let mut state = hashv(&[b"rng", &round.to_le_bytes()]).to_bytes();
        let mut rnd = |n: u64| {
            state = hashv(&[&state]).to_bytes();
            u64::from_le_bytes(state[..8].try_into().unwrap()) % n
        };
        let mut now = T0;
        for step in 0..500u64 {
            match rnd(10) {
                0..=2 => now += rnd(4) as i64,
                3 => {
                    let s = rnd(4) as u8;
                    let _ = w.submit(s.into(), s, hashv(&[&step.to_le_bytes(), &[s]]).to_bytes());
                }
                4 => {
                    for s in 0..4u8 {
                        let _ = w.submit(s.into(), s, hashv(&[&step.to_le_bytes(), &[s]]).to_bytes());
                    }
                }
                5 => assert!(w.tick().iter().all(Result::is_ok), "callbacks never fail"),
                6 => w.feed(rnd(3) as i64 * 1_000, now + rnd(5) as i64 - 3),
                7 => w.feed_data(vec![rnd(256) as u8; rnd(200) as usize]),
                _ => {}
            }
            w.time(now);
            w.advance();
        }
        let h = w.house();
        assert!(h.calls >= 500 && h.hands > 0);
    }
}

/// The real Hydra program, with this test as the cranker.
#[test]
fn hydra_schedules_triggers_and_cancels() {
    let mut w = seated(&[0, 1, 2, 3]);
    let a = w.authority.insecure_clone();
    let cranker = Keypair::new();
    let crank_pda = |w: &World, seed: &[u8; 32]| Pubkey::find_program_address(&[b"crank", w.table.as_ref(), seed], &HYDRA).0;
    let schedule = |w: &World, seed: [u8; 32], remaining: u64| {
        ix(
            instruction::S7Schedule { seed, interval_slots: 2, remaining, cu_limit: 250_000 },
            accounts::S7Schedule {
                authority: pk(&a),
                advance: w.advance_accounts(),
                crank: crank_pda(w, &seed),
                vault: EPHEMERAL_VAULT_ID,
                magic_program: MAGIC_PROGRAM_ID,
                hydra_program: HYDRA,
            },
            vec![],
        )
    };
    let cancel = |w: &World, crank: Pubkey, signer: &Keypair| {
        ix(
            instruction::S7Cancel {},
            accounts::S7Cancel { authority: pk(signer), table: w.table, crank, vault: EPHEMERAL_VAULT_ID, magic_program: MAGIC_PROGRAM_ID, hydra_program: HYDRA },
            vec![],
        )
    };
    let trigger = |w: &World, crank: Pubkey| {
        let limit = [&[2u8][..], &250_000u32.to_le_bytes()].concat();
        vec![
            Instruction { program_id: ad(&COMPUTE_BUDGET), accounts: vec![], data: limit },
            Instruction {
                program_id: ad(&HYDRA),
                accounts: vec![AccountMeta::new(ad(&crank), false), AccountMeta::new(cranker.pubkey(), true), AccountMeta::new_readonly(ad(&IX_SYSVAR), false)],
                data: vec![1],
            },
            ix(instruction::S6Advance {}, w.advance_accounts(), vec![]),
        ]
    };
    let lamports = |w: &World| w.svm.ephemeral().get_account(&ad(&w.table)).unwrap().lamports;
    // Hydra header: remaining at 80, executed at 96, next_exec_slot at 64.
    let word = |w: &World, crank: &Pubkey, at: usize| u64::from_le_bytes(w.raw(crank)[at..at + 8].try_into().unwrap());

    w.run(1, 1);
    let start = lamports(&w);
    let (one, two) = ([1u8; 32], [2u8; 32]);
    let (c1, c2) = (crank_pda(&w, &one), crank_pda(&w, &two));
    let cu = { let i = schedule(&w, one, 0); w.sends(ER, &[&a], &[i]).unwrap() };
    let rent = start - lamports(&w);
    assert_eq!(word(&w, &c1, 80), u64::MAX, "zero is stored as forever");
    // A replacement fits beside the live crank (S5 failed here).
    let i = schedule(&w, two, 3);
    w.sends(ER, &[&a], &[i]).expect("the table can sponsor a second crank");
    assert_eq!((w.peek::<S6Table>(&w.table).crank, start - lamports(&w)), (c2, 2 * rent));

    w.svm.warp_to_slot(w.svm.ephemeral().get_sysvar::<Clock>().slot + 2);
    let ixs = trigger(&w, c2);
    let size = {
        let msg = Message::new(&ixs, Some(&cranker.pubkey()));
        Transaction::new(&[&cranker], msg, w.svm.latest_blockhash_for(ER)).message_data().len() + 65
    };
    let used = w.sends(ER, &[&cranker], &ixs).unwrap();
    assert!(size <= 1232, "trigger is {size} bytes");
    assert_eq!((w.house().crank_calls, w.hand().state, word(&w, &c2, 80)), (1, SEEDING, 2));
    assert!(w.sends(ER, &[&cranker], &ixs).is_err(), "not due again in the same slot");
    // c1 is live too, but it is no longer the table's crank.
    let other = trigger(&w, c1);
    w.sends(ER, &[&cranker], &other).unwrap();
    assert_eq!((w.house().crank_calls, w.house().calls), (1, 2));
    assert_eq!(word(&w, &c1, 80), u64::MAX, "forever does not count down");
    println!("hydra: schedule {cu} CU, rent {rent} lamports, trigger {used} CU, {size} bytes");

    let i = cancel(&w, c1, &cranker);
    assert!(w.sends(ER, &[&cranker], &[i]).is_err(), "only the table's authority cancels");
    for c in [c1, c2] {
        let i = cancel(&w, c, &a);
        w.sends(ER, &[&a], &[i]).unwrap();
        assert!(w.svm.ephemeral().get_account(&ad(&c)).is_none_or(|x| x.data.is_empty()), "crank closed");
    }
    assert_eq!(lamports(&w), start, "both rents came back to the table");
    assert!(w.sends(ER, &[&cranker], &ixs).is_err(), "a cancelled crank cannot run");
}

#[test]
fn the_probe_stores_only_a_yes_or_no() {
    let mut w = seated(&[0, 1]);
    let stranger = Keypair::new();
    let house = w.key(S6_HOUSE_SEED);
    let probe = |w: &mut World, expected: [u8; 32]| {
        let accs = accounts::S6ReadProbe { signer: pk(&stranger), target: w.cards(0), house };
        w.sends(ER, &[&stranger], &[ix(instruction::S6ReadProbe { offset: 40, len: 27, expected }, accs, vec![])]).unwrap();
        w.house().probe
    };
    let actual = hashv(&[&w.raw(&w.cards(0))[40..67]]).to_bytes();
    assert_eq!((probe(&mut w, [0; 32]), probe(&mut w, actual)), (1, 2));
}
