# 02 · Game rules

These rules are the source of truth for the program's rules module and for `fixtures/demo-hands.json`. Amounts are test USDC; the program uses integer base units (1 USDC = 1,000,000).

## Table

- **Seats:** 2–4. A hand needs at least 2 dealt-in players.
- **Sitting down:** you bring exactly **30 USDC** from your private balance as your table stack.
- **Minimum to be dealt in:** **24 USDC**, the most one player can put into one hand (see "Why no all-ins"). A hand that leaves you with less sits you out; top up to 30 and choose to sit in again (G24).
- **Changing your seat:** you may sit, top up or leave at any moment when your seat is not in the current hand and has not submitted entropy for it (doc 03). Leaving returns your stack to your private balance.
- **Sitting out:** two timeouts in a row sit you out, and so does missing the start of two hands in a row (no entropy submitted, G23). You come back only by choosing to sit in again. After 5 minutes of sitting out, anyone may remove you; your whole stack goes back to your private balance.
- **Bots:** labeled seats run by the operator with their own wallets and test USDC (doc 04).

## The deck

20 position cards, two copies of each:

| Long | Short |
|---|---|
| Long 1×, Long 2×, Long 3×, Long 4×, Long 5× | Short 1×, Short 2×, Short 3×, Short 4×, Short 5× |

Long cards count positive, Short cards negative. Each hand uses a freshly shuffled deck (doc 03).

## Your hand

You get 2 cards. Your hand is their **sum**, a net position from Short 10× to Long 10×:

| Cards | Hand |
|---|---|
| Long 5× + Long 4× | Long 9× |
| Long 3× + Short 1× | Long 2× |
| Long 3× + Short 3× | Flat (0) |
| Short 4× + Short 2× | Short 6× |

Odds per 2-card hand (190 equally likely pairs): same direction about 47%, mixed about 53%, Flat about 10.5% (20 pairs), Long 9× or more / Short 9× or more about 2.6% each.

## Blinds and button

- The **button** moves one dealt-in seat clockwise each hand.
- **3–4 players:** small blind (0.5) is left of the button, big blind (1) left of that. Pre-flop, the first to act is left of the big blind. After the flop, the first to act is the first active player left of the button.
- **Heads-up (2 players):** the button posts the small blind and acts first pre-flop, last after the flop.

## Betting (fixed limit)

| Round | Bet size | Max bets in the round |
|---|---|---|
| Pre-flop | 1 | 4 (the big blind counts as the first) |
| Flop | 1 | 4 (a bet and 3 raises) |
| Turn | 2 | 4 |
| River | 2 | 4 |

Actions on your turn: **fold, check** (only if nothing to call), **call, bet** (if nobody has bet), **raise** (if fewer than 4 bets this round). A round ends when every player still in has acted and all have put in the same amount.

**Timer:** 6 seconds per action. On timeout you check if you can, otherwise you fold. Two timeouts in a row sit you out after the hand.

**Uncalled bet:** if everyone folds to a bet, the uncalled part goes back to the bettor before the pot is awarded.

### Why no all-ins

Max per player per hand: pre-flop 4 + flop 4 + turn 8 + river 8 = **24**. Everyone dealt in has at least 24, so nobody can run out of chips mid-hand. No all-ins and no side pots.

## The board: the live SOL price

| Step | What happens |
|---|---|
| Deal | Cards dealt privately |
| Pre-flop betting | Price not yet locked |
| **Open** | Opening price **P0** captured right after pre-flop betting ends |
| **Flop** | Chart runs 5 s → price **P1** captured → flop betting |
| **Turn** | Chart runs at least 5 s more → price **P2** captured → turn betting |
| **River** | Chart runs at least 5 s more → **closing price P3** captured → river betting |
| Showdown | Each remaining player's client reveals their two cards within 5 s; revealed hands are scored |

The chart is live the whole hand. P0 and P3 decide the winner, unless a player cashes out at P1 or P2 (see "Cash Out"). Capture timing is defined in doc 03.

## Winning

- **Everyone else folds:** the last player wins the pot. Their cards are not shown.
- **Showdown:** after river betting, each remaining player has 5 seconds to reveal their cards. The client does this by itself. Each revealed hand scores `net position × (P3 − P0)`, or `net position × (P_lock − P0)` if the player cashed out (see "Cash Out"). Highest score wins.
  - Example: P0 = 150.00, P3 = 149.80. Short 4× scores −4 × −0.20 = **+0.80**; Long 2× scores 2 × −0.20 = −0.40.
