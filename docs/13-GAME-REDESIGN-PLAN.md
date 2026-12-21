# 13 · Game redesign plan: "Neon Pit"

The first prototype (`apps/web`) works but reads as a plain card room. This plan turns Bluffex into something that looks and feels like a game: a neon arcade casino with a full progression layer on top.

Decisions taken with the owner:

- **Visual direction:** neon arcade casino.
- **Game layer:** full. Levels and XP, missions, achievements, streaks, emotes, cosmetic unlocks, leaderboards and replays.

This doc replaces the visual direction in doc 12 §3. The poker wording (doc 12 §2), the rules (doc 02) and every privacy rule (doc 03) are unchanged.

---

## 1. Design pillars

1. **Every beat has a payoff.** Deal, your turn, chart window, capture, showdown and payout each get sound, motion and light. Nothing changes silently.
2. **The chart is the star.** The live SOL line is a glowing light trail across the table. The camera leans into it during each 5-second window.
3. **Bluffing feels heroic.** Winning without showdown is the signature moment, celebrated privately (only you know it was a bluff).
4. **Always something to chase.** XP, missions and streaks give a reason to play the next hand, without rewarding bigger bets.
5. **Readable under pressure.** Effects never hide amounts, timers or whose turn it is. Colour is never the only signal.

---

## 2. Art bible

### Mood

A late-night arcade casino in a cyberpunk city. A dark room, a table lit from its rim, neon signage, reflections on glossy surfaces, light haze. The table is the brightest object; everything else falls into shadow.

### Palette (tokens)

| Token | Value | Use |
|---|---|---|
| `--void` | `#07060D` | Room background |
| `--room` | `#120E24` | Panels, lobby |
| `--felt` | `#141B3A` → `#0C1026` (radial) | Table surface: deep indigo, not green |
| `--rim` | `#7A5CFF` → `#22D3EE` (gradient) | Neon table rim, animated hue drift |
| `--long` | `#2CFFA8` | LONG, gains (neon mint) |
| `--short` | `#FF3D7F` | SHORT, losses (neon pink) |
| `--flat` | `#B8C2FF` | FLAT |
| `--gold` | `#FFC84A` | Chips, pot, wins, CLOSE |
| `--sol` | `#9945FF` → `#14F195` | Solana gradient, used only for brand moments (level-up, rank badges) |
| `--chart` | `#F7F5FF` with a `#22D3EE` glow | The price trail |
| `--private` | `#B79CFF` | Only-you marks |
| `--text` / `--muted` | `#F7F5FF` / `#8B88B5` | Text |

Every pair is checked for 4.5:1 text contrast. LONG and SHORT keep ▲ ▼, and gains and losses keep + and −.

### Materials

- **Felt:** indigo cloth with a fine woven texture. A subtle hex grid shows only near the rim lights. A soft spotlight falls on the centre.
- **Rim:** a thick neon tube (two layered blurs plus a bright core) that slowly drifts in hue.
  - It flashes the acting seat's colour on their turn.
  - It goes gold on a win and amber on a void.
- **Cards:** glossy holographic foil.
  - A pointer- or tilt-driven sheen sweeps across them, using a CSS gradient on a mouse-follow variable.
  - LONG cards glow mint and SHORT cards glow pink.
  - The card back is a dark plate with an etched neon monogram, and it changes with the equipped card-back cosmetic.
- **Chips:** chunky 3D-styled discs with an edge stripe and specular highlight. Stacks show real chip piles (up to 8), stepped by denomination, plus the number.
- **Glass HUD:** frosted dark-glass panels with a 1 px inner highlight and a coloured edge glow, used for the hero HUD, banners and the lobby.

### Type

- **Display:** "Unbounded" or "Clash Display" (wide, geometric, arcade signage), for hand names, banners and level numbers.
- **UI:** "Inter" or "Geist".
- **Numbers:** "JetBrains Mono" or "Space Mono", with tabular figures.
- **Neon signage text** (WIN, BLUFF, SHOWDOWN): display font with a layered `text-shadow` glow and a 2-frame flicker on entrance.

### Iconography

