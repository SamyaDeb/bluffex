# 01 · Product requirements: Bluffex

**Poker where the board is the SOL chart. Bluff the market.**

## Summary

Bluffex is a fast poker game for 2–4 players. Each player is dealt two secret **position cards** (for example `Long 3×` and `Short 1×`) that combine into one hidden trading position. Instead of a flop, turn and river of playing cards, the board is the **live SOL/USD price**: the chart runs for five seconds before each betting round. Players check, bet, raise and fold as in fixed-limit poker. At showdown, the player whose hidden position made the most from the hand's opening price to its closing price wins the pot.

It runs on MagicBlock's Private Ephemeral Rollup (PER) on Solana devnet with test USDC. Hands are dealt with MagicBlock VRF, hole cards stay private in the TEE, prices come from MagicBlock's price feed, every action is a free transaction signed by a session key, and cranks move each hand through its stages.

## Why this product

- **It is a game first.** The skill is betting, reading opponents and bluffing. The cards and the chart supply the luck; people supply the game.
- **Privacy is the core mechanic.** Poker does not work if hands can be seen. Hidden cards on the PER are what make bluffing possible.
- **It is Entertainment Finance in one picture.** Everyone understands poker; everyone understands long and short. Players trade, compete and win test USDC they own.
- **It uses the whole MagicBlock stack, each part for a reason** (doc 05).

## Where the money comes from

The market never pays anyone. All winnings come from the other players at the table, and the chart only decides who wins them, the way a strong poker hand is worth nothing until opponents bet against it.

- Being right about direction is not enough: `Long 2×` loses to `Long 5×` when SOL rises, and if nobody is on the right side, the least wrong hand (for example Flat) wins.
- A player's profit is what they collect from the pot minus what they put in. With a strong hand the aim is to grow the pot; with a weak one, to fold early or bluff.
- Every hand has exactly four betting rounds: pre-flop, then one after each five-second chart window. The third capture is always the close, so the last round is known in advance. A hand ends early only when all but one player fold.
- The house takes only the rake (doc 02) and never plays a hand.

Put this in the submission and say it in the demo, because judges used to prediction markets will ask.

## Hackathon context

MagicBlock Solana Blitz v11, theme *"Play the Market: Entertainment Finance, real ownership with game mechanics on top. Users trade, collect, compete and win assets they actually own, in apps that are fun to use."* ([event page](https://luma.com/9psgd8hp)). One open competition, prizes $500 / $250 / $150 plus Wizardio's Choice $100. Judging criteria and the pre-existing-code rule are not published; confirm both before building (doc 09).

### Nearby products and how this differs

| Product | What it is | How Bluffex differs |
|---|---|---|
| [PnL Royale](https://github.com/ArgyPorgy/pnl-royale) (Blitz v10 winner) | Battle royale for traders: up to 16 players **choose and trade** hidden leveraged positions; lowest equity is cut each interval; VRF "storms" change rules | Positions are **dealt, not traded**. The only decisions are betting and folding. Short hands (about a minute), 2–4 players, poker table look, pitch is bluffing |
| [1tap](https://1tap.trade/) | Solo tap-a-price-box game on MagicBlock's SOL feed with a paper balance | Multiplayer, hidden hands, betting, a pot |

The tech ingredients overlap with PnL Royale (PER privacy, price feed, VRF, session keys, cranks). The product must therefore **look and play like poker** at every point: table, chips, cards, fold/call/raise, showdown. It must never look like a trading terminal.

## Audience

1. **Hackathon judge** opening the link alone: must reach a dealt hand against bots in under 30 seconds with no wallet setup.
2. **Crypto-native player**: knows long/short and probably poker; plays with friends via a table link.
3. **Spectator**: watches a table's bets, pot, chart and showdowns without seeing hidden cards.

## Goals

| # | Goal | Measure |
|---|---|---|
| G1 | A full hand plays end to end on devnet: deal, four betting rounds, three price reveals, showdown or fold win, payout | Devnet transaction evidence; fixture hands reproduce exactly |
| G2 | Hole cards are private | Second-wallet and unauthenticated read tests fail to read another player's cards; folded hands are never revealed |
| G3 | A judge can play alone | "Play now" seats them against labeled bots with test USDC from a built-in faucet |
| G4 | Friends can play together | Shareable table link; 2–4 humans at one table |
| G5 | It never gets stuck | 500-hand soak with no stuck hand, no lost chips, chip conservation holds after every hand |
| G6 | It feels like poker | Table, chips, cards, action bar, timers, showdown animation (doc 06) |

## Non-goals for the hackathon

- Real-value USDC, mainnet, or outside deposits into the house vault.
- No-limit betting, all-ins, side pots, tournaments.
- More than one asset (SOL/USD only).
- Mobile apps (the web app must work on mobile browsers).
- Chat.

## User stories

1. As a judge, I click **Play now**, get a burner wallet and 100 test USDC, sit at a table with bots, and see my two cards within 30 seconds.
2. As a player, I see my two cards and my combined position ("Short 4×") and a live meter of how my hand is doing as the chart moves.
3. As a player, on my turn I can fold, check, call, bet or raise with one tap and no wallet popup, within a visible timer.
4. As a player, I see other players' bets and the pot, but never their cards unless they reach showdown.
5. As a player, when everyone else folds I win the pot without showing my cards.
6. As a player, at showdown I see the remaining hands flip, the scores, and the chips move to the winner.
7. As a host, I create a table, share its link, and friends join; empty seats can be filled by bots.
8. As a player, I can leave between hands and my stack returns to my private balance; I can withdraw test USDC to my wallet.
9. As a second wallet at the same table, I cannot read anyone else's cards by any route.
10. As anyone, I can verify that hands were dealt by VRF mixed with player entropy (doc 03).

## Scope

| In | Out |
|---|---|
| 2–4 seat tables, fixed-limit betting | No-limit, all-in, side pots |
| 20-card position deck, 2 cards each | Other deck designs |
| SOL/USD, MagicBlock price feed | Other assets, other oracles |
| Test USDC (own devnet mint), faucet, burner wallet | Mainnet |
| Labeled rule-based bots | Learning bots |
| House vault collecting rake; share display | Outside vault deposits (optional extra) |
| Own hand history | Public hand indexers |

## Risks

| Risk | Mitigation |
|---|---|
| Betting state machine bugs stall a hand | Pure Rust rules module with exhaustive unit tests; permissionless timeout instruction; soak test |
| Looks like PnL Royale | Poker visuals and language everywhere; no trading UI |
| Bots make solo play dull | Rule-based bots that bet strong hands, fold weak ones, bluff sometimes |
| Price capture misses a second | Void the hand and refund every contribution |
| VRF provider or operator could predict cards | Shuffle seed mixes VRF with private per-player entropy (doc 03) |
| One week is short | Day 2 checkpoint and cut order (doc 09) |

## Success criteria for submission

A live devnet URL where a judge plays a full hand alone; a 90-second video showing a bluff win, a showdown, and a second wallet failing to see cards; README with program ID, devnet transaction links, test results and the list of unverified items.
