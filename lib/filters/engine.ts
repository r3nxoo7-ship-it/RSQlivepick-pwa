// One filter engine for the browser and the server scanner.
//
// Saved filters exist in several shapes; all are accepted:
//   legacy:   { corners: { min: 10, team: 'total' }, match_time: { min: 30, max: 80 } }
//   extended: { corners: { total: { min: 10 } },    match_time: { after: 30 } }
//   mixed:    { yellow_cards: { min: 2, total: { min: 2 } } }  -> every range is checked
// Every condition must pass. A condition on data that is missing fails, it never
// passes silently. Missing data that can be fetched on demand (odds, predictions,
// substitutions) is reported in `needs`, so the server can load it and re-check.

import type { MatchRow, SideStats } from '@/lib/match-types';
import { FORM_FIELDS, type FormKey } from '@/lib/form';

type Range = { min?: number; max?: number; exact?: number };
type Side = 'home' | 'away' | 'total';

export type Need = 'odds' | 'prediction' | 'subs' | 'form';

export interface FilterLike {
  id: string;
  name: string;
  is_active?: boolean;
  conditions: Record<string, any> | null;
}

export interface EvalResult {
  ok: boolean;
  matched: string[];
  failed: string[];
  needs: Need[];
}

// Condition key -> stat field. "dangerous_attacks" uses final-third entries,
// the closest figure the data source provides.
const STAT_FIELDS: Record<string, keyof SideStats | 'cards'> = {
  corners: 'corners',
  shots: 'shots',
  total_shots: 'shots',
  shots_on_target: 'sot',
  shots_off_target: 'soff',
  yellow_cards: 'yc',
  red_cards: 'rc',
  total_cards: 'cards',
  fouls: 'fouls',
  offsides: 'offsides',
  xg: 'xg',
  big_chances: 'bigChances',
  box_touches: 'boxTouches',
  dangerous_attacks: 'finalThird',
  shots_in_box: 'shotsInBox',
  pass_accuracy: 'passAcc',
  clearances: 'clearances',
};

export const CONDITION_LABELS: Record<string, string> = {
  corners: 'Corners',
  shots: 'Shots',
  total_shots: 'Shots',
  shots_on_target: 'Shots on target',
  shots_off_target: 'Shots off target',
  yellow_cards: 'Yellow cards',
  red_cards: 'Red cards',
  total_cards: 'Cards',
  fouls: 'Fouls',
  offsides: 'Offsides',
  xg: 'xG',
  big_chances: 'Big chances',
  box_touches: 'Touches in box',
  dangerous_attacks: 'Dangerous attacks',
  shots_in_box: 'Shots in box',
  pass_accuracy: 'Pass accuracy %',
  clearances: 'Clearances',
  goals: 'Goals',
  substitutions: 'Substitutions',
};

const SIDE_LABEL: Record<Side, string> = { home: 'home', away: 'away', total: 'total' };

// pre_match_odds keys -> MatchOdds fields
const ODDS_KEYS: Record<string, keyof NonNullable<MatchRow['odds']>> = {
  home_win: 'home', draw: 'draw', away_win: 'away',
  goals_over_1_5: 'o15', goals_over_2_5: 'o25', goals_over_3_5: 'o35', btts_yes: 'bttsYes',
};

// ml_predictions numeric keys
const PRED_NUM: Record<string, (m: MatchRow) => number | null> = {
  prob_home_win: (m) => m.prediction?.pHome ?? null,
  prob_draw: (m) => m.prediction?.pDraw ?? null,
  prob_away_win: (m) => m.prediction?.pAway ?? null,
  prob_over_15: (m) => m.prediction?.pO15 ?? null,
  prob_over_25: (m) => m.prediction?.pO25 ?? null,
  prob_over_35: (m) => m.prediction?.pO35 ?? null,
  prob_btts_yes: (m) => m.prediction?.pBtts ?? null,
  confidence: (m) => (m.prediction?.confidence ?? null) === null ? null : (m.prediction!.confidence as number) * 100,
  // odds referenced inside ml_predictions
  odds_home: (m) => m.odds?.home ?? null,
  odds_draw: (m) => m.odds?.draw ?? null,
  odds_away: (m) => m.odds?.away ?? null,
  odds_over_15: (m) => m.odds?.o15 ?? null,
  odds_over_25: (m) => m.odds?.o25 ?? null,
  odds_over_35: (m) => m.odds?.o35 ?? null,
  odds_btts_yes: (m) => m.odds?.bttsYes ?? null,
};
const PRED_BOOL: Record<string, (m: MatchRow) => boolean> = {
  over_15_recommend: (m) => !!m.prediction?.recOver15,
  over_25_recommend: (m) => !!m.prediction?.recOver25,
  over_35_recommend: (m) => !!m.prediction?.recOver35,
  btts_recommend: (m) => !!m.prediction?.recBtts,
  winner_recommend: (m) => !!m.prediction?.recWinner,
};

