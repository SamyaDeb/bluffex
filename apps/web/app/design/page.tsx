import Link from "next/link";

export default function DesignIndex() {
  return (
    <main className="sheet">
      <h1>Bluffex · design</h1>
      <p className="lede">The board design, built in code. Everything here runs on a local dev engine and a simulated or scripted price; nothing is on-chain yet.</p>
      <div className="navlinks">
        <Link href="/design/components">Components and tokens</Link>
        <Link href="/design/frames">The 13 table frames</Link>
        <Link href="/play">Play a practice hand (3 seats)</Link>
        <Link href="/play?seats=2">Heads-up</Link>
        <Link href="/play?seats=4">4 seats</Link>
      </div>
    </main>
  );
}
