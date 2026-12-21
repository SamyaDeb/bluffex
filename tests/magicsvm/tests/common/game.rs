//! One table in a `World`, with helpers that play it through real instructions.
use super::*;
use {
    ephemeral_rollups_sdk::vrf::consts::{scoped_vrf_identity_const, VRF_PROGRAM_ID},
    market_holdem::{
        instructions::{PlayerAction, TableAccount},
        seal::{lock_commitment, open_commitment, CHOICE_HOLD},
    },
    solana_curve25519::{
        ristretto::{multiply_ristretto, PodRistrettoPoint},
        scalar::PodScalar,
    },
    std::ops::{Deref, DerefMut},
};

pub const HYDRA: Pubkey = anchor_lang::pubkey!("eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf");
const G: [u8; 32] = [
    0xe2, 0xf2, 0xae, 0x0a, 0x6a, 0xbc, 0x4e, 0x71, 0xa8, 0x84, 0xa9, 0x61, 0xc5, 0x00, 0x51, 0x5f, 0x58, 0xe3, 0x0b, 0x6a, 0xa5, 0x82, 0xdd,
    0x8d, 0xb6, 0xa6, 0x59, 0x45, 0xe0, 0x8d, 0x2d, 0x76,
];

fn mul(scalar: &[u8; 32], point: &[u8; 32]) -> [u8; 32] {
    multiply_ristretto(&PodScalar(*scalar), &PodRistrettoPoint(*point)).unwrap().0
}

impl Player {
    pub fn seal_key(&self) -> [u8; 32] {
        mul(&self.secret, &G)
    }
    /// What the player's client does: opens a sealed hand with the secret scalar and what
    /// is on chain. Returns the cards and salt, whatever they are.
    pub fn open(&self, table: &Pubkey, cards: &HoleCards) -> ([i8; 2], [u8; 30]) {
        let shared = mul(&self.secret, &cards.ephemeral_key);
        let pad = hashv(&[
            b"bluffex/v1/pad__",
            &shared,
            &cards.ephemeral_key,
            &self.seal_key(),
            table.as_ref(),
            &cards.hand_number.to_le_bytes(),
            &[cards.seat],
        ])
        .to_bytes();
        let plain: [u8; 32] = std::array::from_fn(|i| pad[i] ^ cards.sealed[i]);
        ([plain[0] as i8, plain[1] as i8], plain[2..].try_into().unwrap())
    }
}

pub struct Game {
    pub w: World,
    pub id: u64,
    pub table: Pubkey,
    pub seats: [Option<Player>; 4],
    /// Cash Out: the latest choice each seat sent on the flop and the turn (0 hold, 1 lock),
    /// and the hand they belong to. `reveal` opens with these.
    pub sent: [[u8; 2]; 4],
    pub sent_hand: u64,
}

impl Deref for Game {
    type Target = World;
    fn deref(&self) -> &World {
        &self.w
    }
}
impl DerefMut for Game {
    fn deref_mut(&mut self) -> &mut World {
        &mut self.w
    }
}

/// A table with every account and permission, and nobody seated.
pub fn table(bots_allowed: bool) -> Game {
    let mut g = bare_table(bots_allowed);
    for s in 0..4 {
        let i = g.permissions_ix(s);
        g.on_per(i).unwrap();
    }
    g
}

/// Created and delegated, without permissions.
pub fn bare_table(bots_allowed: bool) -> Game {
    bare_table_in(world(), 7, bots_allowed)
}

