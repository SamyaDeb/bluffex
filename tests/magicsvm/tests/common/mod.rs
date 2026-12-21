//! A small world around the built program: one config, some wallets, any tables.
//!
//! After **every** transaction, sent or refused, `conserve` checks the G18 equation, so
//! each test is also a chip conservation test. Keys live in memory only.
#![allow(dead_code, deprecated)]

pub mod game;

use {
    anchor_lang::{
        prelude::{Pubkey, Rent},
        system_program, AccountDeserialize, Id, InstructionData, ToAccountMetas,
    },
    ephemeral_rollups_sdk::{
        access_control::structs::EphemeralPermission,
        anchor::DelegationProgram,
        consts::{EPHEMERAL_VAULT_ID, MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID},
        pda::{
            delegate_buffer_pda_from_delegated_account_and_owner_program,
            delegation_metadata_pda_from_delegated_account,
            delegation_record_pda_from_delegated_account,
        },
        vrf::consts::DEFAULT_EPHEMERAL_QUEUE,
    },
    magicblock_account::Account,
    magicsvm::{MagicSVM, TransactionTarget},
    market_holdem::{
        accounts,
        constants::*,
        instruction,
        season::{Season, SeasonPlayer},
        state::*,
    },
    solana_address::Address,
    solana_clock::Clock,
    solana_instruction::{AccountMeta, Instruction},
    solana_keypair::Keypair,
    solana_message::Message,
    solana_native_token::LAMPORTS_PER_SOL,
    solana_sha256_hasher::hashv,
    solana_signer::Signer,
    solana_transaction::Transaction,
    std::{collections::BTreeMap, path::PathBuf},
};

pub const BASE: TransactionTarget = TransactionTarget::Base;
pub const ER: TransactionTarget = TransactionTarget::Ephemeral;
pub const SESSION_KEYS_ID: Pubkey =
    anchor_lang::pubkey!("KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5");
pub const TOKEN: Pubkey = anchor_lang::pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const ATA: Pubkey = anchor_lang::pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
pub const LOADER: Pubkey = anchor_lang::pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
pub const USDC: u64 = 1_000_000;
pub const T0: i64 = 1_700_000_000;
pub const NO_KEY: Pubkey = Pubkey::new_from_array([0; 32]);

pub fn ad(p: &Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}
pub fn pk(k: &Keypair) -> Pubkey {
    Pubkey::new_from_array(k.pubkey().to_bytes())
}
pub fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &market_holdem::ID).0
}
pub fn perm(account: &Pubkey) -> Pubkey {
    EphemeralPermission::find_pda(account).0
}
pub fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("fixtures").join(name)
}

pub fn ix(data: impl InstructionData, accs: impl ToAccountMetas) -> Instruction {
    let accounts = accs
        .to_account_metas(None)
        .into_iter()
        .map(|m| AccountMeta { pubkey: ad(&m.pubkey), is_signer: m.is_signer, is_writable: m.is_writable })
        .collect();
    Instruction { program_id: ad(&market_holdem::ID), accounts, data: data.data() }
}

/// Puts `other` where the instruction names `account`.
pub fn swap(i: &mut Instruction, account: &Pubkey, other: &Pubkey) {
    i.accounts.iter_mut().find(|m| m.pubkey == ad(account)).expect("the instruction names it").pubkey = ad(other);
}

