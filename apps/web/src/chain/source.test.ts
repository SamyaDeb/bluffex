// The action and its "sending…" state: shown as done only when the Hand shows it.
import { Keypair, PublicKey } from "@solana/web3.js";
import { decode, fromBase64, type Hand, keypairSigner, Player, recoverChoices, SealKey, STATE, type Table } from "@bluffex/protocol";
import { describe, expect, it } from "vitest";
import { PriceTape } from "@/game/priceTape";
import vectors from "../../../../fixtures/protocol-vectors.json";
import fixtures from "./fixtures/hands.json";
import { OnchainSource } from "./source";

const raw = (fixtures.snapshots as Record<string, { table: string; hand: string; hero: string }>)["betting-my-turn"];
const table = decode("Table", fromBase64(raw.table)), hand = decode("Hand", fromBase64(raw.hand)), me = new PublicKey(raw.hero);

function setup() {
  let release: () => void = () => {}, sent: string[] = [];
  const player = { act: (_h: Hand, kind: string) => (sent.push(kind), new Promise<void>((ok) => (release = ok))) };
  const account = { address: me, session: { per: {}, validUntil: 2e9 }, player: () => player };
  const src = new OnchainSource(table.id, new PriceTape(), account as never, {} as never);
  const s = src as unknown as { onTable(t: Table): void; onHand(h: Hand, jump?: boolean): void; status: { offsetMs: number | null; session: string } };
  s.status.offsetMs = 0;
  s.status.session = "ok";
  s.onTable(table);
  s.onHand(hand, true);
  return { src, s, sent: () => sent, release: () => release() };
}

describe("sending", () => {
  it("shows sending until the Hand shows the action, never earlier", async () => {
    const { src, s, sent, release } = setup();
    expect(src.getView().heroLegal).not.toBeNull();
    const kind = src.getView().heroLegal!.check ? "check" : "call";
    const done = src.act(kind);
    expect(sent()).toEqual([kind]);
    expect(src.getStatus().pending).toBe(kind);
    expect(src.getView().seats[src.getView().heroSeat!]!.last?.kind).not.toBe(kind); // not shown as done
    s.onHand({ ...hand, actor: (hand.actor + 1) % 4, acted: hand.acted | (1 << hand.actor), lastActions: hand.lastActions.map((a, i) => (i === hand.actor ? (kind === "check" ? 2 : 3) : a)) });
    expect(src.getStatus().pending).toBeNull(); // observed on chain
    release();
    await done;
    src.destroy();
  });
  it("refuses what the program would refuse, without sending", async () => {
    const { src, sent } = setup();
    const l = src.getView().heroLegal!;
    if (l.check) await expect(src.act("call")).rejects.toThrow("not allowed");
    else await expect(src.act("check")).rejects.toThrow("not allowed");
    expect(sent()).toEqual([]);
    expect(src.getStatus().pending).toBeNull();
    src.destroy();
  });
  it("a sat-out or short seat is reported from the Table", () => {
    const { src, s } = setup(), seat = table.seats.findIndex((x) => x.wallet.equals(me));
    s.onTable({ ...table, seats: table.seats.map((x, i) => (i === seat ? { ...x, satOut: true, stack: table.limits.minToDeal - 1n } : x)) });
    expect(src.getStatus()).toMatchObject({ satOut: true, short: true, seat });
    src.destroy();
  });
});

describe("snapshots for React", () => {
  it("the same view object until something changes, also before the first state", () => {
    const src = new OnchainSource(7n, new PriceTape(), null, {} as never);
    expect(src.getView()).toBe(src.getView());
    expect(src.getStatus()).toBe(src.getStatus());
    src.destroy();
  });
});

/** A flop turn with the seat's cards still sealed, as after a reload. A real Player with a
 *  real sealing key; only the network is made up. `reads` answers each HoleCards read. */
