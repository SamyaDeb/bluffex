# 08 · Quality and testing

Report actual results only. A test that was not run is listed as not run.

## Rules module (pure Rust unit tests)

| Area | Cases |
|---|---|
| Deck | 20 cards, two of each; shuffle is a permutation; same seed gives same order; different entropy changes the order |
| Hands | Sum of two cards for all 190 pairs; Flat count is 20 |
| Blinds and order | 2, 3, 4 players; heads-up button posts small blind and acts first pre-flop, last after; button skips sat-out seats |
| Betting | Check-around; bet-call; raise cap of 4 per round (big blind counts pre-flop); illegal actions rejected (check facing a bet, raise at cap, act out of turn); round ends only when all active players matched |
| Timeouts | Auto-check when nothing to call; auto-fold when facing a bet; two in a row → sat out after the hand |
| Fold win | Uncalled bet returned; no cards revealed; rake only if flop reached |
| Scoring | Long wins on rise; Short wins on fall; Flat scores 0; P3 = P0 splits among all remaining |
| Reveal | A seat with no cards at showdown is mucked: no score, cannot win, not in `revealed`; if all are mucked the hand is void with full refunds and no rake |
| Purity | `rules/` imports nothing from Anchor, Solana or MagicBlock |
| Splits | Equal split; remainder to the first winner left of the button |
| Rake | 5% floor; 1 USDC cap; zero before flop |
| Limits | Max commitment 24 per player; no seat dealt in under 24 |
| Fixture | Every hand in `fixtures/demo-hands.json` reproduces its expected payouts exactly |

**Properties (proptest):** random legal action sequences never panic; chips are conserved after every action (`stacks + pot + rake` constant); no stack goes negative; every hand terminates within a bounded number of actions.

**Where the tests live:** `programs/market_holdem/tests/`. Run them with `cargo test`. Three fixture files are generated and must exist, or the tests fail:

| File | Contents | Regenerate with |
|---|---|---|
| `fixtures/rules-cross-check.json` | 2,000 random hands from the TypeScript rules, with the state after every step. Some showdowns have mucked seats, and some have nobody revealing | `pnpm --filter web export:rules` |
| `fixtures/seal-vectors.json` | Golden sealed hands (doc 03, G9), computed in Node with `@noble/curves` | `node programs/market_holdem/tests/seal-vectors.mjs > fixtures/seal-vectors.json` |
| `fixtures/deck-vectors.json` | Golden shuffles, deals and commitments, computed in Node from doc 03 | `node programs/market_holdem/tests/deck-vectors.mjs > fixtures/deck-vectors.json` |

A web test also fails if the cross-check file no longer matches the TypeScript rules.

## Program integration (MagicSVM)

These live in `tests/magicsvm`, a Cargo workspace of its own. Build the program first: `cargo build-sbf --tools-version v1.58 --arch v3 --manifest-path programs/market_holdem/Cargo.toml`, then `cd tests/magicsvm && cargo test --release`. They prove program logic only: MagicSVM has no Hydra cranker, VRF proof check, fees on the PER or TEE filtering of transactions.

1. Full hand, 3 players: deposit → credit → sit → entropy → VRF deal → betting → captures → reveal → settle → `record_result`; full chip conservation (doc 03, G18) holds after every instruction.
2. Fold win heads-up; cards stay private after settle.
3. Void: a capture deadline passes; all contributions refunded; no rake.
4. Timeouts drive a hand to completion with no player actions.
5. Session key can act for its owner only; expired session rejected; session key cannot withdraw.
6. Withdrawal: request → commit → pay once; second pay rejected.
7. Wrong feed address or owner rejected; stale price rejected; second capture of the same street is a no-op.

