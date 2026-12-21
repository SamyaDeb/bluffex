// Who asked for what in the last hour. Survives a restart. Wallets and IP addresses are
// stored only as keyed hashes, and each entry is deleted once its hour is over.
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isIPv6 } from "node:net";
import { readJson, writeFile } from "./common.ts";

export const HOUR = 3_600_000;
interface Entry { kind: string; wallet: string; ip: string; at: number }
/** `kindTotal` caps one kind for everybody together, below the overall `total`. */
export interface Rules { perWallet: number; perIp: number; total: number; kindTotal?: number }
export type Refusal = "wallet" | "ip" | "total";

export class Limits {
  private entries: Entry[];
  private readonly key: Uint8Array;
  private readonly file: string;
  constructor(dir: string, name: string, private readonly now: () => number = Date.now) {
    this.file = path.join(dir, `${name}-limits.json`);
    const keyFile = path.join(dir, `${name}-hash.key`);
    if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: "wx" });
    this.key = fs.readFileSync(keyFile);
    this.entries = readJson<Entry[]>(this.file, []); // a broken file stops the service rather than lifting the limits
    this.forget();
  }
  private hash(what: string, value: string) {
    return createHmac("sha256", this.key).update(`${what}:${value}`).digest("base64url");
  }
  private save() {
    writeFile(this.file, JSON.stringify(this.entries));
  }
  /** Deletes what is over. Call it now and then, so nothing outlives its hour by long. */
  forget() {
    const left = this.entries.filter((e) => e.at > this.now() - HOUR);
    if (left.length === this.entries.length) return;
    this.entries = left;
    this.save();
  }
  /** Counts the request before anything is sent, so parallel requests cannot slip through.
   *  The returned function takes it back, for when certainly nothing was sent. */
  take(kind: string, wallet: string, ip: string, rules: Rules): { ok: true; undo: () => void } | { ok: false; limit: Refusal; retryAfter: number } {
    this.forget();
    const e: Entry = { kind, wallet: this.hash("wallet", wallet), ip: this.hash("ip", ipGroup(ip)), at: this.now() };
    const full = (limit: Refusal, max: number, same: (x: Entry) => boolean) => {
      const found = this.entries.filter(same);
      return found.length >= max ? { ok: false as const, limit, retryAfter: Math.ceil(((found[0]?.at ?? e.at) + HOUR - e.at) / 1000) } : null;
    };
    const no = full("wallet", rules.perWallet, (x) => x.kind === kind && x.wallet === e.wallet) ?? full("ip", ip === LOCAL ? Infinity : rules.perIp, (x) => x.kind === kind && x.ip === e.ip)
      ?? (rules.kindTotal === undefined ? null : full("total", rules.kindTotal, (x) => x.kind === kind)) ?? full("total", rules.total, () => true);
    if (no) return no;
    this.entries.push(e);
    this.save();
    return { ok: true, undo: () => (this.entries = this.entries.filter((x) => x !== e), this.save()) };
  }
}

/** One home or server usually gets a whole IPv6 /64, so that counts as one address. */
export function ipGroup(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4) return v4;
  if (!isIPv6(ip)) return "unknown";
  const [head, tail] = ip.split("%")[0].split("::"), a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const all = ip.includes("::") ? [...a, ...Array(8 - a.length - b.length).fill("0"), ...b] : a;
  return all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":") + "::/64";
}
/** Our own bots on the same host, which call the services directly. Limited per wallet and by
 *  the hourly totals, but not per address: six bots share one. */
export const LOCAL = "same-host";
/** `X-Forwarded-For` counts only behind `hops` proxies of our own: each appends the
 *  address it saw, so everything further left was written by the client. */
export function clientIp(remote: string | undefined, forwarded: string | undefined, hops: number, trustLocal = false): string {
  // The proxy always adds the header, so a request without one never came from outside.
  if (trustLocal && forwarded === undefined && /^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(remote ?? "")) return LOCAL;
  if (!hops) return remote ?? "unknown";
  const list = (forwarded ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return list.at(-hops) ?? remote ?? "unknown";
}
