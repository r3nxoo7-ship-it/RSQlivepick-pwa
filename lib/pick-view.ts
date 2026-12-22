import { judgeRuleOf, pickOutcome, type JudgeRule } from '@/lib/confidence';
import type { Pick } from '@/lib/supabase';
import type { MatchRow } from '@/lib/match-types';

export type PickResult = 'win' | 'loss' | 'pending' | 'skip';

export function rulesOf(filters: { id: string; conditions: any }[]): Map<string, JudgeRule | null> {
  return new Map(filters.map((f) => [f.id, judgeRuleOf(f.conditions)]));
}

/** Your own rating wins; otherwise the filter's judging rule on the final score. */
export function pickResult(p: Pick, rule?: JudgeRule | null): PickResult {
  if (p.user_feedback === true) return 'win';
  if (p.user_feedback === false) return 'loss';
  return pickOutcome(p, rule ?? null);
}

export interface ScoreNow {
  score: [number, number] | null;
  /** 67' · HT · FT · Ended */
  label: string;
  state: 'live' | 'ht' | 'ft' | 'unknown';
  ht: [number, number] | null;
}

/** The score to show for a pick's match right now: live feed first, then the stored final score. */
export function scoreNow(p: Pick, live?: MatchRow): ScoreNow {
  const storedHt: [number, number] | null =
    p.ht_score_home !== null && p.ht_score_home !== undefined && p.ht_score_away !== null && p.ht_score_away !== undefined
      ? [p.ht_score_home, p.ht_score_away] : null;
  if (p.final_score_home !== null && p.final_score_away !== null) {
    return { score: [p.final_score_home, p.final_score_away], label: 'FT', state: 'ft', ht: storedHt };
  }
  if (live && live.score) {
    const ht = live.ht ?? storedHt;
    if (live.status === 'ht') return { score: live.score, label: 'HT', state: 'ht', ht };
    if (live.status === 'live') return { score: live.score, label: `${live.minute ?? ''}'`, state: 'live', ht };
    return { score: live.score, label: 'FT', state: 'ft', ht };
  }
  // not in the live feed and not settled yet: after ~2.5 h the match has surely ended (result comes with the next scan)
  const old = Date.now() - new Date(p.triggered_at).getTime() > 150 * 60_000;
  return { score: [p.score_home, p.score_away], label: p.match_status === 'LIVE' ? (old ? 'ended' : 'at alert') : '–', state: 'unknown', ht: storedHt };
}

export const RESULT_STYLE: Record<PickResult, { label: string; cls: string }> = {
  win: { label: 'Won', cls: 'bg-accent-green/15 text-accent-green' },
  loss: { label: 'Lost', cls: 'bg-accent-red/15 text-accent-red' },
  pending: { label: 'Open', cls: 'bg-accent-amber/15 text-accent-amber' },
  skip: { label: '—', cls: 'bg-white/[0.05] text-text-muted' },
};

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
}

/** Tell other open lists that a pick was rated (the match panel and the lists share no state). */
export function announceRating(id: string, value: boolean | null) {
  window.dispatchEvent(new CustomEvent('rsq:pick-rated', { detail: { id, value } }));
}
