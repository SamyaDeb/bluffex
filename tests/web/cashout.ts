// Play the Market Phase D: Cash Out in two browsers on devnet. A (web-A) turns on the switch
// on the turn and acts; B (web-B) holds. Checked:
//   - A sees "LOCKED ... pts" and its lock line only after the chain shows the lock;
//   - B cannot tell: B's page never shows a lock, and A's pod on B's screen shows nothing
//     about it before the showdown (its text is recorded and searched);
//   - at a showdown where A revealed, both pages show "cashed out at TURN" on A;
//   - a hand A locked and then lost by folding, or mucked, never shows it.
// Plays up to CASHOUT_HANDS hands (default 10) until it has seen a revealed lock, and keeps
// going for a fold or muck while hands remain. Never takes screenshots: cards are on screen.
// HOUSE_TABLE: the house table id (default 30).
import type { BrowserContext, Page } from "playwright";
import { APP, appendEvidence, closeBrowser, context, sleep, sol, watchConsole } from "./lib.ts";
import * as P from "../devnet/lib.ts";

const HOUSE = process.env.HOUSE_TABLE ?? "30", HANDS = Number(process.env.CASHOUT_HANDS ?? 10);
const ev: any = { hands: [] }, before = await sol(), errors: string[] = [];
const attr = (p: Page, a: string) => p.getByTestId("live-table").getAttribute(`data-${a}`);

async function seat(ctx: BrowserContext, name: string) {
  const page = await ctx.newPage();
  errors.push(...watchConsole(page, name));
  await page.goto(APP);
  await page.getByTestId("play-now").click();
  await page.waitForURL(new RegExp(`/t/${HOUSE}$`), { timeout: 150_000 });
  await page.getByTestId("live-table").waitFor();
  await page.waitForFunction(() => document.querySelector("[data-testid=live-table]")?.getAttribute("data-seat") !== "", null, { timeout: 60_000 });
  return page;
}
const text = (p: Page, sel: string) => p.locator(sel).first().innerText({ timeout: 1000 }).catch(() => "");

