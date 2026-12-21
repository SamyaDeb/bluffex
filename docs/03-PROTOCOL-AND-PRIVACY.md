# 03 · Protocol, timing, fairness and privacy

## Where things run

| Layer | Holds | Notes |
|---|---|---|
| Solana devnet (base) | Config, USDC escrow, deposit tickets, withdrawal payouts, house vault token account | Everything here is public |
| MagicBlock PER (TEE) | Tables, hands, sealed hole cards, entropy, player ledgers, house ledger | Accounts with a permission can be *read* only by their members, but their bytes can be *guessed* by anyone (doc 05, "Known leak"); accounts without one are public |

Every delegation uses the validator stored in `Config` (G11): the TEE identity on devnet, the MagicSVM identity in tests. A caller can never choose it. Otherwise an attacker could pick a validator that forges a `WithdrawalRequest` and drains the escrow, or host a table outside the TEE.

USDC tokens move only on deposit, withdrawal and rake sweeps. All play moves ledger balances inside the PER.

## Hand state machine

```
WaitingForPlayers
  → Seeding        (dealt-in players submit private entropy; crank requests VRF)
      ↳ fewer than two players submitted → WaitingForPlayers, retry after 3 s
  → Dealing        (VRF callback shuffles, seals each hand into HoleCards, posts blinds)
      ↳ no callback within 5 s → Seeding with a new request number
      ↳ third failure → WaitingForPlayers
  → PreflopBetting
  → OpenCapture    (P0)
  → FlopWindow → FlopCapture (P1) → FlopBetting
  → TurnWindow → TurnCapture (P2) → TurnBetting
  → RiverWindow → RiverCapture (P3) → RiverBetting
  → Reveal (5 s)   (each remaining player reveals; no reveal = mucked)
  → Settled (5 s)  (after Reveal, FoldWin or Void) → next hand (WaitingForPlayers or Seeding)
```

Rules:

- Every transition is a program instruction. Each checks the current state and is safe to repeat (a second call is a no-op).
- **Anyone may call** `advance`. It checks the state and runs whichever time-based step is due: request the deal, retry a stuck deal, time out an actor, capture a price, void, settle or start the next hand. If nothing is due it is a no-op. A MagicBlock crank calls it on schedule with one fixed account list; a relayer service is the backup. The separate instructions (`timeout`, `capture_price` and so on, doc 07) are thin wrappers around the same code.
- **Stuck deal.** `Dealing` has a 5 s deadline. After it, the hand returns to `Seeding` with a new request number, and a late callback for an old number is ignored. After three failures the table returns to `WaitingForPlayers`. No chips are at risk, because blinds are posted only in the callback.
- **Too few players.** If fewer than two players submit entropy in the window, the table returns to `WaitingForPlayers` and tries again after 3 s.
- A betting round can end early by folds: if one player remains, go straight to `FoldWin`.
- **Who is in the next hand (G15).** When `Seeding` starts, the `Hand` takes a snapshot of the eligible seats: seated, not sat out, stack of at least 24. Only those may submit entropy. `Seeding` ends early when all of them have submitted. A seat that leaves during `Seeding` drops out of the snapshot.
- **Seat changes (G15).** `sit`, `top_up` and `leave` work whenever that seat has not submitted entropy for the current hand and is not dealt in. Other seats may be playing meanwhile.
- **Who may stop the crank (G22).** The host and the admin may be playing, and a hand with no crank misses its next price and is void. So `cancel_crank` works only in `WaitingForPlayers` or `Settled`. `schedule` works then too, or 30 s after the hand's deadline, to rescue a stuck table. No hand starts while the table has no crank. Anyone can bring one back with `ensure_crank`.
- **Idle seats (G23).** When the entropy window closes, every eligible seat that did not submit gets one miss, once per hand, also if the VRF request is later repeated. Two misses in a row sit the seat out. Submitting sets the count back to zero, and so does `sit_in` for a seat that is sat out.
- **Short stacks (G24).** A seat left with less than the minimum at settlement is sat out, so it can be evicted. `sit_in` needs at least the minimum; `top_up` works while sat out.
- **Reveal (G10).** After river betting the hand enters `Reveal` with a 5 s deadline. `reveal(cards, salt)` is signed by the seat's session key or wallet and checked against the seat's public `open_i`. It is valid only in `Reveal`, before the deadline, for a seat still in the hand. `advance` settles once every remaining seat has revealed or the deadline has passed. If nobody revealed, the hand is void.
- **Settled (G14).** `Settled` lasts 5 s. Results sit in separate `last_result` fields with their own hand number, so they stay readable until the next deal callback.
- **Nobody can look and then undo.** A transaction that holds the final river action and `advance` cannot settle, because the other seats have not revealed.

