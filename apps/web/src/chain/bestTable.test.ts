import { Keypair, PublicKey } from "@solana/web3.js";
import { expect, test } from "vitest";
import { bestTable } from "./account";

const seat = (kind: "-" | "p" | "b") => ({ wallet: kind === "-" ? PublicKey.default : Keypair.generate().publicKey, isBot: kind === "b" });
const table = (id: number, seats: string) => ({ id: BigInt(id), table: { seats: [...seats].map((k) => seat(k as "-")) } }) as unknown as Parameters<typeof bestTable>[0][number];

test("a table with people comes first", () => expect(bestTable([table(30, "----"), table(31, "p-bb")])).toBe(31n));
test("without people, a free table comes before one where bots are still in a hand", () => expect(bestTable([table(30, "--bb"), table(31, "----")])).toBe(31n));
test("equal tables keep their order, and no table is null", () => {
  expect(bestTable([table(30, "----"), table(31, "----")])).toBe(30n);
  expect(bestTable([])).toBeNull();
});
