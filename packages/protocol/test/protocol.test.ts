import { Keypair, PublicKey, Transaction } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as P from "../src/index.ts";

const vectors = JSON.parse(readFileSync(new URL("../../../fixtures/protocol-vectors.json", import.meta.url), "utf8"));
const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
const key = (n: number) => new PublicKey(new Uint8Array(32).fill(n));
const table = () => P.decode("Table", hex(vectors.accounts.Table));
const hand = () => P.decode("Hand", hex(vectors.accounts.Hand));
const ledger = () => P.decode("PlayerLedger", hex(vectors.accounts.PlayerLedger));

describe("decoders, against bytes written by the Rust program", () => {
  it("Table", () => {
    const t = table();
    expect(t).toMatchObject({ id: 7n, botsAllowed: true, closed: false, button: 2, permissions: 255, timers: { entropy: 3, evict: 300 }, limits: { stack: 30_000_000n, minToDeal: 24_000_000n, rakeBps: 500 } });
    expect(t.host.equals(key(1)) && t.crank.equals(key(2))).toBe(true);
    expect(t.seats[2]).toMatchObject({ stack: 29_999_998n, satOut: true, satOutSince: 1_700_000_123, timeouts: 2, missed: 1, isBot: false });
    expect(t.seats[1].isBot).toBe(true);
    expect(t.seats[1].sealKey).toEqual(new Uint8Array(32).fill(31));
    expect(P.isNobody(t.seats[3].wallet)).toBe(true);
  });
  it("Hand and its last result", () => {
    const h = hand();
    expect(h).toMatchObject({ handNumber: 42n, state: P.STATE.BETTING, deadline: 1_700_000_456, requestNo: 99n, street: 2, actor: 1, currentBet: 2_000_000n, uncalledSeat: P.NOBODY, target: 1_700_000_400, publishTimes: [1_700_000_100, 1_700_000_105, 1_700_000_200, 0] });
    expect(h.open[1]).toEqual(new Uint8Array(32).fill(6));
    expect(h.lastResult).toMatchObject({ handNumber: 41n, end: 1, pot: 15_000_000n, rake: 750_000n, scores: [4_000n, -2_000n, 0n, 0n], cards: [[-3, -1], [1, 1], [0, 0], [0, 0]], payouts: [14_250_000n, 0n, 0n, 0n] });
  });
  it("PlayerLedger", () => {
    const l = ledger();
    expect(l).toMatchObject({ available: 69_999_999n, seat: 1, historyNext: 1 });
    expect(l.history[0]).toMatchObject({ handNumber: 41n, net: -6_000_000n });
    expect(l.history).toHaveLength(20);
  });
  it("the season address and the crank's account list", () => {
    expect(P.seasonKey.equals(PublicKey.findProgramAddressSync([new TextEncoder().encode("season")], P.PROGRAM_ID)[0])).toBe(true);
    const i = new P.TableInstructions(new P.TableKeys(1n), key(5)).advance();
    expect(i.keys).toHaveLength(P.HAS_SEASON ? 19 : 18);
    expect(i.keys.filter((k) => k.pubkey.equals(P.seasonKey) && k.isWritable)).toHaveLength(P.HAS_SEASON ? 1 : 0);
  });
  it("Season", () => {
    const s = P.decode("Season", hex(vectors.accounts.Season));
    expect(s).toMatchObject({ clock: 21, turnedAway: 3 });
    expect(s.players).toHaveLength(200);
    expect(s.players[0]).toMatchObject({ hands: 7, net: -1_500_001n, seen: 20 });
    expect(s.players[1]).toMatchObject({ hands: 5, net: 14_250_000n, seen: 21 });
    expect(s.players[1].wallet.equals(key(11)) && P.isNobody(s.players[2].wallet)).toBe(true);
    expect(P.rankSeason(s).map((r) => r.place)).toEqual([1, 2]);
  });
  it("refuses another account type and cut data", () => {
    expect(() => P.decode("Hand", hex(vectors.accounts.Table))).toThrow();
    expect(() => P.decode("Table", hex(vectors.accounts.Table).slice(0, 100))).toThrow();
  });
});

