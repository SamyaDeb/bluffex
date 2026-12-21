import idl from "../idl/market_holdem.json" with { type: "json" };

/** The program refused. `name` is a `GameError`, such as `WrongState`. */
export class GameError extends Error {
  constructor(name: string, readonly code: number | null, readonly signature?: string) {
    const known = idl.errors.find((e) => e.name === name);
    super(known?.msg ?? name);
    this.name = name;
  }
}
/** The RPC refused, failed or answered with something else than a result. */
export class RpcError extends Error {
  override name = "RpcError";
  constructor(message: string, readonly code?: number) {
    super(message);
  }
}
/** Sent, but never seen on chain. It may still land. */
export class NotSeenError extends Error {
  override name = "NotSeenError";
  constructor(readonly signature: string) {
    super("the transaction was not seen on chain in time");
  }
}
/** Not sent: this seat's cards are not open here, so the Cash Out commitment that must go
 *  with a flop or turn action could never be opened again and the hand could never be shown. */
export class CardsNotOpenError extends Error {
  override name = "CardsNotOpenError";
  constructor() {
    super("Your cards could not be opened on this device, so nothing was sent: playing on without them would lose your hand at showdown. Try again, or fold.");
  }
}

/** From the `err` of a transaction status. */
export function gameError(err: unknown, signature?: string): GameError {
  const inner = (err as { InstructionError?: [number, unknown] })?.InstructionError?.[1];
  const code = (inner as { Custom?: number })?.Custom;
  if (typeof code !== "number") return new GameError(typeof inner === "string" ? inner : JSON.stringify(err), null, signature);
  return new GameError(idl.errors.find((e) => e.code === code)?.name ?? `Custom${code}`, code, signature);
}
export const isGameError = (e: unknown, name?: string): e is GameError => e instanceof GameError && (name === undefined || e.name === name);
