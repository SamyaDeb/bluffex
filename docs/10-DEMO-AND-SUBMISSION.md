# 10 · Demo and submission

## Pitch

**"Dealt a position, then trade it: cash out in secret, and bluff about whether you already banked."**

Short version: Bluffex is poker where the board is the live SOL chart. You are dealt a hidden position, the SOL price is the flop, turn and river, and on the way you can lock your score in secret and keep betting as if you had not. Hands are dealt with MagicBlock VRF, hidden in the Private Ephemeral Rollup, priced by MagicBlock's feed, and every bet is a free transaction signed by a session key.

Say this before anyone asks: **"The market never pays you. You win the other players' chips, and the chart decides who has the best hand."**

Do not say that the game has no latency edge, that privacy is absolute, or that bots cannot cooperate. The README's "Known limits" has the accurate wording.

## Video script (about 90 s)

Record on the live URL. Two browser windows side by side: you on the left, a friend or a second wallet on the right. Bots keep their BOT label in the shot.

| Time | Picture | Voice |
|---|---|---|
| 0–6 s | Title card, then the chart moving | "This is poker where the board is the SOL chart." |
| 6–18 s | Clean browser, **Play now**, the deal. Two cards turn: `Short 3×`, `Short 1×` | "No wallet app and no SOL. I'm dealt a position nobody else can see: short four." |
| 18–28 s | Flop price arrives, first bets | "The live price is the flop. It fell, so I'm ahead, for now." |
| 28–48 s | On the turn: switch on **Cash out**, then check. Your panel shows the locked score. Cut to the right window: only "check" | "So I cash out, in secret. My score is locked at this price. All they see is a check." |
| 48–58 s | River price moves against you. You bet anyway | "Now the chart turns on me. It doesn't matter, and they don't know that. I bet." |
| 58–68 s | Showdown, "cashed out at TURN", chips slide | "They call, thinking I'm beaten. I banked it on the turn." |
| 68–76 s | Right window: the second wallet tries to read your cards and gets nothing | "Until then, nobody could read my cards or my cash-out. They live in MagicBlock's private rollup." |
| 76–84 s | Withdraw, the receipt, the payment on the explorer; then the moment card in the Collection | "The winnings go to my own wallet, on chain. So does the moment." |
| 84–90 s | "Built on MagicBlock", the live link | "Bluffex. Play the market, then bluff about it." |

The river must move against you and the opponent must call, which cannot be planned. Record several hands and keep the best. If the opponent folds, use this instead for 58–68 s: "They fold, and they'll never know I had already banked it."

**For 68–76 s,** from `tests/devnet`: run `privacy.ts`, or show the second browser's network tab while it reads your `HoleCards` account and gets `null`. Never film a key file, a terminal with a login token, or `~/.config`.

## Submission form text

Replace the three capitals before sending: `LIVE_URL`, `VIDEO_URL`, `REPO_URL`.

**Name:** Bluffex

**One line:** Poker where the board is the live SOL chart. Cash out in secret, then bluff about whether you already banked.

**Description:**

> Bluffex deals you a hidden trading position. The live SOL price is the flop, turn and river, and you bet against the other players on who is holding the best position. On the flop and turn you can lock your score in secret. Your action looks the same either way, so the table has to guess whether you have already cashed out.
>
> Why it needs MagicBlock: cards and cash-outs stay private in a Private Ephemeral Rollup; VRF mixed with every player's own randomness deals the cards; MagicBlock's price feed is the board; session keys and the rollup make each bet free and take a fraction of a second; and Hydra cranks run the hands.
>
> Play it in the browser with no wallet app and no SOL. Winnings are paid to your own wallet on devnet, and a big hand can be claimed as a Metaplex Core card. People are ranked on-chain by net winnings per hand, bots excluded.
>
> Tested on devnet: a privacy suite of 18,598 checks from 19 observers found no private data readable by anyone else, and bots completed 500 hands on three tables at once with none stuck and every chip accounted for. Devnet and test USDC only. Known limits are in the README.

**Links:** live https://bluffex.vercel.app; video `VIDEO_URL`; code https://github.com/SamyaDeb/bluffex; program `EJZmqyf34uHSM6YM4gSD8srUXFKyv7RmedZbP7ti1PJT` (devnet).

## Before submitting

- [ ] The live URL plays in a clean browser and on a phone, with bots at the tables
- [x] The program on the chain is the build in the repository (`tests/devnet/season.ts check`)
- [x] Privacy suite passed and the soak completed its 500 hands on that program (one cancelled deal, explained in `bot-soak.json`); their numbers are in the README and above
- [ ] `LIVE_URL`, `VIDEO_URL` and `REPO_URL` replaced everywhere: `grep -rn "LIVE_URL\|VIDEO_URL\|REPO_URL" README.md docs`
- [x] A licence file is in the repository
- [ ] The video shows no key, token or private path

## Publishing the repository

The owner commits and pushes; agents never do. `.gitignore` already leaves out `.env`, `node_modules`, `target` and builds. `reports/` and `research_notes/` are strategy and competitor notes, so the commands leave them out. Drop that line to publish them.

```bash
git init -b main
printf 'reports/\nresearch_notes/\n' >> .git/info/exclude
git add -A
git status --short | head -50        # look before committing: no .env, no key file
git commit -m "Bluffex: poker on the live SOL chart, on MagicBlock's Private Ephemeral Rollup"
gh repo create bluffex --public --source . --push
```

## During judging

| When | Do this |
|---|---|
| A few times a day | Open `<services origin>/health`. `status` must be `ok`, `stuck_hands` 0 and `open_tables` 3. `new_players_covered` says how many more players the sponsor can pay for |
| A process is down | `<services origin>/up` names it. The supervisor restarts a crashed process by itself, so look at the host's log if `restarts` keeps rising |
| Everything is down | Restart the service on the host. It finishes the bots' hands first and may take up to two minutes. Hands continue meanwhile, because the cranks run on MagicBlock's side |
| `sol_status` is not `ok` | Send devnet SOL to the sponsor (`8GsdUDENdKB7LPhNuNN2sF46y8GqU3fuSPAUT6j13fHc`) or the faucet payer (`HpMvcg28Z1Jj5WHYLX8TmntqQt5dFgr7YFKhzzTHD3P2`), whichever is low under `sol`. About 0.0115 SOL covers one new player |
| Something is wrong with the game | From `tests/devnet`, on the machine that holds the admin key: `node --import tsx season.ts pause`. Running hands finish, and withdrawals still work. `season.ts unpause` starts the game again |
| MagicBlock or the feed is down | Nothing to do. The site shows a banner, and a hand without a price refunds everybody |
