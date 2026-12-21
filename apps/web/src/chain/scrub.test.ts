import { describe, expect, it } from "vitest";
import { errorText, scrub } from "./scrub";

describe("scrub", () => {
  it("removes the login token from URLs and text", () => {
    const t = "WebSocket connection to 'wss://devnet-tee.magicblock.app/?token=abc.def-ghi' failed";
    expect(scrub(t)).not.toContain("abc.def");
    expect(scrub("fetch https://x.app?token=s3cr3t&y=1 failed")).not.toContain("s3cr3t");
    expect(scrub("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c")).toBe("[removed]");
    expect(scrub("plain text")).toBe("plain text");
  });
  it("gives the player a short message without the token", () => {
    expect(errorText(new Error("RpcError at https://per/?token=zzz"))).not.toContain("zzz");
    expect(errorText("x".repeat(500)).length).toBe(200);
  });
});