| Decision | Cases |
|---|---|
| G9 sealed cards | Golden vectors; each player's client opens exactly its own cards and they match `open_i`; another key cannot; no account byte range equals a plaintext card and salt, the seed or the deck; `sit` rejects an invalid point and the identity; callback compute for 4 seats at most 200,000 |
| G10 reveal | Wrong cards, wrong salt, another seat, folded seat, too early, too late, twice; best hand mucked; nobody reveals; one transaction with the final river action and `advance` neither settles nor exposes a card |
| G11, G12 validator and queue | A caller-chosen validator is rejected; the delegation record names `Config.validator`; any queue but `Config`'s is rejected |
| G13, G14 timing | P1 target is P0's `publish_time + 5`; `Settled` lasts 5 s; `last_result` survives until the next deal callback |
| G15 seats | Leave during a hand rejected, and allowed after skipping entropy; sitting or topping up while others play keeps chips exact; a stack under 24 is not dealt in; only `sit_in` brings back a sat-out seat; `evict` returns the exact stack and not before 5 minutes; seat reuse leaks no cards |
| G16 payer | Wallets that hold no SOL deposit, play and withdraw |
| G17, G18 rake and conservation | Sweep fills once and pays once; the equation holds after every instruction |
| G19 setup | `init_config` by anyone but the upgrade authority is rejected |
| G20 bots | `sit_bot` needs both signers, sets `is_bot`, and is refused where bots are not allowed |
| G21 close | Refused while a seat is taken; cancels the crank; private accounts never reach base |
| G22 crank control | Host and admin: cancel and schedule refused in every state from `Seeding` to `FoldWin`, allowed in `Waiting` and `Settled`; schedule works 30 s past the deadline, not 29; no hand starts without a crank; a stranger's `ensure_crank` brings the table back |
| G23 idle seats | Sat out after two misses in a row, evicted after 5 minutes with the exact stack; a submission in between resets the count; a retried VRF request counts once |
| G24 short stacks | Sat out at settlement below 24, not at exactly 24; `sit_in` refused until topped up; evicted otherwise |
| Deal | 2, 3 and 4 seats with the right button and blinds; missed entropy sits out that hand; a stuck deal retries, gives up after three and recovers; late, repeated and forged callbacks change nothing |
| `advance` | Called at random times it never errors; every fixture hand plays through real instructions with exact payouts; the trigger transaction is under 1,232 bytes |
| Crank | The real ephemeral Hydra program schedules, triggers and cancels the game's `advance`; `ensure_crank` acts only when the crank is missing or finished |
| Cash Out (Play the Market D) | Every fixture hand, H8–H12 included, with locks sent as commitments and `last_result.locks` checked; a lock opens only with the committed choice; a stale action count does not open (the seat is mucked); the clock's hold replaces a lock on the same street; every action sends one fresh 32-byte commitment of one size for lock and hold; the next deal forgets the last hand's commitments; `Hand` is 1,032 bytes; CU of `act` and `reveal` |
| Season (Play the Market E) | After every transaction of every test, the season equals the public results: each settled hand once, people only, no void hand. This covers the fixture hands (splits, folds, voids) and random play. Also: a bot at the table is left out; settling again changes nothing; a full list and numbers at their limits never stop a hand; a flood of new wallets cannot remove a qualified player; two tables settle in one transaction; it is readable without a login and cannot be created twice; the crank replacement fits one transaction |

## Protocol package and relayer (Vitest, local)

| Area | Cases |
|---|---|
| Decoders | Bytes written by the Rust program (`tests/protocol_vectors.rs` → `fixtures/protocol-vectors.json`, which also fails if the file is stale); wrong type and cut data refused |
| Sealed cards | Hands sealed by the Rust code open with their own key only; wrong key, table, byte or point gives nothing |
| Errors, seat and ledger | Program errors by name; here, elsewhere, nowhere, sat out, below the minimum, and reads that do not fit together |
| Next step, legal actions | Mirror `advance` and doc 02 |
| Sponsor | Every transaction fits; the client refuses a changed, longer or self-paid one |
| Browser | Bundles for a browser; builds instructions without a global `Buffer`; imports without side effects. `test/browser-entry.ts` is bundled and run in a real browser by hand |
| Relayer | Limits per wallet, IP and in total, after a restart too; no address stored; one instance; keys only from private files; foreign error texts never logged |
| Bots | Same decision as the practice table's bots in over 5,000 cases |
| Payouts | `tests/devnet/payout.ts`, written from doc 02, matches all seven demo hands |

## Privacy tests (must pass on devnet, not only locally)

| Observer | Must not obtain |
|---|---|
| Unauthenticated client | Any `HoleCards`, `Entropy`, `PlayerLedger` content |
| Second wallet at the same table | Another seat's cards, by account read, subscription, simulation, transaction logs or program events |
| Spectator | Any hole cards before showdown; any folded hand ever |
| Former session key after revocation | The owner's cards or ledger |
| Non-member who schedules instructions (Hydra and the Magic task scheduler) that guess bytes of the game's accounts | Any plaintext card, salt, seed or deck. Sealed data, entropy and ledger balances can be guessed until MagicBlock fixes the leak; record that, do not hide it |
| Base-layer explorer | Private account contents after any commit (only tickets and withdrawal requests are committed) |
| Any observer, without the seat's salt (Cash Out) | A seat's hold-or-lock choice before it reveals; any lock of a folded or mucked seat, ever. `tests/devnet/privacy.ts` checks the public `Hand`: `locks` is zero until a seat reveals and then set only for revealed seats (also in `last_result`); no `lock_commits` entry can be rebuilt from public bytes; `lock_seqs` only counts actions; positive control, a revealed TURN lock shows. The two-browser check is `tests/web/cashout.ts` |

