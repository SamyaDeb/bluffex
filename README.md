<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-light.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-dark.png" />
    <img src="assets/logo-dark.png" alt="Bluffex" width="340" />
  </picture>
</h1>

**Poker where the board is the live SOL chart.**

Your cards are a hidden trading position. The SOL price is the flop, turn and river.<br/>
Cash out in secret, keep betting, and bluff about whether you already banked.

[**Play now**](https://bluffex.vercel.app) · [Practice table](https://bluffex.vercel.app/play) · [Tutorial](https://bluffex.vercel.app/tutorial) · [Rules](https://bluffex.vercel.app/rules) · [Program on Explorer](https://explorer.solana.com/address/EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT?cluster=devnet)

Built for **MagicBlock Solana Blitz v11, "Play the Market"**

<img src="assets/table.jpg" alt="The Bluffex table: the SOL chart above a poker table, holding Short 5x and Short 4x at the turn, with the Cash out switch" width="860" />

<sub>The practice table, on the turn. It uses a simulated price; the real tables use the live SOL/USD feed.</sub>

</div>

> **Solana devnet and test USDC only.** Nothing here has cash value. You need no wallet app and no SOL to play.

## What is Bluffex?

In poker, you bet on hidden cards while a shared board decides who is ahead. In Bluffex, the shared board is the market.

You are dealt two secret cards, such as `Long 3×` and `Short 1×`. Together they make one position: `Long 2×`. As the hand goes on, the live SOL price is captured for the flop, the turn and the river. If SOL moves your way, your hand gets stronger. You check, bet, raise and fold against the other players, and at showdown the best position takes the pot.

**The twist is the secret cash out.** On the flop or turn you can lock in your score at that price and carry on betting as if nothing happened. The others see only a normal check, call or bet. They have to guess whether you are still exposed to the chart or already safe.

**The market never pays you.** You win the other players' chips. The chart only decides who holds the best hand.

## How to play

1. **Press [Play now](https://bluffex.vercel.app).** The browser makes a wallet for you, gets 100 test USDC and sits you at a table with 30.
2. **Look at your two cards.** Long gains when SOL goes up. Short gains when SOL goes down. Add them together to get your position.
3. **Bet before the flop.** Then the opening price is captured and the chart starts to count.
4. **Bet on the flop, turn and river.** Each round starts with a new SOL price. You have 6 seconds to act.
5. **Cash out if you like your score.** On the flop or turn, switch on **Cash out** before you act. Nobody else can tell.
6. **Win the pot.** Have the best score at showdown, or make everyone else fold.

Tables seat 2 to 4. House tables have two bots, always labelled **BOT**, so there is someone to play against.

<div align="center"><img src="assets/phone.jpg" alt="Bluffex on a phone, holding Long 8x while SOL falls on the flop" width="280" /></div>

### Scoring

```text
score = your position × (final price − opening price)
```

The final price is the river price, or the price you cashed out at. The highest score wins.

![One hand: SOL opens at 150.00, rises to 150.40 on the flop, then falls to 149.70. A Long 3x player who cashed out on the flop beats a Short 2x player](assets/one-hand.png)

### Table rules

| Rule | Value |
|---|---|
| Deck | 20 cards: Long 1× to 5× and Short 1× to 5×, two of each |
| Blinds | 0.5 / 1 test USDC |
| Bet size | 1 before and on the flop, 2 on the turn and river |
| Bets per round | At most 4 |
| Most you can put into one hand | 24, so there are no all-ins or side pots |
| Rake | 5% of the pot, at most 1, and nothing if the hand ends before the flop |
| Tie | The pot is split |
| A price is missing | The hand is cancelled and everyone gets their chips back |

## Also in the game

- **Season leaderboard.** The program ranks people by what they win per hand, after at least 5 hands. Bots are never ranked and there are no prizes.
- **Moment cards.** Special hands, like a river comeback or beating a full table, can be claimed as a Metaplex Core card in your own wallet. They are cosmetic.
- **Your own table.** Create one and share the link with friends.
- **Withdrawals.** Move your winnings from the table to your own wallet and open the payment on Explorer. The program can pay a withdrawal only to the wallet that asked for it.
- **Practice and tutorial.** Learn against bots with nothing on-chain.

## How it works

![Architecture: the browser plays through the Bluffex program inside MagicBlock's Private Ephemeral Rollup, which uses VRF, the SOL/USD feed and the Hydra crank. Tokens stay in an escrow on Solana devnet](assets/architecture.png)

1. **Deposit.** Test USDC goes into the program's escrow on Solana devnet. Your balance then appears in a private account on the rollup.
2. **Deal.** Players send random bytes, which the program mixes with MagicBlock's VRF to shuffle. Each hand is encrypted to its own player inside the rollup.
3. **Play.** A session key signs your bets, so there are no popups and no fees. Each flop and turn action carries a sealed choice, lock or hold, and both look the same from outside.
4. **Prices.** The program reads the SOL/USD feed at set times. A Hydra crank moves the hand forward, so no server of ours has to be awake.
5. **Settle.** Players still in reveal their cards. The program checks them against the sealed deal, scores them and pays the pot.
6. **Withdraw.** The rollup sends a withdrawal request to Solana, and the escrow pays your wallet.

All rules, prices, scores, rake and payouts are computed by the program, in whole numbers. The website shows an action as done only after it sees it on-chain. A small relayer pays account rent, hands out test USDC, runs the bots and backs up the crank. It cannot move your tokens or read your cards.

The drawings are editable: open [`architecture.excalidraw`](assets/architecture.excalidraw) or [`one-hand.excalidraw`](assets/one-hand.excalidraw) at [excalidraw.com](https://excalidraw.com).

## Why it needs MagicBlock

| The game needs | MagicBlock gives it |
|---|---|
| Cards and cash outs nobody else can see | **Private Ephemeral Rollup**, running in an Intel TDX enclave |
| A shuffle nobody can predict | **VRF**, mixed with every player's own randomness |
| A board that is the real market | **SOL/USD price feed** on the rollup |
| Fast, free bets | **Ephemeral Rollup**: a bot's bet confirms in 0.21 s (median) |
| No popup for each bet | **Session keys** |
| Hands that run themselves | **Hydra cranks** |

Without private state, everyone could read your cards. Without fast, free transactions, nobody could bet against a moving price.

## Contract addresses

Everything is on **Solana devnet**. Rollup endpoint: `https://devnet-tee.magicblock.app`

### Bluffex

| What | Address |
|---|---|
| **Program** | [`EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT`](https://explorer.solana.com/address/EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT?cluster=devnet) |
| Test USDC mint | [`DdoX2X7ac964fkfGFvvRhmLTjXjzbeSfV3VTRkPK8s5e`](https://explorer.solana.com/address/DdoX2X7ac964fkfGFvvRhmLTjXjzbeSfV3VTRkPK8s5e?cluster=devnet) |
| Escrow (all players' test USDC) | [`E9wGcaVzTY91Xc8BUSZDoHchqb3ExzagHD6us4gKMzSM`](https://explorer.solana.com/address/E9wGcaVzTY91Xc8BUSZDoHchqb3ExzagHD6us4gKMzSM?cluster=devnet) |
| House vault (rake) | [`5tUGeRm2hprNZ6uMtibxLnFvXc9rqStez5BG5hhEFfcj`](https://explorer.solana.com/address/5tUGeRm2hprNZ6uMtibxLnFvXc9rqStez5BG5hhEFfcj?cluster=devnet) |
| Config | [`5TUHwQcw96b13QFFcc4j7GFUk4HXYJi3DsVGa9vMFqYN`](https://explorer.solana.com/address/5TUHwQcw96b13QFFcc4j7GFUk4HXYJi3DsVGa9vMFqYN?cluster=devnet) |
| Season leaderboard (rollup) | [`4kVAT5hNWaQU6ZjLneapCTvTnyCfiSDYtEEj71Q3aLJ4`](https://explorer.solana.com/address/4kVAT5hNWaQU6ZjLneapCTvTnyCfiSDYtEEj71Q3aLJ4?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) |
| House table 30 (rollup) | [`8KbPGrXi5Kv5bjrrN7huN1MyKqaan6Bn7M2Q92vtdgDH`](https://explorer.solana.com/address/8KbPGrXi5Kv5bjrrN7huN1MyKqaan6Bn7M2Q92vtdgDH?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) |
| House table 31 (rollup) | [`9SZ3fuSUu6w5Bf4NeKeWmLyb22G6pNn9FEHyE8Mef5Z5`](https://explorer.solana.com/address/9SZ3fuSUu6w5Bf4NeKeWmLyb22G6pNn9FEHyE8Mef5Z5?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) |
| House table 32 (rollup) | [`BXvzXyXFnfftWR4CyQJsUes9pbMLyQ68UhFZUtoQWiRF`](https://explorer.solana.com/address/BXvzXyXFnfftWR4CyQJsUes9pbMLyQ68UhFZUtoQWiRF?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app) |
| Moment card minter | [`77783YTSiXo8qumgzbzPHLyepRsUrfm4xuLXHJ39GuQ8`](https://explorer.solana.com/address/77783YTSiXo8qumgzbzPHLyepRsUrfm4xuLXHJ39GuQ8?cluster=devnet) |

### MagicBlock and Solana programs we use

| What | Address |
|---|---|
| SOL/USD price feed | `ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu` |
| Price oracle program | `PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd` |
| VRF program | `Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz` |
| VRF queue | `5hBR571xnXppuCPveTrctfTU7tJLSN94nq7kv7FRK5Tc` |
| Hydra crank program | `eHyd5BU8QffvHi4GnXwxrK4WpS7pM2x9UGKHBWii7mf` |
| Permission program | `ACLseoPoyC3cBqoUtkbjZ4aDrkurZW86v19pXz2XQnp1` |
| Delegation program | `DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh` |
| Session keys program | `KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5` |

## See it on-chain

- [A deposit](https://explorer.solana.com/tx/58VttN9wmqa4Q2Z2e7FWKYUwTw3knpU6s39AnKuSF9cZdKw8JesKGSiWccJpormmacpoKRYCC7eP8i8JMbpXtyGC?cluster=devnet) into the escrow
- [A withdrawal](https://explorer.solana.com/tx/3PhWSDXNmAbH4jaB4dvBump1CLxdUc79wHFTs1ZzKZn2bHTpQnwow38ZL2c6cSzNT7BLnkjR24xoZmA9FzvM3bnW?cluster=devnet) paid to a player's own wallet
- [A moment card](https://explorer.solana.com/tx/3SkkNpe8yLrTg8n3vszFiQtLDVsNBj8KS9fnpGwQuEk2ztVW1BXZHJFrRzKZtXtE5XYx1MXp72Hqkg8nLaLes6M6?cluster=devnet) being minted
- [The last hand at table 30](https://explorer.solana.com/address/C3rYNUzauMwZHG1VBUH2Q2M7BMLv6AgGysXwqPzCaKWt?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app), with its prices, pot and payouts

Deals and settlements have no public transaction link, because the private rollup shows signatures only to the wallets involved. The public hand account is the record of each result.

## What we tested

| Test | Result |
|---|---|
| Rules, card sealing and season (`cargo test`) | 63 of 63 pass |
| Whole hands against the built program (MagicSVM), counting every chip after every transaction | 68 of 68 pass |
| Client, services and web app | 239 of 239 pass |
| Privacy on devnet: 19 different observers trying to read private accounts | 18,598 checks, no private data read by anyone else |
| Bots on devnet, three tables at once | 500 hands completed, none stuck, every chip accounted for |

In the bot run, one more deal was cancelled before any bet because the bots answered too late. The median hand took 28 seconds. A bot's bet confirmed in 0.21 s at the median, under 0.50 s for 95% of bets, and in 5.5 s at worst.

## Known limits

We would rather you hear these from us:

- **You trust MagicBlock's enclave** to keep private accounts private, and its feed for prices.
- **The VRF provider could work out a deck.** Separately, a known leak lets an outsider test guesses about private accounts. Cards stay safe, because they are also encrypted to each player, but a balance could be revealed.
- **Acting later helps.** A later player has seen more of the chart before choosing to cash out. The button passes this advantage around, as in poker.
- **Prices are to the second.** Whoever triggers a capture can choose within one second of the target.
- **The leaderboard is not proof of skill.** Two people could pass chips to each other.
- **If the rollup lost its state,** balances would have to be refunded by hand. That alone rules out real money today.
- **We run the bots** and say they do not cooperate. That is a promise, not a proof.
- **Your wallet lives in one browser.** Clearing its data loses the test USDC.

## Run it yourself

You need Node 24 and pnpm 10. For the program you also need Rust and the Solana tools.

```bash
git clone https://github.com/SamyaDeb/bluffex.git
cd bluffex
pnpm install
pnpm dev          # http://localhost:3000
```

The practice table (`/play`) and tutorial (`/tutorial`) work straight away. Live tables also need the faucet, sponsor and crank services with your own keys: see the [relayer guide](services/relayer/README.md) and [`.env.example`](.env.example).

Build and test:

```bash
pnpm -r typecheck && pnpm -r test     # client, services, web
cargo test                            # rules
cargo build-sbf --tools-version v1.58 --arch v3 --manifest-path programs/market_holdem/Cargo.toml
(cd tests/magicsvm && cargo test --release)   # whole hands, against the built program
```

## Built with

| Part | Tools |
|---|---|
| Program | Rust, Anchor 1.0.2, `ephemeral-rollups-sdk` 0.18.2, `session-keys` 3.1.1, `hydra-api` 0.2.2 |
| Web app | Next.js 16, React 19, TypeScript |
| Moment cards | Metaplex Core |
| Tests | Cargo, proptest, MagicSVM, Vitest, Playwright |

## What is in the repo

| Folder | What it holds |
|---|---|
| [`programs/market_holdem`](programs/market_holdem) | The Solana program: rules, dealing, betting, settlement, season |
| [`packages/protocol`](packages/protocol) | TypeScript client shared by the web app, services and tests |
| [`apps/web`](apps/web) | The web app |
| [`services`](services) | Relayer and bots, XP, moment cards |
| [`tests`](tests) | MagicSVM, devnet and browser tests |
| [`fixtures`](fixtures) | Example hands that the Rust and TypeScript rules must both match |
| [`deploy`](deploy) | Hosting scripts |

The program folder is called `market_holdem`, the game's first name.

## Licence

MIT, see [LICENSE](LICENSE).
