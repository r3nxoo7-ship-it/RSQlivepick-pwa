import { describeJudge, normalizeJudge } from '@/lib/judge';
import { FORM_FIELDS, type FormKey } from '@/lib/form';
// Converts any saved filter shape into one canonical shape, and describes it in English.
//
// Canonical shape:
//   match_time:     { min?, max? }                       (inclusive minutes)
//   score:          { home?, away?, total_goals?, difference?, exact? }   (ranges)
//   <stat>:         { home?, away?, total? }             (ranges)
//   possession:     { home?, away?, top? }               (top = dominant side)
//   pressure:       { home?, away? }
//   pre_match_odds: { goals_over_2_5?: range, ... }
//   ml_predictions: { prob_over_25?: range, predicted_result?, over_25_recommend?, ... }
//   odds:           range on the favourite's win odds

export type Range = { min?: number; max?: number; exact?: number };
export type SideRanges = { home?: Range; away?: Range; total?: Range };
export type Conditions = Record<string, any>;

export const STAT_KEYS = [
  'corners', 'total_shots', 'shots_on_target', 'shots_off_target', 'xg', 'big_chances',
  'dangerous_attacks', 'shots_in_box', 'box_touches', 'yellow_cards', 'red_cards', 'total_cards',
  'fouls', 'offsides', 'clearances', 'pass_accuracy', 'substitutions',
] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export const STAT_LABELS: Record<StatKey, string> = {
  corners: 'Corners',
  total_shots: 'Shots',
  shots_on_target: 'Shots on target',
  shots_off_target: 'Shots off target',
  xg: 'xG',
  big_chances: 'Big chances',
  dangerous_attacks: 'Dangerous attacks',
  shots_in_box: 'Shots in box',
  box_touches: 'Touches in box',
  yellow_cards: 'Yellow cards',
  red_cards: 'Red cards',
  total_cards: 'Cards (all)',
  fouls: 'Fouls',
  offsides: 'Offsides',
  clearances: 'Clearances',
  pass_accuracy: 'Pass accuracy %',
  substitutions: 'Substitutions',
};

export const ODDS_LABELS: Record<string, string> = {
  home_win: 'Home win',
  draw: 'Draw',
  away_win: 'Away win',
  goals_over_1_5: 'Over 1.5 goals',
  goals_over_2_5: 'Over 2.5 goals',
  goals_over_3_5: 'Over 3.5 goals',
  btts_yes: 'Both teams to score',
};

export const PREDICTION_LABELS: Record<string, string> = {
  prob_home_win: 'Home win %',
  prob_draw: 'Draw %',
  prob_away_win: 'Away win %',
  prob_over_15: 'Over 1.5 %',
  prob_over_25: 'Over 2.5 %',
  prob_over_35: 'Over 3.5 %',
  prob_btts_yes: 'BTTS %',
  odds_home: 'Home odds',
  odds_away: 'Away odds',
  odds_over_25: 'Over 2.5 odds',
};

