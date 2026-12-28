// A team's recent form, from its last finished matches (all competitions).

export interface FormMatch {
  date: string; opponent: string; home: boolean;
  gf: number; ga: number; htgf: number | null; htga: number | null;
}

export interface TeamForm {
  n: number; // matches counted (up to 10)
  w: number; d: number; l: number;
  btts: number; o15: number; o25: number; o35: number;
  scored: number; conceded: number; cleanSheets: number; failedToScore: number;
  goal1h: number; // matches with a goal (either side) before half-time
  gf: number; ga: number; // goals for / against in total
  avgGoals: number; // goals per match (both sides), 1 decimal
  matches: FormMatch[]; // newest first
}

/** Condition keys of the "form" filter condition, with labels and the field they count. */
export const FORM_FIELDS = {
  btts: { label: 'Both teams scored', field: 'btts' },
  over_15: { label: 'Over 1.5 goals', field: 'o15' },
  over_25: { label: 'Over 2.5 goals', field: 'o25' },
  over_35: { label: 'Over 3.5 goals', field: 'o35' },
  scored: { label: 'Scored', field: 'scored' },
  conceded: { label: 'Conceded', field: 'conceded' },
  goal_1h: { label: 'Goal in 1st half', field: 'goal1h' },
  wins: { label: 'Won', field: 'w' },
  clean_sheets: { label: 'Clean sheet', field: 'cleanSheets' },
  failed_to_score: { label: 'Failed to score', field: 'failedToScore' },
  avg_goals: { label: 'Average goals per match', field: 'avgGoals' },
} as const;
export type FormKey = keyof typeof FORM_FIELDS;

export function computeForm(teamId: number, events: any[]): TeamForm {
  const f: TeamForm = { n: 0, w: 0, d: 0, l: 0, btts: 0, o15: 0, o25: 0, o35: 0, scored: 0, conceded: 0, cleanSheets: 0, failedToScore: 0, goal1h: 0, gf: 0, ga: 0, avgGoals: 0, matches: [] };
  for (const e of events) {
    if (typeof e.home_score !== 'number' || typeof e.away_score !== 'number') continue;
    const home = e.home_team_id === teamId;
    const gf = home ? e.home_score : e.away_score;
    const ga = home ? e.away_score : e.home_score;
    const hth = typeof e.home_score_ht === 'number' ? e.home_score_ht : null;
    const hta = typeof e.away_score_ht === 'number' ? e.away_score_ht : null;
    const total = gf + ga;
    f.n++;
    if (gf > ga) f.w++; else if (gf === ga) f.d++; else f.l++;
    if (gf > 0 && ga > 0) f.btts++;
    if (total >= 2) f.o15++;
    if (total >= 3) f.o25++;
    if (total >= 4) f.o35++;
    if (gf > 0) f.scored++; else f.failedToScore++;
    if (ga > 0) f.conceded++; else f.cleanSheets++;
    if (hth !== null && hta !== null && hth + hta > 0) f.goal1h++;
    f.gf += gf;
    f.ga += ga;
    f.matches.push({
      date: e.event_date, opponent: home ? e.away_team : e.home_team, home, gf, ga,
      htgf: hth === null ? null : home ? hth : hta, htga: hta === null ? null : home ? hta : hth,
    });
    if (f.n >= 10) break;
  }
  f.avgGoals = f.n ? Math.round(((f.gf + f.ga) / f.n) * 10) / 10 : 0;
  return f;
}

export const formLetters = (f: TeamForm) => f.matches.map((m) => (m.gf > m.ga ? 'W' : m.gf === m.ga ? 'D' : 'L'));
