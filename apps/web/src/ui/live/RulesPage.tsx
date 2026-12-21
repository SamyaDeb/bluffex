// Rules and fairness in plain words: what is proven and what is not (doc 03).
import Link from "next/link";
import { PROGRAM_ID } from "@bluffex/protocol";
import { ShellPage } from "../shell/ShellNav";
import { TeeCheck } from "./TeeCheck";
import { NoHouse } from "./NoHouse";

export function RulesPage() {
  return (
    <ShellPage title="RULES AND FAIRNESS" kicker="Devnet · test USDC only">
      <div className="live-rules">
        <section className="hubcard glass">
          <h2 className="shell-h2">Learn by playing</h2>
          <p>One guided hand against a bot, with a scripted deal and price. Nothing is on-chain.</p>
          <p>
            <Link className="nbtn nbtn-gold" href="/tutorial" data-testid="rules-tutorial">
              Play the tutorial hand
            </Link>
          </p>
        </section>
        <section className="hubcard glass">
          <h2 className="shell-h2">Where the money goes</h2>
          <NoHouse />
          <ul>
            <li>Every pot is made of the players&apos; own bets. The market never pays anyone; the chart only decides which player wins the others&apos; chips.</li>
            <li>The house never plays a hand. It takes only the rake: 5% of the pot, at most 1 USDC, and nothing if the hand ends before the flop price.</li>
            <li>After each hand the table shows &ldquo;Pot paid on-chain&rdquo; with a link to the table&apos;s public hand record on the private rollup.</li>
            <li>Withdraw to your wallet at any time from the table or the wallet page. The receipt shows the Solana transaction and your wallet&apos;s balance read from the chain.</li>
          </ul>
        </section>
        <section className="hubcard glass">
          <h2 className="shell-h2">How to play</h2>
          <ul>
            <li>20 cards: Long 1× to 5× and Short 1× to 5×, two of each. You get two; your hand is their sum, from Short 10× to Long 10×.</li>
            <li>Fixed-limit betting in four rounds. 6 seconds per action; on timeout you check if you can, otherwise you fold.</li>
            <li>The board is the live SOL price. The open price P0 is taken after pre-flop; the river price P3 decides. Your score is your hand × (P3 − P0). Highest score wins; ties split.</li>
            <li>You bring 30 test USDC to a seat; you need 24 to be dealt in. Two missed turns, or two missed starts of a hand, sit you out until you sit in again.</li>
            <li>Rake: 5% of the pot, at most 1, and none if the hand ends before the flop price.</li>
            <li>If a price capture fails, or nobody reveals at showdown, the hand is void and everyone gets back what they put in.</li>
          </ul>
        </section>
        <section className="hubcard glass">
          <h2 className="shell-h2">What is proven</h2>
          <ul>
            <li><b>Sealed cards.</b> Each hand is sealed to a key that only your browser holds. No account ever stores a plain card, salt, seed or deck, so even someone who could read every byte of the rollup learns no card.</li>
            <li><b>VRF plus your randomness.</b> The deck is shuffled from MagicBlock&apos;s VRF output mixed with private randomness from every player in the hand. The hand stores a commitment to the deck at the deal.</li>
            <li><b>The TEE check.</b> The private rollup runs in an Intel TDX enclave. You can check its attestation yourself: <TeeCheck /> This shows that a genuine enclave answers; it does not show which program version runs inside. The check also runs by itself when you open the home page. To check Intel&apos;s signature, your browser downloads Intel&apos;s certificates and revocation lists (the &ldquo;collateral&rdquo;) from Phala&apos;s server, pccs.phala.network, and from Intel when Phala&apos;s server lacks one. Phala and Intel see your IP address, as any website you load does. No wallet, card or balance is sent to them.</li>
            <li><b>The rules run on-chain.</b> Program <span className="mono small">{PROGRAM_ID.toBase58()}</span> decides legal actions, prices, scores and payouts with whole numbers. This page only shows what it says.</li>
          </ul>
        </section>
        <section className="hubcard glass">
          <h2 className="shell-h2">What is not proven</h2>
          <ul>
            <li><b>The price feed trusts its pusher.</b> The oracle checks the identity of MagicBlock&apos;s price pusher, not a Pyth signature. Whoever calls the capture can choose within one second of the target time.</li>
            <li><b>Balances can be guessed.</b> Private balances cannot be read, but a stranger can test guesses about them, one yes or no at a time, through a known gap in the private rollup and through simulating a withdrawal request. The app never leaves a withdrawal request open. Cards are not affected.</li>
            <li><b>The VRF provider alone could work out a deck</b> until MagicBlock closes that gap, because player randomness can be guessed the same way. Seeds are never published, so folded hands stay secret.</li>
            <li><b>Bots read only their own cards.</b> Bot seats are labelled BOT. Each bot is its own process with its own wallet and keys and sees only its own cards and public state. They are all run by the operator on one machine, so &ldquo;bots do not cooperate&rdquo; is a promise, not a proof.</li>
            <li>Deposits and withdrawals are public token transfers on Solana. The sponsor and the faucet see your wallet and network address; they keep them only as keyed hashes, for an hour.</li>
          </ul>
        </section>
      </div>
    </ShellPage>
  );
}