## Timing

| Item | Value |
|---|---|
| Entropy submission window | 3 s; players who miss it sit out this hand |
| Retry after too few entropy submissions | 3 s |
| `Dealing` deadline (VRF callback) | 5 s, at most three attempts |
| Action timer | 6 s per action |
| Street window | at least 5 s of chart before each capture |
| Reveal window | 5 s after river betting ends |
| `Settled` | 5 s before the next hand |
| Misses before a seat is sat out | 2 entropy windows in a row |
| Stuck hand | host or admin may replace the crank 30 s after the hand's deadline |
| Eviction | after 5 minutes sat out |
| Capture target | P0: `floor(preflop_end_unix) + 1`. P1: `P0 publish_time + 5` (G13). P2 and P3: `floor(betting_end_unix) + 6` |
| Capture tolerance | the capture must land while the feed's `publish_time` is in `[target, target + 1]` |
| Typical hand | 45–90 s |

The program clock (`Clock.unix_timestamp`) is whole seconds. Windows are enforced in seconds; slot counts (about 10 ms each on the PER) are recorded as evidence only.

## Price capture

Source: MagicBlock's SOL/USD price feed account on the PER (address, owner and quirks in doc 05).

`capture_price(street)` succeeds only if:

1. The feed account address and owner match the pinned values. A feed that cannot be read counts as no price, not as an error, so the hand can still be voided.
2. The feed's `publish_time ≥ target`.
3. The feed's `publish_time ≤ target + 1` (fresh).
4. The street's price is not already written (write-once).

The price is normalized with the correct exponent (−8; the account stores +8, see doc 05) and stored as an integer.

If no valid capture lands by `target + 2`, the hand is void: `advance` (or its `void_hand` wrapper) ends it. A void hand refunds every contribution, takes no rake, and reveals no cards.

Why this is enough: betting is closed while each window runs, so no player can act on a price before it is captured. Capturing "the first fresh update at or after the target second" leaves at most one second of choice to whoever calls capture. Permissionless capture plus the crank keeps that window small. This is disclosed as a limit.

## Fair dealing: VRF plus player entropy

Threat: MagicBlock's VRF oracle knows its own randomness, and the operator runs the bots and relayer. Neither should be able to predict cards.

Per hand:

1. **Seeding.** Each dealt-in player's session key submits 32 random bytes `e_i` into a private `Entropy` account (permission: none, readable only by the program). The client does this automatically when the previous hand settles. Bots submit too.
2. **VRF.** When all entropy is in, or the window closes with at least two submissions, the crank requests MagicBlock VRF with a request number. Only the callback for the current number is accepted.
3. **Shuffle.** In the VRF callback, the program computes `seed` and shuffles the 20-card deck from it, both as specified below.
4. **Deal and seal.** Two cards per seat, in the order specified below. Each hand is sealed to its player's key ("Sealed cards" below) before it is written to that seat's `HoleCards`. The deck and the seed live only in the callback's memory; no account stores them.
5. **Commitment.** The public `Hand` account stores the deck commitment specified below, and one `open_i` per dealt-in seat, at deal time.

### Seed, exactly

```text
seed = SHA-256( vrf_output[32]
             || e_i[32] for each dealt-in seat, ascending seat number
             || table account address[32]
             || hand_number as u64 little-endian )
```

- `vrf_output` is the 32-byte randomness argument the VRF program passes to the callback.
- Fields are joined with no separators or lengths, so the input is `72 + 32 × k` bytes for `k` dealt-in seats.
- **Dealt-in** means the seat submitted entropy for this hand number. Other seats add nothing.
- A retry after a stuck deal keeps the same entropy and uses a new request number. The request number is not part of the seed; the new VRF output changes it.

### Shuffle and deal, exactly

Anyone who has a seed can reproduce the deck from these steps.