export const RECOMMEND_LABELS: Record<string, string> = {
  over_15_recommend: 'Over 1.5',
  over_25_recommend: 'Over 2.5',
  over_35_recommend: 'Over 3.5',
  btts_recommend: 'BTTS',
  winner_recommend: 'Winner',
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function toRange(r: unknown): Range | undefined {
  if (isNum(r)) return { min: r, max: r };
  if (!r || typeof r !== 'object') return undefined;
  const o = r as Record<string, unknown>;
  const out: Range = {};
  if (isNum(o.exact)) return { min: o.exact, max: o.exact };
  if (isNum(o.min)) out.min = o.min;
  if (isNum(o.max)) out.max = o.max;
  return out.min === undefined && out.max === undefined ? undefined : out;
}

/** Intersection of two ranges (both must hold). */
function both(a?: Range, b?: Range): Range | undefined {
  if (!a) return b;
  if (!b) return a;
  const out: Range = {};
  const mins = [a.min, b.min].filter(isNum);
  const maxs = [a.max, b.max].filter(isNum);
  if (mins.length) out.min = Math.max(...mins);
  if (maxs.length) out.max = Math.min(...maxs);
  return out;
}

function sides(c: any): SideRanges {
  const out: SideRanges = {};
  if (!c || typeof c !== 'object') return out;
  for (const s of ['home', 'away', 'total'] as const) {
    const r = toRange(c[s]);
    if (r) out[s] = r;
  }
  const legacy = toRange(c);
  if (legacy) {
    const team = c.team === 'home' || c.team === 'away' ? c.team : 'total';
    out[team as 'home' | 'away' | 'total'] = both(out[team as 'home' | 'away' | 'total'], legacy);
  }
  return out;
}

function timeRange(c: any): Range | undefined {
  if (!c || typeof c !== 'object') return undefined;
  let r: Range | undefined;
  if (isNum(c.min) || isNum(c.max)) r = both(r, { min: c.min, max: c.max });
  if (isNum(c.after)) r = both(r, { min: c.after + 1 });
  if (isNum(c.before)) r = both(r, { max: c.before - 1 });
  if (Array.isArray(c.between) && isNum(c.between[0]) && isNum(c.between[1])) r = both(r, { min: c.between[0], max: c.between[1] });
  if (isNum(c.exact)) r = { min: c.exact, max: c.exact };
  if (r && r.min !== undefined && r.min <= 0) delete r.min;
  if (r && r.max !== undefined && r.max >= 90 && r.min === undefined) return undefined;
  return r && (r.min !== undefined || r.max !== undefined) ? r : undefined;
}

const clean = (o: Record<string, any>) => {
  for (const k of Object.keys(o)) if (o[k] === undefined || (typeof o[k] === 'object' && o[k] && !Array.isArray(o[k]) && Object.keys(o[k]).length === 0)) delete o[k];
  return o;
};

export interface NormalizeReport {
  conditions: Conditions;
  notes: string[]; // what was fixed
  problems: string[]; // what still cannot work
}

export function normalizeConditions(input: Conditions | null | undefined): NormalizeReport {
  const c = input ?? {};
  const out: Conditions = {};
  const notes: string[] = [];
  const problems: string[] = [];

  for (const [key, raw] of Object.entries(c)) {
    if (raw === null || raw === undefined) continue;
    const hasLegacy = raw && typeof raw === 'object' && (isNum(raw.min) || isNum(raw.max));
    const hasSides = raw && typeof raw === 'object' && ['home', 'away', 'total'].some((s) => s in raw);

    if (key === 'match_time') {
      const r = timeRange(raw);
      const parts = ['min', 'max', 'after', 'before', 'between'].filter((k) => k in raw);
      if (parts.length > 1 && !(parts.length === 2 && parts.includes('min') && parts.includes('max'))) notes.push(`Minute window had overlapping settings (${parts.join(', ')}); merged.`);
      if (r) out.match_time = r;
      continue;
    }

    if (key === 'score' || key === 'goals') {
      const s = (out.score ??= {});
      if (key === 'goals') {
        const g = sides(raw);
        if (g.home) s.home = both(s.home, g.home);
        if (g.away) s.away = both(s.away, g.away);
        if (g.total) s.total_goals = both(s.total_goals, g.total);
        notes.push('"goals" merged into score.');
        continue;
      }
      if ('type' in raw) notes.push('Unused score "type" removed.');
      for (const k of ['home', 'away', 'total_goals', 'difference'] as const) {
        const r = toRange(raw[k]);
        if (r) s[k] = both(s[k], r);
      }
      if (raw.exact && isNum(raw.exact.home) && isNum(raw.exact.away)) s.exact = { home: raw.exact.home, away: raw.exact.away };
      continue;
    }

    if (key === 'shots') {
      const r = sides(raw);
      out.total_shots = { ...(out.total_shots ?? {}), ...r };
      notes.push('"shots" renamed to total_shots.');
      continue;
    }

    if ((STAT_KEYS as readonly string[]).includes(key)) {
      const r = sides(raw);
      if (hasLegacy && hasSides) notes.push(`${STAT_LABELS[key as StatKey]}: old and new formats were mixed; merged.`);
      if (Object.keys(r).length) out[key] = r;
      else if (key === 'substitutions') notes.push('Empty substitutions condition removed.');
      continue;
    }

    if (key === 'possession') {
      const p: Conditions = {};
      const h = toRange(raw.home);
      const a = toRange(raw.away);
      const top = toRange(raw.top) ?? (hasLegacy ? toRange(raw) : undefined);
      if (h) p.home = h;
      if (a) p.away = a;
      if (top) p.top = top;
      if (raw.dominant) p.dominant = raw.dominant;
      if (Object.keys(p).length) out.possession = p;
      continue;
    }

    if (key === 'pressure') {
      const p: Conditions = {};
      const h = toRange(raw.home);
      const a = toRange(raw.away);
      if (h) p.home = h;
      if (a) p.away = a;
      if (Object.keys(p).length) out.pressure = p;
      continue;
    }

    if (key === 'pre_match_odds' || key === 'ml_predictions') {
      const o: Conditions = {};
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'boolean' || typeof v === 'string') o[k] = v;
        else {
          const r = toRange(v);
          if (r) o[k] = r;
        }
        if (key === 'pre_match_odds' && !(k in ODDS_LABELS)) problems.push(`Unknown odds market "${k}".`);
      }
      if (Object.keys(o).length) out[key] = o;
      continue;
    }

    if (key === 'odds') {
      const r = toRange(raw);
      if (r) out.odds = r;
      continue;
    }

    if (key === 'combined') {
      out.combined = raw;
      continue;
    }

    if (key === 'outcome') {
      const j = normalizeJudge(raw);
      if (j) out.outcome = j;
      continue;
    }

    if (key === 'value_check') {
      if (raw === true) out.value_check = true;
      continue;
    }

    // data-collection filter: saves picks with a full snapshot, never alerts, never counts as agreement
    if (key === 'research') {
      if (raw === true) out.research = true;
      continue;
    }

    if (key === 'consensus') {
      const min = Math.round(Number(raw?.min ?? raw));
      // Optional: count only these filters (ids). Empty = all of your filters.
      const ids: string[] = Array.isArray(raw?.filters) ? [...new Set<string>(raw.filters.filter((x: unknown) => typeof x === 'string' && x))] : [];
      if (Number.isFinite(min) && min >= 2) out.consensus = { min: Math.min(min, 30, ids.length || 30), ...(ids.length ? { filters: ids } : {}) };
      else problems.push('Filter agreement needs a number of 2 or more; removed.');
      continue;
    }

    if (key === 'form') {
      const form: Record<string, any> = {};
      for (const [k, sides] of Object.entries((raw ?? {}) as Record<string, any>)) {
        if (!(k in FORM_FIELDS)) { problems.push(`Unknown form condition "${k}"; removed.`); continue; }
        const one: Record<string, Range> = {};
        for (const side of ['home', 'away'] as const) {
          const r = toRange(sides?.[side]);
          // counts are whole matches (0-10); the goal average keeps one decimal
          const fix = (v: number) => Math.max(0, Math.min(10, k === 'avg_goals' ? Math.round(v * 10) / 10 : Math.round(v)));
          if (r) one[side] = { ...(r.min !== undefined ? { min: fix(r.min) } : {}), ...(r.max !== undefined ? { max: fix(r.max) } : {}) };
        }
        if (Object.keys(one).length) form[k] = one;
      }
      if (Object.keys(form).length) out.form = form;
      continue;
    }

    if (key === 'prematch') {
      const m = Math.round(Number(raw?.minutes_before ?? raw));
      out.prematch = { minutes_before: Number.isFinite(m) ? Math.max(15, Math.min(720, m)) : 120 };
      continue;
    }

    if (key === 'leagues') {
      const ids = (v: unknown) => (Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : []);
      const include = ids(raw?.include), exclude = ids(raw?.exclude);
      if (include.length || exclude.length) out.leagues = { ...(include.length ? { include } : {}), ...(exclude.length ? { exclude } : {}) };
      continue;
    }

    if (key === 'trends' || key === 'attacks') {
      problems.push(`"${key}" is not provided by the data source; removed.`);
      continue;
    }

    problems.push(`Unknown condition "${key}" kept but it can never match.`);
    out[key] = raw;
  }

  if (out.score) {
    clean(out.score);
    const s = out.score;
    if (s.exact && s.total_goals && s.total_goals.min === s.exact.home + s.exact.away && s.total_goals.max === s.exact.home + s.exact.away) {
      delete s.total_goals;
      notes.push('Total-goals range duplicated the exact score; removed.');
    }
    if (!Object.keys(s).length) delete out.score;
  }

  // impossible ranges
  const check = (label: string, r?: Range) => {
    if (r && isNum(r.min) && isNum(r.max) && r.min > r.max) problems.push(`${label}: minimum ${r.min} is above maximum ${r.max}, so it can never match.`);
  };
  check('Minute window', out.match_time);
  for (const k of STAT_KEYS) if (out[k]) for (const s of ['home', 'away', 'total'] as const) check(`${STAT_LABELS[k]} ${s}`, out[k][s]);
  if (out.score) for (const k of ['home', 'away', 'total_goals', 'difference']) check(`Score ${k}`, out.score[k]);
  if (out.score?.exact && out.score.total_goals) {
    const t = out.score.exact.home + out.score.exact.away;
    const r = out.score.total_goals as Range;
    if ((isNum(r.min) && t < r.min) || (isNum(r.max) && t > r.max)) problems.push('Exact score contradicts the total-goals range.');
  }

  if (!Object.keys(out).length) problems.push('No conditions: the filter can never match.');
  return { conditions: out, notes: [...new Set(notes)], problems: [...new Set(problems)] };
}

