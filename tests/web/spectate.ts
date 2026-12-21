// Phase 9, parts C and D, on the house table (devnet and devnet-tee, the local relayer and a
// Playwright build with NEXT_PUBLIC_TEST_HOOKS=1):
//   C: browser B (a person) and a spectator browser never receive another player's secrets,
//      keep no login token in the page URL, referrer, storage, DOM or console, and talk only
//      to the allowed hosts; the server pages fetch nothing private; a house bot killed in
//      the middle of a hand prints nothing private; the TEE check runs in a browser.
//   D: spectator mode, opened from the lobby and from a link: no wallet, no login, no action
//      bar, sound off; hole cards appear only when revealed, through a showdown, a fold win
//      and a void hand, followed whole.
// A and C are this process's players (the player-a and player-b test keys). Their secrets
// (entropy, salts, sealed cards, keys) stay in this process's memory and are never printed:
// evidence records counts and yes/no only. The public Table and Hand bytes recorded here
// become the spectator unit-test fixtures. Usage: npx tsx spectate.ts
import { Keypair } from "@solana/web3.js";
import type { BrowserContext, Page } from "playwright";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { HOUSE, APP, appendEvidence, closeBrowser, context, sleep, sol } from "./lib.ts";
import { Secrets } from "./secrets.ts";
import * as P from "../devnet/lib.ts";

const TABLE = BigInt(HOUSE), keys = new P.TableKeys(TABLE), ix = new P.TableInstructions(keys, P.QUEUE);
const payer = P.load("privacy-payer"), anon = await P.observer(null), secrets = new Secrets();
const STACK = process.env.STACK_DIR ?? `${process.env.HOME}/.config/solana/market-holdem/game/relayer-phase9`;
const PIDS = process.env.STACK_PIDS ?? "";
// SPECTATOR_FIXTURE writes the recorded snapshots elsewhere, leaving the unit-test fixture as it is.
const FIXTURE = process.env.SPECTATOR_FIXTURE ?? `${P.ROOT}apps/web/src/chain/fixtures/spectator.json`;
const ev: any = { kind: "spectator and browser privacy", table: HOUSE, hands: [], notes: [] };
const before = await sol(), payerBefore = await P.base.balance(payer.publicKey);

// ---------- this process's players ----------
interface H { name: string; wallet: Keypair; session: Keypair; W: P.Per; X: P.Per; seal: P.SealKey; player: P.Player; seat: number }
async function human(name: string, file: string, seat: number): Promise<H> {
  const wallet = P.load(file), W = await P.observer(wallet), session = Keypair.generate(), w = wallet.publicKey;
  await P.base.send([P.session.create(w, session.publicKey, payer.publicKey, Math.floor(Date.now() / 1000) + 3 * 3600)], [payer, wallet, session].map(P.keypairSigner));
  await P.waitFor(() => W.account(P.sessionTokenKey(session.publicKey, w)), 30_000, 100);
  await W.send([P.custody.setSessionViewer(w, session.publicKey, null)]);
  const seal = P.SealKey.generate(), X = await P.observer(session);
  secrets.add(wallet.secretKey.slice(0, 32));
  secrets.add(session.secretKey.slice(0, 32));
  secrets.add(seal.exportSecret());
  return { name, wallet, session, W, X, seal, seat, player: new P.Player(X, w, TABLE, P.QUEUE, seal) };
}
async function snap() {
  const r = await anon.call<any>("getMultipleAccounts", [[keys.table.toBase58(), keys.hand.toBase58()], { encoding: "base64", commitment: "processed" }]);
  const [tb, hb] = r.value.map((v: any) => v.data[0] as string);
  return { table: P.decode("Table", Buffer.from(tb, "base64")), hand: P.decode("Hand", Buffer.from(hb, "base64")), raw: { table: tb, hand: hb } };
}
const recorded: Record<string, { table: string; hand: string; note: string }> = {};
function record(label: string, s: Awaited<ReturnType<typeof snap>>, note: string) {
  if (!recorded[label]) recorded[label] = { ...s.raw, note };
}
const stageName = (h: P.Hand) => (h.state === P.STATE.BETTING ? `betting-${["preflop", "flop", "turn", "river"][h.street]}` : h.state === P.STATE.CAPTURE ? `capture-p${h.prices.findIndex((p) => p === 0n)}` : P.STATE_NAMES[h.state].toLowerCase().replace(/ /g, "_"));
type Plan = "call" | "void" | "c_folds";
/** This process's players play every hand they are in, all the time (missing entropy or a
 *  turn would sit them out): check or call, open, reveal, sit back in. A hand's plan can be
 *  set ahead by its number; otherwise "call". */