const UNSUPPORTED = new Set(['attacks', 'trends']);

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function asRange(r: unknown): Range | null {
  if (isNum(r)) return { exact: r };
  if (!r || typeof r !== 'object') return null;
  const o = r as Record<string, unknown>;
  const out: Range = {};
  if (isNum(o.min)) out.min = o.min;
  if (isNum(o.max)) out.max = o.max;
  if (isNum(o.exact)) out.exact = o.exact;
  return out.min === undefined && out.max === undefined && out.exact === undefined ? null : out;
}

function inRange(v: number, r: Range) {
  if (r.exact !== undefined) return v === r.exact;
  if (r.min !== undefined && v < r.min) return false;
  if (r.max !== undefined && v > r.max) return false;
  return true;
}

export function fmtRange(r: Range) {
  if (r.exact !== undefined) return `= ${r.exact}`;
  if (r.min !== undefined && r.max !== undefined) return r.min === r.max ? `= ${r.min}` : `${r.min}–${r.max}`;
  if (r.min !== undefined) return `≥ ${r.min}`;
  if (r.max !== undefined) return `≤ ${r.max}`;
  return 'any';
}

/** Every (side, range) pair in a stat condition, legacy and extended parts together. */
function sideRanges(c: any): [Side, Range][] {
  const out: [Side, Range][] = [];
  if (!c || typeof c !== 'object') return out;
  for (const side of ['home', 'away', 'total'] as const) {
    const r = asRange(c[side]);
    if (r) out.push([side, r]);
  }
  const legacy = asRange(c);
  if (legacy) {
    const team: Side = c.team === 'home' || c.team === 'away' ? c.team : 'total';
    out.push([team, legacy]);
  }
  return out;
}

function statValue(stats: { home: SideStats; away: SideStats }, field: keyof SideStats | 'cards', side: 'home' | 'away') {
  const s = stats[side];
  if (field === 'cards') return (s.yc ?? 0) + (s.rc ?? 0);
  return s[field] ?? 0; // null during a live match means "none yet"
}

/** Minute window: every constraint present is applied (they are intersected). */
function timeWindow(c: any): Range & { label: string } {
  let lo = -Infinity;
  let hi = Infinity;
  if (isNum(c?.min)) lo = Math.max(lo, c.min);
  if (isNum(c?.max)) hi = Math.min(hi, c.max);
  if (isNum(c?.after)) lo = Math.max(lo, c.after + 1);
  if (isNum(c?.before)) hi = Math.min(hi, c.before - 1);
  if (Array.isArray(c?.between) && isNum(c.between[0]) && isNum(c.between[1])) {
    lo = Math.max(lo, c.between[0]);
    hi = Math.min(hi, c.between[1]);
  }
  if (isNum(c?.exact)) { lo = c.exact; hi = c.exact; }
  const r: Range = {};
  if (lo !== -Infinity) r.min = lo;
  if (hi !== Infinity) r.max = hi;
  const label = r.min !== undefined && r.max !== undefined ? `${r.min}'–${r.max}'` : r.min !== undefined ? `from ${r.min}'` : r.max !== undefined ? `until ${r.max}'` : 'any minute';
  return { ...r, label };
}

/** Extra facts only the caller knows. `agree` = how many of the user's other filters fire on this match now. */
export interface EvalContext { agree?: number; agreeIds?: Set<string> }

