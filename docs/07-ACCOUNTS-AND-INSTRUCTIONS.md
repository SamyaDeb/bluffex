# 07 · Accounts, instructions and repository

This is the contract between program, services and client. Changing a field or rule here means updating doc 02, the fixture and the tests together.

## Repository layout

```text
programs/market_holdem/src/
  lib.rs  state.rs  errors.rs  constants.rs
  rules/            pure Rust, no Solana types: deck, hands, betting, scoring, payout
  convert.rs        Hand account <-> rules::betting::Hand
  seal.rs           sealed cards (doc 03, G9)
  oracle.rs         feed checks and normalization
  auth.rs           wallet or session key checks
  perm.rs           PER permission helpers
  season.rs         the ranking of people
  instructions/     admin, custody, table, advance, deal, play, crank
packages/protocol/  IDL, client, account decoders, TEE check and login, session keys, sealed cards, player actions
services/relayer/   crank backup, faucet, sponsor, health, bot signer, bots
apps/web/           Next.js app
tests/magicsvm/     MagicSVM integration tests, in their own Cargo workspace
tests/devnet/       devnet runs on packages/protocol; Playwright later
fixtures/           demo-hands.json, plus generated files (doc 08)
evidence/local/  evidence/devnet/
```

The game is called **Bluffex**. `market_holdem` (and `market-holdem` in package names and key folders) is the internal code name from before the rename; keep it, because builds, tests and scripts use those paths.

The `rules` module must be callable from both the program and the tests with no Solana dependencies, so the fixture can be replayed in pure Rust.

## Accounts

| Account | Seeds | Layer | Contents | Visibility |
|---|---|---|---|---|
| `Config` | `config` | base, read on the PER | admin, bot operator, test mint, validator (G11), VRF queue (G12), rules settings, timers, pause flag | public |
| `Escrow` | `escrow` | base | USDC token account owned by the program | public |
| `DepositTicket` | `deposit, wallet, nonce` | base → PER | wallet, nonce, amount, consumed flag | public |
| `WithdrawalRequest` | `withdraw, wallet, nonce` | base → PER → base | wallet, nonce, amount, paid flag | public |
| `RakeSweep` | `sweep, nonce` | base → PER → base | nonce, amount, paid flag | public |
| `PlayerLedger` | `ledger, wallet` | base → PER | available balance, session key, table and seat (if any), hand history ring (last 20 hands: table, hand number, net result; written by `record_result`, never by `settle`) | owner + session key |
| `Table` | `table, id` | base → PER | host, rules settings and timers copied from `Config` at creation, seats[4] (wallet, session key, sealing key, stack, is_bot, sat out and since when, timeouts in a row, missed entropy windows in a row), button, permission flags, crank, closed flag | public |
| `Hand` | `hand, table` | base → PER | state, deadline, hand number, VRF request number and failed deal count, eligible, submitted and dealt-in seats, street, per-seat contributions this hand and this round, bets this round, actor, last actions, P0–P3 and their publish times, deck commitment, `open_i` per seat, revealed cards, Cash Out commitments `lock_commits[street][seat]` (32 bytes each, flop and turn) with their action counts `lock_seqs[street][seat]`, opened locks `locks[seat]` (0 none, 1 flop, 2 turn; set only by `reveal`), `last_result` (its own hand number, players, prices, cards shown, scores, payouts, refunds, `locks` for revealed seats; kept until the next deal callback). 1,032 bytes with the discriminator (760 before Cash Out) | public |
| `HoleCards` | `cards, table, seat` | base → PER | `R_i`, sealed cards and salt, hand number (doc 03). Never a plaintext card | nobody while the seat is empty; owner + session key once seated |
| `Entropy` | `entropy, table, seat` | base → PER | 32 bytes, hand number | program only |
| `HouseLedger` | `house` | base → PER | rake accrued, swept total | public |
| `Season` | `season` | base → PER | a clock, a count of results turned away, and 200 places of 48 bytes: wallet, net (`i64`), hands, and the clock when that player last finished a hand. Zero-copy, 9,616 bytes with the discriminator. See "Season" | public |
| `HouseVault` | `house_vault` | base | plain USDC token account owned by the admin. Vault shares are not built | public |

"base → PER" means created and delegated on base, then used on the PER. "Program only" means a permission with no members. A permission stops ordinary reads but not guessing (doc 05, "Known leak"), so no account may hold a plaintext card, salt, seed or deck; there is no `Deck` account (G9). Size every account below 10,240 bytes.

