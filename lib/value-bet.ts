// Which bet an alert stands for, what it pays right now, and the lowest price worth taking.
// Pure functions: used by the scanner (Telegram) and the app.
import type { JudgeRule } from '@/lib/judge';

/** Margin over break-even: 1.07 turns a 67% win rate into a 1.60 minimum. */
export const VALUE_MARGIN = 1.07;
/** A filter needs this many judged picks before its win rate is trusted. */
export const MIN_PICKS_FOR_ODDS = 20;

/** Lowest odds worth taking for a filter, from its own judged win rate (percent). */
export function minOddsFor(successRate: number | null | undefined, picks: number | null | undefined): number | null {
  const pct = Number(successRate);
  if (!Number.isFinite(pct) || pct <= 0 || pct >= 95 || (picks ?? 0) < MIN_PICKS_FOR_ODDS) return null;
  return Math.ceil((100 / pct) * VALUE_MARGIN * 20) / 20;
}

export interface LiveOddsLine { market: string; outcome: string; line: number | null; odds: number }
export interface Bet { label: string; market: string; outcome: string; line: number | null }

// Lines the score has already decided (e.g. Over 2.5 at 3-2) keep stale prices in the feed: skip them.
const overUnder = (side: 'over' | 'under', line: number, goals: number): Bet | null =>
  line < 0 || line > 3.5 || line < goals ? null // the feed carries 0.5 to 3.5
    : { label: `${side === 'over' ? 'Over' : 'Under'} ${line.toFixed(1)}`, market: `over_under_${String(line).replace('.', '')}`, outcome: side, line };

/**
 * The bet that matches how a filter is judged, given the score when it fires.
 * Returns null when the feed has no market for it (first-half bets, mixed rules, lines past 3.5).
 */
export function betFor(rule: JudgeRule | null, filterName: string, minute: number | null, score: [number, number]): Bet | null {
  const goals = score[0] + score[1];
  if (!rule) {
    if (/under/i.test(filterName)) return null;
    const need = (minute ?? 0) < 50 ? 2 : 1; // the default goal rule
    return overUnder('over', goals + need - 0.5, goals);
  }
  if (rule.at === 'ht') return null;
  const parts = [rule.result, rule.leader, rule.btts, rule.final_goals, rule.goals_after].filter((x) => x !== undefined && x !== false);
  if (parts.length !== 1) return null;
  if (rule.result) {
    const outcome = rule.result === 'H' ? 'home' : rule.result === 'D' ? 'draw' : 'away';
    return { label: rule.result === 'H' ? 'Home win' : rule.result === 'D' ? 'Draw' : 'Away win', market: '1x2', outcome, line: null };
  }
  if (rule.leader) {
    if (score[0] === score[1]) return null;
    const side = score[0] > score[1] ? 'home' : 'away';
    const name = side === 'home' ? 'Home' : 'Away';
    return rule.leader === 'win'
      ? { label: `${name} win`, market: '1x2', outcome: side, line: null }
      : { label: `${name} or draw`, market: '1x2', outcome: `${side}+draw`, line: null };
  }
  if (rule.btts) return score[0] > 0 && score[1] > 0 ? null : { label: 'Both teams to score', market: 'btts', outcome: 'yes', line: null };
  const r = (rule.final_goals ?? rule.goals_after)!;
  const base = rule.final_goals ? 0 : goals;
  if (r.min != null && r.max == null) return overUnder('over', base + r.min - 0.5, goals);
  if (r.max != null && r.min == null) return overUnder('under', base + r.max + 0.5, goals);
  return null;
}

/** Price of a bet in the live odds, or null when the feed doesn't carry it. */
export function priceOf(bet: Bet, lines: LiveOddsLine[]): number | null {
  if (bet.outcome.includes('+')) {
    // Double chance from the 1x2 prices: 1 / (1/a + 1/b).
    const ps = bet.outcome.split('+').map((o) => priceOf({ ...bet, outcome: o }, lines));
    if (ps.some((p) => p == null)) return null;
    return Math.round(100 / ps.reduce<number>((s, p) => s + 1 / (p as number), 0)) / 100;
  }
  const hit = lines.find((l) => l.market === bet.market && l.outcome === bet.outcome && (bet.line == null || l.line === bet.line));
  return hit && hit.odds > 1 ? hit.odds : null;
}