describe("acting before the cards are open", () => {
  const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
  const v = vectors.sealed[0], sealed = decode("HoleCards", hex(v.hole_cards)), seat = sealed.seat;
  function flop(reads: (n: number) => typeof sealed | null, secondsLeft: number) {
    const session = Keypair.generate();
    let chain: Hand = {
      ...hand, handNumber: sealed.handNumber, state: STATE.BETTING, street: 1, actor: seat, dealtIn: 15, folded: 0, acted: 0, revealed: 0, betsThisRound: 0, currentBet: 0n, committedRound: [0n, 0n, 0n, 0n],
      deadline: Math.ceil(Date.now() / 1000) + secondsLeft, open: [0, 1, 2, 3].map(() => hex(v.open)), lockCommits: [0, 1].map(() => [0, 1, 2, 3].map(() => new Uint8Array(32))), lockSeqs: [[0, 0, 0, 0], [0, 0, 0, 0]],
    };
    const t: Table = { ...table, seats: table.seats.map((x, i) => (i === seat ? { ...x, wallet: me } : { ...x, wallet: Keypair.generate().publicKey })) };
    const sent: Uint8Array[] = [];
    let n = 0;
    const per = {
      signer: keypairSigner(session),
      read: async () => reads(++n),
      send: async (ix: { data: Uint8Array }[]) => {
        const data = Uint8Array.from(ix[0].data);
        sent.push(data);
        if (data.length === 41) {
          // what the program does with `act`: store the commitment, count, pass the turn
          chain = { ...chain, lockCommits: chain.lockCommits.map((r, k) => (k === 0 ? r.map((c, i) => (i === seat ? data.slice(9) : c)) : r)), lockSeqs: [chain.lockSeqs[0].map((q, i) => (i === seat ? q + 1 : q)), chain.lockSeqs[1]], actor: (seat + 1) % 4, acted: 1 << seat };
        } else chain = { ...chain, revealed: chain.revealed | (1 << seat) };
        return { signature: "s", slot: 1, ms: 1 };
      },
    };
    const player = new Player(per as never, me, table.id, me, SealKey.fromSecret(hex(v.secret)));
    (player.keys as { table: PublicKey }).table = sealed.table; // the table these cards were sealed for
    player.snapshot = async () => ({ table: t, hand: chain, slot: 1 });
    const src = new OnchainSource(table.id, new PriceTape(), { address: me, session: { per: {}, validUntil: 2e9 }, player: () => player } as never, {} as never);
    const s = src as unknown as { onTable(t: Table): void; onHand(h: Hand, jump?: boolean): void; status: { offsetMs: number; session: string } };
    s.status.offsetMs = 0;
    s.onTable(t);
    s.onHand(chain, true); // no session yet: the background chore has opened nothing
    s.status.session = "ok";
    return { src, s, player, sent, chain: () => chain };
  }

  it("a reload on the flop and an action at once: opens the cards first, then reveals", async () => {
    const { src, s, player, sent, chain } = flop((n) => (n < 3 ? null : sealed), 6);
    src.setCashOut(true);
    await src.act("check");
    expect(sent.filter((d) => d.length === 41)).toHaveLength(1);
    const opened = (await player.openCards(seat, chain()))!;
    expect(recoverChoices(sealed.table, chain(), seat, opened.salt)).toEqual([1, 0]); // opens, as the lock asked for
    // The showdown: the client reveals by itself, with choices the program accepts.
    s.onHand({ ...chain(), state: STATE.REVEAL, actor: 255 });
    await expect.poll(() => chain().revealed & (1 << seat)).toBeTruthy();
    src.destroy();
  });
  it("cards that stay closed: nothing is sent, and the player is told; a fold still goes", async () => {
    const { src, sent } = flop(() => null, 1);
    await expect(src.act("check")).rejects.toThrow("could not be opened");
    expect(sent).toEqual([]);
    expect(src.getStatus()).toMatchObject({ pending: null, error: expect.stringContaining("Your cards could not be opened") });
    await src.act("fold");
    expect(sent).toHaveLength(1);
    expect(sent[0].slice(9).some((b) => b !== 0)).toBe(true); // never the zeros of the clock
    src.destroy();
  });
  it("the clock acts while the cards are being opened: nothing is sent", async () => {
    const { src, s, sent, chain } = flop(() => null, 6);
    const done = src.act("check");
    s.onHand({ ...chain(), actor: (seat + 1) % 4, acted: 1 << seat });
    await expect(done).rejects.toThrow("Not sent");
    expect(sent).toEqual([]);
    src.destroy();
  });
});