/// The same, in a world that may already have tables.
pub fn bare_table_in(mut w: World, id: u64, bots_allowed: bool) -> Game {
    let table = table_key(id);
    let sponsor = w.sponsor.insecure_clone();
    let mut g = {
        let host = Keypair::new();
        let i = create_table_ix(&w, &pk(&host), id, bots_allowed);
        w.send(BASE, &[&sponsor, &host], &[i]).unwrap();
        w.tables.push(table);
        w.host = Some(host);
        Game { w, id, table, seats: [None, None, None, None], sent: [[0; 2]; 4], sent_hand: 0 }
    };
    let mut targets = vec![(TableAccount::Table, 0, table), (TableAccount::Hand, 0, hand_key(&table))];
    for seat in 0..4 {
        let i = create_seat_ix(&g, id, seat);
        g.on_base(i).unwrap();
        targets.push((TableAccount::HoleCards, seat, cards_key(&table, seat)));
        targets.push((TableAccount::Entropy, seat, entropy_key(&table, seat)));
    }
    for (kind, seat, target) in targets {
        let i = ix(instruction::DelegateTableAccount { id, kind, seat }, g.delegate_accounts(target));
        g.on_base(i).unwrap();
    }
    g.feed(15_000_000_000, T0);
    g
}

pub fn create_table_ix(w: &World, host: &Pubkey, id: u64, bots_allowed: bool) -> Instruction {
    let table = table_key(id);
    ix(
        instruction::CreateTable { id, bots_allowed },
        accounts::CreateTable {
            host: *host,
            payer: pk(&w.sponsor),
            config: config_key(),
            table,
            hand: hand_key(&table),
            system_program: system_program::ID,
        },
    )
}

pub fn create_seat_ix(w: &World, id: u64, seat: u8) -> Instruction {
    let table = table_key(id);
    ix(
        instruction::CreateSeat { _id: id, seat },
        accounts::CreateSeat {
            payer: pk(&w.sponsor),
            table,
            cards: cards_key(&table, seat),
            entropy: entropy_key(&table, seat),
            system_program: system_program::ID,
        },
    )
}

/// A table with a live crank and a fresh 100 USDC player in each of `seats`.
pub fn seated(seats: &[u8]) -> Game {
    let mut g = seated_without_crank(seats);
    g.ensure_crank();
    g
}

pub fn seated_without_crank(seats: &[u8]) -> Game {
    let mut g = table(false);
    for &s in seats {
        let p = g.player(100 * USDC);
        g.sit(s, p).unwrap();
    }
    g
}

pub fn entropy(n: u8) -> [[u8; 32]; 4] {
    std::array::from_fn(|s| hashv(&[b"test entropy", &[n, s as u8]]).to_bytes())
}

impl Game {
    pub fn tab(&self) -> Table {
        self.get(&self.table)
    }
    pub fn hand(&self) -> Hand {
        self.get(&hand_key(&self.table))
    }
    pub fn cards(&self, seat: u8) -> HoleCards {
        self.get(&cards_key(&self.table, seat))
    }
    pub fn at(&self, seat: u8) -> Player {
        self.seats[usize::from(seat)].as_ref().expect("a player in that seat").copy()
    }
    pub fn stack(&self, seat: u8) -> u64 {
        self.tab().seats[usize::from(seat)].stack
    }

    // ---------- seats ----------

