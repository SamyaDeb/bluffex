import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Unbounded } from "next/font/google";
import "@/ui/styles/tokens.css";
import "@/ui/styles/base.css";
import "@/ui/styles/primitives.css";
import "@/ui/styles/table.css";
import "@/ui/styles/boards.css";
import "@/ui/styles/shell.css";
import "@/ui/styles/live.css";
import "@/ui/styles/mobile.css";
import { MotionPrefs } from "@/ui/MotionPrefs";
import "@/ui/styles/tutorial.css";
import "@/ui/styles/win.css";
import "@/ui/styles/theme.css";

// Unbounded and Inter stay for the position cards (theme.css keeps them there); the rest of
// the app uses the landing page fonts, loaded in theme.css.
const display = Unbounded({ subsets: ["latin"], variable: "--font-unbounded", weight: ["500", "700", "800", "900"] });
const ui = Inter({ subsets: ["latin"], variable: "--font-inter" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", weight: ["400", "600", "700"] });

export const metadata: Metadata = {
  title: "Bluffex",
  description: "Poker where the board is the SOL chart. Bluff the market.",
};

export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  // safe-area insets (notches, home bar) for the phone table: see mobile.css
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${ui.variable} ${mono.variable}`}>
      <body>
        <MotionPrefs>{children}</MotionPrefs>
      </body>
    </html>
  );
}