Save sanitized evidence (which reads were attempted, what was returned) without private payloads.

### Phase 9 results (devnet and devnet-tee)

`tests/devnet/privacy.ts` (evidence `evidence/devnet/privacy.json`) runs a four-seat house table, players A and B plus the two real house bots, through three hands (showdown, A folds on the flop, B folds pre-flop), then revokes A's session (`set_session_viewer` to all zeros), lets the crank backup evict both seats, and opens and fills a withdrawal. 19 observers: no login, a logged-in stranger, a spectator, each player's wallet and session key, the host/admin, sponsor, faucet, faucet payer, bot operator, each bot's wallet and session key, a replaced session key, and the revoked key before and after a new login. Private accounts: `HoleCards` and `Entropy` of every seat, every player's `PlayerLedger`, plus a `DepositTicket` and a `WithdrawalRequest` (public by design: no permission).

Every read has a public positive control in the same call or through the same filter; an error, timeout or empty answer counts as "not tested", never as private. The run fails if a control fails.

| Path | What came back to non-members |
|---|---|
| `getAccountInfo` (processed, confirmed, finalized, jsonParsed, base64+zstd, two data slices), `getMultipleAccounts` | Nothing |
| `getBalance` | Lamports only (metadata) |
| `getProgramAccounts` (no filter, size filters, table-field filter) | The private accounts are not listed |
| `getProgramAccounts` memcmp with the right and a wrong guess of sealed cards and ledger bytes (as an oracle) | Same answer either way: not an oracle |
| `accountSubscribe`, `programSubscribe` (4 filters), `logsSubscribe` (mentions) | Nothing private; a seat's former owner can still get a notification of **its own** cards just after it leaves (counted separately) |
| `logsSubscribe` all | Refused by the PER ("not supported"): not tested |
| `getSignaturesForAddress` on private accounts | Only signatures of transactions the observer sent itself |
| `getTransaction` of `submit_entropy`, `credit_deposit`, `request_withdrawal` | Nothing, for every observer (the sender gets the custody ones) |
| `getTransaction` of `reveal`, polled while it is sent | Only once it has executed; its cards and salt are then public by design |
| VRF deal callback | **Not tested:** its signature is in no observer's logs (anon or a member) and in no signature list, so nobody can ask for it |
| `getBlock` | Error on the PER: not tested |
| `simulateTransaction` of `top_up`, `record_result`, `set_session_viewer`, `request_withdrawal` from a stranger and from no login | No logs, no private accounts returned. Success or failure still answers yes/no questions (G26); `sit` not tested (no free seat) |
| Instructions from non-members (`reveal` with right and wrong cards, `submit_entropy`, `act`, `record_result` for another seat) | The same error whether the guess is right or wrong |
| Scheduled assertions (Hydra and the Magic task scheduler) | Known leak, reproduced: sealed cards, ledger bytes and entropy can be guessed; no plaintext card, salt or seed exists to find |
| Base layer, before and after | Private accounts unchanged and never committed |

Seat reuse: after A leaves, B sits in A's old seat; the cards account is cleared and holds none of A's sealed bytes. After revocation and eviction, the old session key (old or new login) reads nothing.

A "metadata" count is a notification with no content to read. The PtM D run had one: when B left seat 0, B's own session got the cleared cards account (public header, zeros after it) a moment after its membership ended in the same instruction. It is recorded with the run as explained, not a leak; any other metadata count is still a flag to stop on.

Results: the last full run passed with 13,719 checks, 27,808 positive controls, 0 leaks, 0 oracle answers and 0 failed controls; every stage of all three hands was read. Earlier runs are kept in the evidence with what went wrong. Full runs 6 and 7 of 8 flagged 10 items and 1 item; each has a written `review` in the file and both are harness faults, not leaks: in run 6 a house bot got notifications of **its own** cards just after it left its seat (now counted as `own_cards_after_leaving`), and in run 7 a reveal was seen after it had landed. The harness rules for both were fixed before the next run, and run 8 used them. The first two shake-down runs flagged 5,916 and 12 items and have no written review: every flag that names an account is an observer's own seat (the first run also had 61 failed controls and a failed leave), and the rules changed before the full runs.