`Hand.state` is one of `Waiting`, `Seeding`, `Dealing`, `Betting`, `Capture`, `Reveal`, `FoldWin`, `Settled`. Together with `street` and the prices already written, it names every state in doc 03: for example `Capture` after the flop is `TurnWindow` and `TurnCapture`. A missed price voids and refunds in the same step, so there is no separate `Void` state; `last_result` records it.

## Who signs

- **Payer.** Every base instruction that creates an account takes a `payer` signer separate from the wallet (G16). They may be the same key.
- **"Session"** below means the seat's wallet, or the session key currently registered for it with an unexpired `SessionTokenV2`. Session keys can never withdraw, change permission members or change the session key.
- **Delegation.** Every `delegate_*` instruction uses `Config.validator` and rejects extra accounts, so a caller cannot name another one. Anyone may call them.

## Instructions

### Admin and custody

| Instruction | Layer | Signer | Effect |
|---|---|---|---|
| `init_config` | base | upgrade authority (G19), payer | create `Config`, `Escrow`, `HouseVault` and `HouseLedger`; the signer becomes admin |
| `delegate_house` | base | payer | delegate `HouseLedger` |
| `init_season`, `delegate_season` | base | payer | create the one empty `Season`; delegate it. Anyone may, and it works once |
| `set_pause` | base | admin | stop new tables and hands; settling and withdrawals still work |
| `init_ledger(session)`, `delegate_ledger` | base | wallet and payer; payer | create the ledger, fund permission rent for two members, delegate it |
| `init_ledger_permission` | PER | anyone | make the ledger private to its owner and session key; idempotent |
| `deposit(amount, nonce)`, `delegate_ticket` | base | wallet and payer; payer | transfer to escrow, create `DepositTicket`; delegate it |
| `credit_deposit` | PER | anyone | ticket amount → `PlayerLedger`; idempotent; refuses a ledger that has no private permission |
| session token | base | wallet | created with the session-keys program (1 hour by default) |
| `set_session_viewer(session)` | PER | wallet (never the session key) | replace the session key on the ledger and its permission, and, if seated, on the seat and its `HoleCards`. Allowed in the middle of a hand |
| `record_result` | PER | session | copy the player's own result from `last_result` into their ledger history; sent by the player's client before the next deal; a repeat for the same hand is a no-op |
| `init_withdrawal(nonce)`, `delegate_withdrawal` | base | wallet and payer; payer | create an empty `WithdrawalRequest`; delegate it. One that already holds an amount is refused |
| `request_withdrawal(amount)` | PER | wallet (never the session key) | debit the ledger, fill the request, commit and undelegate it |
| `pay_withdrawal` | base | anyone | pay a committed request once, to the wallet's associated token account |
| `init_sweep(nonce)`, `delegate_sweep` | base | payer | create an empty `RakeSweep`; delegate it |
| `sweep_rake` | PER | anyone | move all accrued rake into the sweep, commit and undelegate it |
| `pay_sweep` | base | anyone | pay a committed sweep once, escrow → `HouseVault` |

### Table

| Instruction | Layer | Signer | Effect |
|---|---|---|---|
| `create_table(id, bots_allowed)` | base | host wallet, payer | create `Table` and `Hand`; copy the rules settings from `Config`; refused while paused |
| `create_seat(seat)` | base | payer | create one seat's `HoleCards` and `Entropy`, funded for their permissions; call four times |
| `delegate_table_account(kind, seat)` | base | payer | delegate one of the ten table accounts |
| `init_table_permissions(seat)` | PER | anyone | create the permissions on one seat's `HoleCards` and `Entropy`, with no members; call four times. Nobody can sit until all eight exist |
| `sit(seat, key)` | PER | session | move 30 from ledger to seat stack; store the sealing key `K` (a valid Ristretto point, not the identity); make the player and their session key members of the seat's `HoleCards`; the seat joins the next hand |
| `sit_bot(seat, key)` | PER | session of the bot's wallet, and `Config.bot_operator` (G20) | same as `sit`; always sets `is_bot`; the table must allow bots |
| `sit_in` | PER | session | bring a sat-out seat back; nothing else does. Refused while the stack is below the minimum (G24) |
| `top_up` | PER | session | bring the stack back to 30 |
| `leave` | PER | session | stack → ledger; clear the seat's `HoleCards`, then its members |
| `evict` | PER | anyone | the same as `leave`, for a seat sat out for 5 minutes |
| `close_table` | PER | host or admin | only when every seat is empty: cancel the crank and mark the table closed. Never commits or undelegates private accounts (G21) |
| `schedule(seed)` | PER | host or admin | cancel the table's crank if it has one and create a new one. Only in `Waiting` or `Settled`, or 30 s after the hand's deadline (G22) |
| `ensure_crank(seed)` | PER | anyone | act only if the table's crank is missing or finished, and otherwise return `Ok` without doing anything; cancel a finished one first to recover its rent. Cranks use 26 slots, a 250,000 CU limit and `remaining: 0`, which runs until cancelled (S7), so this is for recovery only |
| `cancel_crank` | PER | host or admin | cancel the table's crank and return its rent to the table. Only in `Waiting` or `Settled` (G22) |