- **Cards** are signed bytes (`i8`): Long is positive, Short is negative.
- **Starting order:** for `v` in 1 to 5, push `+v, +v, −v, −v`.
- **Byte stream:** block `k` is `SHA-256(seed ‖ k)`, with `k` as a little-endian `u32` counting from 0. Use the bytes of each block in order, then move to the next block.
- **Shuffle (Fisher–Yates):** for `i` from 19 down to 1, draw `j` in `0..=i` and swap positions `i` and `j`.
- **Drawing `j`:** let `n = i + 1`. Take the next byte `b`. Accept it only if `b < floor(256 / n) × n`; then `j = b mod n`. Otherwise drop it and take the next byte. This removes modulo bias. The program gives up with an error after 16 blocks, which does not happen in practice: a shuffle uses about 20 bytes.
- **Deal:** order the `n` dealt-in seats clockwise from the left of the button. Deal one card each, then a second round: seat `k` in that order gets `deck[k]` and `deck[k + n]`.
- **Commitment:** `SHA-256(deck ‖ seed)`, where `deck` is the 20 shuffled cards as `i8` bytes and `seed` is 32 bytes.

### Sealed cards, exactly (G9)

No account ever holds a plaintext card, salt, seed or deck, because any byte of a PER account can be guessed (doc 05). The cards a player chooses to show at showdown are the only exception.

- **Keys.** When a player sits, the client makes a secret scalar `k_i` and registers the Ristretto public key `K_i = k_i × G` on the seat. The scalar never leaves the client. `sit` validates `K_i` with the curve syscall and rejects the identity.
- In the VRF callback, for each dealt-in seat `i`:

```text
r_i    = SHA-256(TAG_R    || seed || i), then clear the top 4 bits (byte 31 &= 0x0f)
R_i    = r_i × G
S_i    = r_i × K_i
salt_i = first 30 bytes of SHA-256(TAG_SALT || seed || i)
pad_i  = SHA-256(TAG_PAD  || S_i || R_i || K_i || table || hand_number || i)
sealed = (card_1 || card_2 || salt_i) XOR pad_i
open_i = SHA-256(TAG_OPEN || table || hand_number || i || card_1 || card_2 || salt_i)
```

| Item | Encoding |
|---|---|
| Tags, 16 ASCII bytes each | `TAG_R` = `bluffex/v1/ephem`, `TAG_SALT` = `bluffex/v1/salt_`, `TAG_PAD` = `bluffex/v1/pad__`, `TAG_OPEN` = `bluffex/v1/open_` |
| `i` | seat number, 1 byte |
| `hand_number` | `u64`, little-endian |
| Cards | `i8`, in the order dealt |
| Scalars and points | 32 bytes little-endian; compressed Ristretto |

- `R_i` and `sealed` go into the seat's private `HoleCards`. `open_i` goes into the public `Hand`.
- **To open:** the client computes `S_i = k_i × R_i`, then the pad, then the cards and salt, and checks them against `open_i`.
- `HoleCards` and `Entropy` still carry private permissions. That is a second layer, and it keeps the callback transaction redacted, which is what hides the VRF output. The VRF program's source (solana-vrf, commit cacbdd8) stores only the request in its queue account; the output exists only in instruction data. The binaries on devnet and on the PER have the hash that OtterSec's registry verified against that commit.
- The curve25519 syscalls work inside a live VRF callback on devnet-tee (`evidence/devnet/first-hand.json`).

### Cash Out commitments, exactly (Play the Market D)

Cash Out (doc 02) lets a player lock their score at P1 or P2. The choice must stay secret until that player reveals, and a lock must look exactly like a hold. So **every** `act` carries a 32-byte `lock_commit`, and the program stores only hashes.

```text
lock_commit = SHA-256(TAG_LOCK || table || hand_number || seat || street || seq || choice || salt_i)
```

| Item | Encoding |
|---|---|
| `TAG_LOCK` | `bluffex/v1/lock_`, 16 ASCII bytes |
| `table` | the table account's 32-byte address |
| `hand_number` | `u64`, little-endian |
| `seat`, `street`, `seq`, `choice` | 1 byte each. `street` is 1 for the flop and 2 for the turn. `seq` counts this seat's actions on this street, this one included. `choice` is 0 for hold and 1 for lock |
| `salt_i` | the seat's 30-byte salt from its sealed cards (G9) |

