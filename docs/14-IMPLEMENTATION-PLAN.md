# 14 · Implementation plan for coding agents

A phase-by-phase plan for Claude Code or Codex. It starts from what is in the repository now, includes the known fixes, and ends at submission. Doc 09 still holds the day budget and cut order; this doc says what to build in each session.

Where this plan and docs 01–08 disagree, docs 01–08 win.

## Starting point

| Area | State |
|---|---|
| Spikes S0–S5 | Passed on devnet-tee (`evidence/devnet/manifest.json`). Patterns to reuse are in `spikes/per-spike` |
| Rules | Rust in `programs/market_holdem/src/rules/`; TypeScript reference in `apps/web/src/mock/rules.ts`. Both pass all seven fixture hands |
| Game program | Phases 3–5 done and tested locally; deployed to devnet and played three-hand runs on devnet-tee (Phase 6). IDL in `packages/protocol/idl/market_holdem.json` |
| `packages/protocol`, `services/relayer` | Done in Phase 7 and run on devnet with bots; not hosted anywhere |
| Web app | Practice table, hub, missions, profile, locker and leaderboard, all on a browser mock |

## How to run a phase

1. Use one agent session per phase. Start a fresh session for the next one.
2. Paste the kickoff prompt below with the phase number filled in.
3. Check the phase's "Done when" list yourself before moving on.
4. The folder is not a git repository, so there is no undo. Agents may not commit. The owner should run `git init` and commit after each accepted phase.

### Kickoff prompt

```text
Read AGENTS.md first; its hard rules override everything (no git commits, no dates
in any file or file name). Then read docs/14-IMPLEMENTATION-PLAN.md and the docs
listed under Phase <N>.

Implement Phase <N> only. Do not start later phases.

- First list the files you will create or change, then build.
- Reuse the working patterns in spikes/per-spike. Do not edit the spike unless the
  phase says so.
- Do not deploy, spend devnet SOL, create keys or call a paid service without
  asking me first. Never print or save a secret, a hole card or entropy.
- If a spec is ambiguous or a step fails twice, stop and ask. Do not weaken a test
  or change a game rule to get a pass.
- Finish by running every command in the phase's "Verify" list. Report the real
  output, what was not run, and any assumption you could not check.
- Update the phase's status in the table at the end of doc 14.
```

### Running Claude and Codex together

Give each agent its own folders. Only one agent may edit `programs/`, `Cargo.*`, `docs/` and `fixtures/` at a time.

| Track A (program) | Track B (everything else) | Condition |
|---|---|---|
| Phase 1 | Phase 0 | Independent. Track A leaves `docs/` alone until Phase 0 is done |
| Phases 3–5 | Phase 2 | Phase 2 edits only `spikes/` and `evidence/`. Phase 4 waits for its result |
| Phase 6 | Phase 8, steps 1–2 only | After Phase 5 has produced the IDL |
| Phase 9 | Phase 10 | After Phase 8 |

## Order and gates

| Phase | Result | Doc 09 day |
|---|---|---|
| 0 | Fixes and spec gaps closed | Before Day 1 resumes |
| 1 | Rust rules pass the fixture | 1 |
| 2 | Real-shape deal and crank proven on devnet | 1 |
| 3 | Config, custody, ledger, sessions | 1 |
| 4 | Tables, seating, deal | 2 |
| 5 | Betting, capture, settlement, void | 2 |
| **6** | **Gate: two wallets play one full hand on devnet** | **2** |
| 7 | Relayer, faucet, bots; 50 hands unattended | 3 |
| 8 | Web app plays the on-chain game | 4 |
| 9 | Privacy tests, spectators | 5 |
| 10 | Mobile, tutorial, game layer | 5–6 |
| 11 | 500-hand soak and hardening | 6 |
| 12 | Submission | 7 |

**If the Phase 6 gate fails,** stop and ask the owner whether to switch to the fallback pool game in doc 09. Phases 0–3 carry over.

## Owner decisions

| Decision | Needed before |
|---|---|
| Spec-gap proposals below | Done: G1–G8 accepted as proposed; G9–G27 decided by the owner; G28 asked for by the owner in the Phase 8 kickoff |
| Who holds the deployer, admin, faucet, crank and bot keys, where they are stored, and the devnet SOL budget | Phase 2 |
| Approval for each devnet deploy | Phases 2 and 6 |
| Hosting for the web app and the always-on relayer | Phase 7 |
| Hub style: keep neon or match the casino table | Phase 10 |

## Spec gaps (closed)

The owner accepted G1–G8 as proposed and later decided G9–G27. All are part of the named docs. This table is kept as a summary; the docs win.

