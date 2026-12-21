# 11 · Agent brief

Use this to start the build agent.

> Build Bluffex as specified in docs 01–10. Read AGENTS.md first; its hard rules override everything. Start with the Day 1 spikes in doc 05 and record results before feature work. Implement the pure Rust `rules` module first and make `fixtures/demo-hands.json` pass. Reach the Day 2 checkpoint (two wallets play one full hand on devnet) before any frontend polish. Keep hole cards, deck, entropy and ledgers private; never commit them. Use test USDC on devnet only. Do not deploy, spend devnet SOL or create keys without the owner's approval. Finish with test results, the evidence manifest, the README and a list of unverified assumptions. Do not make git commits.

## Order of work

1. Read AGENTS.md, then docs 01, 02, 03, 05, 07.
2. Spikes S0–S5; write results to `evidence/`.
3. `rules` module + fixture test.
4. Program instructions in the order of doc 07; MagicSVM tests from doc 08.
5. Relayer (crank backup, faucet, bots).
6. Frontend (doc 06).
7. Privacy tests and soak on devnet.
8. Submission package (doc 10).

## Stop and ask the owner when

- A spike fails and the fallback changes the game.
- A rule in doc 02 turns out to be ambiguous or unworkable.
- Anything would require mainnet, real value, or publishing private data.