describe("the season ranking", () => {
  const p = (n: number, hands: number, net: bigint): P.SeasonPlayer => ({ wallet: key(n), hands, net, seen: n });
  const order = (...players: P.SeasonPlayer[]) => P.rankSeason({ clock: 0, turnedAway: 0, players }).map((r) => [r.wallet.toBytes()[0], r.place]);
  it("goes by net per hand, never by volume, and needs a minimum of hands", () => {
    expect(P.SEASON_MIN_HANDS).toBe(5);
    expect(order(p(1, 1000, 1000n), p(2, 5, 50n), p(3, 4, 9_999n), p(4, 10, -5n))).toEqual([[2, 1], [1, 2], [4, 3], [3, null]]);
  });
  it("is exact where a division would tie or overflow", () => {
    expect(order(p(1, 7, 10_000_000n), p(2, 6, 8_571_429n))).toEqual([[2, 1], [1, 2]]); // 1428571.43 and 1428571.50
    const max = 2n ** 63n - 1n;
    expect(order(p(1, 2 ** 32 - 1, max), p(2, 2 ** 32 - 1, max - 1n), p(3, 5, -max - 1n))).toEqual([[1, 1], [2, 2], [3, 3]]);
  });
  it("breaks ties by hands, then by address", () => {
    expect(order(p(2, 5, 5n), p(1, 5, 5n), p(3, 10, 10n))).toEqual([[3, 1], [1, 2], [2, 3]]);
  });
});

describe("sealed cards, against the Rust seal", () => {
  it("opens every hand with its own key only", () => {
    expect(vectors.sealed.length).toBeGreaterThanOrEqual(4);
    for (const v of vectors.sealed) {
      const k = P.SealKey.fromSecret(hex(v.secret)), cards = P.decode("HoleCards", hex(v.hole_cards));
      expect(k.publicKey).toEqual(hex(v.key));
      const opened = k.open(cards.table, cards, hex(v.open))!;
      expect([...opened.cards]).toEqual(v.cards);
      expect(opened.salt).toEqual(hex(v.salt));
      expect(P.SealKey.generate().open(cards.table, cards, hex(v.open))).toBeNull();
      expect(k.open(key(9), cards, hex(v.open))).toBeNull();
      expect(k.open(cards.table, { ...cards, sealed: cards.sealed.map((b, i) => (i ? b : b ^ 1)) }, hex(v.open))).toBeNull();
      expect(k.open(cards.table, { ...cards, ephemeralKey: new Uint8Array(32).fill(255) }, hex(v.open))).toBeNull();
    }
  });
  it("survives a restart and shows no secret when printed", () => {
    const a = P.SealKey.generate(), b = P.SealKey.fromSecret(a.exportSecret());
    expect(b.publicKey).toEqual(a.publicKey);
    expect(Object.keys(a)).toEqual(["publicKey"]);
    expect(() => P.SealKey.fromSecret(new Uint8Array(32).fill(255))).toThrow();
  });
});

describe("errors", () => {
  it("names the program's errors", () => {
    const e = P.gameError({ InstructionError: [0, { Custom: 6000 + 25 }] }, "sig");
    expect([e.name, P.isGameError(e, "WrongState"), e.signature]).toEqual(["WrongState", true, "sig"]);
    expect(P.gameError({ InstructionError: [0, { Custom: 6028 }] }).name).toBe("StackTooSmall");
    expect(P.gameError({ InstructionError: [0, { Custom: 77 }] }).name).toBe("Custom77");
    expect(P.gameError({ InstructionError: [0, "InvalidAccountData"] }).name).toBe("InvalidAccountData");
    expect(P.gameError("BlockhashNotFound").name).toBe('"BlockhashNotFound"');
  });
});

describe("seat and ledger", () => {
  const setup = () => ({ t: table(), h: hand(), l: ledger() });
  it("here, and whether it is in the hand", () => {
    const { t, h, l } = setup(); // wallet 11 in seat 1 of table 3, dealt in
    expect(P.seatState(l, key(3), t, h)).toMatchObject({ at: "here", seat: 1, inHand: true, canSitIn: false, missingChips: 1n });
    expect(P.seatState(l, key(3), t, { ...h, state: P.STATE.SETTLED })).toMatchObject({ inHand: false });
    expect(P.seatState(l, key(3), t, { ...h, state: P.STATE.SEEDING, submitted: 1 })).toMatchObject({ inHand: false });
  });
  it("sat out: may sit in only with the minimum", () => {
    const { t, h, l } = setup();
    Object.assign(t.seats[1], { satOut: true, stack: 24_000_000n });
    expect(P.seatState(l, key(3), t, h)).toMatchObject({ canSitIn: true });
    t.seats[1].stack -= 1n;
    expect(P.seatState(l, key(3), t, h)).toMatchObject({ canSitIn: false, missingChips: 6_000_001n });
  });
  it("nowhere, elsewhere, and reads that do not fit together", () => {
    const { t, h, l } = setup();
    expect(P.seatState(l, key(99), { ...t, seats: t.seats.map((s) => ({ ...s, wallet: PublicKey.default })) }, h)).toMatchObject({ at: "another_table" });
    const left = { ...l, table: PublicKey.default };
    expect(P.seatState(left, key(3), t, h).at).toBe("unclear");
    t.seats[1].wallet = PublicKey.default;
    expect(P.seatState(left, key(3), t, h).at).toBe("nowhere");
    expect(P.seatState(l, key(3), t, h).at).toBe("unclear");
  });
});

