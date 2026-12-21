"use client";
import { useEffect, useState } from "react";
import {
  ActionLabel,
  BlindTag,
  BotBadge,
  ChipStack,
  DealerButton,
  HandBadge,
  PositionCard,
  PriceCard,
  PrivateLock,
  HandDial,
  Icon,
  LevelRing,
  PrivateMeter,
  RankBadge,
  TimerRing,
  rankName,
} from "@/ui/primitives";

const COLORS: [string, string, string][] = [
  ["--void", "#07060D", "Page"],
  ["--room", "#120E24", "Room"],
  ["--felt", "#141B3A", "Table surface"],
  ["--rim-a", "#7A5CFF", "Rim / violet neon"],
  ["--rim-b", "#22D3EE", "Rim / cyan neon"],
  ["--long", "#2CFFA8", "LONG, gains"],
  ["--short", "#FF3D7F", "SHORT, losses"],
  ["--flat", "#B8C2FF", "FLAT"],
  ["--chart", "#F7F5FF", "Price line core"],
  ["--gold", "#FFC84A", "Chips, pot, winner"],
  ["--private", "#B79CFF", "Only you"],
  ["--amber", "#FFA63D", "Devnet, void"],
  ["--sol-a", "#9945FF", "Solana gradient"],
  ["--sol-b", "#14F195", "Solana gradient"],
  ["--long-ink", "#00804F", "LONG on card"],
  ["--short-ink", "#C4004A", "SHORT on card"],
  ["--muted", "#8B88B5", "Secondary text"],
];

