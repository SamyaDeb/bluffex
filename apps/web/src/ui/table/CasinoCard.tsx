"use client";
// Position card in the casino style: cream face with LONG/SHORT and the multiplier,
// one of three backs with a gold frame. Flips with a 3D turn.
import { motion } from "motion/react";
import type { CardBack } from "@/game/cosmetics";
import { useReduced } from "../useReduced";

export type CasinoCardSize = "lg" | "md" | "sm";

export function CasinoCard({
  value,
  faceDown = false,
  size = "md",
  dim = false,
  win = false,
  tilt = 0,
  back = "classic",
}: {
  value: number | null;
  faceDown?: boolean;
  size?: CasinoCardSize;
  dim?: boolean;
  win?: boolean;
  tilt?: number;
  back?: CardBack;
}) {
  const reduce = useReduced();
  const up = !faceDown && value !== null;
  const dir = value === null ? "" : value > 0 ? "long" : "short";
  return (
    <span className={`ccard ccard-${size} ${dim ? "is-dim" : ""} ${win ? "is-win" : ""}`} style={{ rotate: `${tilt}deg` }}>
      <motion.span className="ccard-inner" initial={false} animate={reduce ? {} : { rotateY: up ? 0 : 180 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}>
        <span className={`ccard-face ccard-${dir}`} style={reduce && !up ? { display: "none" } : undefined}>
          {value !== null && (
            <>
              <span className="ccard-dir">
                {value > 0 ? "▲" : "▼"} {value > 0 ? "LONG" : "SHORT"}
              </span>
              <span className="ccard-mult">{Math.abs(value)}×</span>
            </>
          )}
        </span>
        <span className={`ccard-back ccard-back-${back}`} style={reduce && up ? { display: "none" } : undefined}>
          <span className="ccard-back-mark">{back === "solana" ? <SolBars /> : "◆"}</span>
        </span>
      </motion.span>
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