describe("what comes next", () => {
  it("legal actions follow the rules", () => {
    const t = table(), h = hand();
    expect(P.legalActions(t, h, 1)).toEqual({ fold: true, check: false, call: 2_000_000n, bet: null, raise: 4_000_000n });
    expect(P.legalActions(t, { ...h, betsThisRound: 4 }, 1).raise).toBeNull();
    expect(P.legalActions(t, { ...h, betsThisRound: 0, currentBet: 0n, committedRound: [0n, 0n, 0n, 0n] }, 1)).toEqual({ fold: true, check: true, call: null, bet: 2_000_000n, raise: null });
    expect(P.legalActions(t, h, 0).fold).toBe(false);
  });
  it("due steps mirror the program", () => {
    const c = { paused: false }, t = table(), h = hand(), at = (over: Partial<P.Hand>, now: number, feed: number | null = null, tab = t) => P.dueStep(c, tab, { ...h, deadline: 100, target: 98, ...over }, now, feed);
    const S = P.STATE;
    expect(at({ state: S.WAITING }, 99)).toBeNull();
    expect(at({ state: S.WAITING }, 100)).toBe("start_hand"); // seats 0 and 1 are ready
    expect(at({ state: S.WAITING }, 100, null, { ...t, crank: PublicKey.default })).toBeNull();
    expect(at({ state: S.SETTLED }, 100, null, { ...t, crank: PublicKey.default })).toBe("idle");
    expect(at({ state: S.SEEDING, eligible: 3, submitted: 1 }, 99)).toBeNull();
    expect(at({ state: S.SEEDING, eligible: 3, submitted: 3 }, 99)).toBe("request_deal");
    expect(at({ state: S.SEEDING, eligible: 3, submitted: 1 }, 100)).toBe("give_up_seeding");
    expect(at({ state: S.SEEDING, eligible: 3, submitted: 3 }, 115)).toBe("give_up_seeding");
    expect(at({ state: S.DEALING }, 100)).toBe("deal_timed_out");
    expect(at({ state: S.BETTING }, 99)).toBeNull();
    expect(at({ state: S.BETTING }, 100)).toBe("action_timed_out");
    expect([97, 98, 99, 100].map((f) => at({ state: S.CAPTURE }, 99, f))).toEqual([null, "capture", "capture", null]);
    expect(at({ state: S.CAPTURE }, 100, 98)).toBe("void");
    expect(at({ state: S.REVEAL, revealed: 1 }, 99)).toBeNull();
    expect(at({ state: S.REVEAL, revealed: 3 }, 99)).toBe("settle");
    expect(at({ state: S.FOLD_WIN }, 0)).toBe("settle");
  });
  it("tells steps of the clock from moves of players", () => {
    const h = hand(), S = P.STATE, step = (a: Partial<P.Hand>, b: Partial<P.Hand>) => P.stepBetween({ ...h, ...a }, { ...h, ...b });
    expect(step({ actor: 1, lastActions: [0, 0, 0, 0] }, { actor: 0, lastActions: [0, 3, 0, 0] })).toBeNull();
    expect(step({ actor: 1, lastActions: [0, 0, 0, 0] }, { actor: 0, lastActions: [0, 0x81, 0, 0] })).toBe("action_timed_out");
    expect(step({ state: S.DEALING }, { state: S.BETTING })).toBeNull();
    expect(step({ state: S.CAPTURE }, { prices: [1n, 0n, 0n, 0n], state: S.CAPTURE })).toBe("capture");
    expect(step({ state: S.CAPTURE }, { state: S.SETTLED })).toBe("void");
    expect(step({ state: S.REVEAL }, { state: S.SETTLED })).toBe("settle");
    expect(step({ state: S.SETTLED }, { state: S.SEEDING, handNumber: 43n })).toBe("start_hand");
  });
});

