// Saved cosmetic ids → what the table draws. Ids are stored in players' saved
// progress, so they never change; unknown ids fall back to the default look.

export type CardBack = "classic" | "solana" | "gold";
export type TableTheme = "emerald" | "burgundy" | "midnight";

const BACKS: Record<string, CardBack> = { "back-classic": "classic", "back-solana": "solana", "back-gold": "gold" };
const THEMES: Record<string, TableTheme> = { "theme-indigo": "emerald", "theme-sunset": "burgundy", "theme-matrix": "midnight" };

export function cardBackOf(id: string | undefined): CardBack {
  return id !== undefined && Object.hasOwn(BACKS, id) ? BACKS[id] : "classic";
}

export function tableThemeOf(id: string | undefined): TableTheme {
  return id !== undefined && Object.hasOwn(THEMES, id) ? THEMES[id] : "emerald";
}