- **Preflop and river:** the client sends 32 zero bytes, and the program ignores them.
- **Flop and turn:** `act` adds 1 to the seat's `seq` for that street (saturating at 255) and stores the commitment. `Hand.lock_commits[street][seat]` keeps the latest one and `Hand.lock_seqs[street][seat]` its `seq`. A later action on the same street replaces both.
- **The clock** (`timeout`, or `advance` acting for the seat) stores zeros, which mean hold. They can only replace an earlier choice on the same street when the seat owes chips after a later bet or raise, and then the clock folds it, so no live hand loses a lock this way (property test `a_second_turn_on_a_street_always_owes_chips`).
- **`reveal(seat, cards, salt, choices: [u8; 2])`:**
  - Each choice must be 0 or 1.
  - A street with a zero commitment must be a hold.
  - Otherwise the program recomputes the hash with the stored `seq`.
  - Any mismatch fails as `WrongCards`, the same error as wrong cards, so the refusal says nothing about which part was wrong.
  - Then `Hand.locks[seat]` is set to the earliest lock: 1 for the flop, 2 for the turn, 0 for none.
- **`settle`** scores a locked seat `net × (P_lock − P0)` in checked integer arithmetic. It writes `LastResult.locks` for revealed seats only. A folded or mucked seat's lock is never opened, and never becomes public.
- **The client keeps no state.** It recovers its own choices from the public commitments with its own salt (`recoverChoices` in `packages/protocol`), so a reload or a second tab never loses a lock. It shows "LOCKED" only once the commitment is on chain.
- **Same size, same path.** Lock and hold run the same code. Each sends one 32-byte commitment: the `act` instruction data is 41 bytes and the transaction 310 bytes either way (MagicSVM test `every_action_sends_a_fresh_commitment_of_one_size`).
- **A stale `seq` cannot be detected at `act`,** because the commitment is opaque there. A commitment made with the wrong count fails at `reveal`, and the seat is treated as mucked, just like a seat with wrong cards.

- **The client opens its cards before it acts on the flop or turn.** Without the salt it can only commit to random bytes, which never open, so the seat would be mucked. After a reload the web app and the bots therefore open the cards first, trying again inside the action clock. If they stay closed, nothing is sent except a fold, and the player is told on their own screen. Zeros are never sent instead: they would mark the action.

**Acting later is worth something.** A lock pays P1 or P2, captured before the round's betting. A player who acts later has watched the live price since, and can lock when it moved against them. In a simplified model (heads-up, showdown only, random-walk price, acting 10 s after the P2 capture, P3 taken 6 s later) the later player wins about 52% against an opponent who locks when ahead at P2, and about 56–57% against one who always holds or always locks, instead of 50%. Acting 1 s after the capture gives between 49% and 53%. Real hands have betting, folds and more players, so this is an indication, not a measurement. The mechanic is kept: it is positional advantage and it rotates with the button. Never claim that nobody can gain from seeing the price first.

What an observer learns:
- From `lock_seqs`: how many times each seat acted on the flop and the turn. Actions are public anyway.
- From `lock_commits`: nothing until the seat reveals. The hash covers the 240-bit salt, which only the seat (or someone who knows the deal seed) can recover.
- The same trust limit as cards applies. **The VRF provider, or anyone who learns a deal's seed, could compute every salt and so open every commitment** before the reveal (see below).
- The choices are never in a ledger, a log, an event or an error.

### What this does and does not protect

- A stranger who guesses every byte of every account learns no card. They would need the player's key, or the seed.
- **The VRF provider alone could work out a deck.** It knows the VRF output, and entropy can be guessed through the leak until MagicBlock fixes it. So the earlier claim that the provider would have to collude with every human at the table is no longer true. The same goes for anyone who can read a callback transaction.
- Without the VRF output, guessed entropy tells nobody anything about the deck.
- **Balances are private from normal reads, but they can be guessed (G26).** Scheduled instructions test any byte (doc 05), and while an unused withdrawal request is open, anyone can search the balance by simulating `request_withdrawal`, with no login. Clients therefore create a request only when the player withdraws, fill it at once, and never leave one open. Cards are not affected.

**Verifiability limit.** Revealing the seed after a hand would reveal folded hands, which the game promises to keep secret. So seeds are not published. Fairness rests on VRF, private player entropy, and TEE attestation that the published program ran. A table option `reveal_deck_after_close` (off by default) publishes all seeds when a table closes, for audits.

## Privacy

