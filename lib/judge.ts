// How a filter's picks are judged once the match is over. Stored in conditions.outcome;
// the scanner ignores it when deciding whether to fire.

export interface Range { min?: number; max?: number }
export interface JudgeRule {
  /** Goals scored after the alert (e.g. Asian -1: at most 1). */
  goals_after?: Range;
  /** Final result: home win, draw or away win. */
  result?: 'H' | 'D' | 'A';
  /** The team leading when the alert fired: wins, or at least doesn't lose (double chance). */
  leader?: 'win' | 'not_lose';
  /** Both teams scored. */
  btts?: boolean;
  /** Total goals in the match (e.g. over 2.5 = at least 3). */
  final_goals?: Range;
  /** Judge on the half-time score instead of full time (for 1H filters). */
  at?: 'ht';
}

const int = (v: unknown) => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const range = (r: any): Range | undefined => {
  const min = int(r?.min), max = int(r?.max);
  return min === undefined && max === undefined ? undefined : { ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
};

/** Cleans a stored rule; null when it has nothing in it (= your default goal rule). */
export function normalizeJudge(raw: any): JudgeRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const out: JudgeRule = {};
  const ga = range(raw.goals_after);
  if (ga) out.goals_after = ga;
  if (raw.result === 'H' || raw.result === 'D' || raw.result === 'A') out.result = raw.result;
  if (raw.btts === true) out.btts = true;
  if (raw.leader === 'win' || raw.leader === 'not_lose') out.leader = raw.leader;
  const fg = range(raw.final_goals);
  if (fg) out.final_goals = fg;
  if (!Object.keys(out).length) return null;
  if (raw.at === 'ht') out.at = 'ht';
  return out;
}

const fmtRange = (r: Range, unit: string) =>
  r.min != null && r.max != null ? (r.min === r.max ? `exactly ${r.min}` : `${r.min}–${r.max}`) : r.max != null ? `at most ${r.max}` : `${r.min}+`;

export function describeJudge(j: JudgeRule): string {
  const parts: string[] = [];
  if (j.result) parts.push(j.result === 'H' ? 'home win' : j.result === 'D' ? 'draw' : 'away win');
  if (j.leader) parts.push(j.leader === 'win' ? 'the leading team wins' : "the leading team doesn't lose");
  if (j.btts) parts.push('both teams score');
  if (j.final_goals) parts.push(`${fmtRange(j.final_goals, 'goals')} goals in total`);
  if (j.goals_after) parts.push(`${fmtRange(j.goals_after, 'goals')} more goal${(j.goals_after.max ?? j.goals_after.min) === 1 ? '' : 's'}`);
  return `Judged: ${parts.join(' + ')}${j.at === 'ht' ? ' (at half-time)' : ''}`;
}

const inRange = (v: number, r?: Range) => !r || ((r.min == null || v >= r.min) && (r.max == null || v <= r.max));

/** true = win, false = loss, null = can't tell (e.g. half-time score unknown). */
export function judgeWith(
  j: JudgeRule,
  p: { score_home: number; score_away: number; final_score_home: number; final_score_away: number; ht_score_home?: number | null; ht_score_away?: number | null },
): boolean | null {
  let h = p.final_score_home, a = p.final_score_away;
  if (j.at === 'ht') {
    if (p.ht_score_home == null || p.ht_score_away == null) return null;
    h = p.ht_score_home; a = p.ht_score_away;
  }
  if (j.result && (j.result === 'H' ? h <= a : j.result === 'D' ? h !== a : a <= h)) return false;
  if (j.leader) {
    const lead = Math.sign(p.score_home - p.score_away);
    if (lead === 0) return null; // nobody led when it fired
    const end = Math.sign(h - a);
    if (j.leader === 'win' ? end !== lead : end === -lead) return false;
  }
  if (j.btts && !(h > 0 && a > 0)) return false;
  if (!inRange(h + a, j.final_goals)) return false;
  if (!inRange(h + a - p.score_home - p.score_away, j.goals_after)) return false;
  return true;
}