A custom line-icon set (2 px stroke, rounded) for fold, call, raise, timer, lock, bot, chart, trophy, mission, streak, emote, settings and sound. Rank badges are hex shields with the Solana gradient.

---

## 3. Game shell and screen map

```
Boot / splash ─▶ Hub (lobby) ─┬─▶ Table ─▶ Hand result toast / level-up ─▶ Table …
                               ├─▶ Missions & streak
                               ├─▶ Profile (level, stats, achievements, replays)
                               ├─▶ Locker (cosmetics)
                               ├─▶ Leaderboards
                               ├─▶ How to play / Tutorial (story mission 0)
                               └─▶ Wallet (private balance, faucet, deposit/withdraw)
```

| Screen | What makes it game-like |
|---|---|
| **Boot / splash** | Logo ignites like a neon sign (flicker, buzz, glow), with a looping chart trail behind. Then **Play now** pulses. About 1.5 s, skippable |
| **Hub** | A neon room view: three big table "doors" (Quick Play vs bots, Friends table, Watch). Your avatar card sits at the top (level ring, XP bar, streak flame, test-USDC balance). Today's three missions sit on the right with progress bars. Animated background haze and drifting light |
| **Quick Play** | One tap: matchmaking shimmer, "Finding seat…", then a door-open transition into the table |
| **Table** | Section 4 |
| **Missions** | Daily (3), weekly (3), story (tutorial chain). Each is a card with a progress ring and an XP reward; claiming plays a chest-pop animation (cosmetic or XP only) |
| **Profile** | Level and rank badge, lifetime stats (hands, win rate, best pot, longest streak, bluff wins, private to you), achievement wall, hand replays |
| **Locker** | Card backs, table themes (felt and rim colours), chip sets, avatar frames, emotes, win effects. Locked items show how to earn them. **No purchases** |
| **Leaderboards** | Weekly XP and weekly net test-USDC (humans only, bots excluded); friends tab; your rank pinned |
| **Wallet** | The existing private balance, restyled as a glass vault; faucet as a "Claim 100 test USDC" button with a coin-burst |

The route-change transition everywhere is a neon wipe: a 250 ms diagonal light sweep, plus a fade with reduced motion.

---

## 4. The table, redesigned

### Layout and camera

- **Perspective:** the table is tilted back about 18° (CSS `perspective` and `rotateX` on the felt layer only; HUD stays flat). That gives depth: far seats are slightly smaller and the chart reads as a lit strip running across the felt.
- **Camera states** (scale and translate on the scene; reduced motion turns them off):

  | State | Camera |
  |---|---|
  | Idle / betting | Wide |
  | Your turn | Slight push-in toward you (1.03×) |
  | Chart window | Push-in to the chart band (1.08×); seats dim to 60% |
  | Showdown | Pull back wide, then a quick punch toward the winner |

- **Room:** dark vignette, distant blurred neon signs ("BLUFFEX", "SOL"), a faint haze layer drifting slowly.

### The board: chart as a light trail

- **Line:** a bright core line with a wide coloured glow. The glow colour is set by the move since OPEN: mint when above, pink when below, white when flat. Particles shed lightly from the head.
- **Comet head:** a glowing orb with a trailing tail and a live price chip that ticks digit by digit (odometer roll).
- **Zones:** the area above OPEN is softly lit mint and the area below pink, with a "LONG ZONE" / "SHORT ZONE" watermark on each side.
- **Your private line:** a thin violet dashed line, visible only to you. It shows the price at which your hand would beat zero, and it reinforces the meter.
- **Capture "slam":**
  1. Time freezes for 120 ms.
  2. A vertical light beam hits the line.
  3. A pin drops with a shockwave ring.
  4. The matching price card flips on the felt with a bass hit.
  5. CLOSE gets a bigger gold beam and a short screen shake (2 px, 150 ms).
- **Window countdown:**
  - A big neon numeral (5 · 4 · 3 · 2 · 1) sits above the band, with a heartbeat pulse and rising-tension audio.
  - The rim lights chase around the table like a roulette ball.
  - The final 2 seconds tint red.

### Price cards (the community cards)