| # | Gap | Decision | Doc |
|---|---|---|---|
| G1 | A Hydra crank calls fixed instructions with a fixed account list, but doc 07 has separate `timeout`, `capture_price`, `void_hand`, `settle` and `request_deal` calls | Add one permissionless `advance` that checks the state and runs whichever step is due. Keep the separate instructions as thin wrappers around the same code | 07 |
| G2 | `settle` is meant to update each player's ledger history, but ledgers change as seats change, so they cannot be in a fixed crank account list | `settle` touches table accounts and `HouseLedger` only. Results stay in `Hand` until the next deal. A separate `record_result`, sent by the player's client, adds the hand to their own ledger history | 07 |
| G3 | If the VRF callback never lands, the hand is stuck in `Dealing` | Give `Dealing` a 5 s deadline. After it, return to `Seeding` with a new request number and ignore late callbacks for old numbers. After three failures, return to `WaitingForPlayers`. No chips are at risk because blinds are posted in the callback | 03 |
| G4 | Fewer than two players may submit entropy | Return to `WaitingForPlayers`; retry after 3 s | 03 |
| G5 | `open_session` runs on base, but the ledger's permission lives on the PER | Split it: create the session token on base, then `set_session_viewer` on the PER, signed by the wallet | 07 |
| G6 | `create_table` runs on the PER, but the spikes only prove accounts created on base and then delegated | Split it: create and delegate on base, then create permissions on the PER with no members. `sit` sets the seat's `HoleCards` members; `leave` clears them | 07 |
| G7 | A crank has a fixed number of runs | Add permissionless `ensure_crank`, which schedules a new crank when the current one has ended. The relayer calls it | 07 |
| G8 | Doc 08 asks for full chip conservation from an independent read, but ledgers are private | Publicly check `stacks + pot + rake` per table. Check full conservation in MagicSVM, and on devnet with test wallets whose owners can read their ledgers | 08 |
| G9 | Any stranger can guess any byte of a PER account through scheduled instructions (doc 05) | Sealed cards. No account ever holds a plaintext card, salt, seed or deck. Each hand is sealed to a key the player registers when sitting; the `Deck` account is gone | 03, 05, 07 |
| G10 | With sealed cards the program cannot read hands at showdown | `Reveal` state with a 5 s deadline. A seat that does not reveal is mucked and cannot win; if nobody reveals, the hand is void | 02, 03, 07 |
| G11 | The spike takes the delegation validator from the caller | `Config.validator`, set at init, is the only one used | 03, 05, 07 |
| G12 | The spike accepts the SDK's test queue too | One VRF queue, stored in `Config` | 05, 07 |
| G13 | The P1 target could leave 4 s of chart | P1 target = P0 `publish_time` + 5. P0, P2 and P3 keep their formulas | 03 |
| G14 | Results had no defined lifetime | `Settled` lasts 5 s. Results sit in `last_result` with their own hand number until the next deal callback | 03, 07 |
| G15 | When a seat may change, and how a sat-out seat returns or goes | Any time the seat has not submitted entropy and is not dealt in. `sit_in` returns, `evict` removes after 5 minutes. Eligible seats are fixed when `Seeding` starts | 02, 03, 07 |
| G16 | Burner wallets hold no SOL | A separate `payer` signer on every base instruction that creates an account | 03, 07 |
| G17 | How rake leaves the PER | `HouseLedger` from `init_config`, then `RakeSweep` with `init_sweep`, `sweep_rake` and `pay_sweep`. No vault shares | 03, 04, 07 |
| G18 | The conservation equation missed uncredited tickets and counted paid sweeps twice | Corrected equation | 03 |
| G19 | Whoever calls `init_config` first becomes admin | It must be signed by the program's upgrade authority | 03, 07 |
| G20 | A bot could be seated without the operator | `sit_bot` needs the bot's wallet or session and `Config.bot_operator` | 07 |
| G21 | No way to close a table | `close_table`, by the host or admin, only when every seat is empty; it never commits private accounts | 07 |
| G22 | The host could cancel or keep rescheduling the crank in a losing hand, which voids it | `cancel_crank` only between hands; `schedule` also 30 s past a hand's deadline; no hand starts without a crank. The admin is bound by the same rules, because the operator runs bots | 03, 07 |
| G23 | A seat that never submits entropy delayed every hand by 3 s and could not be evicted | Two missed windows in a row sit the seat out; counted once per hand | 02, 03, 07 |
| G24 | A seat below the minimum was not dealt in and could not be evicted | Sat out at settlement; `sit_in` needs the minimum | 02, 03, 07 |
| G25 | A stranger can block a permission address before it exists | Client rule: create the ledger and its permission before offering a deposit; if blocked, use a new burner wallet, or a new table id | 03, 05 |
| G26 | Simulating `request_withdrawal` reveals a balance while an unused request is open | Client rule: create the request only when withdrawing, fill it at once, never leave one open. The docs say plainly that balances can be guessed | 03, 05 |
| G27 | Players hold no SOL, so somebody must pay the rent of their base accounts | A sponsor service builds and signs each allowed transaction as payer; it never co-signs one a client built. Same limits, cap and SOL floor as the faucet | 03, 07 |
| G28 | A player with no SOL cannot pay for a table they create | The sponsor pays `create_table` and `create_seat` ×4 (the player signs as host), sends the ten delegations itself for tables it paid for, and the client runs `init_table_permissions`. Random id, new id if blocked (G25). One per wallet per hour, two per IP, own hourly cap and SOL reserve. 0.0405 SOL a table, about 3.5 new players | 03, 07 |

---

## Phase 0 · Fixes

**Goal:** the repository and the practice table say only true things. No on-chain work.

**Read:** AGENTS.md, README.md, docs 09 and 13 §10, this doc.

**Fix the app**

1. **Price label.** `TableHud` in `apps/web/src/ui/table/TopBar.tsx` shows a fixed "DEVNET" badge on a simulated table.
   - Drive it from `view.boardSource`: "SIMULATED PRICE" for `simulated`, "PRACTICE" for `practice`, "DEVNET" only for `live`.
   - Show "Simulated price" beside the price in the chart header too.
   - Label the fixed 70 USDC balance as practice chips.
2. **Locker.** `equipped` is saved but nothing at the table reads it.
   - Pass the equipped card back to `CasinoCard` and draw the three backs in the casino style.
   - Apply the equipped table theme as a tint on the table image.
   - Mark win effects and avatar frames "Coming soon" and make them non-equippable, including where missions offer them as rewards.
3. **Shared types.** Production UI imports from `@/mock/rules`. Move shared types and the display helpers `clockwiseFrom` and `handValue` to `apps/web/src/game/`. `src/ui/table` and `src/game` must import nothing from `@/mock`. The shell screens may keep using `progressStore` for now.
4. **404.** Find the request that returns 404 on `/play` (probably the favicon) and fix it.

**Fix the docs**

5. README status: spikes S0–S5 ran on devnet with a throwaway program; the game program is not deployed.
6. Doc 09: mark the pre-existing-code blocker as cleared by the owner.
7. Doc 13 §10: correct the table for what the casino restyle removed (Pixi board, camera moves, shake, confetti, coin rain, quality tiers).
8. Write the accepted G1–G8 decisions into their docs.

**Clean up**

9. Add `.playwright-mcp/`, `target/` and `evidence/**/tmp/` to `.gitignore`.
10. `.playwright-mcp/` holds 73 files with dates in their names. Ask the owner before deleting the folder.

**Verify:** `pnpm --filter web test`, `pnpm typecheck`, `pnpm build`; play one practice hand in a browser.

**Done when**

- [x] The practice table never shows "DEVNET" and says the price is simulated.
- [x] Equipping a card back or theme visibly changes the table.
- [x] `grep -rn "@/mock" apps/web/src/ui/table apps/web/src/game` finds nothing outside test files.
- [x] All tests, the typecheck and the build pass.

---

## Phase 1 · Rust rules module

**Goal:** every rule in doc 02 as pure Rust, proven against the fixture.

**Read:** docs 02, 07 (integer rules), 08 (rules module); `apps/web/src/mock/rules.ts` as a reference; `fixtures/demo-hands.json`.

**Build** in `programs/market_holdem/src/rules/`:

| File | Contents |
|---|---|
| `deck.rs` | 20 cards, two of each; Fisher–Yates from a 32-byte seed using a SHA-256 counter stream, with rejection sampling so there is no modulo bias |
| `hands.rs` | Net position (`i8`) |
| `betting.rs` | Blinds, order, legal actions, apply action, bet cap, round end, uncalled bet, timeout action |
| `scoring.rs` | `i128` scores, winners, ties |
| `payout.rs` | Rake, split, remainder to the first winner left of the button, void refunds |

**Constraints**

- No Solana or Anchor types, floats, or heap allocation in the hand state. Use fixed arrays of 4 seats so the same structs can sit in accounts.
- Return errors; never panic. Use checked arithmetic.
- Set up the root Cargo workspace without any Solana, Anchor or MagicBlock crate. They arrive in Phase 3, so the rules stay free of Solana code and quick to test.

**Tests**

- Every row of the rules table in doc 08, including all 190 card pairs.
- All fixture hands replayed with exact payouts.
- Proptest: random legal actions never panic, conserve chips after every action, never make a stack negative, and always finish.
- Cross-check: export at least 1,000 random hands from the TypeScript rules as JSON and replay them in Rust with identical results. If the two disagree, doc 02 decides.

**Verify:** `cargo test` in the workspace; `pnpm --filter web test`.

**Done when**

- [x] All five fixture hands match exactly in Rust.
- [x] Proptest and the cross-check pass.
- [x] The module builds without Solana dependencies.

---

