# 05 · MagicBlock integration

## What each part of the stack does

| MagicBlock feature | Job in Bluffex |
|---|---|
| Private Ephemeral Rollup (PER, Intel TDX TEE) | Hides VRF output, entropy and balances from ordinary reads; runs every hand. Cards are also sealed to each player's key (doc 03) |
| Ephemeral Rollup speed (about 10 ms slots, no fees) | Betting actions land instantly and cost nothing |
| VRF | Randomness for each shuffle (mixed with player entropy, doc 03) |
| Price feed on the PER | Opening, reveal and closing prices |
| Session keys | One wallet approval, then popup-free actions |
| Cranks (`ScheduleTask`) | Timeouts, captures, advancing streets, settlement, next deal |
| Delegation, commit, undelegate | Deposit tickets in, withdrawal requests out |
| Permissions (`EphemeralPermission`) | Owner-only reads on private accounts (not a full barrier; see "Known leak") |

## Known leak: scheduled instructions

Measured on devnet-tee, core 2.1.2 (`runs.execution_rule_other_paths` in `evidence/devnet/spikes-s6-s7.json`):

| Path given to a non-member | Private account, right guess | Private account, wrong guess |
|---|---|---|
| Foreign program called directly, in a transaction or a simulation | Refused | Refused |
| Foreign program in a Hydra crank, followed by a public counter tick | 20/20 runs | 0 runs |
| The same through the Magic program's task scheduler | 10/10 runs | 0 runs |
| Foreign program, account loaded from a lookup table | Not proven: the path failed for public accounts too | Not proven |

The assertion decides whether the rest of the scheduled transaction runs, and the counter is public. So any stranger can test a guess about any byte of any PER account. Cards therefore are never stored in plaintext (G9, doc 03). Ledger balances and entropy stay guessable until MagicBlock fixes this.

## Two more problems found on devnet (Phase 6)

Neither needs a program change. The client rules that answer them are G25 and G26 in doc 03.

- **Balances can be searched by simulation.** `simulateTransaction` with `sigVerify: false` treats the wallet as a signer. The logs are hidden, but success or failure is not, so a caller with no login can simulate `request_withdrawal` for someone else and learn whether their balance is at least any amount. It needs a withdrawal request of that wallet that is still empty on the PER; `sit` and `top_up` probably answer the same question for their fixed amounts, but those two were not tested. Returning `Ok` on a short balance would probably not be enough, because compute use and returned accounts could still differ. No chips can move: a real transaction needs the signature.
- **Anyone can block a new private account.** Lamports sent on base to a permission address before the permission exists make its creation fail with `InvalidAccountData` (2 of 2 tries). We know no way to undo it. It costs a stranger a fraction of a cent. The target is a wallet with no ledger yet, or a table between creation and `init_table_permissions`. No funds are at risk, because deposits are credited only to a private ledger, but a deposit made to a blocked wallet would stay stuck in its ticket. So the client must create the ledger and its permission **before** it offers a deposit. A blocked wallet can use another wallet; a blocked table another id. A lasting fix needs a program change or one from MagicBlock.

## Verified facts (live reads and source)

