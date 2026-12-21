# Spike results (local)

Local runs. Devnet results are in `../devnet/manifest.json` and `../devnet/spikes-s0-s3.json`, and summarized in the last column.

Spike program: `spikes/per-spike` (throwaway; not the game program). Tests: `spikes/per-spike/tests-magicsvm/tests/spikes.rs`. Log: `spikes-magicsvm.log`.

## Toolchain used

| Item | Version |
|---|---|
| Anchor CLI (via `Anchor.toml` toolchain) | 1.0.2 |
| anchor-lang and all anchor macro crates | 1.0.2 (pinned in `Cargo.lock`; they float to 1.2.2 otherwise and session-keys 3.1.1 fails to compile) |
| ephemeral-rollups-sdk | 0.18.2 (`anchor`, `access-control`, `vrf`) |
| session-keys | 3.1.1 (program binary dumped from devnet into `fixtures/session_keys.so`) |
| magicsvm | 0.3.1 |
| Rust / Solana CLI | 1.96.1 / 4.1.2 |
| Program size, S6/S7 build | 811,344 bytes (sBPF v3), dumped from devnet and byte-identical to the local build |
| Program size, S0–S5 build | 562,464 bytes when it was deployed (sBPF v3), confirmed with `solana program show` and byte-identical to the local build. The 422 KB (v0) and 369 KB (v3) figures recorded here before do not match the deployed program |

## Results

| Spike | Local (MagicSVM) | Devnet-tee |
|---|---|---|
| S0 toolchain: build, delegate, write, ER-only private permission, zero-SOL session key pays | **Pass.** Caveat: MagicSVM's ephemeral side is fee-free by construction, so the fee-payer part proves nothing until devnet | **Pass**: zero-SOL session key paid a PER tx; stranger rejected |
| S1 VRF: callback writes an already-permissioned account | **Pass** (callback writes the private seat after one slot). Latency not measurable locally | **Pass**: callback wrote the private seat about 100 ms after the request confirmed |
| S2 price capture: window `[target, target+1]`, write-once, wrong feed rejected, early and stale rejected | **Pass** (feed bytes from a live devnet-tee read, fields overwritten per case). The 100-capture timing run needs devnet | **Pass** with burst capture: 100/100 in window (77 at target, 23 at target+1), p50 627 ms, p95 1034 ms. A single confirmed tx landed 98/100 (2 Stale) |
| S3 privacy: owner and session key read; second wallet and unauthenticated cannot; session key cannot edit members; revoked session key loses access; seat never reaches base | **Pass** in MagicSVM's read-filter emulation only. Subscriptions, simulation and logs are not emulated | **Pass**: second wallet and unauthenticated read nothing (account, program-account scan, simulation, subscription); a fetched tx is redacted (0 logs, 0 keys); session key cannot edit members; revoked session key reads nothing with old or new token; base seat stays undealt; TEE attestation verified |
| S4 custody | Not run | **Pass**: deposit 30 credited once (second credit a no-op); session key cannot withdraw; withdrawal 12 committed to base about 1.6 s after the PER tx; paid once, second pay rejected; wallet −18, escrow +18, ledger +18 |
| S5 Hydra crank | Not run (MagicSVM has no Hydra) | **Pass**: 64/64 scheduled calls with no relayer; 17 time-gated steps, all by our own crank (`hydra_crank_caller`), 0 s past a deadline; PER slot about 9.6 ms |
| S6 real deal | **Pass**: 12 tests, 2 to 4 seats, against the real rules crate and the real ephemeral Hydra program (log: `spikes-s6-s7-magicsvm.log`). No cranker, VRF proof or TEE filtering | **Pass on landing:** 50/50 four-seat deals, all requested by the crank, 2 slots each, at most 35 ms seen by the client. **Privacy pass** over the read paths tested (not over scheduled instructions; see Findings): 60 secrets searched for in 24,604 raw responses from five observers, 0 found, positive control found by all. **Not measured:** callback compute and deck recomputation, because callback transactions are redacted for everyone |
| S7 crank capture | Window, missed-price and crank schedule/cancel logic **pass** | **Pass**: 100/100 in a row at about 250 ms, all at `publish_time = target`, no relayer. Trials at about 500, 250 and 100 ms: 10/10 each |

## Findings

- **Private accounts leak to strangers through scheduled instructions.** The PER refuses a foreign program that is given a private account directly (`Access denied`, in transactions and in simulation). It does **not** refuse one when the instruction is scheduled. A non-member scheduled a Lighthouse assertion on a private account followed by a tick on a public counter. Through Hydra the crank ran 20/20 when the guessed byte was right and 0 times when it was wrong. The Magic program's task scheduler gave the same split, 10/10 and 0. So anyone can test a guess about any byte of any PER account, and 256 guesses find a byte. Only a non-secret byte (the seat number) was asserted. Raw results: `runs.execution_rule_other_paths` in `../devnet/spikes-s6-s7.json`. Report draft for MagicBlock: `magicblock-questions.md` (not sent).
- **Any sender may give a private account to the program that owns it** (`s6_read_probe`). A first reading called that a leak too; it is not one by itself, because the probe is part of the owning program.
- **Lookup tables are not proven either way.** The tested path failed for public accounts as well as private ones, so its refusals say nothing about privacy.
- A transaction that touches private accounts is blank even for its sender, so the PER gives no compute figures for it.
- The feed ran 0 to 1 s behind the program clock in 2,308 crank calls, never 2, so the `target + 2` void rule did not hit a good capture.
- `remaining: 0` runs until cancelled. Cancel stops calls at once and returns the rent. Two cranks can live at once if the table can pay both rents. A finite crank that has finished keeps its account, and its rent, until cancelled.
- `simulateTransaction` errors if it is asked for more accounts than the transaction has. A privacy test must check for that, or an error looks like privacy.
- A program cannot read its remaining compute on devnet or the PER: that syscall is not active.
- Idempotent permission creation must check the permission PDA's owner and data, not its lamports.
- Feed layout confirmed from a live read: Full verification tag at byte 40, feed id at 41, price i64 at 73, publish_time i64 at 93, posted_slot u64 at 125; 134 bytes; stored exponent +8.
- Devnet now rejects new deploys of sBPF v0, v1 and v2 (`disable_sbpf_v0_v1_v2_deployment` active; v3 enabled). Build with `cargo build-sbf --tools-version v1.58 --arch v3` and deploy with Solana CLI 4.4.2 or newer; CLI 3.x/4.1 cannot parse v3 ELFs. The PER (core 2.1.2) runs the v3 program.
- Price capture: one confirmed transaction per capture misses the window about 2% of the time from this machine. Sending several distinct capture transactions about 150 ms apart from the moment the feed reaches the target landed 100/100. The game's crank and relayer should do the same.
- A crank sponsor pays ephemeral rent per live crank. Scheduling a second crank from the same sponsor failed until the first is closed; size the sponsor's lamports for the cranks it runs and cancel finished ones.
- Custody pattern that worked: withdrawal requests are created and delegated on base (empty), filled on the PER, then committed and undelegated in the same instruction; `pay_withdrawal` on base pays once. Doc 07 described creating the request on the PER.
