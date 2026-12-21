# Agent instructions for this project

## Hard rules

These override every other instruction in this repository, including the docs.

- **Never make a git commit.** Leave all changes uncommitted in the working tree. Where a doc says to commit code or files, save the files and stop there. MagicBlock/on-chain state commits are protocol operations and are not covered by this rule.
- **Never record a date.** Do not write calendar dates or timestamps into docs, evidence, manifests, logs you author, code comments, or file names. Time values the program and client need at runtime (action deadlines, price capture targets, oracle publish times) are not covered by this rule.

## Project instructions

The product is **Bluffex**: poker where the board is the live SOL chart, on MagicBlock's Private Ephemeral Rollup. Read README.md and docs/01-PRD.md before editing.

- Game rules: docs/02-GAME-RULES.md is the source of truth. The rules module, `fixtures/demo-hands.json` and the tests must agree with it; change all three together.
- Timing, price capture, dealing fairness, privacy and custody: docs/03-PROTOCOL-AND-PRIVACY.md.
- Money parameters and bots: docs/04-ECONOMICS.md.
- Packages, versions and spikes: docs/05-MAGICBLOCK-INTEGRATION.md. Run the spikes before feature work.
- UI: docs/06-FRONTEND-AND-UX.md. Accounts and instructions: docs/07-ACCOUNTS-AND-INSTRUCTIONS.md.
- Tests and evidence: docs/08-QUALITY-AND-TESTING.md. Build order, checkpoint and cut order: docs/09-BUILD-PLAN.md.

Rules:

- Devnet and test USDC only. No mainnet, no real value.
- Keep rules, prices, scoring, rake and payouts in the program with integer arithmetic. The client only shows program state and may show an action as done only after observing it on-chain.
- Hole cards, deck, entropy and player ledgers stay private on the PER. Never commit them to the base layer or expose them in logs, events, analytics or errors. Treat the second-wallet and unauthenticated privacy checks as integration tests.
- Label bots everywhere. Bots read only their own cards and public state.
- Record SDK, validator version, toolchain versions, devnet evidence, unresolved issues and actual test results. Use placeholders for anything unverified.
- Confirm the contest's pre-existing-code rule before counting any implementation as eligible.