    pub fn permissions_ix(&self, seat: u8) -> Instruction {
        let (cards, entropy) = (cards_key(&self.table, seat), entropy_key(&self.table, seat));
        ix(
            instruction::InitTablePermissions { seat },
            accounts::InitTablePermissions {
                table: self.table,
                cards,
                cards_permission: perm(&cards),
                entropy,
                entropy_permission: perm(&entropy),
                programs: programs(),
            },
        )
    }
    pub fn seat_accounts(&self, seat: u8, signer: Pubkey, wallet: &Pubkey, token: Option<Pubkey>) -> accounts::SeatChange {
        let cards = cards_key(&self.table, seat);
        accounts::SeatChange {
            signer,
            table: self.table,
            hand: hand_key(&self.table),
            ledger: ledger_key(wallet),
            cards,
            cards_permission: perm(&cards),
            session_token: token,
            programs: programs(),
        }
    }
    /// Signed by the session key.
    pub fn sit_ix(&self, seat: u8, p: &Player, seal_key: [u8; 32]) -> Instruction {
        let token = Some(token_key(&p.skey(), &p.key()));
        ix(instruction::Sit { seat, seal_key }, self.seat_accounts(seat, p.skey(), &p.key(), token))
    }
    pub fn sit(&mut self, seat: u8, p: Player) -> Result<u64, String> {
        let i = self.sit_ix(seat, &p, p.seal_key());
        let r = self.send(ER, &[&p.session], &[i])?;
        self.seats[usize::from(seat)] = Some(p);
        Ok(r)
    }
    pub fn leave(&mut self, seat: u8) -> Result<Player, String> {
        let p = self.at(seat);
        let token = Some(token_key(&p.skey(), &p.key()));
        let i = ix(instruction::Leave { seat }, self.seat_accounts(seat, p.skey(), &p.key(), token));
        self.send(ER, &[&p.session], &[i])?;
        Ok(self.seats[usize::from(seat)].take().unwrap())
    }
    pub fn evict(&mut self, seat: u8) -> Result<u64, String> {
        let (p, anyone) = (self.at(seat), Keypair::new());
        let i = ix(instruction::Evict { seat }, self.seat_accounts(seat, pk(&anyone), &p.key(), None));
        self.send(ER, &[&anyone], &[i])
    }
    pub fn sit_in(&mut self, seat: u8) -> Result<u64, String> {
        let p = self.at(seat);
        let accs = accounts::SitIn { signer: p.skey(), table: self.table, session_token: Some(token_key(&p.skey(), &p.key())) };
        self.send(ER, &[&p.session], &[ix(instruction::SitIn { seat }, accs)])
    }
    pub fn top_up(&mut self, seat: u8) -> Result<u64, String> {
        let p = self.at(seat);
        let accs = accounts::TopUp {
            signer: p.skey(),
            table: self.table,
            hand: hand_key(&self.table),
            ledger: ledger_key(&p.key()),
            session_token: Some(token_key(&p.skey(), &p.key())),
        };
        self.send(ER, &[&p.session], &[ix(instruction::TopUp { seat }, accs)])
    }
    pub fn sit_bot(&mut self, seat: u8, p: Player) {
        let (operator, token) = (self.bot_operator.insecure_clone(), Some(token_key(&p.skey(), &p.key())));
        let accs = accounts::SitBot { sit: self.seat_accounts(seat, p.skey(), &p.key(), token), bot_operator: pk(&operator), config: config_key() };
        let i = ix(instruction::SitBot { seat, seal_key: p.seal_key() }, accs);
        self.send(ER, &[&p.session, &operator], &[i]).unwrap();
        self.seats[usize::from(seat)] = Some(p);
    }
    pub fn close(&mut self, signer: &Keypair, crank: Option<Pubkey>) -> Result<u64, String> {
        let accs = accounts::CloseTable {
            signer: pk(signer),
            config: config_key(),
            table: self.table,
            crank,
            programs: crank_programs(),
        };
        self.send(ER, &[signer], &[ix(instruction::CloseTable {}, accs)])
    }

    // ---------- the hand ----------