- **Mucked hands:** a remaining player who does not reveal in time is mucked. They get no score and cannot win, even with the best hand. Their cards are not shown. If **nobody** reveals, the hand is void.
- **Ties** split the pot equally. Indivisible base units go to the first tied player to the left of the button (clockwise, starting after the button).
- If P3 equals P0, every revealed hand that did not cash out scores 0.
- Folded hands are never revealed.

## Cash Out

Your two cards are a position; Cash Out lets you trade it. During **flop** and **turn** betting, each player still in may secretly lock their score at the price just captured, P1 on the flop or P2 on the turn, instead of riding to the close P3.

- **Every action carries a choice.** Each flop and turn action you take (fold, check, call, bet, raise) also sends a sealed choice: hold or lock. Locking costs nothing and moves no chips. Nobody can tell a lock from a hold, because the choice is hidden inside a commitment sent with every action (doc 03, "Cash Out").
- **Your latest action on a street decides that street.** If you act twice on the flop, the second choice replaces the first.
- **The earliest lock counts.** A lock on the flop fixes your score at P1, whatever you choose on the turn. A lock on the turn, with none on the flop, fixes it at P2.
- **The clock holds.** If the clock acts for you (see "Timer"), that street counts as hold. It never undoes a lock in a hand you are still in: you act twice on a street only when someone bet or raised after you, and then the clock folds you.
- **Acting later is an advantage.** A lock pays the captured price (P1 or P2), but the chart keeps moving while the others act, so a player who acts later has seen more of the move before choosing. This is positional advantage, as in poker: it passes around with the button, and the 6-second timer limits it. Doc 03 has a rough size.
- **You stay in the hand.** A locked player keeps betting, raising and calling as usual, and can still fold.
- **Score:** `net position × (P_lock − P0)`, where P_lock is P1 or P2 for the earliest street you locked on, else P3. Highest score wins, exactly as before. Ties, rake, uncalled bets and void hands are unchanged.
- **What others learn:** your choice opens only when you reveal at showdown, and the result then shows "cashed out at FLOP" or "at TURN". A player who folds, mucks or wins without a showdown never shows their choice.

Example (fixture hand H8): heads-up, You hold Long 2× + Long 1× = Long 3×, Alex holds Short 1× + Short 1× = Short 2×. P0 150.00, P1 150.40. On the flop you bet and lock. P2 149.90, P3 149.70. Held to the close, your Long 3× would score 3 × −0.30 = −0.90 and lose to Alex's −2 × −0.30 = +0.60. Locked at the flop, you score 3 × +0.40 = **+1.20** and win. On the river Alex bets, you raise knowing your score is fixed, Alex calls: pot 12, rake 0.60, you receive 11.40 (net +5.40).

Fixture hands H8–H12 cover a flop lock that wins, a turn lock that loses to a holder, a lock that ties a holder (the pot splits), a locked player who mucks and a fold win by a locked player (in the last two, the choice is never shown).

## Rake

- **5% of the pot**, rounded down, **capped at 1 USDC**, paid to the house vault.
- **No flop, no drop:** no rake if the hand ends before P1 is captured.
- Uncalled bets returned to the bettor are not raked.

## Void hands

A hand is void if any price capture fails (doc 03), or if nobody reveals at showdown. Every player gets back exactly what they put in, there is no rake, and no cards are shown.

## Worked example (fixture hand H1)

Three players, 30 USDC each. Seat 0 (You) on the button, seat 1 (Alex) small blind, seat 2 (Sam) big blind.

| Street | Price | Actions | Pot |
|---|---|---|---|
| Pre-flop | — | You call 1 · Alex raises to 2 · Sam calls · You call | 6 |
| Flop | P0 150.00 → P1 150.40 | Alex bets 1 · Sam calls · You raise to 2 · Alex calls · Sam folds | 11 |
| Turn | P2 150.10 | Alex checks · You bet 2 · Alex calls | 15 |
| River | P3 149.80 | Alex checks · You check | 15 |

Showdown: You Short 3× + Short 1× = Short 4× scores +0.80; Alex Long 1× + Long 1× = Long 2× scores −0.40. You win. Rake 0.75. You receive 14.25 (net +8.25), Alex −6, Sam −3. Sam's cards are never shown.
