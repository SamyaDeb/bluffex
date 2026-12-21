// Limits for the moments service, on the relayer's `Limits` (keyed hashes of wallet and IP,
// forgotten after an hour, survives a restart):
//   - per IP and per wallet on POST /moments (the web app polls it every 5 s) and POST /claim;
//   - a global hourly cap on new mints, so a flood of fresh wallets cannot drain the operator;
//   - a /health warning once the operator's SOL buys fewer than 10 more cards.
import { Limits, type Rules } from "../../relayer/src/limits.ts";
import { Refused, tooMany } from "../../relayer/src/http.ts";

export interface GuardRules {
  list: Rules;
  claim: Rules;
  /** New mints per hour, for everybody together. */
  mintsPerHour: number;
  /** SOL one card costs the operator (0.00244 measured on devnet, Phase C). */
  cardCostSol: number;
}

/** Defaults sized for the 5 s poll: 720 list calls an hour from one open tab. */
export const DEFAULT_RULES: GuardRules = {
  list: { perWallet: 900, perIp: 1800, total: 20_000 },
  claim: { perWallet: 20, perIp: 40, total: 400 },
  mintsPerHour: 30,
  cardCostSol: 0.0025,
};

export class Guard {
  private requests: Limits;
  private mints: Limits;
  constructor(dir: string, readonly rules: GuardRules = DEFAULT_RULES, now: () => number = Date.now) {
    this.requests = new Limits(dir, "moments", now);
    this.mints = new Limits(dir, "moments-mint", now);
  }

  /** Counts a request; throws 429 (wallet, IP) or 503 (everybody) when over. */
  request(kind: "list" | "claim", wallet: string, ip: string): void {
    const t = this.requests.take(kind, wallet, ip, this.rules[kind]);
    if (!t.ok) throw tooMany(t.limit, t.retryAfter);
  }

  /** Takes one slot of the hourly mint cap before a mint is sent. `undo` gives it back when
   *  nothing was minted (the asset was already on chain, or the mint certainly failed). */
  mint(wallet: string): { undo: () => void } {
    const cap = this.rules.mintsPerHour;
    const t = this.mints.take("mint", wallet, "mint", { perWallet: cap, perIp: cap, total: cap });
    if (!t.ok) throw new Refused(503, "the hourly card limit is reached, try again later", t.retryAfter);
    return { undo: t.undo };
  }

  forget(): void {
    this.requests.forget();
    this.mints.forget();
  }
}

/** Below this the operator can mint fewer than 10 more cards. */
export const lowSolFloor = (rules: GuardRules) => rules.cardCostSol * 10;

/** The /health answer's warning field: null when all is well or the balance is unknown. */
export function solWarning(operatorSol: number | null, rules: GuardRules): string | null {
  if (operatorSol === null) return "operator balance unknown";
  if (operatorSol < lowSolFloor(rules)) return `operator SOL ${operatorSol.toFixed(5)} is below the cost of 10 cards (${lowSolFloor(rules).toFixed(4)})`;
  return null;
}
