// Who you play against and where the money goes (Play the Market, Phase A). The same words on
// the lobby, the rules page and the table. Docs 01 and 02: the house never plays a hand and
// takes only the rake, 5% capped at 1 USDC.
export const NO_HOUSE = "No house on the other side. You win other players' chips. Rake capped at 1 USDC. Payouts land in your wallet.";

export function NoHouse({ compact = false }: { compact?: boolean }) {
  return (
    <p className={`nohouse ${compact ? "is-compact" : ""}`} data-testid="no-house">
      <span>{NO_HOUSE}</span> <span className="nohouse-devnet">test USDC · devnet</span>
    </p>
  );
}