describe("sponsored transactions", () => {
  const [wallet, sponsor, sessionKey] = [Keypair.generate().publicKey, Keypair.generate().publicKey, Keypair.generate().publicKey], mint = key(50);
  const tx = (r: P.SponsorRequest, payer = sponsor) => {
    const t = new Transaction({ feePayer: payer, recentBlockhash: key(1).toBase58() }).add(...P.sponsoredInstructions(r, payer, mint));
    return Transaction.from(t.serialize({ requireAllSignatures: false, verifySignatures: false }));
  };
  const all: P.SponsorRequest[] = [
    { kind: "ledger", wallet, session: sessionKey }, { kind: "session", wallet, session: sessionKey, validUntil: 1_700_000_000 },
    { kind: "deposit", wallet, amount: 5n, nonce: 2n ** 64n - 1n }, { kind: "withdrawal", wallet, nonce: 3n },
    { kind: "table", wallet, id: 2n ** 64n - 1n, botsAllowed: true },
  ];
  it("fit into one transaction and pass the player's check", () => {
    for (const r of all) {
      const t = tx(r);
      expect(t.serialize({ requireAllSignatures: false, verifySignatures: false }).length).toBeLessThanOrEqual(1232);
      P.checkSponsored(t, r, mint);
    }
  });
  it("anything else is not signed", () => {
    const deposit = all[2] as Extract<P.SponsorRequest, { kind: "deposit" }>;
    expect(() => P.checkSponsored(tx({ ...deposit, amount: 6n }), deposit, mint)).toThrow("different");
    expect(() => P.checkSponsored(tx(all[3]), deposit, mint)).toThrow("different");
    expect(() => P.checkSponsored(tx(deposit, wallet), deposit, mint)).toThrow("must pay");
    const extra = tx(deposit);
    extra.add(P.custody.initSweep(sponsor, 1n));
    expect(() => P.checkSponsored(extra, deposit, mint)).toThrow("different");
    const table = all[4] as Extract<P.SponsorRequest, { kind: "table" }>;
    expect(() => P.checkSponsored(tx({ ...table, id: 5n }), table, mint)).toThrow("different");
    expect(() => P.checkSponsored(tx({ ...table, botsAllowed: false }), table, mint)).toThrow("different");
  });
  it("a sponsored table is hosted by the wallet, and only the sponsor pays", () => {
    const [create, ...seats] = P.sponsoredInstructions(all[4], sponsor, mint);
    expect([create, ...seats].map(P.instructionName)).toEqual(["create_table", "create_seat", "create_seat", "create_seat", "create_seat"]);
    expect(create.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58())).toEqual([wallet.toBase58(), sponsor.toBase58()]);
    for (const s of seats) expect(s.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58())).toEqual([sponsor.toBase58()]);
  });
});

