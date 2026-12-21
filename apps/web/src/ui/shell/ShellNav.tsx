"use client";
// Shared chrome for the non-table screens: logo, nav, level chip, settings.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { levelFromXp } from "@/game/progression";
import { useProgress } from "@/mock/progressStore";
import { Icon, type IconName } from "../primitives";
import { SettingsButton } from "./Settings";
import { Eyes, Wordmark } from "../Brand";

const NAV: { href: string; label: string; icon: IconName }[] = [
  { href: "/play", label: "Practice", icon: "play" },
  { href: "/lobby", label: "Lobby", icon: "users" },
  { href: "/wallet", label: "Wallet", icon: "chest" },
  { href: "/rules", label: "Rules", icon: "info" },
  { href: "/missions", label: "Missions", icon: "mission" },
  { href: "/profile", label: "Profile", icon: "star" },
  { href: "/locker", label: "Locker", icon: "chest" },
  { href: "/leaderboard", label: "Leaderboard", icon: "trophy" },
];

export function ShellNav() {
  const path = usePathname();
  const p = useProgress();
  const lvl = levelFromXp(p.xp);
  return (
    <header className="topbar shellnav">
      <Link href="/" className="snav-logo">
        <span className="snav-coin" aria-hidden>
          <Eyes />
        </span>
        <span className="snav-word">
          <Wordmark />
          <small>SOL chart poker</small>
        </span>
      </Link>
      <nav className="snav-links" aria-label="Main">
        {NAV.map((n) => (
          <Link key={n.href} href={n.href} className={`snav-link ${path === n.href ? "is-on" : ""}`} aria-current={path === n.href ? "page" : undefined}>
            <Icon name={n.icon} size={14} />
            {n.label}
          </Link>
        ))}
      </nav>
      <span className="tb-spacer" />
      <span className="snav-devnet" title="Devnet with test USDC only">
        DEVNET · TEST USDC
      </span>
      <Link href="/profile" className="snav-level" title={`Level ${lvl.level} · ${lvl.into} / ${lvl.need} XP`}>
        <span className="snav-lvl mono">{lvl.level}</span>
        <span className="snav-xp">
          <span style={{ width: `${Math.round(lvl.progress * 100)}%` }} />
        </span>
      </Link>
      <span className="snav-settings">
        <SettingsButton />
      </span>
      <Link href="/live" className="snav-play">
        <Icon name="play" size={14} /> Play now
      </Link>
    </header>
  );
}

export function ShellPage({ title, kicker, children }: { title: string; kicker?: string; children: React.ReactNode }) {
  return (
    <>
      <ShellNav />
      <main className="shell">
        <div className="shell-head flicker-in">
          {kicker && <span className="shell-kicker">{kicker}</span>}
          <h1 className="neon neon-violet">{title}</h1>
        </div>
        {children}
      </main>
    </>
  );
}