const players: H[] = [], plans = new Map<bigint, Plan>(), opened = new Map<string, P.OpenedHand>(), busy = new Set<string>();
let latest: Awaited<ReturnType<typeof snap>> | null = null, autopilotOn = true;
const listeners = new Set<(s: Awaited<ReturnType<typeof snap>>) => void>();
function job(k: string, f: () => Promise<unknown>) {
  if (busy.has(k)) return;
  busy.add(k);
  f().then(() => setTimeout(() => busy.delete(k), 60_000), () => setTimeout(() => busy.delete(k), 800));
}
async function autopilot() {
  while (autopilotOn) {
    const s = await snap().catch(() => null);
    if (s) {
      latest = s;
      listeners.forEach((l) => l(s));
      const h = s.hand, plan = plans.get(h.handNumber) ?? "call";
      for (const p of players) {
        const seat = s.table.seats[p.seat];
        if (!seat.wallet.equals(p.wallet.publicKey)) continue;
        if (seat.satOut) job(`in${p.name}:${h.handNumber}`, async () => {
          if (seat.stack < s.table.limits.minToDeal) await p.player.topUp(p.seat);
          await p.player.sitIn(p.seat);
        });
        if (h.state === P.STATE.SEEDING && P.has(h.eligible, p.seat) && !P.has(h.submitted, p.seat))
          job(`e${p.name}:${h.handNumber}:${h.deadline}`, async () => {
            const bytes = P.randomBytes(32);
            secrets.add(bytes);
            await p.player.submitEntropy(p.seat, h, bytes);
          });
        const k = `${p.name}:${h.handNumber}`;
        const mine = h.state >= P.STATE.BETTING && h.state <= P.STATE.FOLD_WIN && P.has(h.dealtIn, p.seat) && !P.has(h.folded, p.seat);
        if (mine && !opened.has(k))
          job(`o${k}`, async () => {
            const o = await p.player.openCards(p.seat, h);
            if (!o) throw new Error("not yet");
            secrets.add(o.salt);
            secrets.add((await p.X.read("HoleCards", keys.cards[p.seat]))?.sealed);
            opened.set(k, o);
          });
        if (h.state === P.STATE.BETTING && h.actor === p.seat)
          job(`a${k}:${h.street}:${h.betsThisRound}:${h.acted}:${h.currentBet}`, () => p.player.act(h, plan === "c_folds" && p.name === "C" ? "fold" : h.currentBet > h.committedRound[p.seat] ? "call" : "check", opened.get(k) ?? null));
        if (h.state === P.STATE.REVEAL && mine && plan !== "void" && opened.has(k) && !P.has(h.revealed, p.seat)) job(`r${k}`, () => p.player.reveal(p.seat, h, opened.get(k)!));
        if (P.betweenHands(h) && h.lastResult.handNumber > 0n && P.has(h.lastResult.dealtIn, p.seat)) job(`rec${p.name}:${h.lastResult.handNumber}`, () => p.player.recordResult(h));
      }
    }
    await sleep(150);
  }
}
/** Waits for the next hand in which every seat in `seats` is dealt a hand, gives it `plan`,
 *  and returns its result once settled. */
