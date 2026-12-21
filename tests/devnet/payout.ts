// The soak test's own idea of who gets what, written from docs/02-GAME-RULES.md and not
// from the program. It sees only what everybody sees on chain.
/** `locks`: Cash Out per seat (0 none, 1 flop, 2 turn), as `reveal` opened it; absent, none. */
export interface PublicHand { dealtIn: number; folded: number; revealed: number; button: number; cards: number[][]; prices: bigint[]; contributions: bigint[]; locks?: number[] }
export interface Outcome { end: "showdown" | "fold_win" | "void"; pot: bigint; rake: bigint; payouts: bigint[]; refunds: bigint[]; winners: number[] }

export function outcome(h: PublicHand): Outcome {
  const seats = [0, 1, 2, 3].filter((s) => (h.dealtIn >> s) & 1), left = seats.filter((s) => !((h.folded >> s) & 1)), shown = left.filter((s) => (h.revealed >> s) & 1);
  const pot = h.contributions.reduce((a, b) => a + b, 0n), nothing = () => [0n, 0n, 0n, 0n];
  // 5%, at most 1 USDC, and only once the flop price exists.
  const rake = h.prices[1] === 0n ? 0n : pot / 20n < 1_000_000n ? pot / 20n : 1_000_000n;
  if (left.length === 1) {
    const payouts = nothing();
    payouts[left[0]] = pot - rake;
    return { end: "fold_win", pot, rake, payouts, refunds: nothing(), winners: left };
  }
  if (h.prices.some((p) => p === 0n) || shown.length === 0) return { end: "void", pot, rake: 0n, payouts: nothing(), refunds: [...h.contributions], winners: [] };
  // A revealed seat that cashed out scores to its lock price, P1 or P2 (doc 02, "Cash Out").
  const end = (s: number) => { const l = h.locks?.[s] ?? 0; return l === 1 || l === 2 ? h.prices[l] : h.prices[3]; };
  const score = (s: number) => BigInt(h.cards[s][0] + h.cards[s][1]) * (end(s) - h.prices[0]);
  const best = shown.map(score).reduce((a, b) => (b > a ? b : a)), winners = shown.filter((s) => score(s) === best);
  const payouts = nothing(), prize = pot - rake, each = prize / BigInt(winners.length);
  for (const s of winners) payouts[s] = each;
  const first = [1, 2, 3, 4].map((i) => (h.button + i) % 4).find((s) => winners.includes(s))!;
  payouts[first] += prize - each * BigInt(winners.length);
  return { end: "showdown", pot, rake, payouts, refunds: nothing(), winners };
}
