# Game program: local test results

Everything here ran in MagicSVM, in process, on one machine. It proves program logic only. Nothing in this file happened on devnet. Devnet results are in `evidence/devnet/first-hand.json` and `phase6-probes.json`.

| Suite | Result |
|---|---|
| Rust unit, fixture, property, cross-check, seal and conversion tests (`cargo test`) | 63 of 63 pass (6 of them for the season: sizes, sums, saturation, replacement, a flood of new wallets, a list full of qualified players) |
| `tests/magicsvm` custody | 13 of 13 pass |
| `tests/magicsvm` tables and deal | 18 of 18 pass (Cash Out: `Hand` is 1,032 bytes) |
| `tests/magicsvm` whole hands | 21 of 21 pass (Cash Out: fixture replay with commitments, wrong choice, stale count, clock holds, one commitment size, next deal forgets) |
| `tests/magicsvm` season | 6 of 6 pass. The season is also checked after every transaction of the other suites |
| `tests/magicsvm` crank control, idle seats, short stacks (G22–G24) | 10 of 10 pass; the first version of these tests failed 9 of 9 on the program before the fix |
| Spike suite with the changed dependency line | 14 of 14 pass (not rerun for Cash Out) |

The chip equation of doc 03 (G18) is checked after every transaction the tests send.

Program binary with the season: 906,800 bytes, sha256 `cc2d32e327b4ae7ffeb1b996d186878ddde3dcf9cb5c0c3c955aae9f5f8e5c06`. With Cash Out only: 896,264 bytes, sha256 `66c3d9ebba8c878f83504f177d814190f8329d3281b5357a54d78db0e88eac50` (sBPF v3, platform-tools v1.58). Before Cash Out it was 888,832 bytes, sha256 `2244b82fe4fe38e0552049752068f276a2391864c0f5e00e3730ab255ecdfa1b`; before G22–G24, 883,704 bytes.

## Compute, 4 seats

| Step | CU |
|---|---|
| Deal callback, 4 seats (3 seats, 2 seats) | 50,521 (44,351, 38,152) |
| `advance`, nothing due | 29,841 |
| `advance`, start hand | 30,232 |
| `advance`, request deal | 36,153 |
| `advance`, deal timed out | 29,844 |
| `advance`, give up seeding | 30,019 |
| `advance`, action timed out | 30,913 |
| `advance`, capture P0 / a later price | 30,546 / 30,557 |
| `advance`, void | 30,906 |
| `advance`, settle a showdown | 31,872 |
| `advance`, settled to waiting | 29,845 |
| `act` (3 seats), with the Cash Out commitment | 14,613–14,652 (13,678 before) |
| `reveal` (3 seats), opening the commitments | 14,553–14,556 (12,979 before) |
| Deal callback / capture / settle, Cash Out build (hand suite) | 45,255 / 31,464 / 32,851 |
| `schedule` / `ensure_crank` | 51,352 |
| Whole Hydra trigger transaction | 30,856, 914 bytes |

With the season (19 accounts):

| Step | CU |
|---|---|
| `advance`: nothing due / start hand / request deal | 31,484 / 31,877 / 37,796 |
| `advance`: action timed out / capture / void | 32,567 / 32,200 / 32,717 |
| `advance`, settle a showdown with four people | 34,264 |
| The same with a full list: replacing / turned away / updating the last places | 48,678 / 46,135 / 40,569 |
| `schedule` | 53,336, 1,002 bytes |
| Whole Hydra trigger transaction | 32,501, 947 bytes |

Values move by a few hundred CU between runs, because test keys are random.

## Not shown here

MagicSVM has no Hydra cranker, VRF proof check, PER fees, or TEE filtering of transactions, logs, subscriptions and simulation. Phase 6 (doc 14) covered several of these on devnet.