The four slots are holographic cards on the felt. An empty slot is a dark glass outline with a "?" and a scanning shimmer. A captured price flips to foil with the price in large mono and a ▲/▼ % chip. CLOSE is gold foil with a "CLOSE" stamp.

### Seats as character pods

- **Pod:** avatar with a **level ring** (XP progress arc) and a rank badge. The nameplate shows the stack as a chip pile and a number. Bots get a holographic **BOT** visor over the avatar plus the badge: labelled everywhere, still visually fun.
- **Turn state:** the pod lifts, a coloured spotlight cone falls on it, and the timer ring is a neon arc that turns red in the last 2 s with a ticking sound.
- **Emotes:**
  - Press E, or tap your avatar, for a radial wheel of 8: 👏, 😎, 🤔, 😬, 🔥, "Nice hand", "Bluff?", "GG".
  - Emotes float up from the pod. Limit: 1 every 3 s. Mute per player.
  - No free text chat; chat stays a non-goal.
- **Tilt meter (fun, public):** a small flame shows a player's current win streak at the table.

### Hero HUD

- **Cards:** two large holo cards fanned at the bottom left. Hold Space or press and hold to "peek" (a tilt-up animation); otherwise they rest at a slight angle. Lock chip: "Only you can see this".
- **Hand dial:** a circular gauge replaces the flat meter. The needle shows your live % at the current price, with a mint or pink arc fill and the hand name inside ("SHORT 4×"). It shakes slightly when the move is big.
- **Action buttons:**
  - Three large pill buttons: Fold (pink outline), Check/Call (white glass), Bet/Raise to n (gold, glowing).
  - Each has a press animation (squash), a chip-click sound, and haptics on mobile.
  - Raise shows a stack of chips that slides forward when pressed.
- **Pre-action toggles** become glowing chips: "Check/Fold", "Check", "Call any".
- **Mini XP bar** under the HUD shows XP earned this hand, ticking up live.

### Chips and pot

- **Bets:** fly as individual chips in an arc with motion blur and land with a clink in a pile in front of the seat.
- **End of street:** all piles sweep to the pot in a swirl.
- **Pot:** a growing pile plus a big gold number with an odometer roll. A pot above 10 gets a soft gold aura; above 20, sparkles.
- **Payout:** chips stream to the winner in a ribbon. The winner's stack counts up with a coin-tick sound. Rake: a single chip pops off to a small "HOUSE" vault icon at the table edge.

---

## 5. Hand moments ("juice" script)

| Moment | Visual | Sound | Haptic (mobile) |
|---|---|---|---|
| Hand intro | Neon sign "HAND #42" flickers on; dealer button slides; blinds chip-pop with SB/BB tags | Neon buzz, chip pops | — |
| Deal | Cards fan out from the dealer point in an arc, spinning; yours land and flip with a foil flash | Card whooshes ×N, flip | Light tick on your flip |
| Your turn | Pod spotlight, camera push, buttons ignite, timer arc | Two-note "your turn" chime | Short buzz |
| Last 2 s | Red arc, tick-tock, buttons pulse | Ticking | Double buzz at 1 s |
| Bet / raise | Chip arc, pile grows, "RAISE TO 4" neon label slams in | Chip clinks (more chips = more clinks) | Tick |
| Fold | Cards spin away to the muck and fade; pod desaturates | Soft swish | — |
| Street end | Chip swirl to the pot; pot odometer | Coin cascade | — |
| Chart window | Camera to the chart, countdown numerals, rim chase, heartbeat | Rising riser plus heartbeat | — |
| Capture | Time-freeze, light beam, pin shockwave, card flip | Bass hit, glass ping | Medium tick |
| CLOSE | Gold beam, screen shake, line freezes gold | Bigger hit, sustained chord | Strong tick |
| Showdown | Lights dim; remaining hands flip one by one clockwise (400 ms apart) with a % score and drumroll; the winner's spotlight goes gold | Drumroll, reveal stings | — |
| Win (tiers) | **Win** under 5: gold glow and chip ribbon. **Big Win** 5–15: neon "BIG WIN" sign plus confetti. **Monster Pot** over 15: full-screen gold burst, coin rain, sign flicker | Escalating fanfares | Celebration pattern |
| Won without showdown | Public: "WON WITHOUT SHOWDOWN", cards stay face down with a lock. **Private (you only):** if your hand was losing on your own meter, a purple "BLUFF!" stamp plus "+bluff XP" | Sly sting | Tick |
| Lose / bad beat | Calm: pod dims and the net shows. "Bad beat" toast (private) if you were winning at the TURN and lost at CLOSE | Low thud | — |
| Split | Pot splits into streams; "SPLIT POT" sign | Two-tone chime | — |
| Void | Lights flicker amber; "PRICE FEED MISSED · EVERYONE REFUNDED"; chips fly back | Power-down hum | — |
| Level up | After the hand: full-screen level badge burst with the Solana gradient, unlocked item preview | Level-up fanfare | Strong |

