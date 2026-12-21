# 09 · Build plan

## Before kickoff

- The owner has cleared the pre-existing-code rule: writing application code now is allowed. Confirm the judging criteria on the [event page](https://luma.com/9psgd8hp) or [MagicBlock Build](https://build.magicblock.app/?stage=blitz).
- Prep: UI design and mockups, demo script, README outline, toolchain install and version check, bot strategy written as pseudocode.
- Register; join MagicBlock's Discord and ask about anything uncertain (VRF on the TEE, permissions, price feed).
- Decide who holds the deployer, faucet and bot keys, and how much devnet SOL they may spend.

## Build week

| Day | Work | Exit check |
|---|---|---|
| 1 | Spikes S0–S5 (doc 05). Program skeleton: `Config`, custody, `PlayerLedger`, `Table`, session keys. `rules` module with deck, hands, scoring | Spikes recorded; rules tests for deck, hands, scoring pass |
| 2 | Betting state machine in `rules`; `Hand` account; VRF deal with entropy; `act`, `timeout`; captures; `settle`; void | **Checkpoint: two wallets play one full hand on devnet and balances reconcile** |
| 3 | Relayer (crank backup, faucet, bots); continuous hands; withdrawals; fixture replay test | 50 consecutive bot hands without a stuck hand |
| 4 | Frontend: landing, table, cards, chart on felt, action bar, timers, showdown, void, wallet page | Judge flow in a clean browser |
| 5 | Privacy tests on devnet; spectator mode; table links; house page. **Feature freeze at end of day** | All privacy tests pass |
| 6 | Soak (500 hands), fixes, polish, mobile, reduced motion | Soak clean; p50/p95 recorded |
| 7 | Deploy, rehearse, record demo, README, evidence manifest | Submission ready (doc 10) |

## Day 2 checkpoint and fallback

If two wallets cannot play a full hand on devnet by the end of Day 2, switch to the fallback game: **continuous 10-second UP/DOWN pool rounds** with private picks, a 10% fee on the losing side, and a vault seeding both sides. Day 1 work (custody, ledgers, session keys, price capture, permissions) carries over. Fallback rules in brief: a round every 10 s (about 5 s to pick, 5 s price window); sealed UP/DOWN picks with stakes of 1–100 test USDC; winners split the losing side minus a 10% fee in proportion to stake; a vault stakes 1,000 on each side of every round (capped at 1% of its assets), keeps the fee, and issues shares; the live estimated payout is shown only after you pick and freezes 2 s before entry closes; ties, missed captures and one-sided rounds refund. Write it up as a full doc only if the switch happens.

## Cut order if behind

1. House vault deposit flow (keep the rake and share display)
2. Spectator mode
3. 4-seat tables (keep 2–3)
4. Bot strategy (bots fall back to check/call)
5. Sounds and animations beyond deal, chips and showdown flip

**Never cut:** VRF deal with entropy, private hole cards, a full hand through showdown and fold win, void refunds, the privacy tests, the judge flow.

## Blockers and owner decisions

| Item | Needed by |
|---|---|
| Pre-existing-code rule | Cleared by the owner; no longer a blocker |
| Devnet key custody and SOL budget | Day 1 |
| Git: agents may not commit (AGENTS.md); the owner commits and pushes for the public repository | Before submission |
| Whether outside deposits into the house vault ship | Day 5 |

## Later, after the hackathon

No-limit with all-ins and side pots; tournaments; more assets; leaderboards and seasons; collusion detection; real-value review (doc 04).
