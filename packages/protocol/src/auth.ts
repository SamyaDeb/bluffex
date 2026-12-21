// Access to the TEE: attestation, and the token that proves which wallet is asking.
import bs58 from "bs58";
import { RpcError } from "./errors.ts";
import type { TxSigner } from "./rpc.ts";
import { ascii, equalBytes, fromBase64, randomBytes, sleep, toBase64 } from "./util.ts";

export const PER_CORE_VERSION = "2.1.3"; // devnet-tee has reported 2.1.3 since PtM A (2.1.2 through Phase 10)
const PCCS_URL = "https://pccs.phala.network/tdx/certification/v4";

export interface AuthToken { token: string; expiresAt: number }

/** Tries again when nobody answers or the service is busy. Any other answer is returned. */
async function json(url: string, init?: RequestInit): Promise<any> {
  for (let i = 0; i < 5; i++) {
    if (i) await sleep(500 * 2 ** i);
    // Do not pass a fetch error on: it may contain the URL.
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!r || r.status === 429 || r.status >= 500) continue;
    const body = await r.json().catch(() => null);
    if (body) return body;
  }
  throw new RpcError("the TEE did not answer");
}

/** The token lets its holder read what `signer` may read, so treat it like a password. */
export async function getAuthToken(url: string, signer: Pick<TxSigner, "publicKey" | "signMessage">): Promise<AuthToken> {
  const pubkey = signer.publicKey.toBase58();
  const { challenge, error } = await json(`${url}/auth/challenge?pubkey=${pubkey}`);
  if (typeof challenge !== "string" || !challenge) throw new RpcError(`no login challenge: ${String(error ?? "").slice(0, 100)}`);
  const signature = bs58.encode(await signer.signMessage(ascii(challenge)));
  const login = await json(`${url}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pubkey, challenge, signature }) });
  if (typeof login.token !== "string" || !login.token) throw new RpcError("login refused");
  return { token: login.token, expiresAt: login.expiresAt ?? jwtExpiry(login.token) };
}
/** If nothing says when a token ends, assume an hour. */
function jwtExpiry(token: string): number {
  try {
    const { exp } = JSON.parse(new TextDecoder().decode(fromBase64(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))));
    if (typeof exp === "number") return exp * 1000;
  } catch {}
  return Date.now() + 3_600_000;
}

/** Checks Intel's signature over a fresh challenge. Throws if the TEE cannot prove itself.
 *  It shows that a genuine TDX machine answers, not which program version it runs. The
 *  verification library is large, so it is loaded only here, when a check is asked for. */
export async function verifyTee(url: string): Promise<{ status: string }> {
  const { getCollateral, Quote, verify } = await import("@phala/dcap-qvl");
  const challenge = randomBytes(64);
  const { quote, error } = await json(`${url}/quote?challenge=${encodeURIComponent(toBase64(challenge))}`);
  if (typeof quote !== "string") throw new RpcError(`no quote: ${String(error ?? "").slice(0, 100)}`);
  const raw = fromBase64(quote);
  const report = verify(raw, await getCollateral(PCCS_URL, raw), Math.floor(Date.now() / 1000));
  const parsed = Quote.parse(raw).report;
  const data = parsed.asTd10()?.reportData ?? parsed.asTd15()?.base.reportData;
  if (!data || !equalBytes(data, challenge)) throw new RpcError("the quote answers another challenge");
  return { status: String((report as { status?: string }).status ?? "unknown") };
}