| Data | Account | Who can read |
|---|---|---|
| Your hole cards, sealed to your key | `HoleCards[table][seat]` | Owner wallet and their session key can read it; only the holder of the seat's secret scalar can open it |
| Deck, seed, salts | Not stored | Nobody. Each player can recover the salt of their own cards |
| Player entropy | `Entropy[table][seat]` | Program only; guessable (doc 05) |
| Private balance, history | `PlayerLedger[wallet]` | Owner wallet and session key; guessable (doc 05) |
| Seats, stacks at the table, bets, pot, prices, actions | `Table`, `Hand` | Public (poker shows these) |
| Hands revealed at showdown | Written to `Hand` by `reveal` | Public |
| Cash Out choices (hold or lock, flop and turn) | Only as commitments in `Hand.lock_commits`, with the action count in `Hand.lock_seqs` | Opened only by the seat's own salt. Public (`Hand.locks`, `last_result.locks`) only for a seat that revealed; never for a folded or mucked seat |
| Folded and mucked hands | Never revealed | Nobody but their owner |
| Deposits and withdrawals | Base-layer token transfers | Public (disclosed in the UI) |

Rules for builders:

- Create the permission on every private account **before** writing data into it. Table accounts are created and delegated on base, then get permissions with no members on the PER. `sit` adds the player and their session key to the seat's `HoleCards`; `leave` and `evict` remove them. Fund each one that has members for two: the owner and the session key.
- **Ledger first, deposit second (G25).** Anyone can block a permission address by sending it lamports before it exists (doc 05). Clients must create the ledger and its permission **before** they offer a deposit. If the address is blocked, use a new burner wallet; for a table, a new id.
- **Never commit** `HoleCards`, `Entropy` or `PlayerLedger` to the base layer. Commits publish contents (doc 05).
- No private field may appear in program logs, events, analytics, error messages or relayer logs.
- **A permission is not a full barrier.** The PER refuses a foreign program that is given a private account directly, but not when the instruction is scheduled through Hydra or the Magic task scheduler. A stranger can therefore guess any byte of any PER account, one yes or no at a time (spike S6, doc 05). Treat everything in a private account as guessable, and store no plaintext card, salt, seed or deck anywhere (G9).
- **A session key stays a reader until it is replaced (F1; logout and expiry fixed in the client; a wiped browser is a known limit).** The ledger's and seat's permission lists name the session key that `set_session_viewer` last set. Closing or expiring the session token on base does not change them: on devnet, a key whose token was closed on base still read its owner's ledger, with its old login and with a new one. Only `set_session_viewer` with a new key, or with all zeros, removes it (tested: after either, the old key reads nothing). Suggested client rule: on logout or when a session ends, send `set_session_viewer(zeros)`; the sponsor's session clean-up does not do it. No program change is needed for that rule. **Logout done:** the wallet page's Log out sends `set_session_viewer(zeros)` (`WalletFlows.clearSession`), and only after it lands deletes the browser's session keys; it is refused while seated, since a seat with no key cannot act. On devnet, a session key that read the ledger (1,075 bytes) before logout read nothing after it, with its old login and a new one, while the wallet still read it. **Expiry done (Phase 10):** when the app opens and finds its stored session expired (token and saved time both past) and the player not seated, it sends `set_session_viewer(zeros)` with the stored burner wallet before it makes any new session (`apps/web/src/chain/expiry.ts`, wired in `Account.open`; new sessions wait for it). A seated player is left to the table's renew prompt. On devnet (`tests/devnet/expiry.ts`, evidence in `evidence/devnet/session-expiry.json`): a session key that read the ledger (1,075 bytes) was left alone while its token was valid, cleared after it expired, and then read 0 bytes with its old login and with a new one, while the wallet, the control, still read 1,075. **Known limit:** a browser that is wiped without logging out (storage cleared, device lost) no longer holds the wallet, so nothing can send the clear: the last session key stays a reader of that ledger until the wallet is used again, which may be never. The key itself was only in that browser's storage, so this matters only if the storage leaked before it was wiped. Closing it would need a program change (an expiry on the viewer), which the feature freeze does not allow.
- Measured in Phase 9 (doc 08): a non-member gets no private account through any read, filter, subscription or transaction fetch; signature lists show an observer only its own transactions; nobody can find the deal callback's signature; a seat's former owner may receive one last notification of its own cards just after leaving.
- Anyone may call our program with any private account, and the PER allows it. So no permissionless instruction may make a public write, return value, log or error depend on private data. Never ship a test instruction such as `s6_read_probe`.
- Reusing `HoleCards` per seat: clear it to zero when the hand settles and again before its owner changes.
- Removing a session key from a permission must cut off reads with tokens it already holds (spike S3, doc 05). `set_session_viewer` replaces the key on the ledger, its permission, the seat and the seat's `HoleCards` in one instruction, also in the middle of a hand.

