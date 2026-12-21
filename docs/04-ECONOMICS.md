# 04 · Economics

All values are for the devnet build with the project's own test USDC mint. No value has cash value.

## Units

| Item | Value |
|---|---|
| Token | Test USDC, project mint on devnet, 6 decimals |
| Base unit | 1 USDC = 1,000,000 |
| Prices | SOL/USD as integer with exponent −8 |

## Table money

| Parameter | Value |
|---|---|
| Sit-down stack | 30 USDC |
| Minimum to be dealt in | 24 USDC |
| Small / big blind | 0.5 / 1 |
| Small bet (pre-flop, flop) | 1 |
| Big bet (turn, river) | 2 |
| Max bets per round | 4 |
| Max one player can put into one hand | 24 |
| Max pot (4 players) | 96 |

## Rake and the house vault

- Rake: 5% of the pot, rounded down, capped at 1 USDC, only if the hand reaches the flop.
- Rake goes to the **house vault**, a plain test USDC token account. It reaches the vault in batches (`sweep_rake`, then `pay_sweep`, doc 07).
- Vault shares ("own the house") and outside deposits are not built (G17). The UI may show the vault's balance and the rake earned.
- The house never plays hands; it only collects rake. It cannot lose money in a hand.

## Bots

- Run by the operator with their own wallets, funded from a **bot bankroll** of test USDC.
- Labeled in every view, excluded from leaderboards, and never given any information a human seat would not have (they read only their own `HoleCards` and public state).
- Bots win and lose like players; their results are tracked and shown on an operator page.
- Strategy (rule-based):
  - Hand strength = |net position| adjusted by the live meter (`net × (current price − P0)`).
  - Strong (|net| ≥ 6 or meter clearly positive): bet or raise.
  - Medium: call.
  - Weak: check, fold to a bet.
  - Bluff: with probability 10%, bet or raise a weak hand once per hand.
  - Decision delay 1–3 s, so bots feel human and never act at the timer edge.

## Faucet

- **Play now** creates a burner wallet in the browser and requests test USDC from the faucet service: 100 USDC per wallet, at most once per hour per wallet and five times per hour per IP, so players sharing one network can all join.
- Faucet signer holds mint authority for the test mint only. Its key lives outside the repository and browser builds.
- A separate key pays the rent of new token accounts. The faucet also stops at 60 requests an hour in total, and when its payer falls below 0.01 SOL.
- Addresses of requesters are stored only as keyed hashes and deleted after the hour.

## Expected flows

- Players as a group lose the rake: about 5% of each pot that reaches the flop, up to 1 USDC.
- A pot of 15 pays 0.75 rake; a pot of 40 pays 1.

## Season

People are ranked by net test USDC per hand, from 5 hands on (doc 07, "Season"). There are no prizes, bots are never in it, and playing more does not help by itself.

## Real value

Out of scope for the hackathon. Any real-value release needs its own review of legal status per market, custody, PER state-loss recovery, oracle rights, collusion detection (multiple wallets at one table) and security audits before it is considered.