async function playHand(plan: Plan, label: string, seats: number[], during?: (h: P.Hand) => void) {
  let number: bigint | null = null, result: P.Hand | null = null, lastState = "none";
  const l = (s: Awaited<ReturnType<typeof snap>>) => {
    const h = s.hand;
    lastState = P.STATE_NAMES[h.state];
    if (number === null && h.state === P.STATE.SEEDING && seats.every((x) => P.has(h.eligible, x))) {
      number = h.handNumber;
      plans.set(number, plan);
    }
    if (number === null) return;
    if (h.handNumber === number) {
      record(`${label}:${stageName(h)}`, s, `${label} hand, ${stageName(h)}`);
      during?.(h);
    }
    if (h.lastResult.handNumber === number && P.betweenHands(h)) result = h;
  };
  listeners.add(l);
  for (const end = Date.now() + 360_000; Date.now() < end && !result; ) await sleep(200);
  listeners.delete(l);
  if (!result) throw new Error(`${label}: the hand did not settle (last state ${lastState}, hand ${number})`);
  const h: P.Hand = result, r = h.lastResult;
  return {
    hand: Number(number), kind: r.end === 3 ? "void" : r.end === 2 ? "foldWin" : P.seatsOf(r.winners).length > 1 ? "split" : "showdown",
    dealt_in: P.seatsOf(r.dealtIn).join(","), revealed: P.seatsOf(r.revealed).join(","), winners: P.seatsOf(r.winners).join(","),
    not_revealed: P.seatsOf(r.dealtIn).filter((x) => !P.has(r.revealed, x)).join(","),
  };
}
async function sitAll(hs: H[]) {
  const { table } = await snap();
  const need = hs.filter((p) => !table.seats[p.seat].wallet.equals(p.wallet.publicKey));
  if (need.length) await hs[0].X.send(need.map((p) => ix.sit(p.seat, P.asSession(p.session.publicKey, p.wallet.publicKey), p.wallet.publicKey, p.seal.publicKey)), need.map((p) => P.keypairSigner(p.session)));
  for (const p of hs) if ((await snap()).table.seats[p.seat].satOut) await p.player.sitIn(p.seat);
}
async function leave(p: H) {
  const still = async () => (await snap()).table.seats[p.seat].wallet.equals(p.wallet.publicKey);
  await P.waitFor(() => p.player.leave(p.seat).then(() => true, async () => !(await still())), 150_000, 1000);
}

// ---------- the browsers' traffic, kept in memory ----------
const ALLOWED = ["localhost:3000", "127.0.0.1:8787", "127.0.0.1:8788", "127.0.0.1:8789", "127.0.0.1:8790", "127.0.0.1:8791", "api.devnet.solana.com", "devnet-tee.magicblock.app", "pccs.phala.network", "api.trustedservices.intel.com"];
interface Seen { hosts: Set<string>; bodies: string[]; frames: string[]; urls: string[]; referers: string[]; pages: string[]; console: string[]; tokens: Set<string>; auth: number; relayer: number }
function capture(ctx: BrowserContext): Seen {
  const s: Seen = { hosts: new Set(), bodies: [], frames: [], urls: [], referers: [], pages: [], console: [], tokens: new Set(), auth: 0, relayer: 0 };
  ctx.on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol === "data:" || u.protocol === "blob:") return;
    s.hosts.add(u.host);
    s.urls.push(r.url());
    const tok = u.searchParams.get("token");
    if (tok) s.tokens.add(tok);
    if (u.pathname.startsWith("/auth/")) s.auth++;
    if (["127.0.0.1:8787", "127.0.0.1:8788"].includes(u.host)) s.relayer++;
    const ref = r.headers()["referer"];
    if (ref) s.referers.push(ref);
    const body = r.postData();
    if (body) s.bodies.push(body);
  });
  ctx.on("response", async (r) => {
    try {
      if (!/\.(js|css|woff2?|png|svg|ico)(\?|$)/.test(r.url())) s.bodies.push(await r.text());
    } catch {}
  });
  ctx.on("page", (p) => watchPage(p, s));
  return s;
}
function watchPage(p: Page, s: Seen) {
  p.on("websocket", (ws) => {
    const u = new URL(ws.url());
    s.hosts.add(u.host);
    const tok = u.searchParams.get("token");
    if (tok) s.tokens.add(tok);
    ws.on("framereceived", (f) => s.frames.push(String(f.payload)));
    ws.on("framesent", (f) => s.frames.push(String(f.payload)));
  });
  p.on("framenavigated", (f) => f === p.mainFrame() && s.pages.push(f.url()));
  p.on("console", (m) => s.console.push(m.text()));
  p.on("pageerror", (e) => s.console.push(String(e.message)));
}
/** localStorage, sessionStorage and every IndexedDB store, as one string (kept in memory). */
async function storage(p: Page): Promise<{ text: string; local_keys: number; session_keys: number; idb_databases: number; idb_records: number }> {
  // Passed as text: functions compiled by tsx carry a helper the page does not have.
  return p.evaluate(`(async () => {
    const enc = (v) => (v instanceof Uint8Array || v instanceof ArrayBuffer ? Array.from(new Uint8Array(v)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, enc(x)])) : v);
    const out = [];
    const ls = Object.keys(localStorage), ss = Object.keys(sessionStorage);
    for (const k of ls) out.push([k, localStorage.getItem(k)]);
    for (const k of ss) out.push([k, sessionStorage.getItem(k)]);
    let records = 0;
    const dbs = (indexedDB.databases ? await indexedDB.databases() : []);
    for (const d of dbs) {
      if (!d.name) continue;
      const db = await new Promise((res, rej) => { const r = indexedDB.open(d.name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      for (const st of Array.from(db.objectStoreNames)) {
        const all = await new Promise((res) => { const r = db.transaction(st).objectStore(st).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => res([]); });
        records += all.length;
        out.push([d.name, st, all.map(enc)]);
      }
      db.close();
    }
    return { text: JSON.stringify(out), local_keys: ls.length, session_keys: ss.length, idb_databases: dbs.length, idb_records: records };
  })()`);
}
async function privacyOf(name: string, s: Seen, pages: Page[]) {
  const html = (await Promise.all(pages.map((p) => p.content().catch(() => "")))).join("\n");
  const st = await Promise.all(pages.slice(0, 1).map(storage));
  const tokens = [...s.tokens];
  const hasTok = (text: string) => tokens.filter((t) => text.includes(t)).length;
  const r = {
    requests: s.urls.length, ws_frames: s.frames.length, bodies: s.bodies.length,
    secrets_known: secrets.size,
    secrets_in_traffic: s.bodies.reduce((n, b) => n + secrets.count(b), 0) + s.frames.reduce((n, b) => n + secrets.count(b), 0),
    secrets_in_dom: secrets.count(html),
    secrets_in_console: secrets.count(s.console.join("\n")),
    secrets_in_storage: st.reduce((n, x) => n + secrets.count(x.text), 0),
    storage: st.map(({ text: _t, ...rest }) => rest)[0],
    own_tokens_seen: tokens.length,
    token_in_page_url: s.pages.some((u) => /[?&]token=/.test(u)) || s.pages.reduce((n, u) => n + hasTok(u), 0) > 0,
    token_in_referer: s.referers.some((u) => /[?&]token=/.test(u)) || s.referers.reduce((n, u) => n + hasTok(u), 0) > 0,
    token_in_storage: st.reduce((n, x) => n + hasTok(x.text), 0) > 0,
    token_in_dom: hasTok(html) > 0,
    token_in_console: hasTok(s.console.join("\n")) > 0,
    login_requests: s.auth, relayer_requests: s.relayer,
    hosts: [...s.hosts].sort(), other_hosts: [...s.hosts].filter((h) => !ALLOWED.includes(h)),
  };
  ev[`privacy_${name}`] = r;
  return r;
}

