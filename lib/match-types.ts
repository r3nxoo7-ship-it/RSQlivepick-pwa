// Shared match shapes used by the API routes, the live board and the filter engine.

export type MatchStatus = 'live' | 'ht' | 'upcoming' | 'finished' | 'postponed' | 'cancelled';

export interface SideStats {
  corners: number | null;
  shots: number | null;
  sot: number | null; // shots on target
  soff: number | null; // shots off target
  yc: number | null;
  rc: number | null;
  poss: number | null;
  xg: number | null;
  bigChances: number | null;
  boxTouches: number | null;
  finalThird: number | null; // final third entries, used as "dangerous attacks"
  shotsInBox: number | null;
  passAcc: number | null; // pass accuracy %
  clearances: number | null;
  fouls: number | null;
  offsides: number | null;
}

/** Bookmaker consensus odds (decimal). */
export interface MatchOdds {
  home: number | null;
  draw: number | null;
  away: number | null;
  o15: number | null;
  o25: number | null;
  o35: number | null;
  bttsYes: number | null;
}

/** Pre-match model prediction (percentages 0–100). */
export interface MatchPrediction {
  pHome: number | null;
  pDraw: number | null;
  pAway: number | null;
  predicted: 'H' | 'D' | 'A' | null;
  pO15: number | null;
  pO25: number | null;
  pO35: number | null;
  pBtts: number | null;
  recOver15: boolean;
  recOver25: boolean;
  recOver35: boolean;
  recBtts: boolean;
  recWinner: boolean;
  confidence: number | null; // 0–1
}

export interface MatchRow {
  id: number;
  leagueId: number;
  league: string;
  country: string;
  kickoff: string; // ISO, UTC
  status: MatchStatus;
  minute: number | null;
  period: string;
  home: string;
  away: string;
  score: [number, number] | null;
  ht: [number, number] | null;
  stats: { home: SideStats; away: SideStats } | null;
  /** Momentum per minute, positive = home pressure, roughly -100..100. */
  momentum: number[] | null;
  /** Average momentum of the last 10 minutes. Positive = home pushing. */
  pressure: number | null;
  statsAt: number | null; // epoch ms of the last stats refresh
  odds: MatchOdds | null;
  prediction: MatchPrediction | null;
  /** Substitutions made; only filled by the server scanner when a filter needs it. */
  subs?: { home: number; away: number } | null;
  /** Bzzoiro team ids (for team form). */
  homeId?: number;
  awayId?: number;
  /** Last-10 form of both teams; only filled by the server scanner when a filter needs it. */
  form?: { home: import('./form').TeamForm | null; away: import('./form').TeamForm | null };
  /** Where the row comes from; ESPN rows are listing-only (no stats or detail page). */
  source?: 'bsd' | 'espn';
}

export interface LiveSnapshot {
  matches: MatchRow[];
  updatedAt: number;
  statsRefreshSeconds: number;
  quotaRemaining: number | null;
}

export interface MatchIncident {
  type: string; // goal, card, substitution, period, varDecision...
  minute: number;
  addedTime: number | null;
  isHome: boolean | null;
  player: string | null;
  detail: string | null; // card colour, goal type, etc.
  score: [number, number] | null;
}

export interface MatchDetail {
  match: MatchRow;
  halves: { first: { home: SideStats; away: SideStats } | null; second: { home: SideStats; away: SideStats } | null };
  xgTimeline: { m: number; home: number; away: number }[];
  incidents: MatchIncident[];
  h2h: { total: number; homeWins: number; draws: number; awayWins: number; avgGoals: number | null; recent: { date: string; home: string; away: string; score: string }[] } | null;
}

export const EMPTY_SIDE: SideStats = {
  corners: null, shots: null, sot: null, soff: null, yc: null, rc: null, poss: null,
  xg: null, bigChances: null, boxTouches: null, finalThird: null, shotsInBox: null,
  passAcc: null, clearances: null, fouls: null, offsides: null,
};

export function isLive(m: Pick<MatchRow, 'status'>) {
  return m.status === 'live' || m.status === 'ht';
}