describe("login", () => {
  it("tries again when the TEE is busy, and never shows the URL in an error", async () => {
    const real = globalThis.fetch, answers = [() => { throw new Error("https://tee/?token=secret"); }, () => new Response("busy", { status: 503 }), () => Response.json({ challenge: "c" }), () => Response.json({ token: "t", expiresAt: 5 })];
    let calls = 0;
    globalThis.fetch = (async () => answers[calls++]()) as typeof fetch;
    try {
      expect(await P.getAuthToken("https://tee", P.keypairSigner(Keypair.generate()))).toEqual({ token: "t", expiresAt: 5 });
      expect(calls).toBe(4);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("in a browser", () => {
  it("builds instructions without a global Buffer", () => {
    const real = globalThis.Buffer;
    delete (globalThis as any).Buffer;
    try {
      expect(P.instructionName(P.custody.initLedger(key(1), key(2), key(3)))).toBe("init_ledger");
    } finally {
      globalThis.Buffer = real;
    }
  });
  it("bundles without Node's modules, and importing does nothing", async () => {
    const { build } = await import("esbuild");
    const r = await build({ entryPoints: [new URL("../src/index.ts", import.meta.url).pathname], bundle: true, write: false, platform: "browser", format: "esm", metafile: true, logLevel: "silent", external: [] });
    expect(r.errors).toEqual([]);
    expect(Object.keys(r.metafile.inputs).filter((f) => /^node:|\(disabled\):(fs|os|path)$/.test(f))).toEqual([]);
    const sources = Object.keys(r.metafile.inputs).filter((f) => f.includes("src/") && !f.includes("node_modules"));
    for (const f of sources) expect(readFileSync(new URL(`../${f.replace(/^.*packages\/protocol\//, "")}`, import.meta.url), "utf8")).not.toMatch(/from "node:|process\.|console\./);
  });
  it("loads the large TEE check library only when a check is asked for", async () => {
    const { build } = await import("esbuild");
    const r = await build({ entryPoints: [new URL("../src/index.ts", import.meta.url).pathname], bundle: true, write: false, splitting: true, outdir: "out", platform: "browser", format: "esm", metafile: true, logLevel: "silent" });
    const entry = Object.values(r.metafile.outputs).find((o) => o.entryPoint)!;
    expect(Object.keys(entry.inputs).some((f) => f.includes("dcap-qvl"))).toBe(false);
    expect(entry.imports.some((i) => i.kind === "dynamic-import")).toBe(true);
  });
});

describe("Cash Out, against the Rust program", () => {
  it("decodes the commitments, counts and locks of Hand and its last result", () => {
    const h = hand();
    expect(h.lockCommits[0][0]).toEqual(new Uint8Array(32).fill(7));
    expect(h.lockCommits[0][1]).toEqual(new Uint8Array(32).fill(8));
    expect(h.lockCommits[1][0]).toEqual(new Uint8Array(32).fill(9));
    expect(h.lockCommits[1][1]).toEqual(new Uint8Array(32));
    expect(h.lockSeqs).toEqual([[1, 2, 0, 0], [3, 0, 0, 0]]);
    expect(h.locks).toEqual([0, 1, 2, 0]);
    expect(h.lastResult.locks).toEqual([2, 0, 0, 0]);
  });
  it("makes the same lock commitments as the program, all different", () => {
    for (const v of vectors.sealed) {
      const k = P.SealKey.fromSecret(hex(v.secret)), cards = P.decode("HoleCards", hex(v.hole_cards));
      const { salt } = k.open(cards.table, cards, hex(v.open))!;
      const all = new Set<string>();
      for (const c of v.lock_commits) {
        const mine = P.lockCommitment(cards.table, cards.handNumber, cards.seat, c.street, c.seq, c.choice, salt);
        expect(mine).toEqual(hex(c.commit));
        all.add(c.commit);
      }
      expect(all.size).toBe(8);
    }
  });
  const sample = () => {
    const v = vectors.sealed[0];
    const k = P.SealKey.fromSecret(hex(v.secret)), cards = P.decode("HoleCards", hex(v.hole_cards));
    const { salt } = k.open(cards.table, cards, hex(v.open))!;
    const h = { ...hand(), handNumber: cards.handNumber, lockCommits: [0, 1].map(() => [0, 1, 2, 3].map(() => new Uint8Array(32))), lockSeqs: [[0, 0, 0, 0], [0, 0, 0, 0]] };
    return { table: cards.table, seat: cards.seat, salt, h };
  };
  it("hashes the stored count + 1 on the flop and turn, and sends zeros on the other streets", () => {
    const { table, seat, salt, h } = sample();
    for (const street of [0, 3]) expect(P.lockCommitFor(table, { ...h, street }, seat, 1, salt)).toEqual(new Uint8Array(32));
    const seqs = [[0, 0, 0, 0], [0, 0, 0, 0]];
    seqs[1][seat] = 4;
    const got = P.lockCommitFor(table, { ...h, street: 2, lockSeqs: seqs }, seat, 1, salt);
    expect(got).toEqual(P.lockCommitment(table, h.handNumber, seat, 2, 5, 1, salt));
    // No salt (cards not opened): random bytes, never the zeros of a clock action.
    const blind = P.lockCommitFor(table, { ...h, street: 1 }, seat, 0, null);
    expect(blind.length).toBe(32);
    expect(blind.some((b) => b !== 0)).toBe(true);
  });
  it("never sends a flop or turn action it could not reveal later, except a fold", async () => {
    const { seat, h } = sample(), k = Keypair.generate(), sent: string[] = [];
    const per = { signer: P.keypairSigner(k), send: async (ix: any[]) => (sent.push(ix[0].data.toString("hex")), { signature: "s", slot: 1, ms: 1 }), accounts: async () => { throw new Error("offline"); } };
    const player = new P.Player(per as never, k.publicKey, 7n, key(1), P.SealKey.generate());
    for (const street of [1, 2]) for (const a of ["check", "call", "bet", "raise"] as const) await expect(player.act({ ...h, street, actor: seat }, a, null)).rejects.toThrow(P.CardsNotOpenError);
    expect(sent).toEqual([]);
    expect([0, 3].some((street) => P.needsCards({ ...h, street }, "check"))).toBe(false);
    expect(P.needsCards({ ...h, street: 1 }, "fold")).toBe(false);
  });
  it("opens the cards with retries, within the time it is given", async () => {
    const v = vectors.sealed[0], cards = P.decode("HoleCards", hex(v.hole_cards)), k = Keypair.generate();
    let reads = 0, mode: "late" | "never" | "hang" = "late";
    const per = { signer: P.keypairSigner(k), read: () => (reads++, mode === "hang" ? new Promise(() => {}) : mode === "never" ? Promise.reject(new Error("no")) : Promise.resolve(reads < 3 ? null : cards)) };
    const player = new P.Player(per as never, k.publicKey, 7n, key(1), P.SealKey.fromSecret(hex(v.secret)));
    (player.keys as { table: PublicKey }).table = cards.table;
    const h = { ...hand(), handNumber: cards.handNumber, open: [0, 1, 2, 3].map(() => hex(v.open)) };
    expect((await player.openCardsBy(cards.seat, h, Date.now() + 2_000, undefined, 5))!.cards).toEqual(v.cards);
    expect(reads).toBe(3);
    for (mode of ["never", "hang"] as const) {
      const start = Date.now();
      expect(await player.openCardsBy(cards.seat, h, start + 60, undefined, 5)).toBeNull();
      expect(Date.now() - start).toBeLessThan(1_000);
    }
    mode = "never";
    reads = 0;
    expect(await player.openCardsBy(cards.seat, h, Date.now() + 5_000, () => true, 5)).toBeNull();
    expect(reads).toBe(1); // the turn was over: no more tries
  });
  it("reads a seat's own choices back from the public commitments, so a reload loses nothing", () => {
    const { table, seat, salt, h } = sample();
    const commits = h.lockCommits.map((r) => r.slice());
    const seqs = [[0, 0, 0, 0], [0, 0, 0, 0]];
    commits[0][seat] = P.lockCommitment(table, h.handNumber, seat, 1, 2, P.CHOICE_LOCK, salt);
    seqs[0][seat] = 2;
    commits[1][seat] = P.lockCommitment(table, h.handNumber, seat, 2, 1, P.CHOICE_HOLD, salt);
    seqs[1][seat] = 1;
    expect(P.recoverChoices(table, { ...h, lockCommits: commits, lockSeqs: seqs }, seat, salt)).toEqual([1, 0]);
    // A clock action (zeros) is hold.
    const zero = commits.map((r) => r.slice());
    zero[0][seat] = new Uint8Array(32);
    expect(P.recoverChoices(table, { ...h, lockCommits: zero, lockSeqs: seqs }, seat, salt)).toEqual([0, 0]);
    // A stale count opens as neither.
    const stale = seqs.map((r) => r.slice());
    stale[0][seat] = 3;
    expect(P.recoverChoices(table, { ...h, lockCommits: commits, lockSeqs: stale }, seat, salt)).toBeNull();
  });
  it("act carries 32 bytes either way; reveal carries the two choices", () => {
    const ix = new P.TableInstructions(new P.TableKeys(7n), key(5));
    const by = { key: key(1), token: null };
    const a = ix.act(by, "call", new Uint8Array(32).fill(1)), b = ix.act(by, "call", new Uint8Array(32).fill(2));
    expect(a.data.length).toBe(b.data.length);
    expect(a.data.length).toBe(8 + 1 + 32);
    expect(a.keys).toEqual(b.keys);
    expect(() => ix.act(by, "call", new Uint8Array(31))).toThrow();
    const r = ix.reveal(0, by, [1, 2], new Uint8Array(30), [0, 1]);
    expect(r.data.length).toBe(8 + 1 + 2 + 30 + 2);
    expect([...r.data.slice(-2)]).toEqual([0, 1]);
  });
});