## Phase 2 · Risk spikes S6 and S7

**Goal:** prove the two things S0–S5 did not, before building on them. Needs owner approval to redeploy the spike program.

**Read:** docs 03 and 05; `spikes/per-spike`; `evidence/local/spikes.md`.

| Spike | Build | Pass |
|---|---|---|
| **S6 real deal** | A crank-called request with the table PDA as payer. One callback reads 4 `Entropy` accounts, shuffles 20 cards, and writes 4 private `HoleCards`, 1 private `Deck` and 1 public `Hand` | 50/50 deals land within 2 s; compute units recorded with at least 25% to spare; transaction size fits |
| **S6 privacy** | A second player, a stranger and an unauthenticated client fetch the `submit_entropy` and callback transactions | Nobody but the sender sees the entropy bytes; nobody sees another seat's cards |
| **S7 crank capture** | A Hydra crank calls `advance` with the full account list from G1 | 100 captures in `[target, target+1]` with no relayer. Record the misses and the interval used |

**Notes**

- S5 ran every 52 slots, about 0.5 s. Try shorter intervals for capture and record the cost.
- Entropy is sent in instruction data. S3 showed that logs and account keys are hidden from strangers, but did not check instruction data. This test matters most.

**If it fails**

- Callback too large: stop and ask. The old fallback stored the VRF output in an account, which G9 forbids.
- Crank misses captures: keep the crank and have the relayer send bursts. Record the dependency.
- Entropy is visible: stop and ask the owner.

**Verify:** run the spike client; write `evidence/devnet/spikes-s6-s7.json` with no private payloads.

**Done when**

- [x] S6 and S7 pass, or the owner has accepted a fallback.
- [x] Docs 03, 05 and 07 match the result.

---

## Phase 3 · Config, custody and sessions

**Goal:** test USDC goes in, sits in a private ledger, and comes out.

**Read:** docs 03 (custody, privacy), 07; the S3 and S4 code in the spike.

**Build**

- Cargo: add Anchor 1.0.2 and ephemeral-rollups-sdk 0.18.2 with the versions pinned in `spikes/per-spike`, and check `Cargo.lock` for floating Anchor macro crates.
- Program files: `lib.rs`, `state.rs`, `errors.rs`, `constants.rs`, `instructions/admin.rs`, `instructions/custody.rs`.
- Admin: `init_config`, `set_pause`.
- Custody: `init_ledger` with delegation and a private permission, `deposit`, `credit_deposit`, `init_withdrawal`, `request_withdrawal`, `pay_withdrawal`, and the rake sweep (G17).
- Sessions: SessionTokenV2 only, plus `set_session_viewer` (G5).
- Pin every external address in `constants.rs` (doc 05 lists them).

**Constraints**

- Create the ledger's permission **before** its first credit. The S4 spike ledger was public; do not copy that part.
- Session keys can never withdraw or edit permission members.
- Pausing blocks new tables and hands, never settlement or withdrawals.
- Keep `PlayerLedger` out of every commit.

**Tests (MagicSVM):** items 5 and 6 of doc 08's integration list; double credit is a no-op; a wrong mint is rejected; a withdrawal above the balance is rejected; a stranger cannot read the ledger; the G18 equation holds after every instruction.

**Verify:** `cargo build-sbf --tools-version v1.58 --arch v3`; the MagicSVM suite.

**Done when**

- [x] Deposit → credit → withdraw → pay reconciles to the base unit.
- [x] All of these tests pass locally.

---

## Phase 4 · Tables, seating and the deal

**Goal:** two to four players sit down and are dealt private cards.

**Read:** docs 02 (table, deck, blinds), 03 (state machine, fair dealing), 07; the Phase 2 result.

**Build**

- `create_table` in its base and PER steps (G6): `Table`, `Hand`, and 4 each of `HoleCards` and `Entropy`. No `Deck` (G9).
- `sit`, `sit_bot`, `sit_in`, `top_up`, `leave`, `evict`, `close_table` (G15, G20, G21).
- `seal.rs` (G9), with golden vectors from an independent Node script.
- `submit_entropy`, `request_deal`, `deal_callback`, with the `Dealing` deadline (G3) and the two-player minimum (G4).
- The seed, deck commitment and deal order exactly as in doc 03.

**Constraints**

- Create every permission at table creation, never in the callback.
- Check the scoped VRF identity, the request number and the state in the callback.
- `HoleCards` must be zero before its member list changes, so a new player never reads the last player's cards.
- `sit_bot` accepts only the configured operator keys and always sets `is_bot`.
- Never log cards, entropy, seeds or ledger values.

**Tests (MagicSVM):** 2, 3 and 4-seat deals with correct button and blinds; a missed entropy window sits that player out; the commitment matches the deck (checked inside the test only); repeated and late callbacks are no-ops; leaving during a hand is rejected; a stack under 24 is not dealt in; seat reuse does not leak cards.

**Done when**

- [x] Two, three and four players can be dealt in locally.
- [x] A stuck deal recovers without help.

---

## Phase 5 · Betting, prices, settlement and void

**Goal:** a complete hand, locally, driven only by player actions and `advance`.

**Read:** docs 02, 03 (timing, price capture), 07, 08.

**Build**

- `act`, with session auth, the actor check and the deadline check.
- `oracle.rs`: port `read_feed` from the spike, with every check in doc 05.
- `advance` (G1) covering timeout, P0–P3 capture, void, settle and next hand.
- `reveal` and the `Reveal` state (G10).
- Settlement: score revealed hands, rake to `HouseLedger`, pay stacks, write `last_result`, clear `HoleCards` and `Entropy`.
- `record_result` (G2), `schedule`, `ensure_crank` (G7) and crank cancel.

**Constraints**

- The program calls the `rules` module. No rule is written twice.
- An action at or after its deadline is rejected; `advance` resolves it.
- Captures accept only `publish_time` in `[target, target+1]` and write once. From `target + 2` with no price, the hand is void.
- Fold wins never reveal cards. Folded hands are never copied anywhere.
- Every repeated call is a no-op.

**Tests (MagicSVM):** items 1–4 and 7 of doc 08's integration list; all fixture hands played through program instructions with exact payouts; full conservation after every instruction; `advance` called at random times never breaks a hand. MagicSVM has no Hydra cranker, so the tests call `advance` directly and play the cranker for the real Hydra program.

**Done when**

- [x] Every fixture hand settles on the program with the expected payouts.
- [x] A hand with no player actions finishes on its own.
- [x] Generated IDL is available for the client.

---

## Phase 6 · Gate: one real hand on devnet

**Goal:** two wallets play one full hand on devnet-tee and the balances reconcile. Needs deploy approval.

**Read:** doc 05 (versions, build notes), `evidence/devnet/manifest.json`.

**Build**

- A game test mint and deploy steps. Build for sBPF v3, deploy with Solana CLI 4.4.2 or newer, and call that version by path, because Anchor 1.0.2 switches the active CLI.
- `tests/devnet/two-wallet-hand.ts`: deposit, session, table, entropy, deal, actions, captures, settle, leave, withdraw.
- Three runs: a showdown, a fold win, and a hand where one player never acts.

**Constraints**

