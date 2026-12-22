// "Watch next" ranking: which upcoming matches are most likely to bring goals.
// Combines the provider's pre-match model, bookmaker odds and your own history per league.
import { LEAGUE_ADJ } from '@/lib/confidence';
import type { MatchOdds, MatchPrediction } from '@/lib/match-types';

export interface WatchItem {
  id: number;
  kickoff: string;
  home: string;
  away: string;
  leagueId: number;
  league: string;
  prediction: MatchPrediction;
  odds: MatchOdds | null;
}

export interface RankedWatchItem extends WatchItem {
  score: number;
  leagueAdj: number;
  /** Model probability minus the bookmaker's implied probability for over 2.5, in points. */
  edge25: number | null;
  tags: string[];
}

export function rankWatchlist(items: WatchItem[]): RankedWatchItem[] {
  return items
    .map((w) => {
      const p = w.prediction;
      const o25 = p.pO25 ?? 0;
      const btts = p.pBtts ?? 50;
      const leagueAdj = LEAGUE_ADJ[w.leagueId] ?? 0;
      const odd = w.odds?.o25 ?? null;
      const edge25 = odd && odd > 1 && p.pO25 !== null ? Math.round(p.pO25 - 100 / odd) : null;
      const score = o25 + 0.35 * (btts - 50) + 1.5 * leagueAdj + (edge25 !== null ? 0.5 * Math.max(-10, Math.min(15, edge25)) : 0);
      const tags: string[] = [];
      if (leagueAdj >= 3) tags.push('Strong league');
      if (leagueAdj <= -4) tags.push('Weak league');
      if (edge25 !== null && edge25 >= 5) tags.push('Value odds');
      if (p.recOver25) tags.push('Model: over 2.5');
      if (p.recBtts) tags.push('Model: BTTS');
      return { ...w, score: Math.round(score), leagueAdj, edge25, tags };
    })
    .sort((a, b) => b.score - a.score);
}