**Reduced motion:** no camera moves, shakes, particles or flicker. Fades and colour changes only, and sounds still play.

**Sound:** a soundscape with an optional low-volume synthwave loop (CC0 or commissioned), plus about 20 SFX. Mixer with music, effects and mute; muted by default for spectators; remembered between visits.

---

## 6. Game layer (progression)

### XP and levels

XP rewards **playing well and finishing hands, never bet size**.

| Source | XP |
|---|---|
| Play a hand to the end (not sitting out) | +5 |
| Win a hand | +10 |
| Win at showdown | +5 bonus |
| Bluff win (private check: your live meter was below 0 when the last opponent folded) | +15 |
| Correct fold (private check: you folded and your hand would have scored below the winner) | +5 |
| Mission completed | +30 to +150 |
| First hand of the day | +20 |

- **Levels 1–50.** The XP curve is `100 × level^1.4`.
- **Ranks** every 10 levels: Paper Hands → Degen → Chartist → Whale → **Market Maker**. Each rank has a hex badge.

### Missions (examples)

- **Daily:**
  - Play 10 hands.
  - Win a hand as SHORT.
  - See a CLOSE in the LONG zone.
  - Win without showdown.
- **Weekly:**
  - Win 3 showdowns with FLAT or ±1×.
  - Reach a 3-win streak.
  - Play 3 friends tables.
- **Story (tutorial chain):**
  1. "Your first hand" (scripted).
  2. "Read the board".
  3. "Your first bluff".
  4. "Fold like a pro".

Each story step unlocks a cosmetic.

### Achievements (permanent, wall of badges)

| Achievement | How to earn it |
|---|---|
| **Diamond Hands** | Win holding LONG 9× or SHORT 9× or more |
| **Flatliner** | Win with FLAT |
| **Bluff Master** | 10 bluff wins |
| **Against the Tape** | Win after the chart moved against you at FLOP and TURN |
| **Exact Close** | Win a split where CLOSE = OPEN |
| **Iron Nerve** | Call 4 bets in one round and win |
| **Table Captain** | Host 5 friends tables |
| **Survivor** | 50 hands without timing out |

Plus level and rank milestones.

### Streaks

- **Win streak at the table:** a flame on your pod, and a "STREAK ×3" sign.
- **Daily play streak:** a flame in the hub with a counter. Missing a day resets it; one free "freeze" per week.

### Cosmetics (earned only)

Card backs, table themes, chip sets, avatar frames, emote packs and win effects (e.g. "Solana rain", "Laser burst"). Unlocked through levels, missions and achievements. No purchase, no random boxes.

### Leaderboards

- Weekly XP and weekly net test USDC, for humans only. Bots are excluded and the boards say so.
- Tabs: Global, Friends, This table.
- Reset weekly, with a season badge for the top 10.

### Replays

- Each hand's public timeline (actions, prices, showdown cards) can be replayed in a mini player and shared as a short link or clip.
- A replay contains only public data. Your own folded cards appear in **your** replay only, never in a shared one.

### Privacy and fairness guardrails