`sit`, `top_up` and `leave` work whenever the seat has not submitted entropy for the current hand and is not dealt in (G15).

### Hand

All of these run on the PER. A crank calls one fixed instruction with one fixed account list, so `advance` is the only one it needs. The instructions marked "wrapper" run one step of the same code and exist for tests and manual recovery.

| Instruction | Signer | When | Effect |
|---|---|---|---|
| `advance` | anyone / crank | any | check the state and run the one step that is due: start a hand (only if the table has a crank, G22), `request_deal`, retry or give up a stuck deal (doc 03), `timeout`, `capture_price`, `void_hand`, `settle`; no-op if nothing is due |
| `submit_entropy(bytes32)` | session | `Seeding`, eligible seats | write `Entropy`, once per hand |
| `request_deal` (wrapper) | anyone | `Seeding` complete or window closed, at least 2 submissions | request VRF with a new request number, → `Dealing` with a 5 s deadline |
| `deal_callback(vrf)` | VRF program (scoped identity) | `Dealing`, current request number only | shuffle, seal `HoleCards`, publish `open_i` and the commitment, post blinds, → `Betting` |
| `act(action, lock_commit: [u8; 32])` | session of the actor | `Betting`, before the deadline | fold / check / call / bet / raise per doc 02. On the flop and turn it also adds 1 to the seat's `lock_seqs` and stores `lock_commit` (doc 03, "Cash Out commitments"); ignored preflop and on the river. Touches only public accounts and the session token |
| `reveal(seat, cards, salt, choices: [u8; 2])` | session of the seat | `Reveal`, before the deadline, seat still in the hand | check the cards against `open_i` and each street's choice against its stored commitment (a zero commitment must be hold); any mismatch is `WrongCards`. Then publish the cards and `locks[seat]` (earliest lock) in `Hand` |
| `timeout` (wrapper) | anyone | after the action deadline | auto check or fold; on the flop and turn it stores a zero commitment, which counts as hold |
| `capture_price` (wrapper) | anyone | `Capture` | write P0–P3 per doc 03 |
| `void_hand` (wrapper) | anyone | capture deadline passed | refund all contributions, → `Settled` |
| `settle` (wrapper) | anyone | `FoldWin`, or `Reveal` complete or past its deadline | score (`net × (P3 − P0)`, or `net × (P_lock − P0)` for a revealed lock), rake, pay stacks and `HouseLedger`, clear `HoleCards` and `Entropy`, write `last_result`, → `Settled`. Adds the hand to `Season` for people (see "Season"). Touches no `PlayerLedger`; see `record_result` |

**Cash Out sizes and compute (MagicSVM):** `act` uses 14,613–14,652 CU (13,678 before) and `reveal` about 14,555 (12,979 before). `act` instruction data is 41 bytes and the transaction 310 bytes, the same for a lock and a hold. The program binary is 896,264 bytes (888,832 before).

**Layout change and old tables.** Cash Out changed only `Hand` (three fields before `last_result`, and `last_result.locks` at the end), plus the `act` and `reveal` arguments. `Table`, `PlayerLedger`, `HoleCards`, `Entropy`, tickets and withdrawals keep their layout. A table created before the upgrade keeps its 760-byte `Hand`, which the new program cannot decode. `leave`, `top_up`, `sit_in` and the whole hand loop load `Hand`, so chips still seated at such a table would be stuck. `close_table` does not load `Hand`, so an empty old table can still be closed. The migration is therefore:
1. Pause and drain before the upgrade, so every stack goes back to its ledger.
2. Upgrade the program.
3. Close the empty old tables and create new house tables, with new ids, under the new layout.
4. Point `NEXT_PUBLIC_HOUSE_TABLES` and the bots' `BOT_TABLE` at the new ids.