- No relayer. Only the crank and the two clients. If captures need help, record that.
- Check `getVersion` first and stop if the validator is not 2.1.2.

**Results of the extra checks** (`evidence/devnet/phase6-probes.json`)

| Question | Answer on devnet-tee |
|---|---|
| Scheduled-instruction attack on the game's `HoleCards` | The leak is still open, but it finds only sealed data: in 3 deals a right guess at a sealed byte ran 11–12 times and a wrong one 0, and the real card and salt bytes ran 0 times. Run through Hydra only; the Magic task scheduler was not repeated on the game's accounts |
| Curve syscalls in a live callback | Work: every player opened their own cards |
| Simulating a forged `request_withdrawal` | **Leaks.** Anyone, without a login, learns whether a balance is at least a chosen amount, for free. `sit` and `top_up` were not tested. Open; see doc 05 |
| Base changes reaching the PER | 0.1–0.2 s after the client saw base confirm, for pause, unpause and session revocation |
| Lamports sent to a permission address first | **Blocks its creation** (2 of 2), and we know no way to undo it. Open; see doc 05. Sent after the permission exists, they do nothing |
| VRF program | The binaries on devnet and the PER have the hash that OtterSec's registry verified against commit `cacbdd8` |

**Verify:** run the script; write `evidence/devnet/first-hand.json` and update the manifest with the program ID, mint, versions and signatures.

**Done when**

- [x] All three hands settle and the wallets, escrow, ledgers and rake reconcile.
- [x] The second wallet cannot read the first wallet's cards during the hand.
- [x] The owner has decided to continue or switch to the fallback. Decision: continue with Bluffex.

---

## Phase 7 · Protocol package, relayer and bots

**Goal:** tables run unattended with labelled bots.

**Read:** docs 04 (bots, faucet), 07 (relayer), 03 (privacy rules).

**Build**

- `packages/protocol`: IDL client, account decoders, TEE check and auth token, session keys, and one function per player action. Web, bots and devnet tests all use it.
- `services/relayer`:
  - **Crank backup:** watches deadlines, sends capture bursts about 150 ms apart, calls `ensure_crank`.
  - **Faucet:** 100 test USDC, once per hour per wallet, five times per hour per IP (owner raised the IP limit from one after Phase 7).
  - **Bots:** one process and key per seat, using the doc 04 strategy. Port `apps/web/src/mock/bots.ts`.
  - **Health:** PER reachable, feed age, open tables, stuck hands.

**Constraints**

- A bot reads only its own `HoleCards` and public state, through its own auth token.
- Keys come from the owner's secret store. Never log private values.
- Two relayers running at once must be harmless.

**Verify:** unit tests; then 50 unattended bot hands on devnet. At 45–90 s a hand, allow about an hour on one table.

**Done when**

- [x] 50 consecutive bot hands with no stuck hand and correct public conservation.
- [x] Killing the relayer mid-hand does not stick the hand.

---

## Phase 8 · Web app on the real game

**Goal:** a clean browser goes from Play now to a real dealt hand in under 30 s.

**Read:** docs 06 and 12 (wording, screens); doc 13 §10 for the current look; `apps/web/AGENTS.md` before any Next.js code.

**Build, in this order**

1. **`GameSource` interface** matching the mock engine's `subscribe`, `getView` and `act`. Practice keeps the mock.
2. **On-chain adapter** that maps `Table`, `Hand` and your own `HoleCards` to `TableView`, with a price feed that fills `PriceTape`.
3. **Play now:** burner wallet, faucet, deposit, session, seat against bots.
4. **Client states** from doc 06: sending, reconnecting, session expired, PER unreachable.
5. **Pages:** create table, join by link, lobby, wallet (balance, faucet, deposit, withdraw, own history), rules and fairness.
6. **Presentation queue:** hold each state long enough for its animation, using `DWELL` in `apps/web/src/ui/motion.ts`.

**Constraints**

- The client never decides legality, prices, scores or payouts on a live table, and shows an action as done only after `Hand` shows it.
- Keep the wallet's key and session key in the browser only. Keep private values out of URLs, logs and analytics.
- Keep the casino table design. This phase is wiring, not restyling.

**Verify:** unit tests for the adapter; a Playwright run of the judge flow on devnet; a hand between two browsers.

**Done when**

- [x] Play now to first deal takes under 30 s in a clean browser. Median 13.4 s over five new burners; four of five under 30 s, the worst 33.5 s when devnet logins were slow (`evidence/devnet/web-play.json`).
- [x] Two browsers finish a hand and both show the on-chain result.
- [x] Reloading mid-hand restores the table.

---

## Phase 9 · Privacy tests and spectators

**Goal:** prove the hidden cards are hidden. Feature freeze follows this phase.

**Read:** docs 03 (privacy), 08 (privacy tests).

**Build**

- `tests/devnet/privacy.ts`: every observer in doc 08's table against every private account, through account reads, program scans, subscriptions, simulation, transaction fetches and logs, at each stage of a hand.
- Include folded hands after settlement, a revoked session key, a seat used by a new player, and bot processes.
- Spectator mode: the live table with no cards and no action buttons.

**Constraints**

- Evidence records which reads were tried and whether data came back. It never holds the data.
- Any leak stops the release.

**Done when**

- [x] Every privacy case passes on devnet, with evidence saved. (`evidence/devnet/privacy.json`, last full run: 0 leaks, 0 oracle answers, 0 failed controls; the paths the PER refuses are listed as not tested in doc 08)
- [x] A spectator sees a full hand and no hidden card. (`evidence/devnet/web-play.json` → `spectator_and_browser_privacy`: showdown, fold win and void followed; every face-up card on screen was revealed on the chain)

---

## Phase 10 · Mobile, tutorial and game layer

**Goal:** it plays well on a phone and teaches itself. Work from the top; the bottom can be cut.

**Read:** docs 06, 12 §5 and 13.

**Build, in priority order**

1. **Mobile table.** At 360 px the whole desktop stage shrinks and the action buttons are about 9 px tall. Build a portrait layout with its own geometry: opponents and chart at the top, your cards and buttons fixed at the bottom, buttons at least 48 px tall.
2. **Tutorial hand.** Six steps from doc 12, skippable, on the mock engine, which already supports scripted deals.
3. **Accessibility.** Contrast, visible focus, keyboard hand, reduced motion.
4. **Win moments.** Restore tiers and confetti in the casino style, with no movement under reduced motion.
5. **Progress service** (`services/progress`): XP and a humans-only leaderboard from public settled hands. Until it exists, keep the "Sample data" label.
6. **Replays**, public data only.

**Constraints:** no reward scales with bet size; bots never rank; bluff, correct-fold and bad-beat results never leave the player's device or private ledger.

**Verify:** Playwright at 360 px and desktop; a reduced-motion run; one hand on a real phone.

**Done when**

- [x] A full hand is playable with one thumb at 360 px. On devnet, in a 360 × 740 touch browser (`tests/web/mobile.ts`, part `phone_touch`): every turn's buttons at least 48 px tall and inside the bottom dock, no sideways scroll, the hand settled as the chain says. A hand on a real phone is still for the owner.
- [ ] A new player finishes the tutorial without help. `tests/web/tutorial.ts` finishes it at 360 px, by keyboard and by skipping (local); a first-time tester has not tried it yet.