const A = await context(`${P.DIR}/web-A.json`), B = await context(`${P.DIR}/web-B.json`);
// The chain's own word on each settled hand, from public state with no login.
const anon = await P.observer(null), keys = new P.TableKeys(BigInt(HOUSE));
async function chainResult(hand: string, seat: number) {
  for (let i = 0; i < 20; i++) {
    const raw = await anon.account(keys.hand).catch(() => null);
    if (raw) {
      const r = P.decode("Hand", raw.data).lastResult;
      if (r.handNumber.toString() === hand) return { end: ["none", "showdown", "fold_win", "void"][r.end], a_revealed: P.has(r.revealed, seat), a_lock: r.locks[seat], locks: [...r.locks], revealed: [0, 1, 2, 3].filter((i) => P.has(r.revealed, i)) };
    }
    await sleep(500);
  }
  return null;
}
try {
  const [a, b] = await Promise.all([seat(A, "A"), seat(B, "B")]);
  const seatA = Number(await attr(a, "seat"));
  ev.seats = { A: seatA, B: Number(await attr(b, "seat")) };
  let lockedSeen = false, hiddenEndSeen = false, last = "";
  for (const end = Date.now() + HANDS * 150_000; Date.now() < end && ev.hands.length < HANDS && !(lockedSeen && hiddenEndSeen); ) {
    const hand = (await attr(a, "hand")) ?? "";
    if (hand === last || !hand) {
      await sleep(300);
      continue;
    }
    last = hand;
    // one hand: A locks on its first turn action; fold it at the river on odd hands to see a fold
    const h: any = { hand, a_locked_sent: false, a_saw_locked: null, b_pod_texts: [] as string[], b_page_lock_words: false };
    const foldRiver = ev.hands.length % 2 === 1;
    for (const stop = Date.now() + 90_000; Date.now() < stop && (await attr(a, "hand")) === hand && !(await attr(a, "result")); ) {
      // B's view of A's pod, and any lock words on B's page (B holds, so none at all)
      const pod = await text(b, `[data-seat-pod="${seatA}"]`);
      const aShown = (await b.locator(`[data-seat-pod="${seatA}"] .pod-score, [data-seat-pod="${seatA}"] .mpod-cards.is-revealed`).count()) > 0;
      if (pod && !aShown && !h.b_pod_texts.includes(pod)) h.b_pod_texts.push(pod); // before A revealed
      // "LOCKED" is the hero's own word: never on B's page, since B holds. A revealed seat's
      // "cashed out at …" tag is public by design (a bot's, say); only A's matters here.
      const bBody = await b.locator("main").innerText().catch(() => "");
      if (/\bLOCKED\b/.test(bBody)) h.b_page_lock_words = true;
      for (const [p, isA] of [[a, true], [b, false]] as const) {
        // stay funded and in: sit back in, or top up a short stack, as a player would
        for (const id of ["banner-satout", "banner-short"]) {
          const btn = p.getByTestId(id).getByRole("button");
          if (await btn.isVisible().catch(() => false)) await btn.click().then(() => (ev.banners_pressed = (ev.banners_pressed ?? 0) + 1), () => {});
        }
        if ((await attr(p, "turn")) !== "1") continue;
        const sw = p.getByTestId("cashout-toggle");
        const title = (await sw.isVisible().catch(() => false)) ? await text(p, ".cashout-title") : "";
        if (isA && /TURN/.test(title) && !h.a_locked_sent) {
          if ((await sw.getAttribute("aria-checked")) !== "true") await sw.click().catch((e) => (h.click_errors ??= []).push(`switch: ${String(e.message).split("\n")[0].slice(0, 160)}`));
          h.a_locked_sent = true;
          h.switch_checked_before_action = await sw.getAttribute("aria-checked").catch(() => null);
        }
        // after A's turn lock, A's next turn with no switch is the river
        const fold = isA && foldRiver && h.a_locked_sent && !title;
        const clicked = await p.locator(fold ? ".cbtn-fold" : ".cbtn-call").first().click({ timeout: 2000 }).then(() => true, (e) => {
          if (isA) (h.click_errors ??= []).push(`${fold ? "fold" : "call"}: ${String(e.message).split("\n")[0].slice(0, 160)}`);
          return false;
        });
        if (fold && clicked) h.a_folded = true;
      }
      if (h.a_locked_sent && h.a_saw_locked === null) {
        const pts = await text(a, "[data-testid=hero-points], [data-testid=dock-points]");
        if (/LOCKED/.test(pts)) h.a_saw_locked = pts.replace(/\s+/g, " ");
      }
      await sleep(200);
    }
    // the result, as each page shows it
    await sleep(2500);
    h.result = await attr(a, "result");
    h.chain = await chainResult(hand, seatA);
    // B's page plays states in order with a short dwell, so it can trail A by seconds: wait
    // for B's own result for this hand, then up to 15 s for A's revealed cards (if the chain
    // says A revealed).
    const tB = Date.now();
    await b.waitForFunction((n) => { const e = document.querySelector("[data-testid=live-table]"); return e?.getAttribute("data-hand") !== n || !!e?.getAttribute("data-result"); }, hand, { timeout: 30_000 }).catch(() => {});
    const shownOnB = () => b.locator(`[data-seat-pod="${seatA}"] .pod-score, [data-seat-pod="${seatA}"] .mpod-cards.is-revealed`).count().then((n) => n > 0);
    if (h.chain?.a_revealed) for (let i = 0; i < 30 && !(await shownOnB()); i++) await sleep(500);
    h.b_lag_ms = Date.now() - tB;
    h.a_revealed_on_b = await shownOnB();
    if (h.chain?.a_revealed && !h.a_revealed_on_b && process.env.CASHOUT_DEBUG) {
      // scratchpad only, never evidence: B's DOM for A's seat (cards shown at showdown are public)
      const html = await b.locator(`[data-seat-pod="${seatA}"]`).evaluateAll((els) => els.map((e) => e.outerHTML)).catch((e) => [String(e)]);
      const head = await b.getByTestId("live-table").evaluate((e) => Array.from(e.attributes).map((a) => `${a.name}=${a.value}`).join(" ")).catch(() => "");
      (await import("node:fs")).appendFileSync(process.env.CASHOUT_DEBUG, `hand ${hand}\n${head}\n${html.join("\n")}\n\n`);
    }
    h.tag_on_b = await text(b, `[data-seat-pod="${seatA}"] [data-testid=cashed-out]`);
    h.b_pod_texts_with_lock_words = h.b_pod_texts.filter((t: string) => /lock|cash/i.test(t)).length;
    h.b_pod_texts = h.b_pod_texts.length; // count only: pod text may hold A's revealed cards
    if (h.a_locked_sent) {
      if (h.a_revealed_on_b) {
        h.lock_shown_ok = /cashed out at turn/i.test(h.tag_on_b) && h.chain?.a_lock === 2; // CSS shows it in capitals
        lockedSeen ||= h.lock_shown_ok;
      } else {
        h.lock_hidden_ok = h.tag_on_b === "" && h.chain?.a_lock === 0;
        hiddenEndSeen ||= h.lock_hidden_ok;
      }
    }
    h.b_cannot_tell = !h.b_page_lock_words && h.b_pod_texts_with_lock_words === 0;
    ev.hands.push(h);
  }
  ev.revealed_lock_seen = lockedSeen;
  ev.fold_or_muck_lock_hidden_seen = hiddenEndSeen;
} catch (e) {
  ev.failed = String((e as Error).message).split("\n")[0].slice(0, 300);
}
ev.console_errors = errors.slice(0, 10);
const after = await sol();
ev.lamports = { sponsor: before.sponsor - after.sponsor, faucet: before.faucet - after.faucet };
const locked = ev.hands.filter((h: any) => h.a_locked_sent);
ev.pass = !ev.failed && ev.revealed_lock_seen && locked.every((h: any) => h.a_saw_locked && h.b_cannot_tell && (h.lock_shown_ok ?? h.lock_hidden_ok));
console.log(JSON.stringify(ev, null, 1));
appendEvidence("ptm_d_cashout_two_browsers", ev);
await A.close(); await B.close(); await closeBrowser();
process.exit(ev.pass ? 0 : 1);
