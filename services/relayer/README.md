# Relayer

Five small services, the bots and a host that runs them all. Each is its own process with its own key, runs on its own, and can be stopped without harming a hand. Devnet and test USDC only.

| Process | Start | Needs | What it does |
|---|---|---|---|
| Crank backup | `pnpm crank` | no key (makes a throw-away one) | Sends `advance` when a step is overdue or a price is due; restores a missing crank; evicts seats sat out past the table's eviction time |
| Faucet | `pnpm faucet` | `FAUCET_SIGNER_REF` (mint authority, holds no SOL), `FAUCET_PAYER_REF` (SOL) | 100 test USDC, once per hour per wallet, five times per hour per IP |
| Sponsor | `pnpm sponsor` | `SPONSOR_SIGNER_REF` (SOL) | Pays the rent of players' base accounts and of tables players create (G28), delegates those tables, pays out withdrawals, closes expired session tokens |
| Health | `pnpm health` | nothing | `GET /health`, public facts only |
| Bot signer | `pnpm bot-signer` | `BOT_OPERATOR_REF`, `BOT_WALLETS`, `BOT_SIGNER_SOCKET` | Co-signs `sit_bot` for listed wallets |
| Bot (one per seat) | `pnpm bot` | `BOT_DIR`, `BOT_TABLE`, `BOT_SIGNER_SOCKET` | Plays one seat |

Run the commands in this folder. No process may hold the admin or upgrade key; each checks at the start and refuses.

## Settings

Keys are never values, only references: `NAME=file:/absolute/path.json`, mode 600, outside the repository.

| Name | Default | Meaning |
|---|---|---|
| `SOLANA_RPC`, `PER_RPC` | public devnet, devnet-tee | RPC URLs |
| `RELAYER_STATE_DIR` | required | Limits, locks and step counts. Keep it between restarts: the faucet's limits live there |
| `LISTEN_HOST` | `127.0.0.1` | Address of the HTTP services |
| `FAUCET_PORT`, `SPONSOR_PORT`, `HEALTH_PORT` | 8787, 8788, 8789 | Ports |
| `ALLOWED_ORIGIN` | `http://localhost:3000` | The web app's origin (CORS) |
| `TRUSTED_PROXY_HOPS` | 0 | How many of your own proxies stand in front. At 0, `X-Forwarded-For` is ignored |
| `LIMIT_PER_WALLET` (sponsor), `LIMIT_PER_IP` | 1, 5 | Requests per hour; the sponsor counts each kind apart. Five per IP so players on one network can all join |
| `FAUCET_HOURLY_CAP`, `SPONSOR_HOURLY_CAP` | 60, 120 | Everybody together, per hour |
| `TABLE_LIMIT_PER_WALLET`, `TABLE_LIMIT_PER_IP`, `TABLE_HOURLY_CAP` | 1, 2, 6 | Sponsored tables (G28), per hour. A table costs the sponsor about 0.0405 SOL, as much as 3.5 new players |
| `TABLE_RESERVE_SOL` | 0.05 | A table is paid only if this much SOL above `SOL_FLOOR` stays, so tables never use up what new players need |
| `SOL_FLOOR` | 0.01 | Below this many SOL the payer stops |
| `INSTANCE` | `crank` | Name of this crank backup; give each its own |
| `OVERDUE_MS` | 1000 | How late a step must be before the backup takes it |
| `HEALTH_BALANCES` | none | `name=address,…` whose SOL to show. Name them `sponsor` and `faucet` to get `new_players_covered` and `sol_status` |
| `HEALTH_LOW_PLAYERS` | 10 | `sol_status` is `low` when the SOL covers fewer new players than this |
| `SPONSOR_LAMPORTS_PER_PLAYER`, `FAUCET_LAMPORTS_PER_PLAYER` | 11448583, 764475 | What one new player costs each payer, measured on devnet |
| `BOT_SEAT`, `BOT_DEPOSIT_USDC` | 0, 100 | Preferred seat; how much to move to the private balance at a time |
| `BOT_MAX_PER_TABLE` | 2 | A bot does not sit when this many bots are seated, and the bot in the highest bot seat leaves when there are more |
| `BOT_ONLY_WITH_HUMANS` | 1 | Sit only while a person who is not sat out is seated; leave between hands when none is. Set 0 for bot-only soaks |
| `SESSION_SECONDS`, `AUTH_SECONDS` | 6 h, 12 h | Session length (at most 7 days); how often to log in again |
| `FAUCET_URL`, `SPONSOR_URL` (bots) | local ports | Where the bot finds them |

`tests/devnet/setup-relayer.ts` creates the keys and bankrolls once; `tests/devnet/stack.ts` shows every process started with exactly what it needs.

## House tables

A house table is a table the operator made (tables 30, 31 and 32 on devnet) with two bots configured for it (`BOT_TABLE`, `BOT_SEAT` 2 and 3). The bots sit when a person sits and leave when no active person is left, so seats 0 and 1 stay free for people and nobody waits behind a bot-only hand. For more house tables, make more tables and give each two bot processes; list their ids in the web app's `NEXT_PUBLIC_HOUSE_TABLES`. When every house table is full, Play now says so and offers Create table.