| Fact | Consequence |
|---|---|
| Phase 9, devnet-tee core 2.1.2: no new leak beyond the scheduled-instruction leak and the two Phase 6 problems. `logsSubscribe` with `all` is refused; `getBlock` errors; `getSignaturesForAddress` lists only the caller's own transactions; `getTransaction` serves an executed transaction only, redacted for non-members; the VRF callback's signature reaches no observer | The privacy suite treats the refused paths as "not tested", never as private (`evidence/devnet/privacy.json`) |
| Removing a session token on base does not remove the key from a permission list | Clients must clear it with `set_session_viewer` (F1, doc 03) |
| `devnet-tee`, `devnet-as`, `devnet-us` and `mainnet-tee` all report core **2.1.2** (solana-core 4.2.2, git a568b50); TEE identity `MTEWGuqxUpYZGFJQcp8tLN7x5v9BSeoFHYWQQ3n3xzo`. MagicBlock's docs and PnL Royale's evidence are for 1.1.1 | Check `getVersion` at the start of every live run and record it; re-prove every PnL Royale pattern in the spikes |
| From PtM A on, `devnet-tee` reports core **2.1.3**. The pin `PER_CORE_VERSION` (`packages/protocol/src/auth.ts`, used only by the devnet test guards and `/health`) moved to 2.1.3 in Phase D; the Phase D privacy suite, two-browser Cash Out hand and soak ran on 2.1.3 | A new core version still stops `soak.ts`, `setup.ts` and `two-wallet-hand.ts` until it is checked and the pin is moved |
| PER slots take about 10 ms; the 2.x pacemaker skips missed ticks after a stall instead of bursting | Slots are fine as evidence; enforce windows in seconds |
| `Clock.unix_timestamp` is whole seconds | All timing rules in doc 03 use whole seconds |
| SOL/USD feed `ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu`, owner `PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd`, about 20 updates per second on devnet-tee and devnet-as | Pin address and owner in the program |
| The oracle checks the pusher's identity, not Pyth's signature. `publish_time` is truncated to seconds, confidence is 0, the stored exponent is +8 where −8 is correct | Hard-code exponent −8; disclose trust in the pusher |
| On the PER, an account without a permission is public, except SPL token accounts | Create a permission before writing private data |
| Committing an account publishes its contents to Solana | Never commit private accounts |
| Accounts over 10,240 bytes cannot be committed; commits without a fee vault stop at 10 | Keep committed accounts tiny (tickets, withdrawal requests) |
| Devnet (solana-core 4.5.0) rejects new deploys of sBPF v0, v1 and v2; v3 is enabled. Solana CLI before 4.4 cannot parse v3 ELFs. Anchor 1.0.2 switches the active Solana CLI to 3.0.0 | Build with `cargo build-sbf --tools-version v1.58 --arch v3`, deploy with CLI ≥ 4.4.2 (the PER runs v3 programs; spike evidence) |
| One confirmed `capture_price` per street missed `[target, target+1]` 2/100 times from a client; up to 8 distinct capture transactions 150 ms apart landed 100/100 (`evidence/devnet/spikes-s0-s3.json`) | Crank and relayer send capture bursts; write-once makes extras no-ops |
| A Hydra crank on devnet-tee ran 64/64 scheduled `advance` calls with no relayer; each live crank holds ephemeral rent from its sponsor (S5) | Give the table PDA enough lamports for its crank; cancel cranks when a table closes |
| Custody round trip passed (S4): base escrow, deposit ticket credited once on the PER, withdrawal request committed back in about 1.6 s and paid once | Keep doc 07's base-escrow model; create withdrawal requests on base and delegate them before use |
| A PER login token (`/auth/login`) lasted 720 hours | Clients log in again between hands long before that |
| The PER shows a permission account to its members only (Phase 7) | A service without a login tells a private ledger by not seeing it: delegated on base, "nothing" on the PER |
| An account update over WebSocket carries the slot **before** the one its transaction reports (6 of 6) | To match an update with a transaction, add one slot |
| A browser can do everything a client needs: login, attestation and WebSocket work across origins (Chromium) | No proxy needed. Anchor's Borsh library expects a global `Buffer`; `packages/protocol` provides it on first use |
| PnL Royale ran cranks, VRF callbacks, permissions, session keys and the price oracle inside the devnet TEE ([README](https://github.com/ArgyPorgy/pnl-royale)) | The same features are known to work together; reuse their patterns, not their code |

## Candidate versions

| Package | First try | Fallback |
|---|---|---|
| `ephemeral-rollups-sdk` (features `anchor`, `access-control`, `vrf`, `crank`) | 0.18.2 with Anchor 1.0.2 (docs' pinned line; PnL Royale used 0.18.0 + Anchor 1.0.2; magicsvm 0.3.1 depends on `^0.18`) | 0.20.1 with Anchor ≥ 1.2.2 (avoid 0.20.0: `#[vrf]` does not compile) |
| `solana-curve25519` (sealed cards) | 3.1.14; uses the `sol_curve_*` syscalls on chain. The feature is active on devnet-tee, and this use works in a live callback (Phase 6) | — |
| `hydra-api` (cranks) | 0.2.2 | Legacy `ScheduleTask` (deprecated; replayed through Hydra on 2.x) |
| Session keys | 3.1.1, SessionTokenV2 only (V1 can be revoked by anyone) | — |
| MagicSVM (in-process tests) | 0.3.1 (no Hydra, no TEE log filtering) | — |
| Local stack | npm `@magicblock-labs/ephemeral-validator` 2.1.2 (`mb-stack`, `mb-test-validator`, `ephemeral-validator`, `query-filtering-service`, `vrf-oracle`) | — |
| Client | npm `@magicblock-labs/ephemeral-rollups-sdk` 0.18.2 (`legacy` tag) | 0.20.1 |

Installed locally: Node 24.21, pnpm 10.18.3, Rust 1.96.1, Solana CLI 4.1.2 (avm switched it from 3.1.10), platform-tools v1.52/v1.57/v1.58, Anchor CLI 1.0.2 / 1.2.1 / 1.2.2 via avm, ephemeral-validator 2.1.2. Pin the program's toolchain in `Anchor.toml` (`[toolchain]`). Absent: Docker, Playwright CLI, Vercel CLI. Record actual versions in the evidence manifest.

## Integration notes (from source and docs; unverified on 2.1.2 until the spikes pass)

| Topic | What to use | Consequence for Bluffex |
|---|---|---|
| Program IDs | VRF `Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz`; ephemeral VRF queue `5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc` (local `Sc9MJUngNbQXSXGP3F67KvKwVnhaYn6kcioxXNVowYT`); permission `ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1`; delegation `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh`; Hydra ephemeral `eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf`; session keys `KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5`; ephemeral SPL `SPLxh1LVZzEkX99H6rqYizhytLWPZVV296zyYDPagv2`; local validator identity `mAGicPQYBMvcYveUZA5F5UNNwyHvfYh5xkLS2Fr1mev` | Pin in `constants.rs` |
| VRF request | `#[vrf]` accounts struct + `create_request_randomness_ix_const` signed by the program identity PDA `["identity"]`; the table PDA can be payer (ER queue is fee-exempt) | `request_deal` runs from the crank or anyone |
| VRF callback | `#[vrf_callback]`; check the scoped identity (`scoped_vrf_identity_const`), not the deprecated `VRF_PROGRAM_IDENTITY`; about 300k CU including proof checks; callback accounts cannot include the permission program; requests may be purged after about 2 min | Create every permission during table creation (`init_table_permissions`), never in `deal_callback`; keep the shuffle cheap. Never store the output: an account that held it would be guessable (doc 03), so the old fallback of a program-only seed account is no longer allowed. Use one queue, stored in `Config` (G12); accepting the SDK test queue as well would let any caller of `advance` stall deals |
| Permissions | ER-only `EphemeralPermission`: pre-fund `size_of(n)` rent, delegate the PDA to the TEE, then `CreateEphemeralPermissionCpi` (PDA-signed). `UpdateEphemeralPermissionCpi` replaces the whole member list. `is_private: true, members: []` = program only | Session renewal and revocation = update the member list; flags `TX_LOGS | TX_MESSAGE | TX_BALANCES` for owner and session key. The program that owns a private account may be given it by any sender. A foreign program is refused when it is called directly, but **not when the instruction is scheduled** (Hydra or the Magic task scheduler), so a permission hides nothing from a patient guesser; see "Known leak" below (S6, measured) |
| Client reads | `verifyTeeRpcIntegrity(url)`, then `getAuthToken(url, pubkey, signMessage)`; connect with `?token=<token.token>` on HTTP and WS; sign with the session key to avoid popups | `packages/protocol` handles auth; a transaction touching several private accounts may show logs to members of any of them, so never log private data |
| Price feed | `PriceUpdateV3`-style Anchor account: skip 8-byte discriminator, borsh-decode; price i64 at offset 73; check key, owner, `feed_id == address`, `posted_slot > 0`, verification `Full`, `price > 0`; `publish_time` whole seconds; updates every 50–200 ms | Matches doc 03; decode without a Pyth dependency |
| Cranks | Hydra: `crank::hydra::ephemeral::create` with `CreateArgs` (absolute `start_slot`, `interval_slots`, no signer metas); handler calls `require_hydra_crank`. In hydra-api 0.2.2, `remaining: 0` means the crank runs until cancelled (S7). Use about 250 ms (26 slots) and a 250,000 CU limit, as S7 did | Every crank target stays permissionless and time-gated so the relayer can back it up |
| Session keys | `#[derive(Session)]` + `#[session_auth_or]` with `SessionTokenV2`; created on base with `top_up` 0; ER fees are zero | S0 proves a zero-SOL session key pays on 2.1.2 |
| Custody | Base-layer escrow owned by a never-delegated PDA (doc 07 model); ephemeral SPL token is the alternative | Keep doc 07's tickets and withdrawal requests |
| Delegation | `DelegateConfig.validator` decides who may commit the account. The spike took it from the caller | Use only `Config.validator` (G11). Reject any extra account passed to a delegate instruction |
| Network | TEE ingress applies IP geofencing and sanctions screening | Test `getAuthToken` from the build machine and the relayer's host |

## Moment cards (Play the Market, Phase C)

Not MagicBlock: plain base-layer devnet. Versions checked on npm and in the Metaplex Core docs: `@metaplex-foundation/mpl-core` 1.10.0, `@metaplex-foundation/umi` 1.6.0, `@metaplex-foundation/umi-bundle-defaults` 1.6.0. Used by `services/moments` (mint) and `apps/web` (read the Collection). Details, the claim and the key handling: `services/moments/README.md`. Nothing about cards touches the PER or the program.

## Upstream references

- [MagicBlock docs index](https://docs.magicblock.gg/llms.txt), [SDK](https://github.com/magicblock-labs/ephemeral-rollups-sdk), [validator](https://github.com/magicblock-labs/magicblock-validator), [engine examples](https://github.com/magicblock-labs/magicblock-engine-examples)
- [Sealed-Bid Auction template](https://docs.magicblock.gg/pages/templates/sealed-bid-auction) for the PER permission pattern
- [Price oracle](https://docs.magicblock.gg/pages/tools/oracle/introduction) and [source](https://github.com/magicblock-labs/real-time-pricing-oracle)
- [Session keys](https://github.com/magicblock-labs/session-keys), [Ephemeral SPL Token](https://github.com/magicblock-labs/ephemeral-spl-token)
- [System status](https://docs.magicblock.gg/pages/overview/additional-information/system-status)

## Agent skills

Install in the implementation repository and record source revisions:

```bash
npx skills add https://github.com/magicblock-labs/magicblock-dev-skill
npx skills add https://github.com/solana-foundation/solana-dev-skill --skill solana-dev
```

## Spikes (Day 1, before feature work)

| ID | Proves | Pass |
|---|---|---|
| S0 | Toolchain on core 2.1.2 | Build, delegate one account, write it, set a permission; a zero-balance session key pays for a PER transaction |
| S1 | VRF on the PER | Request from a crank; callback lands within 2 s; callback can write a permissioned account |
| S2 | Price capture | 100 consecutive `capture_price` calls each land within `[target, target+1]` |
| S3 | Privacy | A second wallet and an unauthenticated client cannot read `HoleCards` through account reads, subscriptions, simulation, or transaction logs; a removed session key loses access |
| S4 | Custody | Deposit ticket → credit → withdrawal request → commit → base payout, with balances reconciled |
| S5 | Crank | A scheduled task advances a hand through timeouts with no relayer running |
| S6 deal | The real deal: a crank-called VRF request with the table PDA as payer, and one callback that reads 4 `Entropy` accounts, shuffles 20 cards, and writes 4 private `HoleCards`, 1 private `Deck` and 1 public `Hand` | 50/50 deals land within 2 s of the request; compute units recorded with at least 25% to spare; transaction size fits |
| S6 privacy | A second player, a stranger and an unauthenticated client fetch the `submit_entropy` and callback transactions | Nobody but the sender sees the entropy bytes; nobody sees another seat's cards |
| S7 | Crank capture: a Hydra crank calls `advance` with the full fixed account list (G1) | 100 captures in `[target, target+1]` with no relayer; misses and the interval recorded |

If a spike fails, record it in the evidence manifest and apply the fallback in doc 09 before building on it.
