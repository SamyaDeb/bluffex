import http from "node:http";
import { PublicKey } from "@solana/web3.js";
import { env, envNumber, reason } from "./common.ts";
import { clientIp, type Refusal } from "./limits.ts";

export class Refused extends Error {
  constructor(readonly status: number, message: string, readonly retryAfter?: number) {
    super(message);
  }
}
export const tooMany = (limit: Refusal, retryAfter: number) =>
  new Refused(limit === "total" ? 503 : 429, { wallet: "this wallet has to wait", ip: "your network has to wait", total: "the hourly limit is reached" }[limit], retryAfter);

type Handler = (body: Record<string, unknown>, ip: string) => Promise<object>;
/** A small JSON server. Errors that are not `Refused` reach the client only as "failed". */
export function serve(port: number, routes: Record<string, Handler>, log: (event: string, facts?: Record<string, unknown>) => void): http.Server {
  const origin = env("ALLOWED_ORIGIN", "http://localhost:3000"), hops = envNumber("TRUSTED_PROXY_HOPS", 0), trustLocal = env("TRUST_SAME_HOST", "0") === "1";
  const server = http.createServer(async (q, r) => {
    const send = (status: number, body: object, more: Record<string, string> = {}) =>
      r.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": origin, vary: "origin", ...more }).end(JSON.stringify(body));
    if (q.method === "OPTIONS") return void send(200, {}, { "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" });
    const path = (q.url ?? "").split("?")[0], route = routes[`${q.method} ${path}`];
    if (!route) return void send(404, { error: "not found" });
    try {
      const forwarded = q.headers["x-forwarded-for"];
      const body = q.method === "POST" ? await readBody(q) : {};
      const answer = await route(body, clientIp(q.socket.remoteAddress, Array.isArray(forwarded) ? forwarded.join(",") : forwarded, hops, trustLocal));
      send((answer as { status?: unknown }).status === "down" ? 503 : 200, answer);
    } catch (e) {
      if (e instanceof Refused) return void send(e.status, { error: e.message }, e.retryAfter ? { "retry-after": String(e.retryAfter) } : {});
      log("request_failed", { path, reason: reason(e) });
      send(502, { error: "failed, try again later" });
    }
  });
  server.requestTimeout = 15_000;
  server.listen(port, env("LISTEN_HOST", "127.0.0.1"), () => log("listening", { port: (server.address() as { port: number }).port }));
  return server;
}
async function readBody(q: http.IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of q) {
    text += chunk;
    if (text.length > 4_096) throw new Refused(413, "too large");
  }
  try {
    const body = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body)) return body;
  } catch {}
  throw new Refused(400, "not JSON");
}

/** A wallet or session key: a point on the curve, so never a program address. */
export function walletField(body: Record<string, unknown>, name: string): PublicKey {
  try {
    const key = new PublicKey(String(body[name]));
    if (PublicKey.isOnCurve(key.toBytes())) return key;
  } catch {}
  throw new Refused(400, `${name} is not a wallet address`);
}
export function u64Field(body: Record<string, unknown>, name: string): bigint {
  const text = String(body[name]);
  if (/^\d{1,20}$/.test(text) && BigInt(text) < 2n ** 64n) return BigInt(text);
  throw new Refused(400, `${name} is not a whole number`);
}