1. **Private checks stay with their owner.** "Bluff win", "correct fold" and "bad beat" depend on your own hole cards. Your client computes them from your own cards and stores them in your private ledger. They never feed a public board or anything shared.
2. **Public progression uses public data only.** Hands played, wins, showdown results and net from settled hands.
3. **No volume rewards.** Nothing rewards bigger bets or more chips wagered: test USDC only, and no real value.
4. **Bots never affect progression.** Bots earn nothing and appear on no leaderboard. Missions don't require beating a specific bot.

---

## 7. Technical approach

| Layer | Choice | Why |
|---|---|---|
| Table scene (felt, chart trail, chips, particles, beams, camera) | **PixiJS v8** (WebGL) in one canvas | Glow, particles and hundreds of moving chips at 60 fps; the current Canvas 2D chart would struggle with bloom and trails |
| Cards, seats, HUD, buttons, menus | React DOM plus `motion` | Text, accessibility, focus and layout stay in the DOM |
| Bloom / glow | `pixi-filters` (AdvancedBloom, Glow) | Real neon look |
| Sound | Howler.js with an audio sprite; WebAudio for synth ticks | One file, low latency |
| Haptics | `navigator.vibrate` (Android); no-op on iOS | — |
| State | Same `TableView` from the engine; a new **presentation queue** holds each state long enough for its choreography (`DWELL` in `motion.ts`) | Needed once data comes from chain and can jump |
| Progression | `services/progress` (Node + SQLite for the hackathon), fed only by public settled-hand data from the relayer; private stats in `PlayerLedger` | Keeps private data private |
| Quality tiers | Auto-detect: High (bloom, particles), Medium (glow, fewer particles), Low (no WebGL filters); a settings toggle | Phones and low-end laptops stay smooth |

Asset list:
- Neon sign SVGs.
- Card foil textures.
- Chip sprites (4 denominations × 3 sets).
- Avatar set (12 generated, non-photographic).
- About 20 SFX plus 1 music loop.
- Icon set.

All assets must be original, CC0, or commissioned.

---

## 8. Build plan (in order)

Each phase ends with something you can play.

| # | Phase | Work | Done when |
|---|---|---|---|
| R1 | **Art bible in code** | New tokens and fonts, glass, neon text, icon set, holo card component (all states), chip sprites; restyle `/design/components` | Component sheet looks like the art bible; contrast check passes |
| R2 | **Pixi table scene** | `src/scene/`: felt plus rim, perspective, room backdrop, camera controller, quality tiers; mount under the existing DOM HUD | The empty table renders at 60 fps on desktop and a mid-range phone |
| R3 | **Light-trail chart** | Port the chart to Pixi: core plus bloom line, zone tint, comet head, odometer price, pins, capture slam, window countdown, CLOSE freeze | `/design/chart` playground shows every chart state |
| R4 | **Seats, chips and pot** | Character pods with level rings, BOT visor, spotlight turns; chip arcs, piles, swirl to pot, payout ribbon, rake to house | A full hand on `/play` shows every chip movement |
| R5 | **Hero HUD** | Holo cards with peek, hand dial gauge, new action buttons, pre-action chips, mini XP bar | Keyboard and touch hand play end to end |
| R6 | **Presentation queue and juice** | State pacing; every moment in §5, including win tiers, bluff stamp, bad beat, split, void; reduced-motion path | Every one of the 13 design frames plus the win tiers looks right; reduced-motion run has no movement |
| R7 | **Sound and haptics** | Audio sprite, mixer, music loop, haptics map | Mute, volume and spectator default work |
| R8 | **Game shell** | Splash, hub, quick-play transition, route wipes, wallet restyle | Clean browser → splash → hub → seated in under 30 s |
| R9 | **Progression service** | `services/progress`: XP, levels, missions, achievements, streaks from public results; client-side private checks for bluff, correct fold and bad beat | Unit tests for every XP rule; private checks never leave the client |
| R10 | **Progression UI** | Hand-end XP tally, level-up burst, missions screen, profile, achievement wall, streak flames | A new player levels up within their first 5 hands |
| R11 | **Locker and cosmetics** | Card backs, table themes, chip sets, frames, emote packs, win effects; equip flow | Equipped items show at the table for everyone |
| R12 | **Emotes, leaderboards, replays** | Emote wheel with rate limit; weekly boards (bots excluded); replay player and share link | Second-browser test sees emotes; a replay holds no private data |
| R13 | **Mobile** | Portrait table (chart on top, pods in an arc, HUD bottom sheet), thumb-zone buttons, quality tier Medium | Phone test passes at 360 px |
| R14 | **Polish and tests** | Playwright screenshot set, performance budget (60 fps desktop, 45+ mobile), accessibility pass, docs 06 and 12 updated | Checklist §9 is all green |

