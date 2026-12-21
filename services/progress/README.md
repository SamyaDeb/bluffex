# Progress service

XP, levels and an XP board of people, counted from public settled hands. The season ranking by net test USDC is not here: the program keeps it, and the web app reads it from the chain (doc 07, "Season"). Devnet and test USDC only. Local only so far: it is not hosted.

| Start | Needs | What it does |
|---|---|---|
| `pnpm start` | `RELAYER_STATE_DIR` (where it keeps `progress.json`) | Reads each table's `Table` and `Hand` accounts on the PER without logging in, counts every settled hand once from `Hand.lastResult`, and serves the results |

It holds no key and never logs in, so it can only read what anyone can: wallets in seats, the bot flag, and each hand's public result. It never reads cards, ledgers or entropy.

## Settings

| Name | Default | Meaning |
|---|---|---|
| `PER_RPC` | devnet-tee | The PER |
| `PROGRESS_TABLES` | every open table | Table ids to count, comma-separated |
| `PROGRESS_POLL_MS` | 1500 | How often it reads the tables |
| `PROGRESS_PORT`, `LISTEN_HOST` | 8790, `127.0.0.1` | Where it listens |
| `ALLOWED_ORIGIN` | `http://localhost:3000` | The web app's origin (CORS) |
| `RELAYER_STATE_DIR` | required | Keep it between restarts: what was counted lives there |

The web app uses it when built with `NEXT_PUBLIC_PROGRESS_URL=http://127.0.0.1:8790`; without it the leaderboard shows sample data, labelled so.

## Rules

- **XP** per hand, from public data only: 5 for a hand played, 10 for a win, 5 more for a win at showdown (the app's values in `apps/web/src/game/progression.ts`). A void hand gives nothing. The size of a bet or pot never counts.
- **Bots** are told apart by the program's seat flag, which only the bot operator's co-signature sets; never by name. A wallet once flagged as a bot is never ranked. A wallet seen neither as a bot nor as a person (it left before the hand was read, and was never seen seated) is neither counted nor ranked.
- **Private results** (bluff wins, good folds, bad beats) need the player's own cards; they stay on the player's device and are not counted here. Missions, streaks and "first hand of the day" stay in the browser too, so this service keeps no times.

## Endpoints

- `GET /leaderboard`: `{ players: [{ wallet, xp, hands, wins, showdownWins, level, rank, place }] }`, people only, at most 50.
- `POST /player` `{ "wallet": "<address>" }`: one wallet's XP, level, rank and place; `{ bot: true }` for a bot.
- `GET /health`: passes made, tables and people counted; 503 if it cannot read the tables.

## Check

`pnpm test` (rules, with made-up results). Logs are one JSON object per line: `listening`, then `counted` for each hand with the wallets counted, the bots left out and any wallet it could not place.