export function evaluateConditions(match: MatchRow, conditions: Record<string, any> | null, ctx: EvalContext = {}): EvalResult {
  const matched: string[] = [];
  const failed: string[] = [];
  const needs = new Set<Need>();
  if (!conditions || Object.keys(conditions).length === 0) {
    return { ok: false, matched, failed: ['Filter has no conditions'], needs: [] };
  }

  const minute = match.minute ?? 0;
  const [h, a] = match.score ?? [0, 0];
  const check = (ok: boolean, label: string) => (ok ? matched : failed).push(label);

  for (const [key, raw] of Object.entries(conditions)) {
    if (raw === null || raw === undefined) continue;

    if (key === 'match_time') {
      const w = timeWindow(raw);
      check(inRange(minute, w), `Minute ${minute}' (${w.label})`);
      continue;
    }

    if (key === 'score') {
      const parts: [string, number, unknown][] = [
        ['Home goals', h, raw.home],
        ['Away goals', a, raw.away],
        ['Total goals', h + a, raw.total_goals],
        ['Goal difference', Math.abs(h - a), raw.difference],
      ];
      for (const [label, v, r0] of parts) {
        const r = asRange(r0);
        if (r) check(inRange(v, r), `${label}: ${v} (${fmtRange(r)})`);
      }
      if (raw.exact && isNum(raw.exact.home) && isNum(raw.exact.away)) {
        check(raw.exact.home === h && raw.exact.away === a, `Score ${h}-${a} (needs ${raw.exact.home}-${raw.exact.away})`);
      }
      continue;
    }

    if (key === 'goals') {
      for (const [side, r] of sideRanges(raw)) {
        const v = side === 'home' ? h : side === 'away' ? a : h + a;
        check(inRange(v, r), `Goals ${SIDE_LABEL[side]}: ${v} (${fmtRange(r)})`);
      }
      continue;
    }

    if (key === 'pressure') {
      if (match.pressure === null) { failed.push('Pressure: not available'); continue; }
      const p = match.pressure;
      for (const side of ['home', 'away'] as const) {
        const r = asRange(raw[side]);
        if (!r) continue;
        const v = side === 'home' ? Math.max(p, 0) : Math.max(-p, 0);
        check(inRange(v, r), `Pressure ${side}: ${Math.round(v)} (${fmtRange(r)})`);
      }
      continue;
    }

    if (key === 'combined') {
      for (const sub of raw.all ?? []) {
        const r = evaluateConditions(match, sub, ctx);
        (r.ok ? matched : failed).push(...(r.ok ? r.matched : r.failed));
        r.needs.forEach((n) => needs.add(n));
      }
      if ((raw.any ?? []).length) {
        const ok = raw.any.some((sub: any) => evaluateConditions(match, sub, ctx).ok);
        check(ok, ok ? 'At least one alternative met' : 'No alternative met');
      }
      for (const sub of raw.none ?? []) {
        if (evaluateConditions(match, sub, ctx).ok) failed.push('An excluded condition is met');
      }
      continue;
    }

    if (key === 'outcome' || key === 'value_check' || key === 'research') continue; // how picks are judged / alerts are sent; not a live condition
    if (key === 'prematch') continue; // when to alert before kick-off; handled by the scanner

    if (key === 'form') {
      // { btts: { home: { min: 8 }, away: { min: 8 } }, ... } = counts in each team's last 10 matches
      if (!match.form) { needs.add('form'); failed.push('Team form: loading'); continue; }
      for (const [k, sides] of Object.entries(raw as Record<string, any>)) {
        const def = FORM_FIELDS[k as FormKey];
        if (!def) { failed.push(`Form "${k}": not supported`); continue; }
        for (const side of ['home', 'away'] as const) {
          const r = asRange(sides?.[side]);
          if (!r) continue;
          const f = match.form[side];
          const team = side === 'home' ? 'Home' : 'Away';
          if (!f) { failed.push(`${team} form: not available`); continue; }
          const v = f[def.field];
          check(inRange(v, r), `${team} ${def.label.toLowerCase()} in last ${f.n}: ${v} (${fmtRange(r)})`);
        }
      }
      continue;
    }

    if (key === 'consensus') {
      const min = Number(raw?.min ?? raw);
      if (!Number.isFinite(min) || min < 1) continue;
      if (ctx.agree === undefined && !ctx.agreeIds) { failed.push('Filter agreement: counted when all filters are checked'); continue; }
      // Optional list of chosen filters (ids): only those count.
      const only: string[] = Array.isArray(raw?.filters) ? raw.filters : [];
      const ids = ctx.agreeIds;
      const n = only.length && ids ? only.filter((id) => ids.has(id)).length : ids ? ids.size : ctx.agree ?? 0;
      check(n >= min, only.length ? `${n} of ${only.length} chosen filters agree (needs ${min}+)` : `${n} of your filters agree (needs ${min}+)`);
      continue;
    }

    if (key === 'leagues') {
      const inc: number[] = Array.isArray(raw.include) ? raw.include.map(Number) : [];
      const exc: number[] = Array.isArray(raw.exclude) ? raw.exclude.map(Number) : [];
      const name = match.league || `League ${match.leagueId}`;
      if (inc.length) check(inc.includes(match.leagueId), `League: ${name}${inc.includes(match.leagueId) ? '' : ' (not in list)'}`);
      if (exc.length) check(!exc.includes(match.leagueId), `League: ${name}${exc.includes(match.leagueId) ? ' (excluded)' : ''}`);
      continue;
    }

    if (key === 'possession') {
      if (!match.stats || match.stats.home.poss === null) { failed.push('Possession: not available'); continue; }
      const hp = match.stats.home.poss;
      const ap = match.stats.away.poss ?? 100 - hp;
      const legacy = asRange(raw) ?? asRange(raw.top);
      if (legacy) {
        // legacy: range on the dominant side's possession
        const v = Math.max(hp, ap);
        check(inRange(v, legacy), `Top possession: ${v}% (${fmtRange(legacy)})`);
      }
      const hr = asRange(raw.home);
      const ar = asRange(raw.away);
      if (hr) check(inRange(hp, hr), `Home possession: ${hp}% (${fmtRange(hr)})`);
      if (ar) check(inRange(ap, ar), `Away possession: ${ap}% (${fmtRange(ar)})`);
      if (raw.dominant) {
        const ok = raw.dominant === 'balanced' ? Math.abs(hp - ap) <= 10 : raw.dominant === 'home' ? hp > ap : ap > hp;
        check(ok, `Dominant side: ${raw.dominant}`);
      }
      continue;
    }

    if (key === 'pre_match_odds') {
      if (!match.odds) { needs.add('odds'); failed.push('Odds: loading'); continue; }
      for (const [k, r0] of Object.entries(raw)) {
        const field = ODDS_KEYS[k];
        const r = asRange(r0);
        if (!field || !r) { failed.push(`Odds "${k}": not supported`); continue; }
        const v = match.odds[field];
        if (v === null) { failed.push(`Odds ${k}: not available`); continue; }
        check(inRange(v, r), `Odds ${k.replace(/_/g, ' ')}: ${v.toFixed(2)} (${fmtRange(r)})`);
      }
      continue;
    }

    if (key === 'odds') {
      // { max: 3 } -> the favourite's win odds
      if (!match.odds) { needs.add('odds'); failed.push('Odds: loading'); continue; }
      const r = asRange(raw);
      const fav = Math.min(match.odds.home ?? Infinity, match.odds.away ?? Infinity);
      if (!r || fav === Infinity) { failed.push('Favourite odds: not available'); continue; }
      check(inRange(fav, r), `Favourite odds: ${fav.toFixed(2)} (${fmtRange(r)})`);
      continue;
    }

    if (key === 'ml_predictions') {
      const usesOdds = Object.keys(raw).some((k) => k.startsWith('odds_'));
      if (!match.prediction) { needs.add('prediction'); failed.push('Prediction: loading'); }
      if (usesOdds && !match.odds) { needs.add('odds'); failed.push('Odds: loading'); }
      if (!match.prediction || (usesOdds && !match.odds)) continue;
      for (const [k, v] of Object.entries(raw)) {
        if (k === 'predicted_result') {
          check(match.prediction.predicted === v, `Predicted result: ${match.prediction.predicted ?? '?'} (needs ${v})`);
        } else if (PRED_BOOL[k]) {
          if (v === true) check(PRED_BOOL[k](match), `Model recommends ${k.replace('_recommend', '').replace(/_/g, ' ')}`);
        } else if (PRED_NUM[k]) {
          const r = asRange(v);
          const val = PRED_NUM[k](match);
          if (!r) continue;
          if (val === null) { failed.push(`${k}: not available`); continue; }
          check(inRange(val, r), `${k.replace(/_/g, ' ')}: ${Number.isInteger(val) ? val : val.toFixed(2)} (${fmtRange(r)})`);
        } else {
          failed.push(`Prediction "${k}": not supported`);
        }
      }
      continue;
    }

    if (key === 'substitutions') {
      const ranges = sideRanges(raw);
      if (!ranges.length) continue; // empty condition
      if (match.subs === undefined) { needs.add('subs'); failed.push('Substitutions: loading'); continue; }
      if (match.subs === null) { failed.push('Substitutions: not available'); continue; }
      for (const [side, r] of ranges) {
        const v = side === 'total' ? match.subs.home + match.subs.away : match.subs[side];
        check(inRange(v, r), `Substitutions ${SIDE_LABEL[side]}: ${v} (${fmtRange(r)})`);
      }
      continue;
    }

    const field = STAT_FIELDS[key];
    if (field) {
      const ranges = sideRanges(raw);
      if (!ranges.length) continue;
      if (!match.stats) { failed.push(`${CONDITION_LABELS[key]}: stats not loaded yet`); continue; }
      for (const [side, r] of ranges) {
        let v = side === 'total'
          ? statValue(match.stats, field, 'home') + statValue(match.stats, field, 'away')
          : statValue(match.stats, field, side);
        if (field === 'passAcc' && side === 'total') v = v / 2;
        const shown = field === 'xg' ? v.toFixed(2) : String(Math.round(v * 10) / 10);
        check(inRange(v, r), `${CONDITION_LABELS[key]} ${SIDE_LABEL[side]}: ${shown} (${fmtRange(r)})`);
      }
      continue;
    }

    if (UNSUPPORTED.has(key)) failed.push(`${key}: not available from the data source`);
    else failed.push(`Unknown condition "${key}"`);
  }

  return { ok: matched.length > 0 && failed.length === 0, matched, failed, needs: [...needs] };
}

