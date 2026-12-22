// Chance of "one more goal" after a pick, learned from your own finished, rated picks
// (34,000 picks, 6,200 match × minute observations up to Dec 2026).
// Rule used: a pick before 50' wins with 2+ further goals, from 50' on with 1+.

const BANDS = [20, 35, 50, 60, 75, 86, 91] as const;
// rows = minute band, columns = goals already scored (0, 1, 2, 3+); values in %
const TABLE: number[][] = [
  [78, 80, 81, 80], // 1-19'
  [61, 63, 65, 71], // 20-34'
  [52, 55, 53, 64], // 35-49'
  [70, 76, 75, 83], // 50-59'
  [61, 67, 69, 75], // 60-74'
  [41, 51, 45, 50], // 75-85'
  [24, 22, 24, 29], // 86-90'
];

// League adjustment in percentage points (key = league id of the live data)
const LEAGUE_ADJ: Record<number, number> = {
  18: 15, 9: 12, 44: 11, 5: 7, 10: 7, 8: 7, 100: 6, 7: 6, 94: 5, 96: 4, 58: 4, 4: 3, 2: 1, 13: 1,
  39: -1, 26: -1, 14: -2, 89: -2, 38: -2, 85: -2, 41: -2, 11: -4, 3: -4, 1: -4, 32: -4,
  6: -5, 54: -5, 33: -5, 84: -6, 12: -9, 31: -12,
};

export interface Confidence {
  percent: number;
  goalsNeeded: 1 | 2;
  leagueAdj: number;
}

export function goalConfidence(minute: number | null, goals: number, leagueId: number): Confidence | null {
  if (minute === null || minute < 1) return null;
  const band = BANDS.findIndex((b) => minute < b);
  const row = TABLE[band === -1 ? TABLE.length - 1 : band];
  const leagueAdj = LEAGUE_ADJ[leagueId] ?? 0;
  const percent = Math.max(5, Math.min(95, row[Math.min(goals, 3)] + leagueAdj));
  return { percent, goalsNeeded: minute < 50 ? 2 : 1, leagueAdj };
}

export const confidenceEmoji = (p: number) => (p >= 75 ? '🟢' : p >= 60 ? '🟡' : '🔴');
