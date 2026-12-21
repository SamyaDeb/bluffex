# 06 · Frontend and UX

The app must look and feel like a poker room, never like a trading terminal. Visual direction, the tutorial hand and the design work plan are in doc 12. On-screen wording uses poker terms, the same as the rules doc.

## Stack

Next.js (App Router), React, TypeScript, CSS variables. [Lightweight Charts](https://github.com/tradingview/lightweight-charts) for the price line drawn on the felt (follow its attribution rules). Wallet Standard adapters plus an in-browser burner wallet. Session keys held in the browser.

## Screens

| Screen | Contents |
|---|---|
| **Landing** | Pitch line "Poker where the board is the SOL chart." · **Play now** (burner wallet, faucet, seat vs bots) · **Create table** · **Join with link** · 20-second "how to play" |
| **Lobby** | Open tables: seats filled, humans vs bots, stakes, spectate button |
| **Table** | The game (below) |
| **Wallet** | Private balance, deposit, withdraw, faucet, own hand history, log out (clears the session key on the chain; not while seated) |
| **House** | Vault assets, rake earned, share value; deposit (optional) |
| **Rules** | Deck, hands, betting, scoring, fairness and privacy in plain words; **Play the tutorial hand** |
| **Tutorial** | `/tutorial`: one guided practice hand against a labelled bot, scripted deal and price, no chain (doc 12 §5) |

## Table layout

```
              [Seat 2: Sam  ●● 27.0]
[Seat 1: Alex ●● 24.0]            [Seat 3: Bot ▣ ●● 30.0]
        ┌──────────── felt ────────────┐
        │  SOL chart  P0 ─ P1 ─ P2 ─ P3 │
        │        POT 15.0               │
        └───────────────────────────────┘
        [You: SHORT 3× | SHORT 1×]  = SHORT 4×   meter +0.53%
        [ Fold ]  [ Check / Call 2 ]  [ Bet / Raise 2 ]   ◔ 6s
```

- **Felt:** the live chart runs across the felt. P0 marks the open; flop, turn and river markers drop onto the chart as each price is captured, each labelled OPEN, FLOP, TURN or CLOSE with the price the chain reported. The chart glows briefly when the live price crosses OPEN (not under reduced motion); an optional tick sound for that is off by default. During a street window the chart glows and the action bar is disabled with a 5 s countdown.
- **Your cards:** face up, only for you, with the combined hand in large type ("SHORT 4×") and a **private meter** in points, large: `net × (live − P0) / P0 × 10,000` (a Long 3× on a +4 bp move reads "+12 pts"), with the % beside it, green or red (Play the Market, Phase B). Never shown for anyone else's hand.
- **Opponents:** two face-down cards, stack, last action chip ("RAISE 2"), timer ring when acting, **BOT** badge on bot seats, dealer button.
- **Action bar:** three buttons with exact amounts, keyboard shortcuts F / C / R, disabled when not your turn.
- **Pot:** center, animated chip moves on every action.
- **Win moments (Phase 10):** only for the player's own win, by size in big blinds: under 5 a gold glow and a chip ribbon, 5 to 15 confetti, over 15 a gold flash and a coin rain; each ends within the settle dwell (`DWELL.settle`, 2.4 s). Nothing else grows with the win. Bots, other players and spectators get no celebration.

- **Ownership you can see (Play the Market, Phase A).** "Withdraw to my wallet" is on the wallet page, in the table's top bar and, on a phone, in the dock between your hands. Every withdrawal ends in a receipt, "You walked away with X USDC": the payment's signature and the wallet's token account on the devnet explorer, and the wallet's test-USDC balance read from the chain. It appears only after this browser saw the payment confirmed. Leaving a seat opens the same dialog and says what came back to the private balance. After each settled hand, players and spectators see "Pot paid on-chain" (or "Refunded on-chain"): pot, rake and who was paid, from `last_result`, with a link to the table's public Hand account on the PER (no one but the crank can find the settle signature; doc 14). The lobby, rules page and table say: "No house on the other side. You win other players' chips. Rake capped at 1 USDC. Payouts land in your wallet." with "test USDC · devnet" beside it.

- **Moment cards (Play the Market, Phase C):** after a settled hand, a toast offers a moment of your own ("First win", "Took it down", "Won with Flat"…) with **Claim card**. Claiming signs a short text with your wallet; the card (a Metaplex Core asset on devnet) shows as minted only once it is read back from the chain. The profile's **Collection** reads your cards from the chain. Practice moments appear on the device, labelled "cannot be minted". Every card says: cosmetic, devnet, never affects play or odds, never sold. Bots earn none.

## Hand moments

| Moment | Treatment |
|---|---|
| Deal | Two cards slide to each seat; yours flip face up |
| Your turn | Timer ring, subtle sound, action bar lights |
| Street window | "FLOP" label, chart glow, 5 s countdown |
| Capture | Marker drops on the chart with the price |
| Fold win | Chips slide to the winner; their cards stay face down; "Won without showdown" |
| Showdown | Remaining cards flip at once; each seat shows hand and score; winning hand glows; chips slide |
| Void | "Price feed missed. Hand void. Everyone refunded." |
| Waiting for players | "Next hand in 3…" |

## States the client must handle

- Pending action (sent, not yet observed): show "sending…", never show the action as done until the `Hand` account shows it.
- Disconnected: reconnect and rebuild from `Table` and `Hand`; the timer keeps running on-chain.
- Session expired: one prompt to renew. The same prompt shows when a seated player has no stored session at all (Phase 9 fix).
- Spectator: everything except hole cards; no action bar. Built (Phase 9): **Watch** on every lobby row, or a link `/t/<id>?watch=1`. A spectator has no wallet, no login and no seat; it reads only public `Table` and `Hand` through its own unauthenticated connection and never calls the faucet or sponsor. Sound starts off (not saved over the player's mix). A hole card shows only once its seat's reveal is on the chain; folded and mucked hands never. A play icon opens the same table for joining.
- PER unreachable: banner; no fake state.
- Sat out (G23): a banner with **Sit in**. Short stack (G24): **Top up and sit in**, which tops the stack up from the private balance first.
- All house tables full: Play now says so before anything is paid for, and offers **Create table**.

**Where this lives (Phase 8).** Routes: `/live` (Play now), `/t/<id>` (a table; the link holds only the id), `/lobby`, `/create`, `/wallet`, `/rules`. The chain code is in `apps/web/src/chain`: `source.ts` (the on-chain `GameSource`), `view.ts` (program state to `TableView`), `queue.ts` (presentation queue over `DWELL`; it jumps ahead when more than one state behind and never holds back the player's own turn), `keystore.ts` (wallet, sealing and session keys in this browser's IndexedDB), `account.ts` (burner set-up), `scrub.ts` (strips the PER login token from every error). Practice keeps the mock engine. Hub, missions, profile, locker and leaderboard stay practice-only and say so.

## Rules the client must follow

- The client never decides legality, prices, scores or payouts. It shows what the program state says.
- Hole cards are read only through the owner's authenticated PER session.
- No private values in analytics, logs, URLs or error reports.

## Accessibility and devices

Built in Phase 10; the checks are in `tests/web` (`layout.ts`, `a11y.ts`, `tutorial.ts`, `mobile.ts`) and their results in `evidence/devnet/web-play.json`.

- **Phones (up to about 900 px wide, or under 500 px tall).** The table has its own geometry, chosen by a media query (`ui/table/useCompact.ts`, `MobileTable.tsx`, `styles/mobile.css`); the desktop stage is not scaled down. Portrait, top to bottom: the HUD plates, compact opponent pods (avatar, cards, stack, last action, timer ring, **BOT** badge), the chart, then the pot and the four board prices; the live banners sit in the flow below them. Your seat is a dock fixed at the bottom: your cards, hand name, hand meter, turn clock, and Fold / Check-Call / Bet-Raise at 52 px tall within thumb reach. Landscape puts the dock in a column on the right. Safe-area insets are respected (`viewport-fit=cover`). Practice, live and spectator use the same layout; a spectator has no dock. Checked with nothing overlapping and no sideways scroll at 360×640, 390×844 and 412×915 in portrait and landscape, for the practice table, all 13 design frames and every live banner (sending, reconnecting, PER unreachable, session expired, renewing, sat out, short stack, house full, error, join), and every tap target at least 48 px.
- **Raise control.** The game is fixed limit (doc 02): a raise has one size, so the button shows that exact amount ("Raise to 3"). The presets and slider of a no-limit game (min, ½ pot, pot, all-in) do not apply and were not built.
- **Keyboard.** F folds, C checks or calls, R bets or raises, on the desktop and phone layouts; Tab reaches every control, each with a visible focus ring (`:focus-visible`). A whole hand can be played by keys alone.
- **Screen readers.** A polite live region reads "Your turn", each captured price ("Flop captured at 151.05, +0.207%") and the result with the winner ("Hand 12 over: You win, you take 3.8"; a bot's win says "(bot)").
- **Contrast.** WCAG AA text contrast on the table, hub, wallet and the other screens, at desktop and phone size: axe-core for what it can decide, and a pixel check of the real background for text over gradients and glows (Phase 10 fixed board-step labels, card labels, the rank badge, up/down text on the dock's felt, and the bet chip in the dock).
- **Reduced motion** (`prefers-reduced-motion`): fades only. Motion's `MotionConfig reducedMotion="user"` drops every transform animation; CSS animations that move are off; win effects draw no pieces.
- Colour is never the only signal (Long/Short also use ▲ / ▼).
- **Tutorial.** `/tutorial`, one scripted hand (doc 12 §5): offered once on the hub to a new player, replayable from Rules, skippable at every step, offline.

## Sound

Short synthesized sounds for deal, chip, turn, capture, win. Sound is off until the player turns it on in Settings (Phase 10); the choice is remembered. Spectators always start with it off.