Sessions made by the web app last 24 hours. The sponsor's one session per wallet per hour therefore only stops a player who renews within the hour of the last one.

## Hosting

`pnpm host` (`src/host.ts`) runs everything above, plus `services/progress` and `services/moments`, on one always-on host: two bots per house table, each process with only its own settings, restarted when it ends (after 1 s, doubling to 30 s). One proxy is the only public door. The root `Dockerfile` packs it (image never built). It is hosted without Docker, see "On the VPS".

| Public path | Goes to |
|---|---|
| `/faucet/…`, `/sponsor/…`, `/progress/…`, `/moments/…` | that service, prefix removed. The web app's `NEXT_PUBLIC_FAUCET_URL` is `<origin>/faucet`, and so on |
| `/health` | the health service (503 when no hand can be played). `NEXT_PUBLIC_HEALTH_URL` is `<origin>/health` |
| `/up` | the host itself and its restart counts. Use this one for the platform's own check, so an outage of the PER does not restart the host in the middle of a hand |

| Setting | Meaning |
|---|---|
| `HOUSE_TABLES` | Table ids. Bots 1 and 2 sit at the first, 3 and 4 at the second, and so on |
| `ALLOWED_ORIGIN` | Exactly the web app's origin. Also gives new cards their metadata address |
| `TRUSTED_PROXY_HOPS` | Proxies of the platform's edge **plus one** for this proxy. Measure it: set `LOG_HOPS=1` once and read `entries_before_this_proxy`, sent with and without a forged `X-Forwarded-For` |
| `TRUST_SAME_HOST` | Set by the host itself. A direct call from this machine with no `X-Forwarded-For` is one of our bots: not limited per address (six bots share one), still per wallet and per hour. The proxy always adds the header, so nobody outside can look like that |
| `DATA_DIR` | The persistent volume (`/data`): limits, counts, cards, each bot's folder. One host per volume |
| `KEYS_DIR` | Key files, mode 600, on a disk that ends with the host |
| `SECRET_FAUCET`, `SECRET_FAUCET_PAYER`, `SECRET_SPONSOR`, `SECRET_BOT_OPERATOR`, `SECRET_MOMENTS_OPERATOR`, `SECRET_BOT_<n>_WALLET`, `SECRET_BOT_<n>_SEAL` | The text of a key file, from the platform's secret store. Written to a private file at the start, never passed on or logged. Leave out what is mounted as a file already |

The host refuses to start if any key is the admin or upgrade key. At the start it clears the lock files of the faucet and sponsor: after a restart a process id can be reused, and an old lock would then block them. That is safe only because one host owns the volume.

### On the VPS

`deploy/vps/setup.sh` installs or updates the host on a VPS it shares with another app, as two systemd units under the user `bluffex` (no login, no sudo, no docker, no way into the other app's files or private networks; at most 3 GB of memory and one CPU). No port is opened: `bluffex-tunnel` dials out to Cloudflare.

- Update: upload the files of `tests/web/stage-host.sh` as `app/`, with `setup.sh` and `settings.env` (`ORIGIN`, `HOUSE_TABLES`, `TRUSTED_PROXY_HOPS=2`, measured), then `sudo bash setup.sh`. Bots finish their hand first. The tunnel keeps running.
- The public address: `curl 127.0.0.1:18081/quicktunnel` on the server. It is new after a restart of `bluffex-tunnel` or of the server; build and publish the web app again with the new address. A named tunnel on a domain ends that.
- Logs: `journalctl -u bluffex`. Never run these bots elsewhere at the same time.

## Stop

- `kill <pid>` (SIGTERM) or Ctrl-C. A bot plays its hand to the end and leaves its seat first, which can take a minute.
- `kill -9` is safe too. Hands go on: the Hydra crank needs no backup, and a dead bot times out, folds and is sat out. A restarted bot takes its old seat again.
- To shut a table down: stop the bots, then the crank backups, then let the host call `cancel_crank`. While two seats can play, a backup restores a cancelled crank.

## Check

- All: one JSON object per line on stdout. Nothing private is logged; errors from other software appear by name only, because they may contain a login token.
- Crank backup: `watching`, then `started`. `<INSTANCE>-counts.json` in the state folder counts the steps it did and the steps the crank (or anyone else) did. A step counts as its own if its `advance` landed in the 10 ms slot of the change, so about one in 26 of those may really be the crank's.
- Faucet and sponsor: `listening`. 429 means a limit (see `Retry-After`), 503 the cap or the SOL floor, 409 that the program would refuse.
- Health: HTTP 200 and `"status":"ok"`, or 503 and `"down"` if the PER is unreachable, the price is older than 5 s, or a hand is stuck.
- Bot: `ready`, `sat`, then `entropy` and `acted` every hand.

## Rules

- Any number of crank backups may run. Only one faucet and one sponsor may run per state folder: they count in memory and hold a lock. The lock covers one machine only.
- A bot's folder (`BOT_DIR`) holds its wallet, session key and sealing key. Back it up: the wallet holds its funds, and without the sealing key it cannot open the hand it is in.
- The bot that sits down needs the operator's signature, which labels the seat as a bot. Bots never see that key.