// ---------------------------------------------------------------- describe

function fmt(r?: Range, unit = '') {
  if (!r) return '';
  if (r.min !== undefined && r.max !== undefined) return r.min === r.max ? `${r.min}${unit}` : `${r.min}–${r.max}${unit}`;
  if (r.min !== undefined) return `${r.min}+${unit}`;
  if (r.max !== undefined) return `≤ ${r.max}${unit}`;
  return '';
}

/** Short English sentence parts, e.g. ["55'–78'", "Score 0-0", "Corners total 5+"]. */
export function describeConditions(input: Conditions | null | undefined): string[] {
  const c = normalizeConditions(input).conditions;
  const parts: string[] = [];
  if (c.match_time) parts.push(c.match_time.min !== undefined && c.match_time.max !== undefined ? `${c.match_time.min}'–${c.match_time.max}'` : c.match_time.min !== undefined ? `from ${c.match_time.min}'` : `until ${c.match_time.max}'`);
  if (c.score) {
    const s = c.score;
    if (s.exact) parts.push(`Score ${s.exact.home}-${s.exact.away}`);
    if (s.total_goals) parts.push(`Goals ${fmt(s.total_goals)}`);
    if (s.home) parts.push(`Home goals ${fmt(s.home)}`);
    if (s.away) parts.push(`Away goals ${fmt(s.away)}`);
    if (s.difference) parts.push(`Goal diff ${fmt(s.difference)}`);
  }
  for (const k of STAT_KEYS) {
    if (!c[k]) continue;
    for (const side of ['total', 'home', 'away'] as const) {
      if (c[k][side]) parts.push(`${STAT_LABELS[k]}${side === 'total' ? '' : ` ${side}`} ${fmt(c[k][side])}`);
    }
  }
  if (c.possession) {
    if (c.possession.home) parts.push(`Home possession ${fmt(c.possession.home, '%')}`);
    if (c.possession.away) parts.push(`Away possession ${fmt(c.possession.away, '%')}`);
    if (c.possession.top) parts.push(`Top possession ${fmt(c.possession.top, '%')}`);
  }
  if (c.pressure) {
    if (c.pressure.home) parts.push(`Home pressure ${fmt(c.pressure.home)}`);
    if (c.pressure.away) parts.push(`Away pressure ${fmt(c.pressure.away)}`);
  }
  const judge = normalizeJudge(c.outcome);
  if (judge) parts.push(describeJudge(judge));
  if (c.prematch) {
    const m = c.prematch.minutes_before ?? 120;
    parts.unshift(`Pre-match alert ${m % 60 === 0 ? `${m / 60} h` : `${m} min`} before kick-off`);
  }
  if (c.form) {
    for (const [k, sides] of Object.entries(c.form as Record<string, any>)) {
      const def = FORM_FIELDS[k as FormKey];
      if (!def) continue;
      const bits = (['home', 'away'] as const).filter((s) => sides?.[s]).map((s) => `${s} ${fmt(sides[s])}`);
      if (bits.length) parts.push(`Last 10 · ${def.label}: ${bits.join(', ')}`);
    }
  }
  if (c.consensus?.min) parts.push(c.consensus.filters?.length ? `${c.consensus.min}+ of ${c.consensus.filters.length} chosen filters agree` : `${c.consensus.min}+ of your filters agree`);
  if (c.value_check) parts.push('Telegram only when the odds are worth it');
  if (c.research) parts.push('Research: collects data, no alerts');
  if (c.leagues?.include?.length) parts.push(`Only ${c.leagues.include.length} chosen league${c.leagues.include.length === 1 ? '' : 's'}`);
  if (c.leagues?.exclude?.length) parts.push(`Excludes ${c.leagues.exclude.length} league${c.leagues.exclude.length === 1 ? '' : 's'}`);
  if (c.pre_match_odds) for (const [k, r] of Object.entries(c.pre_match_odds)) parts.push(`${ODDS_LABELS[k] ?? k} odds ${fmt(r as Range)}`);
  if (c.odds) parts.push(`Favourite odds ${fmt(c.odds)}`);
  if (c.ml_predictions) {
    for (const [k, v] of Object.entries(c.ml_predictions)) {
      if (k === 'predicted_result') parts.push(`Model predicts ${v === 'H' ? 'home win' : v === 'A' ? 'away win' : 'draw'}`);
      else if (typeof v === 'boolean') { if (v) parts.push(`Model recommends ${RECOMMEND_LABELS[k] ?? k}`); }
      else parts.push(`${PREDICTION_LABELS[k] ?? k} ${fmt(v as Range)}`);
    }
  }
  return parts;
}