---

## Phase 11 · Soak and hardening

**Goal:** it survives judging.

**Read:** doc 08 (devnet end to end), doc 10 (during judging).

**Build and run**

- Soak: 500 bot hands across 3 tables with conservation checked after every hand. Allow several hours.
- Failure drills: relayer restart, feed outage, PER unreachable, player disconnect, expired session, crank ending.
- Review every instruction for signer checks, account ownership, PDA seeds, replay and overflow. Claude Code's `/security-review` needs git, so in this folder ask for the review in plain words.
- Faucet abuse limits and dependency check.

**Done when**

- [ ] 500 hands, zero stuck, conservation exact.
- [ ] p50 and p95 for action confirmation and hand length recorded.
- [ ] Every drill recovers, or shows a clear banner.

---

## Phase 12 · Submission

**Goal:** everything in doc 10's checklist.

**Build**

- Hosted web app, relayer and bots with auto-restart and a health page.
- README: pitch, how to play, architecture diagram, "why only MagicBlock", local setup, real test results, known limits.
- Evidence manifest with a signature for each item doc 10 lists, including a void refund.
- Demo video from doc 10's shot list.

**Done when**

- [ ] The judge flow works from a clean browser on another network.
- [ ] Every claim in the README links to evidence or is marked unverified.
- [ ] The owner has published the repository; agents do not commit or push.

---

## Play the Market upgrade

**Why:** `reports/Bluffex Play the Market fit.md`. The v11 theme asks players to "trade, collect, compete and win assets they actually own". Bluffex has three gaps here. Ownership is invisible because balances are private. The chart feels flat, with a median move of about 3.3 bps a hand. And there is nothing to collect.

**Feature freeze:** the Phase 9 freeze is lifted **only** for Phases A–F below. Nothing else may be added.

**Gating (Phase 0 of this upgrade):** v11 submission deadline: confirmed by owner, with enough time for A–C. MagicBlock's pre-existing-code rule: confirmed by owner that pre-existing code counts for v11. Phase F as written: confirmed by owner.

**Baseline before any change:** `cargo test`: 52 passed, 0 failed, in 11 test binaries. `pnpm -r test`: web 100/100 in 17 files, protocol 20/20, progress 6/6, relayer 11/11. `pnpm -r typecheck` passes in all 6 projects. `pnpm build` passes, and the player-build check found no test hooks in 545 files. Nothing was failing.