export function evaluateFilter(match: MatchRow, filter: FilterLike, ctx: EvalContext = {}): EvalResult {
  if (filter.is_active === false) return { ok: false, matched: [], failed: ['Filter inactive'], needs: [] };
  return evaluateConditions(match, filter.conditions, ctx);
}

/** Filters that alert before kick-off (from team form, odds, model) instead of during the match. */
export const isPrematchFilter = (f: FilterLike) => !!f.conditions && f.conditions.prematch != null;

/** Filters that depend on how many other filters agree are checked after all the others. */
export const isConsensusFilter = (f: FilterLike) => !!f.conditions && f.conditions.consensus != null;

/** True when the only failures are data that can still be loaded. */
export function onlyNeedsData(r: EvalResult) {
  return r.needs.length > 0 && r.failed.every((f) => f.endsWith(': loading'));
}

/** Returns filters that match, per match id. Only live matches are considered. */
export function scanMatches<F extends FilterLike>(matches: MatchRow[], filters: F[]) {
  const hits = new Map<number, { filter: F; result: EvalResult }[]>();
  const active = filters.filter((f) => f.is_active !== false && !isPrematchFilter(f));
  const base = active.filter((f) => !isConsensusFilter(f));
  const consensus = active.filter(isConsensusFilter);
  for (const m of matches) {
    if (m.status !== 'live' && m.status !== 'ht') continue;
    const list: { filter: F; result: EvalResult }[] = [];
    for (const f of base) {
      const result = evaluateFilter(m, f);
      if (result.ok) list.push({ filter: f, result });
    }
    const agreeIds = new Set(list.map((x) => String(x.filter.id)));
    for (const f of consensus) {
      const result = evaluateFilter(m, f, { agree: agreeIds.size, agreeIds });
      if (result.ok) list.push({ filter: f, result });
    }
    if (list.length) hits.set(m.id, list);
  }
  return hits;
}