**If time is short, cut in this order:** replays → locker variety (keep 1 card back and 1 theme per rank) → leaderboards Friends tab → emote packs → music loop.

**Never cut:**
- Chart trail and capture slam.
- Showdown sequence and win tiers.
- Bluff moment.
- XP and levels.
- Daily missions.
- Bot labels.
- The privacy guardrails.

---

## 9. Verification checklist

- [ ] Five-second test: viewers say "a poker game where the chart is the board", and also "it looks like a game".
- [ ] One full hand shows every moment in §5, at 60 fps on desktop.
- [ ] Reduced-motion run has no camera move, shake, particle or flicker.
- [ ] LONG/SHORT, gains/losses and the turn indicator are readable without colour.
- [ ] Bots carry the BOT visor and badge in every view, and are absent from leaderboards.
- [ ] Replays and leaderboards contain no hole cards except showdown hands; bluff, correct-fold and bad-beat data never leaves the owner's client and ledger.
- [ ] No reward scales with bet size; no purchases; test USDC only.
- [ ] Mobile 360 px: every button reachable with one thumb, Medium quality tier smooth.

---

## 10. Build status

What exists in `apps/web` now. It is a front-end prototype on the dev-only mock engine; nothing here is on-chain.

| # | Status | Notes |
|---|---|---|
| R1 | Done, hub only | Tokens, Unbounded/Inter/JetBrains Mono, glass, neon text, icons, holo cards, rank badge, level ring. These style the hub, the other shell screens and `/design/components`. The table uses its own casino palette and `CasinoCard`. Contrast check not yet run. |
| R2 | Replaced | The casino restyle removed the Pixi scene: `src/scene/`, the camera moves, the shake and the quality tiers no longer exist. The table is an image tilted in CSS on a fixed 1600×1000 stage that scales to fit. 60 fps not measured. |
| R3 | Replaced | The chart is a plain 2D canvas (`src/ui/table/MarketChart.tsx`): a live line, the OPEN baseline, capture markers, a tinted capture window and the OPEN · FLOP · TURN · CLOSE track. Light trail, bloom, comet, sparks, beam and shockwave are gone. The header says "Simulated price" on the practice table. No `/design/chart` page. |
| R4 | Done, simpler | Pill pods with avatar, timer ring, BOT badge, stack and cards. Chips slide to the felt, to the pot and to the winner, and a rake chip goes to the house, all with DOM and `motion`. Level rings, rank badges and streak flames no longer appear on pods. |
| R5 | Done | Casino cards with optional peek mode, needle dial, clock, Fold/Call/Raise with F/C/R, pre-selection by arming Fold or Check, hand-end XP toast. The XP bar is not on the table; it is in the navbar of the other screens. |
| R6 | Partly (win tiers restored in Phase 10) | Win tiers count in big blinds (<5 / 5–15 / >15 BB) and, since Phase 10, have effects again in the casino style (`ui/table/WinBurst.tsx`, `styles/win.css`): a gold glow and chip ribbon, confetti in the table's colours, and a gold flash with coin rain, each ending within `DWELL.settle`. Only the player's own win is celebrated, never a bot's or another player's, and the tier is the only thing the size of a win changes. Under reduced motion only the glow fades; no piece is drawn and no transform runs. Private BLUFF stamp, BAD BEAT, staggered showdown flips, split and void signs. A full presentation queue that paces state jumps was not built; effects are scheduled from state diffs with fixed delays. |
| R7 | Done, deviation | Sounds are **synthesized with WebAudio** (no audio files exist to license) instead of a Howler sprite. Mixer: mute, effects, music (off by default), saved locally. Vibration on supported phones. |
| R8 | Done | Boot splash (once per session), hub with Quick Play and table size, wipe into the table, nav across screens. Wallet restyle not done (no wallet yet). |
| R9 | Service built, local only (Phase 10) | `src/game/progression.ts` holds XP, levels (100 × level^1.4, cap 50), ranks, missions, achievements and cosmetics. `services/progress` (Phase 10) reads only public `Table` and `Hand` data on the PER without logging in, counts each settled hand once from `Hand.lastResult` (hand played, win, showdown win; void hands give nothing; bet and pot size never count), and serves `GET /leaderboard` (people only) and `POST /player`. Bots are told apart by the program's seat flag, which only the bot operator's co-signature sets, never by name; a wallet it cannot place is neither counted nor ranked. Missions, achievements, streaks and "first hand of the day" still live in the dev-only browser store. Private flags (bluff, correct fold, bad beat) are computed on the client from the viewer's own cards and stay on that device. 6 unit tests; run locally against house table 7. Not hosted. |
| R10 | Done | XP tally, level-up toast and sound, missions screen with claim and chest pop, profile with private-only tiles, achievement wall, daily streak. |
| R11 | Partly | Three card backs (House Black, Solana Silk, Gold Foil) and three table themes (Emerald, Burgundy, Midnight Felt) can be equipped and change the table. The back shows on your own cards only. Win effects and avatar frames say "Coming soon" and cannot be equipped, including as mission rewards. Chip sets are not built. Nothing is visible to other players because there is no server. |
| R12 | Partly | Fixed emote set with a 3 s cooldown; labelled bots sometimes emote after winning. The leaderboard uses the progress service when `NEXT_PUBLIC_PROGRESS_URL` is set (all time, XP, people only) and otherwise shows **sample data**, labelled as such. Replays were cut in Phase 10 (lowest priority). Weekly boards not built. |
| R13 | Done, local (Phase 10) | A phone layout with its own geometry up to about 900 px wide (or under 500 px tall), not a scaled stage: HUD plates, compact pods with BOT badges, chart, pot and board prices, and a fixed bottom dock with your cards, hand meter, turn clock and 52 px buttons; landscape puts the dock on the right. Safe-area insets respected. Same layout for practice, live and spectator (no dock). Checked at 360×640, 390×844 and 412×915 in both orientations for practice, all 13 frames and every live banner, and in a live hand on devnet at 360×640 by touch. Raise presets and a slider were not built: the game is fixed limit, so a raise has one size. Not yet tried on a real phone. |
| R14 | Partly (Phase 10) | Accessibility pass done: WCAG AA contrast (axe-core plus a pixel check where axe cannot decide), visible focus on every control, a full hand by keyboard, turn and result in a polite live region, reduced motion means fades only, sound off until turned on. Layout checks in Playwright (practice and design frames only; no screenshots of live tables). Docs 06 and 12 updated. No performance budget measured. |

