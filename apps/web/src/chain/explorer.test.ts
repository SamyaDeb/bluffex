import { describe, expect, it } from "vitest";
import { confirmOnChain, type SignatureStatusLike } from "./confirm";
import { explorerAddress, explorerTx, perExplorerAddress, shortSig } from "./explorer";

describe("explorer links", () => {
  it("opens base transactions and accounts on devnet", () => {
    expect(explorerTx("5abc")).toBe("https://explorer.solana.com/tx/5abc?cluster=devnet");
    expect(explorerAddress("Wa11et")).toBe("https://explorer.solana.com/address/Wa11et?cluster=devnet");
  });
  it("opens PER accounts on a custom cluster, with no login token", () => {
    const url = perExplorerAddress("HandPda", "https://devnet-tee.magicblock.app?token=eyJsecret.abc.def");
    expect(url).toBe("https://explorer.solana.com/address/HandPda?cluster=custom&customUrl=https%3A%2F%2Fdevnet-tee.magicblock.app");
    expect(url).not.toContain("token");
    expect(url).not.toContain("eyJ");
  });
  it("shortens signatures", () => {
    expect(shortSig("1234567890abcdefghijklmnop")).toBe("12345678…ijklmnop");
    expect(shortSig("short")).toBe("short");
  });
});

describe("confirmOnChain", () => {
  const reader = (seq: (SignatureStatusLike | null | "throw")[]) => {
    let i = 0;
    return {
      calls: () => i,
      getSignatureStatuses: async () => {
        const s = seq[Math.min(i++, seq.length - 1)];
        if (s === "throw") throw new Error("429");
        return { value: [s] };
      },
    };
  };
  const fast = { everyMs: 0, sleep: async () => {} };
  it("waits through processed until confirmed", async () => {
    const r = reader([null, "throw", { confirmationStatus: "processed", err: null }, { confirmationStatus: "confirmed", err: null }]);
    expect(await confirmOnChain(r, "sig", fast)).toEqual({ ok: true, status: "confirmed" });
    expect(r.calls()).toBe(4);
  });
  it("accepts finalized", async () => {
    expect(await confirmOnChain(reader([{ confirmationStatus: "finalized", err: null }]), "sig", fast)).toEqual({ ok: true, status: "finalized" });
  });
  it("never shows a failed transaction as done", async () => {
    expect(await confirmOnChain(reader([{ confirmationStatus: "confirmed", err: { InstructionError: [0, "x"] } }]), "sig", fast)).toEqual({ ok: false, reason: "failed" });
  });
  it("gives up when it never sees it", async () => {
    expect(await confirmOnChain(reader([null]), "sig", { ...fast, timeoutMs: 0 })).toEqual({ ok: false, reason: "not seen" });
  });
});
