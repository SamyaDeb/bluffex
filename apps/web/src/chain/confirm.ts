// A transaction counts as done on the page only after this browser's own base connection
// sees it confirmed or finalized without an error. The sponsor's word is not enough.

export interface SignatureStatusLike {
  confirmationStatus?: "processed" | "confirmed" | "finalized" | null;
  err: unknown;
}
export interface StatusReader {
  getSignatureStatuses(signatures: string[], config?: { searchTransactionHistory: boolean }): Promise<{ value: (SignatureStatusLike | null)[] }>;
}

export type Confirmation = { ok: true; status: "confirmed" | "finalized" } | { ok: false; reason: "failed" | "not seen" };

export async function confirmOnChain(reader: StatusReader, signature: string, { timeoutMs = 60_000, everyMs = 1_500, sleep = defaultSleep } = {}): Promise<Confirmation> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const s = await reader.getSignatureStatuses([signature], { searchTransactionHistory: true }).then((r) => r.value[0], () => null);
    if (s?.err) return { ok: false, reason: "failed" };
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return { ok: true, status: s.confirmationStatus };
    if (Date.now() >= end) return { ok: false, reason: "not seen" };
    await sleep(everyMs);
  }
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