**Table page restyled to the owner's casino mockup.** The game page no longer uses the neon table. It now has: the elevated SOL/USD chart panel on top (price axis, green above OPEN and red below, capture markers, live price and window countdown in the header), opponents in a row of pods, the owner's racetrack table image (`apps/web/public/table/racetrack.png`, tilted in CSS) with the pot and the four board prices, the private panel (cards, hand, position meter vs. OPEN, turn timer) and gold/leather action buttons. The Pixi board, camera moves, shake, confetti, coin rain and quality tiers were removed with it (`pixi.js` and `pixi-filters` uninstalled). The hub and other screens still use the neon style.

**Chart and seats revised.** The chart is now larger (1200×372 stage units) and drawn as 1-second candlesticks with a right price axis, gold OPEN line and tags, LONG WINS / SHORT WINS zones, a striped capture zone up to the next capture, chip tokens at each capture and a street track (OPEN · FLOP · TURN · CLOSE) with a window countdown bar in the header. Opponents sit around the rail (left, top, right) instead of in a row. The hero panel uses the earlier hand dial (needle gauge) for the private live meter.

### Hero station and buttons in the board theme

- The hero panel uses the table's emerald felt, a brass border and a leather-rail outline. The name tab is a brass plate.
- The needle dial is drawn in brass, with green and red for up and down. The turn ring sits in a felt bezel.
- The action buttons sit in a leather tray: Fold in burgundy leather, Check / Call in emerald felt and Raise in polished gold, all with brass rims.