pub fn config_key() -> Pubkey {
    pda(&[CONFIG_SEED])
}
pub fn escrow_key() -> Pubkey {
    pda(&[ESCROW_SEED])
}
pub fn house_key() -> Pubkey {
    pda(&[HOUSE_SEED])
}
pub fn season_key() -> Pubkey {
    pda(&[SEASON_SEED])
}
pub fn vault_key() -> Pubkey {
    pda(&[HOUSE_VAULT_SEED])
}
pub fn ledger_key(wallet: &Pubkey) -> Pubkey {
    pda(&[LEDGER_SEED, wallet.as_ref()])
}
pub fn ticket_key(wallet: &Pubkey, nonce: u64) -> Pubkey {
    pda(&[DEPOSIT_SEED, wallet.as_ref(), &nonce.to_le_bytes()])
}
pub fn request_key(wallet: &Pubkey, nonce: u64) -> Pubkey {
    pda(&[WITHDRAW_SEED, wallet.as_ref(), &nonce.to_le_bytes()])
}
pub fn sweep_key(nonce: u64) -> Pubkey {
    pda(&[SWEEP_SEED, &nonce.to_le_bytes()])
}
pub fn table_key(id: u64) -> Pubkey {
    pda(&[TABLE_SEED, &id.to_le_bytes()])
}
pub fn hand_key(table: &Pubkey) -> Pubkey {
    pda(&[HAND_SEED, table.as_ref()])
}
pub fn cards_key(table: &Pubkey, seat: u8) -> Pubkey {
    pda(&[CARDS_SEED, table.as_ref(), &[seat]])
}
pub fn entropy_key(table: &Pubkey, seat: u8) -> Pubkey {
    pda(&[ENTROPY_SEED, table.as_ref(), &[seat]])
}
pub fn ata(wallet: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[wallet.as_ref(), TOKEN.as_ref(), mint.as_ref()], &ATA).0
}
pub fn token_key(session: &Pubkey, wallet: &Pubkey) -> Pubkey {
    let seeds: &[&[u8]] = &[b"session_token_v2", market_holdem::ID.as_ref(), session.as_ref(), wallet.as_ref()];
    Pubkey::find_program_address(seeds, &SESSION_KEYS_ID).0
}
pub fn programs() -> accounts::PermissionPrograms {
    accounts::PermissionPrograms {
        permission_program: PERMISSION_PROGRAM_ID,
        ephemeral_vault: EPHEMERAL_VAULT_ID,
        magic_program: MAGIC_PROGRAM_ID,
    }
}

/// A wallet that never holds SOL, and its session key.
pub struct Player {
    pub wallet: Keypair,
    pub session: Keypair,
    /// Secret scalar of the sealing key (G9). Only the client ever has it.
    pub secret: [u8; 32],
}

/// Prints no key, not even a test one.
impl std::fmt::Debug for Player {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "Player")
    }
}

impl Player {
    pub fn new() -> Self {
        let mut secret = hashv(&[Keypair::new().secret_bytes()]).to_bytes();
        secret[31] &= 0x0f; // a canonical scalar
        Self { wallet: Keypair::new(), session: Keypair::new(), secret }
    }
    pub fn key(&self) -> Pubkey {
        pk(&self.wallet)
    }
    pub fn skey(&self) -> Pubkey {
        pk(&self.session)
    }
    pub fn copy(&self) -> Self {
        Self { wallet: self.wallet.insecure_clone(), session: self.session.insecure_clone(), secret: self.secret }
    }
}

pub struct World {
    pub svm: MagicSVM,
    /// Upgrade authority, so the admin.
    pub admin: Keypair,
    pub bot_operator: Keypair,
    /// Pays for everything on base.
    pub sponsor: Keypair,
    /// Whoever created the table.
    pub host: Option<Keypair>,
    pub mint: Pubkey,
    pub wallets: Vec<Pubkey>,
    pub tickets: Vec<Pubkey>,
    pub requests: Vec<Pubkey>,
    pub sweeps: Vec<Pubkey>,
    pub tables: Vec<Pubkey>,
    pub ready: bool,
    /// What the season must hold, worked out from every table's public results: hands and
    /// net per person. `None` once a test has written the season itself.
    pub people: Option<BTreeMap<Pubkey, (u32, i64)>>,
    /// Hand number of the last result counted per table.
    pub counted: BTreeMap<Pubkey, u64>,
    next_nonce: u64,
}

/// MagicSVM with the programs, before `init_config`.
pub fn boot() -> World {
    let mut svm = MagicSVM::new();
    let so = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/deploy/market_holdem.so");
    let admin = Keypair::new();
    svm.add_program_from_file(ad(&market_holdem::ID), so).expect("build the program first (doc 08)");
    set_upgrade_authority(&mut svm, Some(pk(&admin)));
    svm.add_program_from_file(ad(&SESSION_KEYS_ID), fixture("session_keys.so")).unwrap();
    svm.add_program_from_file(ad(&game::HYDRA), fixture("hydra_ephemeral.so")).unwrap();
    let sponsor = Keypair::new();
    svm.airdrop(&sponsor.pubkey(), 1_000 * LAMPORTS_PER_SOL).unwrap();
    let mut w = World {
        svm,
        admin,
        bot_operator: Keypair::new(),
        sponsor,
        host: None,
        mint: NO_KEY,
        wallets: vec![],
        tickets: vec![],
        requests: vec![],
        sweeps: vec![],
        tables: vec![],
        ready: false,
        people: Some(BTreeMap::new()),
        counted: BTreeMap::new(),
        next_nonce: 1,
    };
    w.mint = w.new_mint(6);
    w.time(T0);
    w
}