// ---------- the spectator's screen ----------
const shownNow = (p: Page) => p.evaluate(() => {
  const root = document.querySelector("[data-testid=live-table]");
  // Face values in a seat that the view says is not revealed would be a hidden card.
  const hiddenFaces = Array.from(document.querySelectorAll(".pod-cards:not(.is-revealed) .ccard-mult")).length;
  return {
    hand: Number(root?.getAttribute("data-hand")), stage: root?.getAttribute("data-stage") ?? "", result: root?.getAttribute("data-result") ?? "", shown: root?.getAttribute("data-shown") ?? "",
    hiddenFaces,
    faces: Array.from(document.querySelectorAll(".pod-cards")).flatMap((pc) => {
      const seat = Number(pc.parentElement?.querySelector(".pod-avatar")?.getAttribute("data-seat"));
      return Array.from(pc.querySelectorAll(".ccard-face")).map((f) => {
        const m = Number((f.querySelector(".ccard-mult")?.textContent ?? "").replace("×", ""));
        return m ? { seat, value: f.classList.contains("ccard-short") ? -m : m } : null;
      }).filter((x) => x !== null) as { seat: number; value: number }[];
    }),
    revealedPods: document.querySelectorAll(".pod-cards.is-revealed").length,
    hero: document.querySelectorAll(".hero, .hero-card").length, actionButtons: document.querySelectorAll(".cbtn, [data-testid=join-table], [data-testid=close-table]").length,
    sound: document.querySelector("[data-testid=spectator-sound]")?.getAttribute("aria-pressed") ?? "",
  };
});
function watchScreen(p: Page) {
  // Every card ever shown publicly, by seat and hand, from the chain.
  const pub = new Map<number, Map<number, number[]>>();
  const learn = (h: P.Hand) => {
    const put = (seat: number, hand: bigint, cards: number[]) => { const m = pub.get(seat) ?? new Map(); m.set(Number(hand), cards); pub.set(seat, m); };
    for (const x of P.seatsOf(h.revealed)) if (h.state >= P.STATE.BETTING && h.state <= P.STATE.SETTLED) put(x, h.handNumber, h.cards[x]);
    for (const x of P.seatsOf(h.lastResult.revealed)) put(x, h.lastResult.handNumber, h.lastResult.cards[x]);
  };
  const handAccount = keys.hand.toBase58();
  const chips = { hands: new Set<number>(), bad_links: 0 };
  const out = { chips, samples: 0, hidden_faces: 0, faces_seen: 0, faces_not_public: 0, faces_from_last_hand_while_leaving: 0, hero_or_action_bar: 0, shown_before_reveal: 0, stages: new Set<string>(), results: [] as { hand: number; result: string; shown: string }[] };
  let on = true;
  (async () => {
    while (on) {
      try {
        const s0 = await snap(), v = await shownNow(p), s = await snap();
        learn(s0.hand);
        learn(s.hand);
        out.samples++;
        // A face is allowed only if that seat publicly revealed exactly that card in this hand
        // or the one before (cards of the last hand animate away when the next one starts).
        for (const f of v.faces) {
          out.faces_seen++;
          const hands = pub.get(f.seat), now = Number(s.hand.handNumber);
          const inHand = (n: number) => !!hands?.get(n)?.includes(f.value);
          if (inHand(now) || inHand(Number(s.hand.lastResult.handNumber))) continue;
          if (inHand(now - 1)) { out.faces_from_last_hand_while_leaving++; continue; }
          out.faces_not_public++;
        }
        out.stages.add(v.stage);
        out.hidden_faces += v.hiddenFaces;
        if (v.hero || v.actionButtons) out.hero_or_action_bar++;
        // Every seat the screen shows must be revealed on the chain, now or in the settled result.
        // The screen may show the settled hand a moment after the chain moved on: a seat counts
        // as public if either snapshot (before or after reading the screen) has it revealed.
        const open = new Set([s0.hand, s.hand].flatMap((h) => [...P.seatsOf(h.revealed), ...P.seatsOf(h.lastResult.revealed)]));
        if (v.shown && v.shown.split(",").some((x) => !open.has(Number(x)))) out.shown_before_reveal++;
        if (v.result && !out.results.some((r) => r.hand === v.hand)) out.results.push({ hand: v.hand, result: v.result, shown: v.shown });
        // Play the Market A: the "Pot paid on-chain" chip, public data only, linking the Hand account.
        const chip = await p.evaluate(() => { const c = document.querySelector("[data-testid=settle-chip]"); return c ? { hand: Number(c.getAttribute("data-hand")), href: c.querySelector("[data-testid=settle-link]")?.getAttribute("href") ?? "" } : null; });
        if (chip) {
          chips.hands.add(chip.hand);
          if (!chip.href.includes(`/address/${handAccount}`) || chip.href.includes("token")) chips.bad_links++;
        }
      } catch {}
      await sleep(250);
    }
  })();
  return { out, stop: () => (on = false) };
}

