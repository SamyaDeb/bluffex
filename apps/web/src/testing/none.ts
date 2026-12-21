// What every player build gets in place of hooks.ts (see next.config.ts): nothing.
import type { Account } from "@/chain/account";
import type { OnchainSource } from "@/chain/source";

export const TEST_HOOKS = false;
export function useTestHooks(_source: OnchainSource, _account: Account | null): void {}
export function testSessionSeconds(): number | null {
  return null;
}
export function usePracticeHooks(_p0: () => number | null, _price: () => number | null): void {}