export function ComponentSheet() {
  const [now, setNow] = useState(0);
  useEffect(() => setNow(Date.now()), []);
  const [flip, setFlip] = useState(false);
  return (
    <main className="sheet">
      <h1>Components</h1>
      <p className="lede">Every component in all of its states. Tokens live in src/ui/styles/tokens.css.</p>

      <h2>Colour</h2>
      <div className="sheet-row">
        {COLORS.map(([name, hex, use]) => (
          <div className="swatch" key={name}>
            <div style={{ background: `var(${name})` }} />
            <div>
              <b className="mono">{name}</b>
              <div className="muted">
                {hex} · {use}
              </div>
            </div>
          </div>
        ))}
      </div>

      <h2>Type</h2>
      <div className="sheet-row" style={{ alignItems: "baseline", gap: 40 }}>
        <span className="display" style={{ fontSize: 44, fontWeight: 800 }}>
          SHORT 4× · Pot 15
        </span>
        <span className="neon neon-gold" style={{ fontSize: 34 }}>BIG WIN</span>
        <span style={{ fontSize: 18 }}>Inter — buttons and body. Raise to 4.</span>
        <span className="mono" style={{ fontSize: 22 }}>
          150.40 ▲ +0.267%
        </span>
      </div>

      <h2>Position cards</h2>
      <div className="felt-panel sheet-row">
        {[1, 2, 3, 4, 5, -1, -2, -3, -4, -5].map((v) => (
          <div className="sheet-item" key={v}>
            <PositionCard value={v} size="lg" interactive />
            <span className="cap">{v > 0 ? `LONG ${v}×` : `SHORT ${-v}×`}</span>
          </div>
        ))}
        {(["classic", "solana", "gold"] as const).map((b) => (
          <div className="sheet-item" key={b}>
            <PositionCard value={null} size="lg" faceDown back={b} />
            <span className="cap">back · {b}</span>
          </div>
        ))}
        <div className="sheet-item">
          <PositionCard value={-3} size="lg" dim />
          <span className="cap">folded</span>
        </div>
        <div className="sheet-item">
          <PositionCard value={2} size="sm" highlight />
          <span className="cap">revealed · winner</span>
        </div>
        <div className="sheet-item">
          <div style={{ display: "flex" }}>
            <PositionCard value={null} size="mini" faceDown />
            <span style={{ marginLeft: -10 }}>
              <PositionCard value={null} size="mini" faceDown />
            </span>
          </div>
          <span className="cap">opponent</span>
        </div>
        <div className="sheet-item" onClick={() => setFlip((f) => !f)} style={{ cursor: "pointer" }}>
          <PositionCard value={4} size="md" faceDown={flip} />
          <span className="cap">click to flip</span>
        </div>
      </div>

      <h2>Hand badges</h2>
      <div className="felt-panel sheet-row" style={{ gap: 36 }}>
        <HandBadge net={4} />
        <HandBadge net={-6} />
        <HandBadge net={0} />
        <HandBadge net={-4} size="sm" score={0.53} />
        <HandBadge net={2} size="sm" score={-0.27} />
        <HandBadge net={0} size="sm" score={0} />
      </div>

      <h2>Board: price cards</h2>
      <div className="felt-panel sheet-row">
        <PriceCard label="OPEN" price={15000000000} p0={15000000000} />
        <PriceCard label="FLOP" price={15040000000} p0={15000000000} />
        <PriceCard label="TURN" price={14985000000} p0={15000000000} />
        <PriceCard label="RIVER" price={14980000000} p0={15000000000} isClose />
        <PriceCard label="TURN" price={null} p0={15000000000} active />
        <PriceCard label="RIVER" price={null} p0={null} />
        <PriceCard label="FLOP" price={15040000000} p0={15000000000} size="sm" />
      </div>

      <h2>Chips, markers, labels</h2>
      <div className="felt-panel sheet-row" style={{ gap: 28, alignItems: "center" }}>
        <ChipStack amount={500000} />
        <ChipStack amount={2000000} />
        <ChipStack amount={14250000} />
        <DealerButton />
        <BlindTag kind="SB" />
        <BlindTag kind="BB" />
        <BotBadge />
        <PrivateLock />
        <ActionLabel action={{ kind: "raise", amount: 4000000 }} />
        <ActionLabel action={{ kind: "call", amount: 1000000 }} />
        <ActionLabel action={{ kind: "check", amount: 0 }} />
        <ActionLabel action={{ kind: "fold", amount: 0 }} />
        <ActionLabel action={{ kind: "timeout-fold", amount: 0 }} />
        <ActionLabel action={null} pending />
      </div>

      <h2>Timers</h2>
      <div className="felt-panel sheet-row" style={{ gap: 40, alignItems: "center" }}>
        {now > 0 && (
          <>
            <TimerRing deadline={now + 4500} totalMs={6000} frozenAt={now}>
              <span className="avatar">A</span>
            </TimerRing>
            <TimerRing deadline={now + 1500} totalMs={6000} frozenAt={now}>
              <span className="avatar is-bot"><Icon name="bot" size={28} /><span className="botvisor" /></span>
            </TimerRing>
            <TimerRing deadline={now + 3000} totalMs={5000} size={46} stroke={3} frozenAt={now}>
              <span className="mono">3</span>
            </TimerRing>
          </>
        )}
      </div>

      <h2>Hand dial (private)</h2>
      <div className="felt-panel sheet-row" style={{ gap: 40 }}>
        <HandDial pct={0.53} ready net={4} />
        <HandDial pct={-0.81} ready net={-6} />
        <HandDial pct={0} ready net={0} />
        <HandDial pct={null} ready={false} net={3} />
      </div>

      <h2>Levels and ranks</h2>
      <div className="felt-panel sheet-row" style={{ gap: 32, alignItems: "center" }}>
        {[1, 10, 20, 30, 40].map((l, i) => (
          <div className="sheet-item" key={l}>
            <LevelRing progress={0.2 + i * 0.18} size={78}>
              <span className="avatar" data-seat={i % 4}>{"YAKJS"[i]}</span>
            </LevelRing>
            <RankBadge level={l} size={26} />
            <span className="cap">Lv {l} · {rankName(l)}</span>
          </div>
        ))}
      </div>

      <h2>Flat meter (small screens)</h2>
      <div className="felt-panel sheet-row" style={{ gap: 40 }}>
        <PrivateMeter pct={0.53} ready />
        <PrivateMeter pct={-0.27} ready />
        <PrivateMeter pct={0} ready />
        <PrivateMeter pct={null} ready={false} />
      </div>

      <h2>Buttons</h2>
      <div className="sheet-row" style={{ gap: 16 }}>
        <button className="nbtn nbtn-gold nbtn-big">
          <Icon name="play" size={22} /> Quick play
        </button>
        <button className="nbtn">Secondary</button>
      </div>
      <div className="sheet-row" style={{ maxWidth: 560, marginTop: 20 }}>
        <div className="abar is-turn" style={{ width: "100%" }}>
          <div className="abar-buttons">
            <button className="abtn abtn-fold"><Icon name="fold" size={20} /> Fold <kbd>F</kbd></button>
            <button className="abtn abtn-call"><Icon name="call" size={20} /> Call 2 <kbd>C</kbd></button>
            <button className="abtn abtn-raise"><Icon name="raise" size={20} /> Raise to 4 <kbd>R</kbd></button>
          </div>
        </div>
        <div className="abar" style={{ width: "100%" }}>
          <div className="abar-buttons">
            <button className="abtn abtn-fold" disabled><Icon name="fold" size={20} /> Fold <kbd>F</kbd></button>
            <button className="abtn abtn-call" disabled><Icon name="call" size={20} /> Check <kbd>C</kbd></button>
            <button className="abtn abtn-raise" disabled><Icon name="raise" size={20} /> Bet 1 <kbd>R</kbd></button>
          </div>
        </div>
      </div>
    </main>
  );
}