/// ProgramData layout: u32 tag 3, u64 slot, then Option<Pubkey>.
pub fn set_upgrade_authority(svm: &mut MagicSVM, authority: Option<Pubkey>) {
    let key = ad(&program_data_key());
    let mut a = svm.base().get_account(&key).unwrap();
    a.data[12] = authority.is_some().into();
    a.data[13..45].copy_from_slice(authority.unwrap_or_default().as_ref());
    svm.base_mut().set_account(key, a).unwrap();
}

pub fn program_data_key() -> Pubkey {
    Pubkey::find_program_address(&[market_holdem::ID.as_ref()], &LOADER).0
}

/// Config created and the house ledger delegated.
pub fn world() -> World {
    let mut w = boot();
    let (admin, sponsor) = (w.admin.insecure_clone(), w.sponsor.insecure_clone());
    let i = w.init_config_ix(&pk(&admin));
    w.send(BASE, &[&sponsor, &admin], &[i]).unwrap();
    w.ready = true;
    let i = ix(instruction::DelegateHouse {}, w.delegate_accounts(house_key()));
    w.send(BASE, &[&sponsor], &[i]).unwrap();
    let i = ix(
        instruction::InitSeason {},
        accounts::InitSeason { payer: pk(&sponsor), season: season_key(), system_program: system_program::ID },
    );
    let d = ix(instruction::DelegateSeason {}, w.delegate_accounts(season_key()));
    w.send(BASE, &[&sponsor], &[i, d]).unwrap();
    w
}

impl World {
    // ---------- plumbing ----------

