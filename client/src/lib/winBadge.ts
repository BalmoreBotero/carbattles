export interface WinBadge {
  tier: "none" | "star_1" | "star_2" | "trophy";
  icon: string;
  label: string;
}

export function getWinBadge(wins?: number | null): WinBadge {
  const safeWins = Math.max(0, Number(wins) || 0);
  if (safeWins >= 100) {
    return { tier: "trophy", icon: "🏆", label: "100+ Wins Champion" };
  }
  if (safeWins >= 50) {
    return { tier: "star_2", icon: "⭐⭐", label: "50+ Wins Veteran" };
  }
  if (safeWins >= 10) {
    return { tier: "star_1", icon: "⭐", label: "10+ Wins Driver" };
  }
  return { tier: "none", icon: "", label: "" };
}