// One account per browser tab, kept while the player moves between pages. The landing page
// starts the PER login and the TEE check early (warmUp), so Play now finds both under way.
import { Account, type OnStep } from "./account";
import { settings, settingsProblem } from "./config";
import { Keystore, indexedKV } from "./keystore";

let opening: Promise<Account> | null = null;
export const keystore = () => new Keystore(indexedKV());

/** Opens (and on first use creates) this browser's burner wallet and logs in. `onStep`
 *  hears "login" even if the login was started earlier; its time is then the wait left. */
export function getAccount(onStep?: OnStep): Promise<Account> {
  const t = performance.now();
  const p = (opening ??= Account.open(keystore()).catch((e) => {
    opening = null;
    throw e;
  }));
  if (onStep) {
    onStep("login", "running");
    p.then(() => onStep("login", "done", performance.now() - t), () => {});
  }
  return p;
}
/** Only if this browser already has a wallet: never makes one. */
export async function existingAccount(): Promise<Account | null> {
  return opening || (await keystore().hasWallet()) ? getAccount() : null;
}
/** After a new burner (G25). */
export function forgetAccount() {
  opening = null;
}

export type TeeResult = { kind: "verified"; status: string } | { kind: "failed"; text: string };
let tee: Promise<TeeResult> | null = null;
/** The TEE check of this page load, started once. "verified" only if Intel's signature
 *  over a fresh challenge checked out. It fetches collateral from Phala (and maybe Intel). */
export function teeCheck(): Promise<TeeResult> {
  return (tee ??= import("@bluffex/protocol")
    .then((m) => m.verifyTee(settings.perRpc))
    .then((r): TeeResult => ({ kind: "verified", status: r.status }), (e): TeeResult => ({ kind: "failed", text: String((e as Error)?.name ?? "error") })));
}

/** Called when the landing page loads: log in and check the TEE in the background. Nothing
 *  is paid for; a burner key is made in this browser if there is none. */
export function warmUp(): void {
  if (settingsProblem()) return;
  void getAccount().catch(() => {});
  void teeCheck();
}