    /// Sends and returns the compute used. Checks conservation either way.
    pub fn send(&mut self, t: TransactionTarget, signers: &[&Keypair], ixs: &[Instruction]) -> Result<u64, String> {
        let bh = self.svm.latest_blockhash_for(t);
        let tx = Transaction::new(signers, Message::new(ixs, Some(&signers[0].pubkey())), bh);
        let r = self
            .svm
            .send_transaction_to(t, tx)
            .map(|m| m.compute_units_consumed)
            .map_err(|f| format!("{:?} {:#?}", f.err, f.meta.logs));
        self.svm.expire_blockhash_for(t);
        self.close_records();
        self.conserve();
        self.check_season();
        r
    }
    /// MagicSVM leaves the delegation record and metadata on base after an undelegation,
    /// and would then delegate the account again the next time it is written. The real
    /// delegation program closes both.
    fn close_records(&mut self) {
        let program = ad(&market_holdem::ID);
        for k in [self.requests.clone(), self.sweeps.clone()].concat() {
            let record = ad(&delegation_record_pda_from_delegated_account(&k));
            let metadata = ad(&delegation_metadata_pda_from_delegated_account(&k));
            let base = self.svm.base_mut();
            if base.get_account(&ad(&k)).is_some_and(|a| a.owner == program) && base.get_account(&metadata).is_some() {
                base.set_account(record, Account::default()).unwrap();
                base.set_account(metadata, Account::default()).unwrap();
            }
        }
    }
    /// The instruction must fail with this program error.
    pub fn refuse(&mut self, t: TransactionTarget, signers: &[&Keypair], i: Instruction, error: &str) {
        match self.send(t, signers, &[i]) {
            Ok(_) => panic!("expected {error}, but it went through"),
            Err(e) => assert!(e.contains(error), "expected {error}, got {e}"),
        }
    }
    pub fn nonce(&mut self) -> u64 {
        self.next_nonce += 1;
        self.next_nonce
    }
    pub fn delegated(&self, key: &Pubkey) -> bool {
        self.svm.base().get_account(&ad(key)).is_some_and(|a| a.owner == ad(&DelegationProgram::id()))
    }
    /// The copy that counts, past the privacy filter: the PER's while delegated,
    /// otherwise base's.
    pub fn raw(&self, key: &Pubkey) -> Option<Vec<u8>> {
        let side = if self.delegated(key) { self.svm.ephemeral() } else { self.svm.base() };
        side.get_account(&ad(key)).map(|a| a.data).filter(|d| !d.is_empty())
    }
    pub fn get<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        T::try_deserialize(&mut self.raw(key).unwrap().as_slice()).unwrap()
    }
    pub fn can_read(&mut self, who: Option<&Keypair>, key: &Pubkey) -> bool {
        self.svm.set_authorized_user(who.map(|k| k.pubkey()));
        self.svm.get_account_for(ER, &ad(key)).is_some()
    }
    pub fn time(&mut self, unix: i64) {
        let mut c = self.svm.ephemeral().get_sysvar::<Clock>();
        c.unix_timestamp = unix;
        self.svm.set_sysvar(&c);
    }
    pub fn now(&self) -> i64 {
        self.svm.ephemeral().get_sysvar::<Clock>().unix_timestamp
    }
    pub fn pass(&mut self, secs: i64) {
        let now = self.now();
        self.time(now + secs);
    }

    // ---------- conservation (G18) ----------

    pub fn conserve(&self) {
        if !self.ready {
            return;
        }
        let mut owed = 0u64;
        for w in &self.wallets {
            if self.raw(&ledger_key(w)).is_some() {
                owed += self.get::<PlayerLedger>(&ledger_key(w)).available;
            }
        }
        for t in &self.tables {
            owed += self.get::<Table>(t).seats.iter().map(|s| s.stack).sum::<u64>();
            owed += self.get::<Hand>(&hand_key(t)).committed_hand.iter().sum::<u64>();
        }
        owed += self.get::<HouseLedger>(&house_key()).accrued;
        for k in self.tickets.iter().filter(|k| self.raw(k).is_some()) {
            let t = self.get::<DepositTicket>(k);
            owed += if t.consumed { 0 } else { t.amount };
        }
        for k in self.requests.iter().filter(|k| self.raw(k).is_some()) {
            let r = self.get::<WithdrawalRequest>(k);
            owed += if r.paid { 0 } else { r.amount };
        }
        for k in self.sweeps.iter().filter(|k| self.raw(k).is_some()) {
            let s = self.get::<RakeSweep>(k);
            owed += if s.paid { 0 } else { s.amount };
        }
        assert_eq!(self.balance(&escrow_key()), owed, "G18: escrow differs from what is owed");
    }

    // ---------- the season ----------

    pub fn season(&self) -> Box<Season> {
        let d = self.raw(&season_key()).unwrap();
        Box::new(anchor_lang::__private::bytemuck::pod_read_unaligned(&d[8..]))
    }
    pub fn ranked(&self, wallet: &Pubkey) -> Option<SeasonPlayer> {
        self.season().players.iter().find(|p| p.wallet == *wallet).copied()
    }
    /// Writes the season straight into the PER. The automatic check stops here.
    pub fn poke_season(&mut self, change: impl FnOnce(&mut Season)) {
        let mut s = self.season();
        change(&mut s);
        let key = ad(&season_key());
        let mut a = self.svm.ephemeral().get_account(&key).unwrap();
        a.data[8..].copy_from_slice(anchor_lang::__private::bytemuck::bytes_of(&*s));
        self.svm.ephemeral_mut().set_account(key, a).unwrap();
        self.people = None;
    }
    /// After every transaction of every test: each settled hand is in the season exactly
    /// once, for people only, and nothing else is.
    fn check_season(&mut self) {
        if !self.ready || self.people.is_none() || self.raw(&season_key()).is_none() {
            return;
        }
        for t in self.tables.clone() {
            let (h, table) = (self.get::<Hand>(&hand_key(&t)), self.get::<Table>(&t));
            let r = h.last_result;
            if r.hand_number == 0 || self.counted.insert(t, r.hand_number) == Some(r.hand_number) || r.end == END_VOID {
                continue;
            }
            for n in (0..4).filter(|n| r.dealt_in & bit(*n as u8) != 0) {
                assert_eq!(table.seats[n].wallet, r.players[n], "nobody leaves in the transaction that settles");
                if !table.seats[n].is_bot {
                    let p = self.people.as_mut().unwrap().entry(r.players[n]).or_default();
                    p.0 += 1;
                    p.1 += (r.payouts[n] + r.refunds[n]) as i64 - r.contributions[n] as i64;
                }
            }
        }
        let held: BTreeMap<_, _> = self.season().players.iter().filter(|p| p.wallet != NO_KEY).map(|p| (p.wallet, (p.hands, p.net))).collect();
        assert_eq!(Some(&held), self.people.as_ref(), "the season differs from the public results");
    }

    // ---------- tokens ----------

    fn put(&mut self, key: Pubkey, data: Vec<u8>, owner: Pubkey) {
        let a = Account { lamports: Rent::default().minimum_balance(data.len()), data, owner: ad(&owner), executable: false, rent_epoch: 0 };
        self.svm.base_mut().set_account(ad(&key), a).unwrap();
    }
    pub fn new_mint(&mut self, decimals: u8) -> Pubkey {
        let key = pk(&Keypair::new());
        let mut d = vec![0; 82];
        (d[44], d[45]) = (decimals, 1);
        self.put(key, d, TOKEN);
        key
    }
    /// Creates or overwrites the wallet's associated token account.
    pub fn set_tokens(&mut self, wallet: &Pubkey, mint: &Pubkey, amount: u64) {
        let mut d = vec![0; 165];
        d[..32].copy_from_slice(mint.as_ref());
        d[32..64].copy_from_slice(wallet.as_ref());
        d[64..72].copy_from_slice(&amount.to_le_bytes());
        d[108] = 1;
        self.put(ata(wallet, mint), d, TOKEN);
    }
    pub fn balance(&self, token_account: &Pubkey) -> u64 {
        let d = self.svm.base().get_account(&ad(token_account)).unwrap().data;
        u64::from_le_bytes(d[64..72].try_into().unwrap())
    }

    // ---------- admin ----------

    pub fn init_config_ix(&self, authority: &Pubkey) -> Instruction {
        ix(
            instruction::InitConfig {
                bot_operator: pk(&self.bot_operator),
                validator: Pubkey::new_from_array(self.svm.validator_identity().to_bytes()),
                oracle_queue: DEFAULT_EPHEMERAL_QUEUE,
            },
            accounts::InitConfig {
                authority: *authority,
                payer: pk(&self.sponsor),
                program: market_holdem::ID,
                program_data: program_data_key(),
                config: config_key(),
                mint: self.mint,
                escrow: escrow_key(),
                house_vault: vault_key(),
                house: house_key(),
                token_program: TOKEN,
                system_program: system_program::ID,
            },
        )
    }
    pub fn pause(&mut self, paused: bool) {
        let (admin, sponsor) = (self.admin.insecure_clone(), self.sponsor.insecure_clone());
        let i = ix(instruction::SetPause { paused }, accounts::SetPause { admin: pk(&admin), config: config_key() });
        self.send(BASE, &[&sponsor, &admin], &[i]).unwrap();
    }
    pub fn delegate_accounts(&self, target: Pubkey) -> accounts::Delegate {
        accounts::Delegate {
            payer: pk(&self.sponsor),
            config: config_key(),
            target,
            buffer_target: delegate_buffer_pda_from_delegated_account_and_owner_program(&target, &market_holdem::ID),
            delegation_record_target: delegation_record_pda_from_delegated_account(&target),
            delegation_metadata_target: delegation_metadata_pda_from_delegated_account(&target),
            owner_program: market_holdem::ID,
            delegation_program: DelegationProgram::id(),
            system_program: system_program::ID,
        }
    }
    pub fn on_base(&mut self, i: Instruction) -> Result<u64, String> {
        let sponsor = self.sponsor.insecure_clone();
        self.send(BASE, &[&sponsor], &[i])
    }
    /// The PER charges no fees, so anybody can be the fee payer there.
    pub fn on_per(&mut self, i: Instruction) -> Result<u64, String> {
        let anyone = Keypair::new();
        self.send(ER, &[&anyone], &[i])
    }

    // ---------- custody ----------

    pub fn init_ledger(&mut self, p: &Player) {
        let sponsor = self.sponsor.insecure_clone();
        let (wallet, ledger) = (p.key(), ledger_key(&p.key()));
        self.wallets.push(wallet);
        let i = ix(
            instruction::InitLedger { session: p.skey() },
            accounts::InitLedger { wallet, payer: pk(&sponsor), ledger, system_program: system_program::ID },
        );
        let d = ix(instruction::DelegateLedger { wallet }, self.delegate_accounts(ledger));
        self.send(BASE, &[&sponsor, &p.wallet], &[i, d]).unwrap();
    }
    pub fn ledger_permission_ix(&self, wallet: &Pubkey) -> Instruction {
        let ledger = ledger_key(wallet);
        ix(instruction::InitLedgerPermission {}, accounts::InitLedgerPermission { ledger, permission: perm(&ledger), programs: programs() })
    }
    /// Session-keys `create_session_v2(top_up, valid_until, lamports)` on base.
    pub fn create_session(&mut self, wallet: &Keypair, session: &Keypair, valid_until: Option<i64>) {
        let sponsor = self.sponsor.insecure_clone();
        let mut data = vec![0xdf, 0xe9, 0x6c, 0x07, 0x41, 0xc2, 0xeb, 0x26, 1, 0];
        match valid_until {
            None => data.push(0),
            Some(t) => {
                data.push(1);
                data.extend(t.to_le_bytes());
            }
        }
        data.push(0);
        let i = Instruction {
            program_id: ad(&SESSION_KEYS_ID),
            accounts: vec![
                AccountMeta::new(ad(&token_key(&pk(session), &pk(wallet))), false),
                AccountMeta::new(session.pubkey(), true),
                AccountMeta::new(sponsor.pubkey(), true),
                AccountMeta::new_readonly(wallet.pubkey(), true),
                AccountMeta::new_readonly(ad(&market_holdem::ID), false),
                AccountMeta::new_readonly(ad(&system_program::ID), false),
            ],
            data,
        };
        self.send(BASE, &[&sponsor, session, wallet], &[i]).unwrap();
    }
    pub fn deposit_ix(&self, wallet: &Pubkey, amount: u64, nonce: u64) -> Instruction {
        ix(
            instruction::Deposit { amount, nonce },
            accounts::Deposit {
                wallet: *wallet,
                payer: pk(&self.sponsor),
                config: config_key(),
                mint: self.mint,
                from: ata(wallet, &self.mint),
                escrow: escrow_key(),
                ticket: ticket_key(wallet, nonce),
                token_program: TOKEN,
                system_program: system_program::ID,
            },
        )
    }
    /// Deposits and delegates the ticket, without crediting it.
    pub fn deposit(&mut self, p: &Player, amount: u64) -> u64 {
        let (nonce, sponsor) = (self.nonce(), self.sponsor.insecure_clone());
        let ticket = ticket_key(&p.key(), nonce);
        self.tickets.push(ticket);
        let i = self.deposit_ix(&p.key(), amount, nonce);
        self.send(BASE, &[&sponsor, &p.wallet], &[i]).unwrap();
        let d = ix(instruction::DelegateTicket { wallet: p.key(), nonce }, self.delegate_accounts(ticket));
        self.on_base(d).unwrap();
        nonce
    }
    pub fn credit_ix(&self, wallet: &Pubkey, nonce: u64) -> Instruction {
        let ledger = ledger_key(wallet);
        ix(instruction::CreditDeposit {}, accounts::CreditDeposit { ticket: ticket_key(wallet, nonce), ledger, permission: perm(&ledger) })
    }
    /// A wallet with a private ledger, a session key and `amount` credited.
    pub fn player(&mut self, amount: u64) -> Player {
        let p = Player::new();
        self.init_ledger(&p);
        let i = self.ledger_permission_ix(&p.key());
        self.on_per(i).unwrap();
        self.create_session(&p.wallet, &p.session, None);
        let mint = self.mint;
        self.set_tokens(&p.key(), &mint, amount);
        if amount > 0 {
            let nonce = self.deposit(&p, amount);
            let i = self.credit_ix(&p.key(), nonce);
            self.on_per(i).unwrap();
        }
        p
    }
    pub fn available(&self, p: &Player) -> u64 {
        self.get::<PlayerLedger>(&ledger_key(&p.key())).available
    }
    /// `seat` is `(table, seat)` if the wallet is seated.
    pub fn viewer_ix(&self, wallet: &Pubkey, session: Pubkey, seat: Option<(Pubkey, u8)>) -> Instruction {
        let ledger = ledger_key(wallet);
        let cards = seat.map(|(t, s)| cards_key(&t, s));
        ix(
            instruction::SetSessionViewer { session },
            accounts::SetSessionViewer {
                wallet: *wallet,
                ledger,
                ledger_permission: perm(&ledger),
                table: seat.map(|s| s.0),
                cards,
                cards_permission: cards.map(|c| perm(&c)),
                programs: programs(),
            },
        )
    }
    /// Creates and delegates an empty withdrawal request.
    pub fn init_withdrawal(&mut self, p: &Player) -> u64 {
        let (nonce, sponsor) = (self.nonce(), self.sponsor.insecure_clone());
        let request = request_key(&p.key(), nonce);
        self.requests.push(request);
        let i = ix(
            instruction::InitWithdrawal { nonce },
            accounts::InitWithdrawal { wallet: p.key(), payer: pk(&sponsor), request, system_program: system_program::ID },
        );
        let d = self.delegate_withdrawal_ix(&p.key(), nonce);
        self.send(BASE, &[&sponsor, &p.wallet], &[i, d]).unwrap();
        nonce
    }
    pub fn delegate_withdrawal_ix(&self, wallet: &Pubkey, nonce: u64) -> Instruction {
        ix(instruction::DelegateWithdrawal { wallet: *wallet, nonce }, self.delegate_accounts(request_key(wallet, nonce)))
    }
    pub fn request_withdrawal_ix(&self, signer: &Pubkey, owner: &Pubkey, nonce: u64, amount: u64) -> Instruction {
        ix(
            instruction::RequestWithdrawal { amount },
            accounts::RequestWithdrawal {
                wallet: *signer,
                ledger: ledger_key(owner),
                request: request_key(owner, nonce),
                magic_program: MAGIC_PROGRAM_ID,
                magic_context: MAGIC_CONTEXT_ID,
            },
        )
    }
    /// Takes the whole `amount` out to the wallet's own token account.
    pub fn withdraw_all(&mut self, p: &Player, amount: u64) {
        let token = ata(&p.key(), &self.mint);
        let before = self.balance(&token);
        let nonce = self.init_withdrawal(p);
        let i = self.request_withdrawal_ix(&p.key(), &p.key(), nonce, amount);
        self.send(ER, &[&p.wallet], &[i]).unwrap();
        let i = self.pay_withdrawal_ix(&p.key(), nonce);
        self.on_base(i).unwrap();
        assert_eq!(self.balance(&token), before + amount);
    }
    pub fn pay_withdrawal_ix(&self, wallet: &Pubkey, nonce: u64) -> Instruction {
        ix(
            instruction::PayWithdrawal {},
            accounts::PayWithdrawal {
                config: config_key(),
                request: request_key(wallet, nonce),
                wallet: *wallet,
                mint: self.mint,
                escrow: escrow_key(),
                to: ata(wallet, &self.mint),
                token_program: TOKEN,
                associated_token_program: ATA,
            },
        )
    }
    pub fn init_sweep(&mut self) -> u64 {
        let (nonce, payer) = (self.nonce(), pk(&self.sponsor));
        self.sweeps.push(sweep_key(nonce));
        let i = ix(instruction::InitSweep { nonce }, accounts::InitSweep { payer, sweep: sweep_key(nonce), system_program: system_program::ID });
        self.on_base(i).unwrap();
        let d = self.delegate_sweep_ix(nonce);
        self.on_base(d).unwrap();
        nonce
    }
    pub fn delegate_sweep_ix(&self, nonce: u64) -> Instruction {
        ix(instruction::DelegateSweep { nonce }, self.delegate_accounts(sweep_key(nonce)))
    }
    pub fn sweep_ix(&self, payer: &Pubkey, nonce: u64) -> Instruction {
        ix(
            instruction::SweepRake {},
            accounts::SweepRake { payer: *payer, house: house_key(), sweep: sweep_key(nonce), magic_program: MAGIC_PROGRAM_ID, magic_context: MAGIC_CONTEXT_ID },
        )
    }
    pub fn pay_sweep_ix(&self, nonce: u64) -> Instruction {
        ix(instruction::PaySweep {}, accounts::PaySweep { sweep: sweep_key(nonce), escrow: escrow_key(), house_vault: vault_key(), token_program: TOKEN })
    }
    /// Writes an account of this program straight into the PER, to set up a state that
    /// later phases reach through real instructions.
    pub fn poke<T: anchor_lang::AccountSerialize>(&mut self, key: &Pubkey, value: &T) {
        let mut d = Vec::new();
        value.try_serialize(&mut d).unwrap();
        let mut a = self.svm.ephemeral().get_account(&ad(key)).unwrap();
        a.data[..d.len()].copy_from_slice(&d);
        self.svm.ephemeral_mut().set_account(ad(key), a).unwrap();
    }
}