    pub fn submit_ix(&self, signer: Pubkey, seat: u8, token: Option<Pubkey>, bytes: [u8; 32]) -> Instruction {
        let accs = accounts::SubmitEntropy {
            signer,
            table: self.table,
            hand: hand_key(&self.table),
            entropy: entropy_key(&self.table, seat),
            session_token: token,
        };
        ix(instruction::SubmitEntropy { bytes }, accs)
    }
    pub fn submit(&mut self, seat: u8, bytes: [u8; 32]) -> Result<u64, String> {
        let p = self.at(seat);
        let i = self.submit_ix(p.skey(), seat, Some(token_key(&p.skey(), &p.key())), bytes);
        self.send(ER, &[&p.session], &[i])
    }
    pub fn advance_accounts(&self) -> accounts::Advance {
        let t = &self.table;
        accounts::Advance {
            config: config_key(),
            table: *t,
            hand: hand_key(t),
            house: house_key(),
            season: season_key(),
            cards0: cards_key(t, 0),
            cards1: cards_key(t, 1),
            cards2: cards_key(t, 2),
            cards3: cards_key(t, 3),
            entropy0: entropy_key(t, 0),
            entropy1: entropy_key(t, 1),
            entropy2: entropy_key(t, 2),
            entropy3: entropy_key(t, 3),
            feed: SOL_USD_FEED,
            program_identity: pda(&[b"identity"]),
            oracle_queue: DEFAULT_EPHEMERAL_QUEUE,
            vrf_program: VRF_PROGRAM_ID,
            slot_hashes: SLOT_HASHES_ID,
            system_program: system_program::ID,
        }
    }
    pub fn advance_ix(&self) -> Instruction {
        ix(instruction::Advance {}, self.advance_accounts())
    }
    /// Never errors with the right accounts. Returns the compute used.
    pub fn advance(&mut self) -> u64 {
        let i = self.advance_ix();
        self.on_per(i).expect("advance must not error with the right accounts")
    }
    /// One slot passes; VRF requests from the last slot are answered.
    pub fn tick(&mut self) -> Vec<Result<u64, String>> {
        let slot = self.svm.ephemeral().get_sysvar::<Clock>().slot;
        let r = self
            .svm
            .warp_to_slot(slot + 1)
            .into_iter()
            .map(|r| r.map(|m| m.compute_units_consumed).map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs)))
            .collect();
        self.conserve();
        r
    }
    pub fn callback_ix(&self, identity: Pubkey, signs: bool, randomness: [u8; 32], request_no: u64) -> Instruction {
        let v = self.advance_accounts();
        let accs = accounts::DealCallback {
            vrf_program_identity: identity,
            table: v.table,
            hand: v.hand,
            cards0: v.cards0,
            cards1: v.cards1,
            cards2: v.cards2,
            cards3: v.cards3,
            entropy0: v.entropy0,
            entropy1: v.entropy1,
            entropy2: v.entropy2,
            entropy3: v.entropy3,
        };
        let mut i = ix(instruction::DealCallback { randomness, request_no }, accs);
        i.accounts[0].is_signer = signs;
        i
    }
    /// A callback that carries the real scoped identity as a signer, with signature checks
    /// off. Only the VRF program can do this on a real validator.
    pub fn vrf_callback(&mut self, randomness: [u8; 32], request_no: u64) -> u64 {
        let i = self.callback_ix(vrf_identity(), true, randomness, request_no);
        let payer = Keypair::new().pubkey();
        let er = self.svm.ephemeral_mut();
        er.airdrop(&payer, 1_000_000_000).unwrap();
        er.set_sigverify(false);
        let msg = Message::new_with_blockhash(&[i], Some(&payer), &er.latest_blockhash());
        let r = er.send_transaction(Transaction::new_unsigned(msg));
        er.set_sigverify(true);
        er.expire_blockhash();
        let cu = r.map(|m| m.compute_units_consumed).map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs)).expect("the callback must not fail");
        self.conserve();
        cu
    }
    pub fn play_accounts(&self, seat: u8) -> accounts::Act {
        let p = self.at(seat);
        accounts::Act {
            signer: p.skey(),
            table: self.table,
            hand: hand_key(&self.table),
            session_token: Some(token_key(&p.skey(), &p.key())),
        }
    }
    pub fn act_ix(&self, seat: u8, action: PlayerAction, lock_commit: [u8; 32]) -> Instruction {
        ix(instruction::Act { action, lock_commit }, self.play_accounts(seat))
    }
    /// What the client sends with an action: on the flop and the turn a fresh commitment to
    /// `choice` with the seat's salt and next action count; zeros on the other streets.
    pub fn lock_commit(&self, seat: u8, choice: u8) -> [u8; 32] {
        let h = self.hand();
        let k = match h.street {
            1 => 0,
            2 => 1,
            _ => return [0; 32],
        };
        let (_, salt) = self.open(seat);
        let seq = h.lock_seqs[k][usize::from(seat)] + 1;
        lock_commitment(&self.table.to_bytes(), h.hand_number, seat, h.street, seq, choice, &salt)
    }
    /// Signed by the seat's session key. Holds: the commitment is to "hold".
    pub fn act(&mut self, seat: u8, action: PlayerAction) -> Result<u64, String> {
        self.act_choice(seat, action, CHOICE_HOLD)
    }
    /// An action with a Cash Out choice (doc 02): 0 hold, 1 lock.
    pub fn act_choice(&mut self, seat: u8, action: PlayerAction, choice: u8) -> Result<u64, String> {
        let h = self.hand();
        if self.sent_hand != h.hand_number {
            self.sent = [[0; 2]; 4];
            self.sent_hand = h.hand_number;
        }
        let commit = self.lock_commit(seat, choice);
        let (p, i) = (self.at(seat), self.act_ix(seat, action, commit));
        let r = self.send(ER, &[&p.session], &[i]);
        if r.is_ok() && (h.street == 1 || h.street == 2) {
            self.sent[usize::from(seat)][usize::from(h.street - 1)] = choice;
        }
        r
    }
    /// The clock acted for `seat` on this street: its commitment is zeros, which open as hold.
    pub fn clock_acted(&mut self, seat: u8, street: u8) {
        if street == 1 || street == 2 {
            self.sent[usize::from(seat)][usize::from(street - 1)] = CHOICE_HOLD;
        }
    }
    pub fn reveal_ix(&self, seat: u8, cards: [i8; 2], salt: [u8; 30], choices: [u8; 2]) -> Instruction {
        ix(instruction::Reveal { seat, cards, salt, choices }, self.play_accounts(seat))
    }
    /// Opens the seat's own cards and Cash Out choices and shows them.
    pub fn reveal(&mut self, seat: u8) -> Result<u64, String> {
        let (cards, salt) = self.open(seat);
        let choices = if self.sent_hand == self.hand().hand_number { self.sent[usize::from(seat)] } else { [0; 2] };
        let (p, i) = (self.at(seat), self.reveal_ix(seat, cards, salt, choices));
        self.send(ER, &[&p.session], &[i])
    }
    /// Checks if that is free, otherwise calls.
    pub fn passive(&mut self) {
        let (h, seat) = (self.hand(), self.hand().actor);
        let owes = h.current_bet > h.committed_round[usize::from(seat)];
        self.act(seat, if owes { PlayerAction::Call } else { PlayerAction::Check }).unwrap();
    }
    /// The price the hand waits for arrives on time.
    pub fn capture(&mut self, price: i64) -> u64 {
        let target = self.hand().target;
        self.time(target);
        self.feed(price, target);
        self.advance()
    }
    /// Checks and calls, with rising prices, until the hand reaches `state` on `street`.
    pub fn play_to(&mut self, state: u8, street: u8) {
        let mut price = 15_000_000_000;
        while (self.hand().state, self.hand().street) != (state, street) {
            match self.hand().state {
                STATE_BETTING => self.passive(),
                STATE_CAPTURE => {
                    price += 10_000_000;
                    self.capture(price);
                }
                other => panic!("state {other} cannot lead there"),
            }
        }
    }
    pub fn record_ix(&self, p: &Player) -> Instruction {
        let accs = accounts::RecordResult {
            signer: p.skey(),
            ledger: ledger_key(&p.key()),
            hand: hand_key(&self.table),
            session_token: Some(token_key(&p.skey(), &p.key())),
        };
        ix(instruction::RecordResult {}, accs)
    }
    pub fn crank_key(&self, seed: &[u8; 32]) -> Pubkey {
        Pubkey::find_program_address(&[b"crank", self.table.as_ref(), seed], &HYDRA).0
    }
    pub fn schedule_accounts(&self, signer: Pubkey, seed: &[u8; 32]) -> accounts::Schedule {
        let old = self.tab().crank;
        accounts::Schedule {
            signer,
            advance: self.advance_accounts(),
            old_crank: (old != NO_KEY).then_some(old),
            crank: self.crank_key(seed),
            programs: crank_programs(),
        }
    }
    /// A stranger brings the crank back. The seed is the slot, so it is never used twice.
    pub fn ensure_crank(&mut self) {
        let anyone = Keypair::new();
        let mut seed = [0xC0; 32];
        seed[..8].copy_from_slice(&self.svm.ephemeral().get_sysvar::<Clock>().slot.to_le_bytes());
        let i = ix(instruction::EnsureCrank { seed }, self.schedule_accounts(pk(&anyone), &seed));
        self.send(ER, &[&anyone], &[i]).unwrap();
        assert!(self.tab().crank != NO_KEY);
    }
    /// The crank's address, for an instruction that takes it only if there is one.
    pub fn crank(&self) -> Option<Pubkey> {
        Some(self.tab().crank).filter(|c| *c != NO_KEY)
    }
    pub fn cancel_ix(&self, who: &Keypair, crank: Pubkey) -> Instruction {
        let accs = accounts::CancelCrank { signer: pk(who), config: config_key(), table: self.table, hand: hand_key(&self.table), crank, programs: crank_programs() };
        ix(instruction::CancelCrank {}, accs)
    }
    pub fn feed(&mut self, price: i64, publish_time: i64) {
        let mut d = std::fs::read(fixture("sol_usd_feed_tee.bin")).unwrap();
        d[73..81].copy_from_slice(&price.to_le_bytes());
        d[93..101].copy_from_slice(&publish_time.to_le_bytes());
        d[125..133].copy_from_slice(&1u64.to_le_bytes());
        self.feed_data(d);
    }
    pub fn feed_data(&mut self, data: Vec<u8>) {
        self.feed_owned(data, &ORACLE_PROGRAM_ID);
    }
    pub fn feed_owned(&mut self, data: Vec<u8>, owner: &Pubkey) {
        let a = Account { lamports: 1_000_000, data, owner: ad(owner), executable: false, rent_epoch: 0 };
        self.svm.ephemeral_mut().set_account(ad(&SOL_USD_FEED), a).unwrap();
    }
    /// Starts a hand and submits for every seat in `seats`.
    pub fn seed_hand(&mut self, seats: &[u8], entropy: &[[u8; 32]; 4]) {
        self.advance();
        assert_eq!(self.hand().state, STATE_SEEDING);
        for &s in seats {
            self.submit(s, entropy[usize::from(s)]).unwrap();
        }
    }
    /// A whole deal. Returns the compute of the callback.
    pub fn deal(&mut self, seats: &[u8], n: u8) -> u64 {
        let until = self.hand().deadline;
        if self.now() < until {
            self.time(until);
        }
        self.svm.set_vrf_randomness(Some(hashv(&[b"test vrf", &[n]]).to_bytes()));
        self.seed_hand(seats, &entropy(n));
        if self.hand().submitted != self.hand().eligible {
            let until = self.hand().deadline;
            self.time(until);
        }
        self.advance();
        assert_eq!(self.hand().state, STATE_DEALING);
        let r = self.tick();
        assert_eq!(self.hand().state, STATE_BETTING);
        r.last().unwrap().clone().unwrap()
    }
    /// Opens a seat's cards as its own client would, checked against `open_i`.
    pub fn open(&self, seat: u8) -> ([i8; 2], [u8; 30]) {
        let (cards, salt) = self.at(seat).open(&self.table, &self.cards(seat));
        let h = self.hand();
        let open = open_commitment(&self.table.to_bytes(), h.hand_number, seat, cards, &salt);
        assert!(open == h.open[usize::from(seat)], "seat {seat} does not match its open_i");
        (cards, salt)
    }
}

pub fn vrf_identity() -> Pubkey {
    Pubkey::new_from_array(scoped_vrf_identity_const(&market_holdem::ID).0)
}

pub fn crank_programs() -> accounts::CrankPrograms {
    accounts::CrankPrograms { vault: EPHEMERAL_VAULT_ID, magic_program: MAGIC_PROGRAM_ID, hydra_program: HYDRA }
}
