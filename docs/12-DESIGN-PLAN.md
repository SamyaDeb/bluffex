# 12 · Design plan

The plan for designing Bluffex before and alongside the build. Doc 06 says what the app must do; this doc says how it should look, feel and read, and in what order to design it. On-screen wording follows the rules doc (doc 02).

## 1. Design goals

1. **Understood in 10 seconds by anyone who plays games.** A judge who knows poker should see the twist at a glance: the board is the SOL chart.
2. **A poker room, not a trading terminal.** Felt, cards, chips and tension. The chart is the board, not a dashboard.
3. **Secrets feel secret.** Your cards look private and precious; opponents' cards look locked.
4. **Every moment has a payoff.** Deal, chart window, price drop, bluff, showdown: each gets a clear visual beat.
5. **Looks finished in the video.** Every screen shown in the demo is polished; screens not shown can be plain.

## 2. On-screen wording: poker terms

The game keeps its poker identity. Players who know card games read it instantly, and the poker words are part of the pitch. Use the same terms as the rules doc.

| On screen | Notes |
|---|---|
| **LONG n×** with ▲, **SHORT n×** with ▼, **FLAT** with ● | Card faces and the combined hand |
| **Your hand** | The two cards combined, for example "SHORT 4×" |
| **Pot**, **Blinds** (SB 0.5 / BB 1), **Dealer button** | Standard poker terms |
| **Fold**, **Check**, **Call n**, **Bet n**, **Raise n** | Buttons always show the exact amount |
| **Pre-flop**, **Flop**, **Turn**, **River** | Street labels; each of the last three is a 5-second chart window |
| **Open price**, **Close price** | Markers on the chart; the river capture is the close |
| **Showdown** | Remaining cards flip |
| **Won without showdown** | Fold win; cards stay hidden |
| **Hand void, everyone refunded** | Missed price capture |

Rules for copy:

- Short sentences. No "PER", "VRF" or "commit" on the table screen; those belong on the Rules and About pages.
- Always show amounts on buttons ("Raise 2", not just "Raise").
- Show the money line on the landing page and the rules: *"The market never pays you. You win the other players' chips; the chart decides who has the best hand."*

## 3. Visual direction

**Mood:** a late-night private card room with a live market running through the middle of the table.

### Colour

| Token | Use | Suggested value |
|---|---|---|
| `--bg` | Page background, near black with a green tint | `#0B1210` |
| `--felt` | Table surface | `#0F3B2E` with a soft radial light in the centre |
| `--felt-edge` | Table rail | `#1C1A17` with a thin brass line `#B08D57` |
| `--long` | LONG, gains | `#3DDC97` |
| `--short` | SHORT, losses | `#FF5C7A` |
| `--flat` | FLAT, neutral | `#C9D1CC` |
| `--chart` | Live price line | `#F4F1E8` with a faint glow |
| `--gold` | Chips, pot, winner glow | `#E8B54A` |
| `--text` / `--muted` | Text | `#F4F1E8` / `#8FA39A` |
| `--private` | Your-eyes-only marks | `#8C7CFF` |

Colour is never the only signal: LONG and SHORT always carry ▲ and ▼, and gains and losses carry + and −. Check every pair for contrast (4.5:1 for text).

### Type

- **Display** (hand, pot, results): a bold, characterful grotesk, for example Bricolage Grotesque or Clash Display.
- **Body and buttons:** a clean sans, for example Inter or Geist.
- **Numbers** (prices, stacks, timers): a tabular mono, for example JetBrains Mono, so digits don't jump.

### Shape and texture

- Cards: rounded rectangles, cream face, dark back with a subtle MagicBlock-inspired pattern; a LONG card has a green ▲ corner, a SHORT card a red ▼ corner, and the multiplier (1×–5×) large in the middle.
- Chips: flat gold discs with a thin edge stripe; stacks shown as a number, not piles.
- Felt: a very light noise texture; no photos.
- Private items: a small violet lock and "Only you can see this".

### Motion

- Fast and physical: cards slide 250 ms, flips 300 ms, chips 400 ms with ease-out.
- The chart window is the main suspense: felt dims slightly, chart line glows, a 5-second ring counts down.
- Price capture: a marker pin drops onto the chart with a small bounce and the price label.
- Win: a gold glow on the winning seat and chips flowing to it.
- With reduced motion turned on: fades only.

## 4. Component list

Design each once, in all its states, before building screens.