const tot = (m: MatchRow, k: keyof SideStats) => (m.stats ? (m.stats.home[k] ?? 0) + (m.stats.away[k] ?? 0) : 0);

// Quick filters for the live board (no account needed).
export const QUICK_FILTERS: { id: string; label: string; test: (m: MatchRow) => boolean }[] = [
  { id: 'nil60', label: "0-0 after 60'", test: (m) => (m.minute ?? 0) >= 60 && !!m.score && m.score[0] + m.score[1] === 0 },
  { id: 'pressure', label: 'One-sided pressure', test: (m) => Math.abs(m.pressure ?? 0) >= 35 },
  { id: 'sot8', label: '8+ shots on target', test: (m) => tot(m, 'sot') >= 8 },
  { id: 'xg2', label: 'xG 2+', test: (m) => tot(m, 'xg') >= 2 },
  { id: 'corners10', label: '10+ corners', test: (m) => tot(m, 'corners') >= 10 },
  { id: 'red', label: 'Red card', test: (m) => tot(m, 'rc') > 0 },
  { id: 'late', label: "From 75'", test: (m) => (m.minute ?? 0) >= 75 },
  { id: 'fav', label: 'Favourite not winning', test: (m) => {
    if (!m.odds || !m.score || m.odds.home === null || m.odds.away === null) return false;
    const favHome = m.odds.home < m.odds.away;
    const fav = Math.min(m.odds.home, m.odds.away);
    return fav <= 1.8 && (favHome ? m.score[0] <= m.score[1] : m.score[1] <= m.score[0]);
  } },
];