### Chart back to a classic line

- The candlesticks are replaced by a classic live line against the OPEN baseline. The line is muted before OPEN and cream after it, with a light green fill above the baseline and red below.
- All glow is removed: from the line, the OPEN line, the chips, the capture marker, the street track and the countdown bar. The capture window is now a flat tint with a solid gold marker, without stripes.

### Minimal chart box and no navbar on the game page

- The chart is one minimal box. The header is a single line: the SOL/USD price, the change since OPEN, the four captures (OPEN · FLOP · TURN · CLOSE) and the price source. A gold hairline counts down each capture window.
- Inside the box: a thin live line, a dashed OPEN baseline, small dots at captures and a faint fill above and below OPEN. There are no chips, glows, pulses or vertical grid lines.
- On /play the navbar is replaced by a game HUD over the full-height table. Top-left is a placard with the home coin, "Practice table", the hand number and blinds, and a badge for the price source ("SIMULATED PRICE" here, "DEVNET" only on a live table). Top-right are the balance (labelled practice chips here) and round icon buttons for fairness, emote and settings. The chart sits lower, below the HUD. The "Miss next capture" demo button appears only with `?demo`.

### Hub navbar in the casino style

- The navbar has a gold coin logo with the "BLUFFEX" wordmark and a "SOL chart poker" tagline. Navigation links are uppercase text with a gold underline on the active page.
- On the right: the DEVNET · TEST USDC label, a level coin with a gold XP bar, Settings and a gold PLAY button. A brass hairline that fades at both ends runs along the bottom.
- The chart box is framed like the table's inner rail: an outer bronze line, a green band with six emerald gems centred in brushed bronze plates (two at the top, two at the bottom, one on each side), an inner bronze line, then a dark felt inset for the chart. During a capture window the inner line brightens slightly. The HUD's right placard holds the balance and the fairness, emote and settings icon buttons; the settings icon is now sliders and fairness has an info icon.

### Hero console (three columns)

- The private panel and the action buttons are now one wide, short emerald console in a brass frame, in a single row: your two cards (slightly shorter than the standard large card, fanned, the right one overlapping the left), the needle dial, a clock, then the three action buttons stacked top to bottom (Fold, Check / Call, Raise) in their own leather tray with a brass hairline. The hero's dealer button sits just above the console on the left.
- Text is kept to a minimum: one short caption under each of the cards, dial and clock, all on the same baseline. Cards: a lock icon plus your hand ("SHORT 5×"), "YOUR CARDS" before they show, "FOLDED" after a fold; the lock stands in for "Only you can see this". Dial: only the live % (green or red), "—" before OPEN. Clock: the seconds in the ring, and under it what they count: "YOUR TURN" (gold, red under 2 s), the capture the chart window is waiting for (OPEN, FLOP, TURN, CLOSE), the name of the player acting, or "NEXT HAND"; nothing when idle or folded. Keyboard hints are gone from the buttons (F / C / R still work).
- When it isn't your turn, Fold and Check arm a pre-selection (check/fold, check) instead of separate chips. They stay dimmed until armed; an armed button gets a gold outline.
- The YOU plate (stack, blind, last action, net) sits centred on the top edge.

### Opponent seats

- On desktop, opponents are placed by how many are seated, not by seat number: one sits across the table, two sit on the left and right sides, three sit left, top and right. Empty seats leave no gap.
- Each opponent is a compact pill: the avatar (with its timer ring) on the left, the name, BOT badge and stack on the right.
- Their two cards sit fanned above the pill, mirror-tilted, with the lower edge tucked behind the pill's top edge. At showdown the cards rise clear of the pill and open up so both values read.
- Seats on the top rail sit just under the chart, so their cards are a little smaller and tucked deeper to stay clear of it.