Clients skip accounts they cannot decode (`openTables`). Done on devnet in Phase D (`tests/devnet/migrate-cashout.ts`, evidence `evidence/devnet/cashout-migration.json`): pause; close table 7 (empty, no chips at risk); extend ProgramData by 10,240 bytes (the CLI's minimum; 7,432 were needed) to 899,072; upgrade; unpause; create house table **30** (`8KbPGrXi5Kv5bjrrN7huN1MyKqaan6Bn7M2Q92vtdgDH`, `Hand` 1,032 bytes, decodes). `create_table` refuses while paused, so unpause comes before the new table. A later layout change follows the same steps.

Recorded snapshots under the old layout were converted by inserting the new fields as zeros (`apps/web/src/chain/fixtures/*.json`, `layout_note`).

With correct accounts, `advance` returns `Ok` when nothing is due, because Hydra moves a crank on only after a success. The one error it cannot avoid is the VRF program refusing a request; if that goes on past the retry limit, the hand is given up and seats are free again.

Every instruction checks state and deadline and logs only public data. Repeating a step that already happened changes nothing.

## Season

A public ranking of people, kept by the program itself (Play the Market E). `settle` writes it; no service is involved, and the web leaderboard reads the account directly.

- **Who counts.** A dealt-in seat whose `Seat.is_bot` is false when the hand settles. Only the bot operator's co-signature sets that flag. A person who runs a script counts as a person.
- **What counts.** `payout + refund − contribution`, and one hand. Folding counts, because the blind or bets were paid. A void hand does not count. Each hand counts once, because settling moves it to `Settled`.
- **It can never stop a hand.** Every number saturates, a full list is a normal case, and if the account could not be opened the hand would settle without it.
- **A full list (200 people).** A newcomer takes the place of whoever has fewer than 5 hands and has been away the longest. Somebody with 5 hands or more is never removed. A flood of new wallets therefore costs at most the unqualified places, oldest first, and somebody who keeps playing is pushed out only if the flood fills every unqualified place between two of their hands. If all 200 places are qualified, newcomers are turned away and counted in `turned_away`.
- **What that leaves open.** Someone could qualify 200 wallets of their own, by playing 5 hands with each, and close the list to newcomers. Nobody already ranked would be affected.
- **Ranking.** Net per hand, highest first, from 5 hands on, about 7 minutes of play. The clients compare `net_a × hands_b` with `net_b × hands_a`, so nothing is divided. Playing more does not help by itself. Equal averages go by hands, then by address.
- **No prizes, and it is not proof of skill.** Two people can pass chips to each other. The page says so.
- **Not committed to base.** A copy on base would need a commit instruction. Without a delegated fee payer, MagicBlock accepts ten commits of an account and refuses the next, so anyone could use them up. It is read from the PER, like `Table` and `Hand`.

**The crank's account list grew from 18 to 19.** Hydra keeps the list a crank was made with, so every crank made before the upgrade fails after it, and every table's crank must be replaced. `Table` and `Hand` keep their layout, so tables, stacks and ledgers carry over.

| Measured in MagicSVM | Before | With the season | Limit |
|---|---|---|---|
| Hydra trigger transaction | 914 bytes | 947 bytes | 1,232 |
| `schedule` and `ensure_crank` transaction | not measured | 1,002 bytes | 1,232 |
| `advance`, nothing due | 29,841 CU | 31,484 CU | 250,000 |
| `advance`, settle a showdown with four people | 31,872 CU | 34,264 CU; 48,678 CU at worst, with a full list | 250,000 |
| Program | 896,264 bytes | 906,800 bytes | |

**Upgrade, in order** (`tests/devnet/season.ts` does the steps that are not the CLI's):

1. `season.ts pause`: stops new hands and waits until every table is between hands.
2. Stop the crank backup and the bots.
3. Extend ProgramData by 10,536 bytes, write the buffer, upgrade.
4. `season.ts create`: `init_season`, `delegate_season`, and a read of it with no login.
5. `season.ts cranks`: replaces every table's crank and checks that the new one lists `Season`.
6. `season.ts unpause`, then `season.ts check`: the program on the chain equals the build.
7. Start the services from the new code.

**Rollback:** pause, upgrade to `target/rollback/market_holdem-before-season.so` (sha256 `66c3d9eb…ac50`, the program before the season), put `target/rollback/market_holdem-before-season.idl.json` in place of `packages/protocol/idl/market_holdem.json`, run `season.ts cranks`, unpause, and rebuild the services and the web app. The client takes the account list from that IDL. `Season` stays on the chain unused, and the leaderboard says that it has not started. No table, stack or ledger is touched either way.

**Client and program must match.** With the new IDL the clients send 19 accounts, which the program before the upgrade refuses.

## Integer rules

- Contributions, pot, rake and payouts are `u64` base units. No floats anywhere in the program.
- Mucked and void: a remaining seat that did not reveal gets no score and cannot win; if none revealed, refund all contributions and take no rake.
- Score: `i128` from `net (i8) × (P3 − P0) (i64)`; compare scores only, never divide.
- Rake: `min(pot × 500 / 10_000, 1_000_000)`, floor, zero if the hand ended before P1.
- Split: `share = (pot − rake) / winners`; remainder to the first winner to the left of the button (clockwise, starting after the button).

## Relayer service

Separate processes with separate keys; none may hold the admin or upgrade key. Start, stop and settings: [services/relayer/README.md](../services/relayer/README.md).

- **Crank backup:** watches deadlines, calls `advance` when a step is 1 s overdue, sends bursts 150 ms apart inside a capture window, and calls `ensure_crank` while a hand runs or two seats could start one. An empty table gets no crank, so a host can shut it down. Between hands it calls `evict` for a seat sat out longer than the table's eviction time, so an abandoned player never holds a seat for good. Any number may run.
- **Faucet:** mints test USDC per doc 04. The mint authority's key signs only the mint; a second key pays. One instance.
- **Sponsor (G27):** players hold no SOL, so it pays for their base accounts. It builds each transaction itself, signs as payer and returns it; the client checks that it is exactly what it asked for, then signs. It never signs a transaction a client built, and refuses its own keys as a wallet or session key, because its payer signature would count as the player's. It has the same limits, cap and SOL floor as the faucet, and closes expired session tokens to get their rent back.

| `POST /sponsor` kind | Instructions | Fields besides `wallet` |
|---|---|---|
| `ledger` | `init_ledger`, `delegate_ledger` | `session` |
| `session` | `create_session_v2` (no SOL to the session key) | `session`, `validUntil` (at most 7 days) |
| `deposit` | `deposit`, `delegate_ticket`; refused until the ledger is private (G25) | `amount`, `nonce` |
| `withdrawal` | `init_withdrawal`, `delegate_withdrawal` | `nonce` |
| `table` (G28) | `create_table` (the wallet is host), `create_seat` ×4; one per wallet per hour, two per IP, own hourly cap and SOL reserve | `id`, `botsAllowed` |

`POST /pay-withdrawal {wallet, nonce}` sends `pay_withdrawal` once the request is back on base.
`POST /delegate-table {wallet, id}` sends the ten delegations of a table the sponsor paid for, signed by the sponsor alone, and only when `wallet` is its host. The client then runs `init_table_permissions` on the PER.

Sessions made by the web app last 24 hours, so the sponsor's one session per wallet per hour is reached only by a player who renews within the hour.

- **Bot signer:** holds the bot-operator key, builds `sit_bot` for listed bot wallets only, and answers on a local socket.
- **Bots:** one process per bot seat with its own wallet, session, sealing key and login; reads only its own `HoleCards`, its own ledger and public state. On a house table they sit only while a person who is not sat out is seated, at most two per table (`BOT_MAX_PER_TABLE`), and leave between hands when no such person is left, so two seats stay free for people.
- **Health endpoint:** PER reachable, version and attestation, feed age, open tables, stuck hands, SOL left in the sponsor and the faucet payer, how many new players that covers, and `sol_status: "low"` below a set number of players (`HEALTH_LOW_PLAYERS`, default 10). Never reports private values.

## Client environment (`.env.example`)

`APP_MODE`, cluster and RPC URLs (base, PER), program ID, test mint, feed address, VRF queue, faucet and sponsor URLs, and each relayer process's own settings. Secrets (faucet, payer, bot-operator keys) are references to an external store, never values in the repository.
