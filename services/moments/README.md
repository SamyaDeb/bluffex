# Moments service

Moment cards (Play the Market, Phase C). It finds moments in public settled hands and mints a **cosmetic** Metaplex Core card on base-layer devnet when the player claims one. Devnet only. A card never changes play or odds, and is never sold. Local only so far: it is not hosted.

| Start | Needs | What it does |
|---|---|---|
| `pnpm start` | `RELAYER_STATE_DIR`, `MOMENTS_OPERATOR_REF` | Reads each table's `Table` and `Hand` accounts on the PER with no login, finds moments in every settled hand once (`Hand.lastResult`), serves them, and mints a card on a signed claim |

## What it reads

Only what anyone can read: the wallets in seats, the program's bot flag (`Seat.is_bot`, set only with the bot operator's co-signature), and each hand's public result: who was dealt in, who won, how the hand ended, the four captured prices, and the cards of seats that **revealed** at showdown. It never logs in, so it cannot read hole cards, the deck, entropy or ledgers. Folded and mucked cards are never known, so a win without showdown is "Took it down", never a "bluff".

Bots earn nothing. A wallet it has seen neither as a bot nor as a person is not counted.

## Moments

Rules in `apps/web/src/game/moments.ts`, shared with the web app (as `services/progress` shares `game/progression.ts`).

| Moment | When |
|---|---|
| First win | The first hand the wallet won |
| Took it down | Won without showdown: everyone else folded |
| Won with Flat | Won at showdown with revealed cards netting 0 (Long and Short cancel) |
| River comeback | At showdown, behind at the turn price (P2) on the revealed hands, ahead at the close (P3) |
| Biggest move | The wallet's win with the largest |P3 − P0| / P0; stops changing once claimed |
| Hot streak | Three wins in a row (void hands do not break or extend it) |
| Split pot | Tied at showdown |
| Beat a full table | Won a hand four players were dealt into |

Nothing grows with the size of a bet or pot. Void hands earn nothing.

## The claim

1. `POST /moments { wallet }` lists what the wallet earned and, for each moment not minted, the exact text to sign (`claimMessage`: moment, wallet, table, hand, "Solana devnet · cosmetic · not for sale").
2. The browser signs that text with the **seat's wallet**. The program writes `seat.wallet` into `Hand.lastResult.players` (`programs/market_holdem/src/instructions/play.rs`), never the session key, so a session key cannot claim.
3. `POST /claim { wallet, moment, signature }`: the service rebuilds the text from its own record, verifies the ed25519 signature, and mints. A claim for a moment already minted returns the same asset (`already: true`) without minting.

One card per moment per wallet, also across restarts and lost answers: the asset's address is derived from the operator key, the wallet and the moment (HMAC-SHA256 → ed25519 seed), so a retry finds the asset already on chain and returns it. Concurrent claims share one mint. The moment is frozen before the mint, so "Biggest move" cannot change under it.

The card: owner the player's wallet, update authority the operator, name `Bluffex · <moment>`, and an on-chain Attributes plugin with `moment`, `table`, `hand`, `points` (the revealed score, `net × (P3 − P0) / P0 × 10,000`, or `not shown`), `move_bps` and `network: devnet`. The web's Collection reads cards from the chain and shows only those whose update authority is the operator (`NEXT_PUBLIC_MOMENTS_AUTHORITY`).

## Keys

`MOMENTS_OPERATOR_REF=file:/absolute/path.json` (mode 600; refused if others can read it), from the root `.env`. The key itself is never accepted in the environment, never printed and never logged; only its public address is (`authority`). It pays the rent and fees of each mint (about 0.003 SOL per card on devnet, measured in `evidence/devnet/moments.json`).

## Versions (checked on npm and in the Metaplex docs)

| Package | Version |
|---|---|
| `@metaplex-foundation/mpl-core` | 1.10.0 (peers: umi ≥ 0.8.2 < 2, `@noble/hashes` ^1.3.1) |
| `@metaplex-foundation/umi` | 1.6.0 |
| `@metaplex-foundation/umi-bundle-defaults` | 1.6.0 (peer `@solana/web3.js` ^1.99; the repo has 1.98.4, works in the tests) |

API used: `create` with `plugins: [{ type: "Attributes", attributeList }]`, `fetchAsset`, `fetchAssetsByOwner` (web; a `getProgramAccounts` read, fine on devnet; mainnet would use DAS). Docs: metaplex.com/docs/smart-contracts/core (create-asset, fetch, JavaScript SDK).

## Settings

| Name | Default | Meaning |
|---|---|---|
| `MOMENTS_OPERATOR_REF` | required | `file:/path` to the operator key |
| `SOLANA_RPC`, `PER_RPC` | devnet, devnet-tee | Where it mints, where it reads |
| `MOMENTS_TABLES` | every open table | Table ids, comma-separated |
| `MOMENTS_POLL_MS` | 1500 | How often it reads the tables |
| `MOMENTS_PORT`, `LISTEN_HOST` | 8791, `127.0.0.1` | Where it listens |
| `MOMENTS_URI_BASE` | empty | Base for each new card's metadata URI: `<web origin>/moments`, giving `/moments/<moment>.json` with a picture from `/moment-art/<moment>.png`, both served by the web app. Empty leaves `uri` blank (what is personal always lives in the on-chain attributes). A card minted with a blank `uri` stays blank; the Collection shows its picture anyway, by its `moment` attribute |
| `ALLOWED_ORIGIN` | `http://localhost:3000` | The web app's origin (CORS) |
| `RELAYER_STATE_DIR` | required | Keeps `moments.json` (what was counted and minted) between restarts |

## Tests

`pnpm test`: rules on made-up hands and on public Table and Hand bytes recorded on devnet (`apps/web/src/chain/fixtures/spectator.json`), the claim check with a fake minter (wrong key, wrong moment, unearned, bots, concurrent claims), and no secrets in the log. `tests/web/moments.ts`: the devnet run (play, claim from the table, read the card on chain, claim again, Collection, practice, secrets).
