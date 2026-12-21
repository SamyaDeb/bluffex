# Bluffex

**Dealt a position, then trade it: cash out in secret, and bluff about whether you already banked.**

Bluffex is poker where the board is the live SOL chart. Each player gets two secret position cards, like `Long 3×` and `Short 1×`, which add up to one hidden position. The live SOL/USD price is the flop, turn and river. You check, bet, raise and fold as in fixed-limit poker, and at showdown the best position takes the pot.

On the flop and the turn you can also **cash out in secret**: lock your score at the price just captured and keep betting as if you had not. Nobody can tell until you show your hand, and if everyone folds they never find out.

The market never pays you. You win the other players' chips, and the chart decides who has the best hand.

Built for MagicBlock Solana Blitz v11, "Play the Market", on a Private Ephemeral Rollup. **Solana devnet and test USDC only. Nothing here has cash value.**

| | |
|---|---|
| Play | https://bluffex.vercel.app (devnet, test USDC only) |
| Video | `VIDEO_URL` (not recorded yet) |
| Program | [`EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT`](https://explorer.solana.com/address/EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT?cluster=devnet) on devnet |

## How to play

1. Press **Play now**. The browser makes a wallet, gets test USDC and sits you at a table. You need no wallet app and no SOL.
2. Look at your two cards. Long gains when SOL rises, Short gains when it falls. The two add up: `Long 3×` with `Short 1×` is `Long 2×`.
3. Bet in four rounds. A new SOL price arrives before the flop, turn and river rounds.
4. On the flop or turn, switch on **Cash out** with your action to lock your score there. The table sees only that you acted.
5. At showdown the highest `position × price move` wins. If everybody else folds, you win without showing.

House tables seat two bots, labelled **BOT** everywhere. [Full rules](docs/02-GAME-RULES.md).

## How it works

```mermaid
flowchart LR
  subgraph You
    W[Browser<br/>wallet, session key, sealing key]
  end
  subgraph PER["MagicBlock Private Ephemeral Rollup (TEE)"]
    T[Table and Hand<br/>public]
    H[Sealed cards and balances<br/>private]
    S[Season<br/>public ranking of people]
    F[SOL/USD price feed]
    V[VRF]
    C[Hydra crank]
  end
  subgraph Base[Solana devnet]
    E[Escrow of test USDC]
    M[Moment cards<br/>Metaplex Core]
  end
  W -- "act, reveal (session key, no fee)" --> T
  W -- "reads only its own cards" --> H
  V --> H
  F --> T
  C -- "advance: deal, price, settle" --> T
  T --> S
  E -- "deposit ticket" --> H
  H -- "withdrawal request" --> E
  W -- "deposit, withdraw" --> E
  W -- "claim a moment" --> M
```

The program does all of the rules, prices, scoring, rake and payouts in integer arithmetic. The website shows an action as done only after it sees it on the chain. A small relayer pays for new accounts, hands out test USDC, runs the bots and backs up the crank. It cannot move a player's tokens or read their cards.

## Why MagicBlock

| The game needs | MagicBlock gives it |
|---|---|
| Cards that nobody else can read | Private Ephemeral Rollup |
| A deal that nobody can predict | VRF, mixed with entropy from every player |
| A board that is the market | The SOL/USD price feed on the rollup |
| Bets in a fraction of a second, with no fee | Ephemeral Rollup |
| No wallet popup for each bet | Session keys |
| A game that runs itself | Hydra cranks |

## See it on the chain

- [A deposit](https://explorer.solana.com/tx/58VttN9wmqa4Q2Z2e7FWKYUwTw3knpU6s39AnKuSF9cZdKw8JesKGSiWccJpormmacpoKRYCC7eP8i8JMbpXtyGC?cluster=devnet) into the program's escrow
- [A withdrawal](https://explorer.solana.com/tx/3PhWSDXNmAbH4jaB4dvBump1CLxdUc79wHFTs1ZzKZn2bHTpQnwow38ZL2c6cSzNT7BLnkjR24xoZmA9FzvM3bnW?cluster=devnet) paid to a player's own wallet
- [A moment card being minted](https://explorer.solana.com/tx/3SkkNpe8yLrTg8n3vszFiQtLDVsNBj8KS9fnpGwQuEk2ztVW1BXZHJFrRzKZtXtE5XYx1MXp72Hqkg8nLaLes6M6?cluster=devnet)
- [The public `Hand` account of house table 30](https://explorer.solana.com/address/C3rYNUzauMwZHG1VBUH2Q2M7BMLv6AgGysXwqPzCaKWt?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app), with the last pot, prices and payouts
- [The season](https://explorer.solana.com/address/4kVAT5hNWaQU6ZjLneapCTvTnyCfiSDYtEEj71Q3aLJ4?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app), the ranking of people that the program keeps; bots are never in it

Deals and settlements have no public transaction link. The rollup shows signatures only to the wallets involved, so the public `Hand` account is the proof of a result.

## What was tested

| Check | Result |
|---|---|
| Rules, seal and season tests (`cargo test`) | 63 of 63 |
| Whole hands against the built program (MagicSVM). Every chip is accounted for after every transaction | 68 of 68 |
| Client, services and web unit tests | 236 of 236 |
| Privacy suite on devnet: every private account, every read path, as 19 different observers | 18,598 checks, 0 private reads by anyone else |
| Bots on devnet, three tables at once | 500 hands completed, none stuck; every chip accounted for at all 502 checks. One more deal was cancelled before any bet, because the bots answered too late. Median hand 28 s, 95% under 68 s |
| A bot's action, sent to confirmed | median 0.21 s, 95% under 0.50 s; 5.5 s at worst, in a slow moment |

Both devnet runs used the program that is live now. Every run is kept, failed ones too: [evidence](evidence/devnet), [how it is tested](docs/08-QUALITY-AND-TESTING.md), [status by phase](docs/14-IMPLEMENTATION-PLAN.md#status).

## Known limits

- **You trust MagicBlock's hardware enclave** to keep private accounts private, and its price feed for the prices.
- **The VRF provider could work out a deck.** A known leak lets an outsider test guesses about private accounts. It reveals no cards, because they are also encrypted to each player, but the same leak can reveal a balance ([details](docs/03-PROTOCOL-AND-PRIVACY.md#what-this-does-and-does-not-protect)).
- **Acting later is worth something.** Someone who acts later has seen more of the chart before deciding to cash out, as with position in poker.
- **Prices are to the second.** Whoever triggers the capture can choose within one second of the target.
- **The season is a scoreboard, not proof of skill.** Two people can pass chips to each other. There are no prizes.
- **If the rollup lost its state,** balances since the last deposit would have to be refunded by hand. That alone rules out real money.
- **Bots** are run by us, on one machine. That they do not cooperate is a promise, not a proof.
- The wallet lives in one browser. Clearing its data loses the test USDC.

## Run it

You need Node 24, pnpm 10 and, for the program, Rust and the Solana tools ([versions](docs/05-MAGICBLOCK-INTEGRATION.md)).

```bash
pnpm install
pnpm -r typecheck && pnpm -r test                    # client, services, web
cargo test                                           # rules
cargo build-sbf --tools-version v1.58 --arch v3 --manifest-path programs/market_holdem/Cargo.toml
(cd tests/magicsvm && cargo test --release)          # whole hands, against the built program
pnpm --filter web dev                                # http://localhost:3000, practice table included
```

The practice table and tutorial need nothing else. The live table also needs the faucet, sponsor and crank services with keys of your own: [relayer](services/relayer/README.md).

## Contents

| Doc | What it covers |
|---|---|
| [01 PRD](docs/01-PRD.md) | Product, audience, goals, scope, risks, competitors |
| [02 Game rules](docs/02-GAME-RULES.md) | Deck, hands, betting, board, scoring, rake, worked example |
| [03 Protocol and privacy](docs/03-PROTOCOL-AND-PRIVACY.md) | Hand state machine, timing, price capture, fair dealing, privacy, custody |
| [04 Economics](docs/04-ECONOMICS.md) | Units, stacks, blinds, rake, house vault, bots, faucet |
| [05 MagicBlock integration](docs/05-MAGICBLOCK-INTEGRATION.md) | Stack mapping, verified facts, versions, spikes |
| [06 Frontend and UX](docs/06-FRONTEND-AND-UX.md) | Screens, table layout, hand moments, accessibility |
| [07 Accounts and instructions](docs/07-ACCOUNTS-AND-INSTRUCTIONS.md) | Repository layout, accounts, instructions, integer rules |
| [08 Quality and testing](docs/08-QUALITY-AND-TESTING.md) | Unit, integration, privacy, devnet, soak, evidence |
| [09 Build plan](docs/09-BUILD-PLAN.md) | Pre-kickoff, build week, Day 2 checkpoint and fallback, cut order |
| [10 Demo and submission](docs/10-DEMO-AND-SUBMISSION.md) | Pitch, video script, submission text, links, publishing and judging notes |
| [11 Agent brief](docs/11-AGENT-BRIEF.md) | Kickoff prompt for the build agent |
| [12 Design plan](docs/12-DESIGN-PLAN.md) | Visual direction, poker wording, tutorial hand, design phases |
| [13 Game redesign plan](docs/13-GAME-REDESIGN-PLAN.md) | "Neon Pit" art bible, table and hand-moment redesign, XP/missions/achievements, build phases R1–R14 |
| [14 Implementation plan](docs/14-IMPLEMENTATION-PLAN.md) | Phase-by-phase plan for coding agents: fixes, spec gaps, gates, kickoff prompt, status |
| [fixtures/demo-hands.json](fixtures/demo-hands.json) | Twelve deterministic hands with exact expected payouts |

## Rules for agents

See [AGENTS.md](AGENTS.md). Its hard rules (no git commits, no dates written into files) override everything else.

## Licence

MIT, see [LICENSE](LICENSE).