| Component | States |
|---|---|
| **Card** | face down, face up LONG, face up SHORT, revealed at showdown, folded (dimmed) |
| **Hand badge** | LONG n×, SHORT n×, FLAT; large (yours) and small (showdown) |
| **Seat** | empty, human, bot (BOT badge), acting (timer ring), quit, winner, sat out, disconnected |
| **Action bar** | your turn, not your turn (disabled), sending, during chart window (locked) |
| **Button** | Fold, Check / Call n, Bet n / Raise n; default, hover, pressed, disabled, keyboard focus |
| **Timer ring** | 6-second action timer, 5-second chart countdown |
| **Pot** | amount, chips arriving, chips leaving |
| **Chart** | waiting, running, captured markers (Open, Flop, Turn, River = close), frozen at the end |
| **Private meter** | winning (green, +), losing (red, −), zero |
| **Action chip** | "RAISE 2", "CALL", "CHECK", "FOLD" floating near a seat |
| **Result banner** | you win, you lose, split, everyone quit, price missed (refund) |
| **Toast / banner** | session expired, reconnecting, network unreachable |
| **Tutorial bubble** | pointer, text, Next button |
| **Dealer button and blind tags** | D, SB 0.5, BB 1 |

## 5. Screens, in priority order

### Priority 1: the table (the hero screen)

Most of the design effort goes here; it is in every second of the demo.

Desktop layout:

```
                 [ Sam  ▢▢  27.0 ]
  [ Alex ▢▢ 24.0 ]               [ BOT ▢▢ 30.0 ]
   ┌───────────────────── felt ─────────────────────┐
   │  Open $150.00 ●──── Flop ●──── Turn ●──── River ●
   │              (live SOL line across the felt)   │
   │                   POT 15.0                     │
   └────────────────────────────────────────────────┘
      🔒 Only you    [ ▲3× ][ ▲1× ]  =  LONG 4×   +1.20 winning
      [ Fold ]       [ Call 2 ]       [ Raise 2 ]        ◔ 6
```

Mobile layout (360 px wide): the chart sits across the top third, opponents in a row above it, your cards and the action bar fixed at the bottom with buttons at least 48 px tall.

Design every stage of a hand as its own frame:

1. Waiting for players ("Next hand in 3…")
2. Deal (cards sliding)
3. Blinds posted
4. Pre-flop betting (your turn, and someone else's turn)
5. Open price locked
6. Flop window (locked, countdown)
7. Flop betting
8. Turn window and betting
9. River window (close price) and river betting
10. Showdown (cards flip, scores, winner)
11. Won without showdown (cards stay hidden)
12. Hand void, everyone refunded
13. Split pot

### Priority 2: the tutorial hand

The first hand for a new player is guided, against labeled bots, with a scripted deal so it always teaches the same lessons. Six bubbles, one per step, each with a short line and a pointer:

1. "Your hole cards: **LONG 3× + LONG 1× = LONG 4×**. You win if SOL rises. Only you can see them."
2. "Blinds are in. Pre-flop: bet on your hand before the chart moves."
3. "Fixed limit: bets are 1 now, 2 on the turn and river. Try **Raise 1**."
4. "The open price is locked. The flop is 5 seconds of live chart. No betting while it runs."
5. "The bot raised while the price moved against it. Bluff? **Call** to find out."
6. "Showdown: SOL closed higher, so your LONG 4× beats the bot's SHORT 2×. You take the pot."

Ends with "You're ready. Real table?" and a **Play** button. Skippable at any step.

**Built (Phase 10).** `/tutorial` (`apps/web/src/tutorial/`): the practice engine with a scripted deal (you LONG 3× + LONG 1×, the bot "Tutor", labelled BOT, SHORT 3× + LONG 1×), scripted bot actions (call, call, raise on the flop, check, check) and a scripted price that rises over the flop, dips a little on the turn and closes above OPEN, so the six lessons come in the same order at any reading pace. Nothing touches the chain, a wallet or the faucet (checked: the page makes no request outside the app). There is no action clock on you, the bot waits while you read, and on your turn only the step's action is on (buttons and F / C / R). Step 3 reads "Try Raise to 2 (a raise of 1)" so the words match the button. Each bubble takes the keyboard focus and is read by a polite live region; Skip is on every bubble and in the HUD. At the end: "You're ready. Real table?" with **Play** (Play now), Practice table and Play it again. Offered once on the hub to a new player (whatever they choose, it is not offered again), and replayable from Rules. Checked by `tests/web/tutorial.ts`: start to finish by touch at 360×640 with the layout check at every step, by keyboard only with reduced motion at desktop size, and skipped at step 3. **Not done:** the test on someone new (§8); that needs a person.

### Priority 3: landing

- Hero line: **"Poker where the board is the SOL chart."** Sub-line: "Your hole cards are positions. The flop, turn and river are the live price. Bluff the market."
- One big **Play now** button, then **Create table** and **Join with link**.
- A short looping animation of a hand: cards dealt, chart moving, a bluff winning.
- "How it works" in three steps with small illustrations.
- The money line and a strip of MagicBlock logos and features.

### Priority 4: lobby and create/join table

- List of tables: seats filled, humans vs bots, stakes, Join and Watch buttons.
- Create table: number of seats (2–4), fill with bots on/off, copy-link button.

### Priority 5: wallet

- Private balance with the lock mark, faucet button ("Get 100 test USDC"), deposit, withdraw, and your own hand history (only yours).

### Priority 6: rules and fairness

- The game in clear poker terms with the same illustrations as the tutorial.
- "Why nobody can cheat": a simple diagram of every player's random number plus VRF going into the shuffle inside the private rollup.
- "What's secret and what's public" table.

### Priority 7: house page (cut first if short of time)

- Vault total, fees earned, share value. Plain and simple.

## 6. Sound

Five short sounds: deal, chip, your turn, price drop, win. Soft and woody to fit a card room, not casino slot sounds. Mute toggle in the corner, remembered between visits.

## 7. Work plan

Each phase ends with something you can look at. No phase depends on code.

| Phase | What to make | Done when |
|---|---|---|
| **1. Foundations** | Colour tokens, type scale, spacing, icons (▲ ▼ ● lock, BOT), card and chip artwork | One sheet shows every token and the card in all states |
| **2. Table, desktop** | All 13 hand-stage frames from section 5 | Someone who has never seen the game can follow a full hand by clicking through the frames |
| **3. Table, mobile** | The same frames at 360 px | Every button reachable with one thumb; nothing overlaps |
| **4. Tutorial** | The six tutorial steps | A friend finishes it without asking a question |
| **5. Motion** | Timings for deal, flip, chips, chart window, marker drop, win; a short clickable or animated prototype of one hand | One full hand plays as an animation in under a minute |
| **6. Other screens** | Landing, lobby, create/join, wallet, rules, house | Every link from the landing page goes somewhere designed |
| **7. Demo assets** | Title card, the MagicBlock table slide, end card, social clips template, thumbnail | Ready to drop into the video edit |

Tools: Figma for frames and the component sheet, or a static HTML prototype if you prefer to design in code. Either way, keep the colour and type tokens in one place so the build can copy them directly.

## 8. Testing the design

- **Five-second test:** show the table frame for five seconds; ask "what do you think this game is?" Aim for "poker where the board is a price chart".
- **First-hand test:** a friend who plays poker or card games, but hasn't seen this game, plays the tutorial prototype. Note every place they hesitate.
- **Bluff test:** can a viewer tell, from the frames alone, that a player won without showing cards?
- **Phone test:** play through the mobile frames on a real phone.
- **Contrast and colour-blind check** on LONG/SHORT, buttons and the meter. (Phase 10: automated WCAG AA contrast check on the table, hub, wallet and other screens, passing; colour-blind check not done.)

Fix what these tests find before building the screen.

## 9. Hand-off to the build

- Export tokens as CSS variables that match the names in section 3.
- Export card, chip and icon artwork as SVG.
- Write the motion timings next to each component.
- List every on-screen string in one file so the build uses the same words.
- Mark which frames appear in the demo video; those get polish first.

## 10. Checklist

- [ ] Poker terms used consistently with the rules doc
- [x] Table frames for all 13 hand stages, desktop and mobile (Phase 10: the phone layout renders all 13 at 360×640, 390×844 and 412×915, portrait and landscape; `tests/web/layout.ts`)
- [ ] Tutorial hand designed and tested on someone new (built and tested by script in Phase 10; the test on someone new is open)
- [ ] Private items carry the lock mark; bots carry the BOT badge everywhere
- [ ] LONG/SHORT readable without colour
- [x] Reduced-motion version of every animation (Phase 10: no transform animation runs in a practice hand, a live hand or the tutorial with reduced motion on; `tests/web/a11y.ts`, `mobile.ts`, `tutorial.ts`)
- [ ] Landing page shows the money line and **Play now**
- [ ] Demo frames polished; title, MagicBlock slide and end card ready
