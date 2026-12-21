// Known private byte strings, held in this process's memory only, and a search for them in
// anything an observer received: text, and every base64, base58 or hex value in it, decoded.
// Nothing here prints a secret; callers report yes/no and counts.
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58decode(s: string): Buffer | null {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  let hex = n.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  return Buffer.concat([Buffer.alloc(s.match(/^1*/)![0].length), n ? Buffer.from(hex, "hex") : Buffer.alloc(0)]);
}
const TOKEN = /[A-Za-z0-9+/_=-]{16,}/g;
function variants(text: string): Buffer[] {
  const out: Buffer[] = [Buffer.from(text)];
  for (const m of text.match(TOKEN) ?? []) {
    const v = m.replace(/=+$/, "");
    if (/^[A-Za-z0-9+/]+$/.test(v)) out.push(Buffer.from(v, "base64"));
    if (/^[A-Za-z0-9_-]+$/.test(v)) out.push(Buffer.from(v, "base64url"));
    if (/^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0) out.push(Buffer.from(v, "hex"));
    if (/^[1-9A-HJ-NP-Za-km-z]+$/.test(v)) {
      const d = b58decode(v);
      if (d) out.push(d);
    }
  }
  return out;
}

export class Secrets {
  private bytes: Buffer[] = [];
  private texts: string[] = [];
  /** At least 8 bytes, so that a match cannot be chance. */
  add(b: Uint8Array | null | undefined) {
    if (b && b.length >= 8 && !b.every((x) => x === 0)) this.bytes.push(Buffer.from(b));
  }
  addText(s: string | null | undefined) {
    if (s && s.length >= 12) this.texts.push(s);
  }
  get size() {
    return this.bytes.length + this.texts.length;
  }
  /** How many of the known secrets appear in `text` (in any encoding). */
  count(text: string): number {
    if (!text) return 0;
    const all = variants(text);
    let n = 0;
    for (const s of this.texts) if (text.includes(s)) n++;
    for (const k of this.bytes) if (all.some((b) => b.includes(k))) n++;
    return n;
  }
}