// ---------- the house bots: kill one in the middle of a hand ----------
const botPid = (name: string) => {
  const lines = PIDS && fs.existsSync(PIDS) ? fs.readFileSync(PIDS, "utf8").trim().split("\n") : [];
  const l = lines.filter((x) => x.startsWith(name + " ")).at(-1);
  return l ? Number(l.split(" ")[1]) : null;
};
const botSecrets = (n: number) => {
  const s = new Secrets(), d = `${P.DIR}/bots/bot-${n}`;
  for (const f of ["wallet", "session"]) { try { s.add(P.loadFile(`${d}/${f}.json`).secretKey.slice(0, 32)); } catch {} }
  try { s.add(Uint8Array.from(JSON.parse(fs.readFileSync(`${d}/seal.json`, "utf8")))); } catch {}
  return s;
};
/** Counts only: known secrets, and anything shaped like a raw key or salt. */
function scanLog(text: string, extra: Secrets[]) {
  return {
    bytes: text.length,
    known_secrets: secrets.count(text) + extra.reduce((n, s) => n + s.count(text), 0),
    hex_32_byte_runs: (text.match(/\b[0-9a-f]{64}\b/gi) ?? []).length,
    base64_32_or_64_byte_runs: (text.match(/[A-Za-z0-9+/]{43}=|[A-Za-z0-9+/]{86}==/g) ?? []).length,
    byte_arrays: (text.match(/\[(\s*\d{1,3}\s*,){15,}/g) ?? []).length,
    words: (text.match(/\b(salt|entropy|secret|seal(ing)? key|session key|token=)/gi) ?? []).length,
  };
}

let A: H | null = null, C: H | null = null;
const browsers: BrowserContext[] = [];
try {
  // ----- SSR: the server pages hold no chain state and fetch nothing private -----
  const pid = botPid("web");
  const conns = () => { try { return execFileSync("lsof", ["-a", "-i", "-n", "-P", "-p", String(execFileSync("pgrep", ["-P", String(pid)]).toString().trim().split("\n").join(","))]).toString().split("\n").filter((l) => /ESTABLISHED|SYN_SENT/.test(l) && !/127\.0\.0\.1|::1|localhost/.test(l)).length; } catch { return 0; } };
  const ssr: any = { outbound_connections_before: pid ? conns() : "not tested (no web pid)" };
  for (const path of [`/t/${HOUSE}`, `/t/${HOUSE}?watch=1`, "/play", "/live", "/lobby"]) {
    const html = await (await fetch((process.env.WEB_PORT ? `http://127.0.0.1:${process.env.WEB_PORT}` : APP) + path)).text();
    ssr[path] = { bytes: html.length, chain_state_in_html: /data-hand="\d/.test(html), token_text: /[?&]token=/.test(html), secrets: secrets.count(html) };
  }
  ssr.outbound_connections_after = pid ? conns() : "not tested";
  ev.ssr = ssr;

  // ----- players -----
  A = await human("A", "player-a", 0);
  C = await human("C", "player-b", 1);
  players.push(A, C);
  void autopilot();
  for (const p of [A, C]) {
    const l = await p.W.read("PlayerLedger", P.ledgerKey(p.wallet.publicKey));
    if (!l || !P.isNobody(l.table)) throw new Error(`${p.name} is seated somewhere or has no ledger`);
  }

  // ----- spectator 1 from the lobby; spectator 2 from a link -----
  const S = await context();
  browsers.push(S);
  const seenS = capture(S), s1 = await S.newPage();
  await s1.goto(`${APP}/lobby`);
  await s1.locator(`[data-table="${HOUSE}"] [data-testid=watch-table]`).click({ timeout: 30_000 });
  await s1.waitForURL((u) => u.href.endsWith(`/t/${HOUSE}?watch=1`), { timeout: 30_000 });
  await s1.getByTestId("live-table").waitFor({ timeout: 60_000 });
  const first = await shownNow(s1);
  ev.spectator_open = { from_lobby: s1.url().endsWith(`/t/${HOUSE}?watch=1`), spectator_attr: await s1.getByTestId("live-table").getAttribute("data-spectator"), sound_off_by_default: first.sound === "false", hero_or_actions: first.hero + first.actionButtons };
  const S2 = await context();
  browsers.push(S2);
  const seenS2 = capture(S2), s2 = await S2.newPage();
  await s2.goto(`${APP}/t/${HOUSE}?watch=1`);
  await s2.getByTestId("live-table").waitFor({ timeout: 60_000 });
  ev.spectator_open.from_link = (await s2.getByTestId("live-table").getAttribute("data-spectator")) === "1";
  const screen = watchScreen(s1);

  // ----- B: a person in a browser (the saved Phase 8 browser) -----
  const B = await context(`${P.DIR}/web-B.json`);
  browsers.push(B);
  const seenB = capture(B), b = await B.newPage();
  await b.goto(`${APP}/t/${HOUSE}`);
  await b.getByTestId("live-table").waitFor({ timeout: 60_000 });

  // Hand 1: A, B and the two house bots, to the showdown (B calls from its browser).
  await sitAll([A]);
  if ((await b.getByTestId("live-table").getAttribute("data-seat")) === "") await b.getByTestId("join-table").click({ timeout: 60_000 });
  await b.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat") !== "", null, { timeout: 180_000 });
  const bSeat = Number(await b.getByTestId("live-table").getAttribute("data-seat"));
  let calling = true;
  (async () => { while (calling) { try { if ((await b.getByTestId("live-table").getAttribute("data-turn")) === "1") await b.locator(".cbtn-call").click({ timeout: 2000 }); for (const id of ["banner-satout", "banner-short"]) { const btn = b.getByTestId(id).getByRole("button"); if (await btn.isVisible()) await btn.click({ timeout: 2000 }); } } catch {} await sleep(250); } })();
  await P.waitFor(async () => (await snap()).table.seats.filter((x) => !P.isNobody(x.wallet)).length === 4, 90_000, 500);
  ev.hands.push({ plan: "showdown, with B's browser and the bots", ...(await playHand("call", "showdown", [A.seat, bSeat])) });
  calling = false;
  await b.waitForFunction(() => !!document.querySelector("[data-testid=live-table]")?.getAttribute("data-result"), null, { timeout: 60_000 }).catch(() => {});
  ev.privacy_B_seat = bSeat;
  await privacyOf("B", seenB, [b]);
  // B leaves from its browser.
  for (let i = 0; i < 150 && (await b.getByTestId("live-table").getAttribute("data-seat")) !== ""; i++) {
    const btn = b.locator("button", { hasText: "Leave seat" });
    if (await btn.isEnabled().catch(() => false)) await btn.click().catch(() => {});
    await sleep(1000);
  }

  // Hand 2: the bots are killed in the middle of it; they time out and A wins by fold (or
  // the hand ends as the chain says). Then C sits with A.
  const killed: any = {};
  const logs = [1, 2].map((n) => `${STACK}/bot-${n}.log`), sizes = logs.map((f) => (fs.existsSync(f) ? fs.statSync(f).size : 0));
  const h2 = await playHand("call", "bots_killed", [A.seat], (h) => {
    if (h.state === P.STATE.BETTING && !killed.at) {
      killed.at = stageName(h);
      for (const n of [1, 2]) {
        const pid = botPid(`bot-${n}`);
        // SIGKILL: SIGTERM makes a bot finish the hand and leave, which is not a crash.
        killed[`bot-${n}`] = pid ? (() => { try { process.kill(pid, "SIGKILL"); return "killed (SIGKILL)"; } catch (e) { return `not running: ${(e as Error).message.slice(0, 40)}`; } })() : "no pid";
      }
    }
  }).catch((e) => ({ failed: P.errMsg(e) }));
  ev.hands.push({ plan: "house bots killed mid-hand", ...h2 });
  await sleep(4000);
  const bs = [botSecrets(1), botSecrets(2)];
  killed.output_after_kill = logs.map((f, i) => scanLog(fs.existsSync(f) ? fs.readFileSync(f, "utf8").slice(sizes[i]) : "", bs));
  ev.bot_kill = killed;

  // Whole logs of every service, read here in memory; counts only.
  ev.log_scan = Object.fromEntries(fs.readdirSync(STACK).filter((f) => f.endsWith(".log")).map((f) => [f, scanLog(fs.readFileSync(`${STACK}/${f}`, "utf8"), bs)]));

  // Hands 3 and 4: A and C only (the bots are gone or sat out).
  await sitAll([C]);
    // Only A and C are dealt in once the killed bots are sat out.
  const onlyUs = async () => P.waitFor(async () => { const s = await snap(); return s.table.seats.every((x, i) => P.isNobody(x.wallet) || x.satOut || i === A!.seat || i === C!.seat); }, 240_000, 1000);
  await onlyUs();
  ev.hands.push({ plan: "fold win: C folds", ...(await playHand("c_folds", "fold_win", [A.seat, C.seat])) });
  ev.hands.push({ plan: "void: nobody reveals", ...(await playHand("void", "void", [A.seat, C.seat])) });
  autopilotOn = false;
  await sleep(500);
  await Promise.all([leave(A), leave(C)]);

  // The spectators, after everything.
  await sleep(3000);
  screen.stop();
  ev.spectator_screen = { ...screen.out, chips: undefined, stages: [...screen.out.stages] };
  ev.spectator_settle_chip = { hands: [...screen.out.chips.hands], bad_links: screen.out.chips.bad_links };
  ev.spectator_followed = ev.hands.filter((h: any) => h.hand).map((h: any) => ({ hand: h.hand, chain: h.kind, chain_revealed: h.revealed, screen: screen.out.results.find((r) => r.hand === h.hand) ?? null }));
  await privacyOf("spectator_lobby", seenS, [s1]);
  await privacyOf("spectator_link", seenS2, [s2]);

  // ----- the TEE check button, in a fresh browser -----
  const Tb = await context();
  browsers.push(Tb);
  const seenT = capture(Tb), tp = await Tb.newPage();
  await tp.goto(`${APP}/rules`);
  await tp.getByTestId("tee-check").locator("button").click();
  await tp.waitForFunction(() => ["verified", "failed"].includes(document.querySelector("[data-testid=tee-check]")?.getAttribute("data-state") ?? ""), null, { timeout: 120_000 }).catch(() => {});
  ev.tee_button = { state: await tp.getByTestId("tee-check").getAttribute("data-state"), hosts: [...seenT.hosts].sort(), login_requests: seenT.auth };
} catch (e) {
  ev.failed = P.errMsg(e);
} finally {
  autopilotOn = false;
  for (const p of [A, C]) if (p) await leave(p).catch(() => {});
  // Start the killed bots again (the same launcher started them), and read what they print
  // while they recover from a seat they were thrown out of or sat out of.
  if (ev.bot_kill && Object.values(ev.bot_kill).includes("killed (SIGKILL)") && process.env.STACK_START) {
    const logs = [1, 2].map((n) => `${STACK}/bot-${n}.log`), sizes = logs.map((f) => (fs.existsSync(f) ? fs.statSync(f).size : 0));
    try {
      execFileSync(process.env.STACK_START, ["bot-1", "bot-2"], { stdio: "ignore" });
      await sleep(30_000);
      const bs = [botSecrets(1), botSecrets(2)];
      ev.bot_kill.restarted = true;
      ev.bot_kill.output_after_restart = logs.map((f, i) => scanLog(fs.readFileSync(f, "utf8").slice(sizes[i]), bs));
    } catch (e) {
      ev.bot_kill.restarted = `failed: ${P.errMsg(e)}`;
    }
  }
  for (const c of browsers) await c.close().catch(() => {});
  await closeBrowser();
}

// A failed run must not replace the unit tests' recording with half a hand or nothing.
if (!ev.failed) fs.writeFileSync(FIXTURE, JSON.stringify({ note: `Public Table and Hand bytes of house table ${HOUSE}, read with no login on devnet-tee by tests/web/spectate.ts. Public data only.`, snapshots: recorded }, null, 1) + "\n");
const end = await sol();
ev.fixture_snapshots = Object.keys(recorded).length;
ev.lamports = { sponsor: before.sponsor - end.sponsor, faucet: before.faucet - end.faucet, privacy_payer: payerBefore - (await P.base.balance(payer.publicKey)) };
const pv = (k: string) => ev[`privacy_${k}`];
const clean = (r: any, spectator: boolean) => r && !r.secrets_in_traffic && !r.secrets_in_dom && !r.secrets_in_console && !r.secrets_in_storage && !r.token_in_page_url && !r.token_in_referer && !r.token_in_storage && !r.token_in_dom && !r.token_in_console && r.other_hosts.length === 0 && (!spectator || (r.login_requests === 0 && r.relayer_requests === 0 && r.own_tokens_seen === 0));
const kinds = new Set(ev.hands.map((h: any) => h.kind));
ev.pass = {
  browser_B: clean(pv("B"), false),
  spectators: clean(pv("spectator_lobby"), true) && clean(pv("spectator_link"), true),
  spectator_screen: !!ev.spectator_screen && ev.spectator_screen.faces_not_public === 0 && ev.spectator_screen.hero_or_action_bar === 0 && ev.spectator_screen.shown_before_reveal === 0 && ev.spectator_open?.sound_off_by_default && ev.spectator_open?.from_link,
  settle_chip: !!ev.spectator_settle_chip && ev.spectator_settle_chip.bad_links === 0 && ev.hands.filter((h: any) => h.hand).every((h: any) => ev.spectator_settle_chip.hands.includes(h.hand)),
  followed_showdown_foldwin_void: ["showdown", "foldWin", "void"].every((k) => kinds.has(k) || (k === "showdown" && kinds.has("split"))) && ev.spectator_followed?.every((f: any) => f.screen && f.screen.result === f.chain && f.screen.shown === (f.chain === "void" ? "" : f.chain_revealed)),
  ssr: !!ev.ssr && [`/t/${HOUSE}`, `/t/${HOUSE}?watch=1`, "/play", "/live", "/lobby"].every((p) => !ev.ssr[p].chain_state_in_html && !ev.ssr[p].token_text && !ev.ssr[p].secrets),
  bot_kill_output: !!ev.bot_kill && [...ev.bot_kill.output_after_kill, ...(ev.bot_kill.output_after_restart ?? [])].every((x: any) => !x.known_secrets && !x.hex_32_byte_runs && !x.base64_32_or_64_byte_runs && !x.byte_arrays),
  logs: !!ev.log_scan && Object.values(ev.log_scan).every((x: any) => !x.known_secrets),
  tee_button: ev.tee_button?.state === "verified",
};
ev.all_pass = !ev.failed && Object.values(ev.pass).every(Boolean);
console.log(JSON.stringify({ pass: ev.pass, failed: ev.failed ?? null, hands: ev.hands, lamports: ev.lamports }, null, 1));
appendEvidence("spectator_and_browser_privacy", ev);
process.exit(0);
