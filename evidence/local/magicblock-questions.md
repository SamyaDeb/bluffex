# Private security report (draft) for MagicBlock

Status: draft, not sent. The owner decides whether, how and to whom it goes. Send it through a private channel, not a public issue. It names no project, key or private data.

---

**Subject: Private Ephemeral Rollup (core 2.1.2): scheduled instructions bypass account permissions**

## Summary

On the Private Ephemeral Rollup, an account with a private `EphemeralPermission` cannot be given to a foreign program in an ordinary transaction. The same instruction is accepted and executed when it is **scheduled**, through Hydra or through the Magic program's task scheduler. A non-member can put an assertion about a private account in front of an instruction with a public effect, and learn from that effect whether the assertion held.

**Impact:** any stranger can test a guess about any byte of any private account on the rollup. At most 256 guesses recover a byte, and several assertions can run at once. Balances, hidden game state and sealed bids kept in private accounts are exposed. We found no write access and no way to bypass a program's own signer checks.

## Environment

- `https://devnet-tee.magicblock.app`, core 2.1.2 (git a568b50), TEE attestation verified
- ephemeral-rollups-sdk 0.18.2, hydra-api 0.2.2
- Foreign program: Lighthouse (`L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95`), already on devnet
- The sender was a fresh keypair that is not a member of the private account. It was a delegated account, so that it could pay crank rent
- We asserted only a byte that was not secret

## Steps to reproduce

1. Create an account with `is_private: true` and at least one member.
2. From a non-member, schedule two instructions as one crank: a Lighthouse account-data assertion on one byte of the private account, then an instruction of any program that increments a public counter.
3. Read the public counter.

## Results

| Scheduled instructions | Hydra, 20 runs | Magic task scheduler, 10 runs |
|---|---|---|
| Counter tick only (control) | 20 | 10 |
| Assertion on a public account, right value, then tick | 20 | 10 |
| Assertion on a public account, wrong value, then tick | 0 | 0 |
| Assertion on a **private** account, **right** value, then tick | **20** | **10** |
| Assertion on a **private** account, **wrong** value, then tick | **0** | **0** |

The Magic scheduler gave the same result whether or not the scheduling instruction listed the private account.

For comparison, the same foreign call sent directly was refused every time with `Access denied`: legacy and v0 transactions, `simulateTransaction`, the private account read-only, writable or as an extra account, next to a valid owner-program instruction, and even when the sender was a member.

## Two related findings

**Simulation shows success or failure to anyone.** `simulateTransaction` with `sigVerify: false` runs a program on private accounts as if the named wallet had signed. Logs are withheld, but `err` is not. If a program fails when a private balance is too low, a caller with no token can search for the balance: simulating a withdrawal of exactly the balance succeeded, and one unit more failed. Suggested fix: do not simulate transactions on private accounts without valid signatures, or withhold the whole result from non-members.

**Lamports at a permission address block its creation.** If anyone transfers lamports on base to the `EphemeralPermission` address before it is created, creating it on the rollup fails with `InvalidAccountData` (2 of 2; 2 of 2 controls without the transfer succeeded). This lets a stranger stop a chosen account from ever becoming private. A transfer made after creation had no effect. Suggested fix: allow creation over a system-owned account that has no data.

## Likely cause

The check seems to run where transactions enter the rollup, and not when the scheduler builds and executes a transaction. We infer this from behaviour only; we have not seen the code.

## What might fix it

- Apply the same account-access rule to transactions built from cranks and scheduled tasks, at execution time, using the schedule's creator as the sender.
- Or refuse to schedule an instruction that gives a private account to a program that does not own it. A check only at scheduling time would miss accounts that become private later.

## Questions

1. Can you confirm this, and is a fix planned? Which version will contain it?
2. Does the access rule cover accounts loaded through an **address lookup table**? Our test could not tell: lookup tables did not resolve even for public accounts.
3. Is the direct-call rule (an instruction may include a private account only if it calls the program that owns it) intended, and can we rely on it? We could not find it in the documentation.
4. A zero-lamport System Program transfer naming a private account was accepted. Which built-in programs are exempt on purpose?
5. Transactions that touch private accounts come back blank, even to their sender. Is that because every private account in the transaction must list the reader? Is there a supported way to see the compute used by such a transaction?
6. When would you be comfortable with us describing this publicly?
