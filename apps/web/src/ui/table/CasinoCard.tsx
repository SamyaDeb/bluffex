"use client";
import type { CardBack } from "@/game/cosmetics";

export type CasinoCardSize = "lg" | "md" | "sm" | "fill";

export function CasinoCard({
  value,
  faceDown = false,
  size = "md",
  dim = false,
  win = false,
  tilt = 0,
  interactive = false,
  back = "classic",
}: {
  value: number | null;
  faceDown?: boolean;
  size?: CasinoCardSize;
  dim?: boolean;
  win?: boolean;
  tilt?: number;
  interactive?: boolean;
  back?: CardBack;
}) {
  const up = !faceDown && value !== null;
  const dir = up && value > 0 ? "long" : "short";
  // positions.webp has one back, then Long 1–5 and Short 1–5. A hidden card
  // has no face, rank, or sprite offset in the DOM, even during a peek.
  const slot = up ? Math.abs(value) + (dir === "long" ? 0 : 5) : 0;

  return (
    <span
      className={`ccard ccard-${size} ${dim ? "is-dim" : ""} ${win ? "is-win" : ""}`}
      style={{ rotate: `${tilt}deg` }}
      role="img"
      aria-label={up ? `${dir.toUpperCase()} ${Math.abs(value)}×` : "Hidden card"}
    >
      <span className="ccard-inner" style={{ transform: up ? "rotateY(0deg)" : "rotateY(180deg)" }} aria-hidden>
        {up && (
          <span className={`ccard-face ccard-${dir}`}>
            <span className="ccard-dir">{value > 0 ? "▲ LONG" : "▼ SHORT"}</span>
            <span className="ccard-mult">{Math.abs(value)}×</span>
            <span className="ccard-art" style={{ backgroundPositionX: `${slot * 10}%` }} />
            {interactive && <span className="pcard-sheen" />}
          </span>
        )}
        <span className={`ccard-back ccard-back-${back}`}>
          {back === "classic" ? (
            <span className="ccard-art" />
          ) : (
            <span className="ccard-back-mark">{back === "solana" ? <SolBars /> : "◆"}</span>
          )}
        </span>
      </span>
    </span>
  );
}

function SolBars() {
  return (
    <svg viewBox="8 10 24 20" width="1.15em" height="1em" fill="currentColor" aria-hidden>
      <path d="M13.2 12h16.6l-3 3.2H10.2z" />
      <path d="M10.2 18.4h16.6l3 3.2H13.2z" />
      <path d="M13.2 24.8h16.6l-3 3.2H10.2z" />
    </svg>
  );
}