Browser and services (`tests/web/spectate.ts`, `evidence/devnet/web-play.json` → `spectator_and_browser_privacy`): browser B (a person) and two spectator browsers never held another player's secrets in traffic, DOM, console, localStorage, sessionStorage or IndexedDB; no login token was in a page URL, a referrer, storage, the DOM or the console; only allowed hosts were contacted; spectators made no login and no relayer request. Server pages (`/t/7`, `/t/7?watch=1`, `/play`, `/live`, `/lobby`) hold no chain state and opened no outbound connection. Relayer and bot logs were scanned in memory (counts only). A house bot killed mid-hand printed nothing private.

## Devnet end to end

- Two real wallets play a full hand through the browser.
- A judge flow: clean browser → Play now → faucet → seated vs bots → first hand dealt in under 30 s.
- **Soak:** 500 hands with bots at 3 tables; zero stuck hands; public chip conservation (`stacks + pot + rake` per table) checked after each hand from an independent read; record p50/p95 for action confirmation and hand length.

- **Done so far (Phase 7):** 50 hands in a row with four bots at one table, checked by `tests/devnet/soak.ts`. Action confirmation: median 241 ms, p95 507 ms. Hand length: median 63 s, p95 101 s. All 168 captures had the exact target second. The 500-hand soak at 3 tables is Phase 11.

### Chip conservation: who can check what

Ledgers are private, so no outside reader can add up every chip.

| Check | Where |
|---|---|
| `stacks + pot + rake` per table | Publicly on devnet, by anyone, after every hand |
| Full conservation (doc 03) | MagicSVM, after every instruction |
| Full conservation (doc 03) | Devnet, with test wallets whose owners read their own ledgers |

## Browser tests (Playwright)

Desktop and 360 px mobile; keyboard-only hand; reduced motion; reconnect mid-hand; spectator view hides cards; session renewal.

Phase 10, results in `evidence/devnet/web-play.json`:

- `tests/web/layout.ts` (local, practice and design frames only): the phone layout at 360×640, 390×844 and 412×915 in portrait and landscape: nothing overlaps, no sideways scroll, every tap target at least 48 px; all 13 frames and every live banner state; the shell pages at 360 px; the desktop stage unchanged above 900 px.
- `tests/web/a11y.ts` (local): WCAG AA contrast with axe-core on the table, hub, wallet and other screens at desktop and phone size, plus a pixel check of the real background where axe cannot decide (text over gradients); a visible focus ring on every control reached by Tab; a practice hand by keys only with the turn and result in the live region; no transform animation with reduced motion; sound off by default.
- `tests/web/tutorial.ts` (local): the tutorial start to finish by touch at 360×640 with the layout check at each step, by keyboard only with reduced motion, and skipped at step 3; offered once; linked from Rules; the tutorial page makes no request outside the app.
- `tests/web/reload-flop.ts` (devnet, the house table): the page reloads as pre-flop betting ends, the read of the player's own `HoleCards` is held back until just after the click, and the player acts on the flop at once. The action must land with a real commitment, and at showdown the chain must show the seat revealed. Unit tests cover the same path with a real sealing key, cards that never open (nothing is sent but a fold, and the player is told) and the clock acting first (`apps/web/src/chain/source.test.ts`, `packages/protocol/test/protocol.test.ts`).
- Hosting (local): `services/relayer/test/host.test.ts` (each process gets only its own keys, private files, old locks cleared, the proxy's routes and `X-Forwarded-For`, restarts) and `apps/web/src/chain/hosting.test.ts` (a hosted build refuses missing, local or plain-http addresses and test hooks).
- `tests/web/mobile.ts` (devnet, the house table): a live hand at 360×640 by touch with the 48 px and overlap check at every turn of the player; a live hand at desktop size; a live hand by keyboard only (C, R, F) with reduced motion, turn and result announced; a spectator at 360×640 with no dock or action buttons.
- `tests/devnet/expiry.ts` (devnet): the app's expired-session rule (doc 03, F1), with `evidence/devnet/session-expiry.json`.

Spectator (Phase 9): `tests/web/spectate.ts` follows showdown, fold-win and void hands from a spectator opened from the lobby and from a link, and checks every face-up card on screen against cards revealed on the chain. Unit tests in `apps/web/src/chain/spectator.test.ts` use public snapshots recorded in that run.

## Evidence

- `evidence/devnet/manifest.json`: program ID, test mint, validator `getVersion` output, SDK and toolchain versions, transaction signatures for each test above, soak numbers, known issues.
- `evidence/local/`: test logs.
- Placeholders for anything not deployed or not verified. Never label replay or local results as devnet.
- Do not write calendar dates or timestamps into evidence files or their names (AGENTS.md hard rule).