| Phase | Result | Touches the program? |
|---|---|---|
| A · Ownership you can see | A leave/withdraw receipt ("You walked away with X USDC", with the signature, the wallet's on-chain token balance and explorer links). "Withdraw to my wallet" from the top bar and the phone dock. A public "Pot paid on-chain" chip after each settled hand. No-house copy in the lobby, rules and table | No (web only) |
| B · The chart reads like a market | A live P&L meter in points (`net × (live − P0) / P0 × 10,000`), for your own hand only. OPEN/FLOP/TURN/CLOSE markers at the prices the chain reported. A glow when the price crosses OPEN. An optional tick sound, off by default | No (web only) |
| C · Moment cards to collect | `services/moments` reads public settled hands only and skips bots. A signed claim mints a cosmetic Metaplex Core asset on base-layer devnet, once per moment per wallet. A Collection section on the profile | No (new service plus web) |
| D · Cash Out | A secret lock at P1/P2, committed on `act` and opened at `reveal`, plus a bot lock policy. Needs the rules, fixture and tests changed together, a privacy check of the new fields, a soak and a redeploy. The **full** privacy-suite rerun on the final program belongs to Phase F | **Yes**, separate session |
| E · On-chain season | A humans-only `Season` PDA updated in `settle` from public results | **Yes**, separate session |
| F · Host and re-prove | Host the web app, relayer and bots. Rerun the privacy suite and the soak on the final program. This is Phases 11–12 with the upgrade included | No new features |

A–C must not change `programs/market_holdem`, the seal format, `fixtures/` or the `packages/protocol` encoders, so the Phase 9 privacy evidence (13,719 checks, 0 leaks) stays valid for them.

### Phase A notes: what a non-member can see of a settlement

Probe, read-only, with no login, on house table 7 after hand 326: `getSignaturesForAddress` on the PER returned **0** signatures for both the `Table` and the `Hand` account. On base it returned only their creation and delegation transactions (6 and 2), which are old. Both accounts read fine with no login. This matches doc 08: an observer sees only its own transactions, and settle is sent by the table's crank, so no player and no spectator can find the settle signature. The chip therefore links the table's public **Hand account** on the Solana Explorer, pointed at the PER RPC with no token (`cluster=custom&customUrl=…`). Its `last_result` holds the pot, rake, payouts and prices of the hand just settled, and the chip prints those numbers from the same public data. A player's own `record_result` signature is visible to that player only and says nothing about the pot, so it was not used. Withdrawals are base-layer transactions: the receipt links the payment signature and the wallet's token account on devnet, and shows the payment as done only once this browser's own connection sees it `confirmed` or `finalized` with no error.

### Phase D notes: Cash Out

- **Mechanic as built.** Doc 02 ("Cash Out") and doc 03 ("Cash Out commitments, exactly"). Every `act` carries a 32-byte commitment `H(TAG_LOCK ‖ table ‖ hand_number ‖ seat ‖ street ‖ seq ‖ choice ‖ salt)`. `reveal` opens it, scoring uses the earliest lock, and `last_result.locks` is written for revealed seats only.
- **Closed, no change: keep a lock through the clock.** The proposal was to keep an earlier commitment when the clock acts on the same street. It would change nothing. In `rules/betting.rs` only a bet or raise clears `acted`, so a seat gets a second turn on a street only when it owes chips, and `timeout` then folds it; a folded seat never opens a lock. Proved by the property test `a_second_turn_on_a_street_always_owes_chips` (4,096 random hands).
- **Client stays stateless.** Each client recovers its own choices from the public commitments with its own salt (`recoverChoices`), so a reload never loses a lock.
- **Tutorial numbering.** Cash Out is taught on the turn, where it happens. The bubbles therefore run 1 to 7 in play order: Cash Out is step 6 and the showdown moved to step 7.
- **Progress needs no change.** `services/progress` counts XP from winners and the end kind only, never prices. `services/moments` scores a revealed lock at its lock price. The market's move (`move_bps`) stays `P3 − P0`.
- **Migration path for tables (doc 07, "Layout change and old tables"):**
  1. `set_pause(true)` so the current hands finish.
  2. Every seat leaves table 7, so stacks go back to the ledgers.
  3. Close the empty old tables.
  4. Extend ProgramData (by 10,240 bytes, the CLI's minimum; 7,432 were needed) and upgrade.
  5. `set_pause(false)` (`create_table` refuses while paused).
  6. Create a new house table under the new layout and point `NEXT_PUBLIC_HOUSE_TABLES` and `BOT_TABLE` at it. Done: table 30.

  Ledgers, private balances and withdrawals are not affected.
- **Privacy.** The full privacy-suite rerun on the final program belongs to **Phase F**. Phase D runs `tests/devnet/privacy.ts`, with its Cash Out checks of `lock_commits`, `lock_seqs` and `locks`, plus second-wallet and unauthenticated reads.

---

## Status

Agents update this table at the end of each phase. No dates.

| Phase | Status | Evidence or notes |
|---|---|---|
| 0 Fixes | Done | 31 web tests at the end of the phase, typecheck and build pass; full practice hand, card backs and themes checked in a browser |
| 1 Rust rules | Done | `cargo test` passes: fixture, rules table, golden deck vectors, proptest, and 2,000 hands matched step by step against TypeScript. Mucked hands and "nobody revealed" (G10) added, with fixture hands H6 and H7 |
| 2 Spikes S6, S7 | Done | S6 deals 50/50, S6 privacy over the read paths and S7 (100/100) pass. **Scheduled instructions leak private accounts** (doc 05), which led to G9. Callback compute cannot be measured on the PER (redacted); the owner accepted the estimate of over 75% spare. Evidence: `evidence/devnet/spikes-s6-s7.json` |
| 3 Custody and sessions | Done, local only | 13 MagicSVM tests in `tests/magicsvm/tests/custody.rs`; the G18 equation is checked after every transaction. The spike's 14 MagicSVM tests still pass |
| 4 Tables and deal | Done, local only | 17 MagicSVM tests in `tests/magicsvm/tests/deal.rs`; sealing matches vectors made with `@noble/curves`. The 4-seat callback uses about 50,400 CU in MagicSVM |
| 5 Betting to settlement | Done, local only | 16 MagicSVM tests in `tests/magicsvm/tests/hand.rs`: all fixture hands, random play, and the real Hydra program with the test as cranker. Every `advance` step uses under 37,000 CU; the trigger transaction is 914 bytes. Numbers in `evidence/local/program-tests.md` |
| 6 Devnet gate | Done; the owner decided to continue with Bluffex | Two runs of three hands pass with only the crank and two clients: showdown, fold win, and a player who never acts. Chips reconcile, A withdraws, other observers read nothing private. Two open findings: balance search by simulation, and blocking a wallet's ledger. Evidence: `evidence/devnet/first-hand.json`, `phase6-probes.json`, `phase6-setup.json`; client in `tests/devnet` |
| 7 Relayer and bots | Done on devnet, run from one machine; not hosted | 50 hands in a row with four bots and no failed hand (32 showdowns, 18 fold wins, no void): every payout matches an independent calculation, and G18 held at the start, every 10 hands and at the end. Drills pass: killed crank backup, bots killed in Betting and in Reveal, cancelled crank, two backups, four-seat privacy. Four runs stopped because of start-up or test faults, none because of a hand; they are kept and explained. Evidence: `evidence/devnet/bot-soak.json`, `relayer-services.json`, `phase7-setup.json` |
| 8 Web on-chain | Done on devnet, run from one machine; not hosted | Play now to first deal: median 13.4 s, worst 33.5 s, four of five runs under 30 s, a new burner each. Passed on devnet with Playwright: two browsers to showdown with the on-chain result in both, reload mid-hand, PER cut off (banner, frozen state, recovery), session expiry (one prompt, renew, play on, short-stack top-up), create table and join by link, withdrawal, privacy smoke (browser B never got A's card or ledger bytes). House tables seat two bots only while a person plays; sponsored tables (G28) cost 0.0405 SOL each. The crank backup now evicts seats sat out past 5 minutes. Failed attempts are kept and explained. Evidence: `evidence/devnet/web-play.json`, `relayer-services.json` |
| 9 Privacy and spectators | Done on devnet, run from one machine; not hosted. **Feature freeze** | Privacy suite (19 observers, every private account, every read path with positive controls, three hands, revoke, evict, seat reuse, scheduled-instruction attack through Hydra and the Magic scheduler, base layer): last full run 13,719 checks, 27,808 controls, 0 leaks; earlier runs kept with their harness faults: full runs 6 and 7 flagged 10 and 1 items, both reviewed as harness faults (a bot's own cards read just after it left its seat) with the rule fixed before run 8; the first two shake-down runs flagged 5,916 and 12 items with no written review, every one that names an account being the observer's own seat. No new MagicBlock leak. Browser B and spectators: no secret or token anywhere in the browser, allowed hosts only; server pages fetch nothing; logs and a SIGKILLed bot print nothing private; TEE check verified in a browser. Spectator mode built (lobby Watch, `/t/<id>?watch=1`) with unit tests from recorded public snapshots. Small fixes: no test hooks in player builds (build check), Play now in parallel (median 12.0 s over 5 runs), G25 path on devnet (fixed a client bug), rules page names Phala and Intel. Found and fixed in testing: a seated player with no stored session got no renew prompt. Phase 8 Playwright runs pass again (the route-blocking check in `play.ts` fails as it did in Phase 8; `blocked.ts` covers it). F1 (doc 03): logout now clears the session key on the chain (verified on devnet); expiry was fixed in Phase 10; a browser wiped without logging out stays a known limit. Not tested: the VRF callback transaction (no observer can find its signature), `logsSubscribe` all and `getBlock` (refused by the PER), simulated `sit` (no free seat) |
| 10 Mobile and game layer | Done on devnet, run from one machine; not hosted. The tutorial tester and a real phone are still for the owner | Part A: privacy run 6 reviewed as a harness fault; F1 expiry fixed (a closed session token clears the viewer, unit tests plus `tests/devnet/expiry.ts` on devnet: the old key reads 0 bytes after expiry); `play.ts` route check fixed. Phone portrait layout (`MobileTable`, buttons at least 48 px, bottom dock) passed live at 360 px with touch, plus desktop, a keyboard hand under reduced motion and a phone spectator (`mobile.ts`). Six-step tutorial on the mock engine at `/tutorial`, offered once on the hub and linked from Rules (`tutorial.ts`, local). Accessibility (`a11y.ts`, local): 0 axe contrast failures and 0 by the pixel fallback, every focus visible, a keyboard hand (C, R, F), no transforms under reduced motion, sound off by default. Win tiers under 5, 5 to 15 and over 15 big blinds, for your own win only, still under reduced motion. `services/progress`: XP and a humans-only leaderboard from public settled hands; on devnet it ranked 9 people and neither house bot. Replays cut. Raise presets and slider cut: fixed limit leaves one amount. Every Phase 8 and 9 script and `spectate.ts` re-run and passing; the player build has no test hooks |
| 11 Soak | Not started | |
| 12 Submission | Not started | |
| PtM 0 Setup and gating | Done | Baseline green (see "Play the Market upgrade"). Deadline and pre-existing-code rule confirmed by owner |
| PtM A Ownership | Done on devnet, run from one machine; not hosted | Web only; no program, seal, fixture or encoder change. Receipt "You walked away with X USDC" (signature, explorer links, wallet balance read from the chain, shown only after this browser saw the payment confirmed) on the wallet page and in a "Withdraw to my wallet" dialog from the table top bar and the phone dock; leaving a seat offers it with what came back to the private balance. "Pot paid on-chain" chip for players and spectators, linking the public Hand account (why: notes above). No-house copy on the lobby, rules page and table. Results: web unit tests 111/111 (19 files, 11 new); typecheck and player build pass. Devnet, `evidence/devnet/web-play.json`: `withdraw` pass (wallet page 5 USDC and top bar 1 USDC: amount, link, `finalized`, balance equal to the chain's, transaction pays exactly that amount into the wallet's token account; sponsor 0.00698 SOL); `two_browsers` first run failed (A's cards not back within 30 s of the reload; its two new burners were lost because the script saved them only on success, now fixed), second run pass with the chip in both browsers; `phase10_live` first run failed (seats left sat out by `play.ts`; `mobile.ts` now presses Sit in), second run found the chip pushing the phone banners under the dock and a 24 px link (fixed: on a seated phone the chip sits in the dock beside Withdraw), third run phone and spectator pass with Withdraw and the chip at 48 px and no overlap (desktop and keyboard passed in the second run; the fix touched phone CSS only); `spectator_and_browser_privacy` all pass, chip seen for showdown, fold win and void. `a11y.ts` (local): 0 contrast failures, focus and keyboard pass; it does not open the withdraw dialog or receipt, which need a live seat (not checked). Test stack: `tests/web/stack.ts`, with test limits LIMIT_PER_IP 20, LIMIT_PER_WALLET 6, TABLE_LIMIT_PER_WALLET 2 (the default 5 per IP refused a session once the two bots and three burners had one). The PER now reports core 2.1.3 (2.1.2 in Phase 9 evidence) |
| PtM B Chart | Done; checked locally on the practice table and live on devnet at 360 px; not hosted | Web only; `chartScale.ts` zoom kept, the prices drawn unchanged. Live P&L meter in points, `net × (live − P0) / P0 × 10,000` (`positionPoints`, `pointsStr` in `game/format.ts`), large on `HeroPanel` and the phone dock with the % beside it, from your own two cards only. Capture labels OPEN, FLOP, TURN and CLOSE with their price beside each dot (the prices in `Hand`). A 700 ms glow when the live price crosses OPEN (`crossOpen` in `chartScale.ts`), none under reduced motion. An optional tick on each cross through `sound.ts`, its own switch in Settings, off by default. Results: web unit tests 118/118 (20 files; points: +12 for Long 3× on +4 bp, negative, zero, Flat, missing P0 or price, rounding; crossings); typecheck and player build pass (549 files, no hooks). `tests/web/chart.ts` (new, local, `ptm_chart`): first run failed (it watched a heads-up practice table where the hero timed out and sat out, so no OPEN came), second run pass: 3 glows over 8 crossings, 0 glows over 3 crossings under reduced motion, no meter on any opponent, tick and sound off by default. `layout.ts` (local): pass at 360, 390 and 412 px, portrait and landscape, desktop and every page. `a11y.ts` (local): 0 contrast failures, no transform animation under reduced motion. Live phone hand on devnet (`phase10_live`, part `phone_touch`): one run found a banner pushed under the dock at settlement (the between-hands row takes 56 px; fixed: the chart may shrink to 72 px while it shows), the next passed, with a two-line test banner added at settlement to make the check deterministic |
| PtM C Moments | Done on devnet (local web and service); not hosted | No program change. `services/moments` (new, like `services/progress`): reads public `Table` and `Hand` on the PER with no login, finds moments in each settled hand once (rules shared in `apps/web/src/game/moments.ts`: First win, Took it down, Won with Flat, River comeback, Biggest move, Hot streak, Split pot, Beat a full table; only revealed cards; a fold win is never called a bluff; bots by `Seat.is_bot` earn nothing). Claim: the browser signs the service's claim text with the **seat wallet**, because the program stores `seat.wallet` in `Hand.lastResult.players` (play.rs), never the session key. The service verifies the ed25519 signature against its own record and mints a Metaplex Core asset on base devnet (owner the player, update authority the operator, Attributes: moment, table, hand, points, move_bps, network). One card per moment per wallet: the asset address is derived from the operator key, wallet and moment, so retries and restarts find the same asset; concurrent claims share one mint. Operator key `moments-operator.json` (new, owner-approved, 0.05 SOL from the sponsor), path in the root `.env` (`MOMENTS_OPERATOR_REF`), never printed. Versions checked on npm and in the Metaplex docs: mpl-core 1.10.0, umi 1.6.0, umi-bundle-defaults 1.6.0 (`services/moments/README.md`, doc 05). Web: claim toast at the live table (shown as minted only after the card is read back from chain), Collection on the profile read from chain and filtered by the operator's authority, practice moments on the device labelled "cannot be minted", with no claim. Results: moments unit tests 13/13 (made-up hands, recorded devnet snapshots, claims with a fake minter: wrong key, other moment, unearned, bots, concurrent, no secrets in logs); web 122/122 (21 files) in most full runs, but `src/mock/engine.test.ts` "plays 150 hands at 2 seats" failed in 2 of about 15 full runs and never alone (5 of 5 pass alone); it runs on a real-time 50 ms random feed and its code is untouched here; open, error text not captured; typecheck 7 projects; player build clean (569 files). `tests/web/moments.ts` on devnet (`evidence/devnet/moments.json`): run 1 failed (web-A lost hands 359–363, was unseated, and the test never sat it again, so the house bots left; fixed: it presses Sit here); run 2 pass: hand 366 won at showdown with a Flat hand, toast "First win", card ARwSrrLu… minted and readable on chain 1.8 s after Claim, owner, authority and attributes match, a second claim returned the same card with no SOL spent, an unearned claim refused (404), the card shown in the Collection, practice toast and cards labelled with no claim button, no operator secret, PER token or private path in the service log, console or page. Cost per card 0.00244 SOL (operator). `a11y.ts` and `layout.ts` (local) pass after the change |
| PtM D Cash Out | Done on devnet, run from one machine; not hosted | Carry-over fixes 1–6 done: streaks reset across missed hands; the 150-hand engine test is seeded and ran 20 full-suite passes in a row; Moments has per-IP and per-wallet limits on `/claim` and `/moments`, an hourly mint cap and a /health warning below the cost of 10 cards; the settlement chip says "Hand #N" and "latest result"; `tests/web/_shot.ts` deleted; `tests/web/a11y-seated.ts` covers the Cash Out switch, and the withdraw dialog and receipt on a live seat. Rules, fixtures (H8–H12) and tests changed together. Results: `cargo test` 56/56 in 11 binaries (2,000-hand cross-check with lock coverage); MagicSVM control 10, custody 13, deal 18, hand 21, all pass; protocol 25/25; relayer 17/17 (bot lock policy); moments 21/21; progress 6/6; web 144/144 in the last full run; typecheck in every project; player build clean (570 files, no hooks). Local browser runs: `tutorial.ts` pass after two layout fixes at 360×640 (the dock row's tap target was 44 px, then the bubble overlapped the dock by 74 px, then by 11 px; failed runs not saved to evidence); `a11y-seated.ts` practice part pass three runs in a row (0 axe violations, 12 rules, switch by keyboard); `a11y.ts` and `layout.ts` pass. CU and sizes: doc 07. **Devnet** (owner approved): program upgraded to 896,264 bytes, on-chain dump sha256 `66c3d9eb…ac50` equals the tested build; ProgramData extended by 10,240 bytes (CLI minimum) to 899,072 for 0.026373 SOL; buffer rent 2.308 SOL held during the upload and returned; table 7 closed, new house table 30 (0.0412 SOL rent and fees). Deployer 2.348560 → 2.283671 SOL (0.064889 in all). `tests/web/cashout.ts`: six runs, run 6 pass (A locked on TURN and revealed: B saw "cashed out at TURN" and chain `locks[A]=2`; A folded after a lock: no tag, chain `locks[A]=0`; B's pod text before A revealed never differed between lock and hold). Runs 1–3 failed on test checks (fixed); runs 4–5 found a real UI fault, a revealed seat sat out at settlement showed SITTING OUT and hid its showdown line, fixed in `Seat.tsx`/`MobileTable.tsx`. `privacy.ts` on table 30: first run stopped after round 2 (player B's ledger could not cover a buy-in; the suite now refills a short test ledger), second run **pass**: 18,320 checks, 24,834 controls, 0 leaks, 0 control failures, 0 oracle; Cash Out checks 5,106 passed, 0 leaked, positive control passed; one "metadata" count explained (B's own session got seat 0's cleared account as B left; header and zeros only). Bot soak: first run stopped at the start (books check could not see the web burners' ledgers; now measured at the start and held constant), second run **pass**: 50 hands in a row (33 showdowns, 17 fold wins), 63.5 min, G18 books equal at start and every 10 hands, sponsor 0.0024 SOL. `a11y-seated.ts` live part pass: withdraw dialog (14 rules), receipt (8), Cash Out switch (12), 0 violations. PER core 2.1.3; pin `PER_CORE_VERSION` moved to 2.1.3 (doc 05) |
| PtM E On-chain season | On devnet (owner approved). Privacy suite and soak on it: see PtM F | `Season` holds 200 people: hands and signed net, written by `settle` for people only. Design, sizes, upgrade steps and rollback: doc 07, "Season". `Advance` has 19 accounts, so every crank must be replaced at the upgrade, and clients built from this tree need the upgraded program. **Upgrade:** done in the order of doc 07 with no failed step; the program on the chain equals the build, `Season` (`4kVAT5hN…aLJ4`) reads without a login, and the cranks of tables 30–32 were replaced (evidence `season-migration.json`). Results: cargo 63/63; MagicSVM 68/68 (control 10, custody 13, deal 18, hand 21, season 6); protocol 32/32; relayer 24/24; progress 6/6; moments 21/21; web 153/153; the hosted player build passes its checks with example addresses. Failures on the way were in the tests, not the program: two tests set a clock that could not happen, and two found an account by its position, one of which had kept passing for the wrong reason. The leaderboard shows the season from the chain and XP below it (`tests/web/season.ts`). Found and fixed on the way: below 1,762 px the navigation pushed "Play now" off the screen on every page. The optional commit to base is left out (doc 07) |
| PtM F Host and re-prove | **Hosted** at https://bluffex.vercel.app. Stages 1–4 done; Stage 5 texts drafted, video, repository and licence open | **Submission texts:** README, video script, form text, publishing commands and judging notes (README, doc 10); addresses of the site, video and repository are placeholders, and the licence is not chosen. **Three-table soak** (`tests/devnet/soak-tables.ts`): on the season program, 500 hands completed on tables 30–32 in 97 minutes, none stuck, books balanced in 502 of 502 checks, hand p50 27.8 s and p95 67.6 s, action p50 208 ms and p95 497 ms. The script marks the run failed for one deal cancelled before any bet (late entropy in a slow moment); 21 timed-out turns and one refunded hand come from the same kind of moments. `public_locks`: of 330 revealed seats 26 locked on the flop and 109 on the turn. **Privacy suite** on the season program: 18,598 passed, 0 leaked, 0 not tested; 5 metadata flags, all explained (a cleared account seen once by the player who just left); the season equalled the public results and held no bot. **Browser scripts** on devnet: all pass (play, judge at 11.7 s to the first deal, cashout, withdraw, reload-flop, session, mobile, moments, spectate, blocked, tables, season). First-run failures and their causes are in the evidence; the one early spectator failure has a probable cause only. **App bugs found and fixed:** a late refusal of an old session key brought the Renew prompt back; on phones, banners could end behind the dock and the claim buttons were 44 px. `WEB_PORT` runs the web scripts beside another app on port 3000. **Lost-hand bug fixed.** A player who acted on the flop or turn before their cards were open sent a commitment to random bytes, which can never be opened, and was mucked. `Player.openCardsBy` now opens them first, trying again inside the action clock, for the web app and the bots; `Player.act` refuses to send anything but a fold without them, and the web player is told. A bot that cannot open its cards sends nothing and tries again until its clock runs out; that path has unit tests of the shared code only, no live run. Devnet proof `tests/web/reload-flop.ts`: runs 1 and 2 failed on the test itself (run 2 probably on the public RPC), run 3 pass: two hands clicked before the cards were open, both landed and both revealed. **Late locks** are stated as positional advantage in docs 02 and 03. **The clock proposal** is closed with a proof (Phase D notes). **Card art:** eight pictures and `/moments/<id>.json`, static, with `MOMENTS_URI_BASE`; the one minted card keeps its blank `uri`, and the Collection shows its picture by its `moment` attribute. **Hosted builds** fail on missing, local or non-https addresses and on test hooks. **Table 7** removed from scripts, which now follow `HOUSE_TABLE`. **Services host** (`services/relayer/src/host.ts`, `proxy.ts`, `supervise.ts`, `Dockerfile`): written and unit-tested, its file set installed and two services started from it on this machine; the image itself was never built (no Docker here) and nothing is published. Tests: cargo 57, MagicSVM 62, protocol 27, relayer 24, moments 21, progress 6, web 153, all pass; typecheck and player build pass. On-chain program unchanged and equal to the build. **Stage 2 so far** (`evidence/devnet/hosting.json`): house tables 31 and 32 and bots 5 and 6 created (0.0840 SOL, sponsor). Rehearsal of the whole host on this machine with `tests/web/host-local.sh`: 13 processes, six bots ready, three tables, health ok, a killed faucet back after 1 s, clean stop in 1 s, no key or token in the log. Found and fixed: six bots share one address and would have used up the sponsor's limit of five per hour. A forged `X-Forwarded-For` is covered by unit tests only; the rehearsal sent too few requests to reach a limit. **Hosting:** the web app is on Vercel; the services run on a shared VPS under their own user, set up by `deploy/vps/setup.sh` (services README, "On the VPS"). The first install failed: its filter left out the dependencies of `packages/protocol`; fixed there and in the `Dockerfile`, whose image is still not built. **Live runs** of `judge.ts` as a new visitor: 15.1 s to the first deal; then 74.9 s, a fail, because Play now chose a table where a hand was still being finished; `bestTable` now prefers a free table; then 13.1 s and 12.5 s. Not run on the hosted site: the other browser scripts, the privacy suite and the soak. The free tunnel changes its address if its unit restarts, and the web app must then be built again. Tests after the changes: web 156, relayer 24 |