## Custody

1. **Deposit (base).** Player transfers test USDC to the program's escrow token account; the program creates a `DepositTicket` (wallet, amount, nonce) and delegates it to the PER.
2. **Credit (PER).** `credit_deposit` adds the amount to the private `PlayerLedger` and marks the ticket consumed. Repeating it is a no-op.
3. **Play (PER).** `sit` moves 30 from ledger to table stack; `leave` moves the stack back. Hands move chips between stacks, pot and rake only.
4. **Withdraw.** `init_withdrawal` (base) creates an empty `WithdrawalRequest`, which is delegated. `request_withdrawal` (PER) debits the ledger and fills it in (wallet, amount, nonce); the request is committed and undelegated. `pay_withdrawal` (base) pays from escrow once per request. A request that already holds an amount cannot be delegated again.
5. **Rake (G17).** Accumulates in the delegated `HouseLedger`. `init_sweep` (base) creates an empty `RakeSweep`, `sweep_rake` (PER) moves the accrued rake into it and commits it, and `pay_sweep` (base) pays escrow → house vault token account once. Sweeps are batched so they do not reveal single hands.
6. **Separate payer (G16).** Every base instruction that creates an account takes a `payer` signer that can differ from the wallet, because burner wallets hold no SOL.
   **Sponsor (G27).** In the app that payer is the sponsor service (doc 07). It builds and signs only its own transactions, and the player's client checks them against what it asked for before signing. The sponsor can refuse to pay, but it cannot move a player's tokens or read private accounts. Measured on devnet: about 0.0115 SOL per new player up to the first seat (token account 0.0008, ledger 0.0063, deposit 0.0037, session 0.0007), and 0.0035 for a withdrawal. Only a session's rent comes back, once its token has expired.
   **Sponsored tables (G28).** A player with no SOL can create a table. The sponsor builds one transaction with `create_table` and `create_seat` ×4 (the player is host and signs; the sponsor pays), then sends the ten delegations itself, only for a table it paid for and only when the caller is its host. The client then runs `init_table_permissions` on the PER. The table id is random; if a stranger blocked one of its permission addresses first (G25), the client takes a new id. Limits: one table per wallet per hour, two per IP, a small hourly cap for everybody, and a larger SOL reserve than for players. Measured on devnet: 0.0405 SOL per table, about 3.5 new players' worth; none of it comes back while the table exists.
7. **Who can set this up (G19).** `init_config` must be signed by the program's upgrade authority, checked through its `ProgramData` account. Otherwise whoever calls it first would become admin.

Alternative path: MagicBlock ephemeral SPL token custody. Spike S4 (doc 05) picks one; the ticket path above is the default because it keeps private ledgers out of commits.

**Loss of PER state.** If the PER loses uncommitted state, private balances since the last deposit are lost. For the devnet demo, recover by refunding from public deposit tickets. This blocks any real-value release.

## Chip conservation

After every instruction (G18):

```text
escrow balance = sum(ledgers) + sum(table stacks) + sum(open pots) + HouseLedger accrued
               + uncredited deposit tickets + unpaid withdrawals + unpaid sweeps
```

An open pot is the sum of this hand's contributions until the hand settles. Ledgers are private, so the public can check only `stacks + pot + rake` per table. Doc 08 says where the full sum is tested.

## Trust model to disclose

- MagicBlock's TEE keeps private accounts private and runs the attested program.
- MagicBlock's price pusher is trusted for prices (the oracle checks the pusher's identity, not Pyth's signature).
- The VRF provider alone could work out a deck until the PER leak is fixed ("What this does and does not protect").
- The capture caller can choose within one second of the target.
- Bots are run by the operator and labeled. They are separate processes that share nothing, but one operator runs them all on one machine, so "bots do not cooperate" is a promise, not a proof.
- The sponsor and the faucet see a player's wallet and network address. They store both only as keyed hashes, for an hour; signatures and wallets are public on chain anyway.
