// Server-only client for Bzzoiro Sports Data (https://sports.bzzoiro.com).
// The free token allows ~7,500 requests per day, so everything here is cached in
// memory and the stats refresh rate adapts to the quota that is left.
import 'server-only';
import type { WatchItem } from '@/lib/watchlist';
import { isWomenMatch } from '@/lib/women';
import { computeForm, type TeamForm } from '@/lib/form';

import {
  EMPTY_SIDE,
  type LiveSnapshot,
  type MatchOdds,
  type MatchPrediction,
  type MatchDetail,
  type MatchIncident,
  type MatchRow,
  type MatchStatus,
  type SideStats,
} from '@/lib/match-types';

const BASE = 'https://sports.bzzoiro.com/api/v2';
const LIVE_TTL_MS = 15_000; // live list (scores, minute)
const MIN_STATS_TTL_S = 45;
const MAX_STATS_TTL_S = 600;
const QUOTA_RESERVE = 400; // kept for fixtures, match details and restarts
const MAX_STATS_PER_REFRESH = 12;
const MAX_EXTRAS_PER_REFRESH = 8; // odds / predictions fetched per live refresh
const EXTRAS_TTL_MS = 6 * 3600_000;
const PREDICTIONS_BULK_TTL_MS = 60 * 60_000;

type Json = Record<string, any>;

const g = globalThis as unknown as { __bsd?: ReturnType<typeof createState> };
function createState() {
  return {
    live: { at: 0, events: [] as Json[] },
    liveInflight: null as Promise<LiveSnapshot> | null,
    stats: new Map<number, { at: number; home: SideStats; away: SideStats; momentum: number[] }>(),
    leagues: { at: 0, map: new Map<number, { name: string; country: string }>() },
    quota: { remaining: null as number | null, resetIn: 86_400, at: Date.now() },
    cache: new Map<string, { at: number; value: unknown }>(),
    odds: new Map<number, { at: number; value: MatchOdds | null }>(),
    predictions: new Map<number, { at: number; value: MatchPrediction | null }>(),
    predictionsBulkAt: 0,
  };
}
const state = (g.__bsd ??= createState());

function token() {
  const t = process.env.BZZOIRO_API_TOKEN;
  if (!t) throw new Error('BZZOIRO_API_TOKEN is not configured');
  return t;
}

async function bsd<T = Json>(path: string, attempt = 0): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      headers: { Authorization: `Token ${token()}`, Accept: 'application/json' },
      cache: 'no-store',
      // first try 6 s; the retry gets more time (a cold provider can be slow)
      signal: AbortSignal.timeout(attempt === 0 ? 6000 : 9000),
    });
  } catch (e) {
    // network hiccup or timeout: one quick retry
    if (attempt === 0) { await new Promise((r) => setTimeout(r, 500)); return bsd<T>(path, 1); }
    throw e;
  }
  if ((res.status === 429 || res.status >= 500) && attempt === 0) {
    await new Promise((r) => setTimeout(r, 700));
    return bsd<T>(path, 1);
  }
  // ratelimit: "football";r=7410;t=42077
  const rl = res.headers.get('ratelimit');
  if (rl) {
    const r = /r=(\d+)/.exec(rl);
    const t = /t=(\d+)/.exec(rl);
    if (r) state.quota.remaining = Number(r[1]);
    if (t) state.quota.resetIn = Number(t[1]);
    state.quota.at = Date.now();
  }
  if (!res.ok) throw new Error(`Data provider error ${res.status}`);
  return res.json() as Promise<T>;
}

/** Small time-based memo for endpoints that are not the live list. */
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = state.cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  let value: T;
  try {
    value = await load();
  } catch (e) {
    // provider down: an older copy is better than an error page
    if (hit) return hit.value as T;
    throw e;
  }
  state.cache.set(key, { at: Date.now(), value });
  if (state.cache.size > 300) {
    const oldest = [...state.cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, 100);
    for (const [k] of oldest) state.cache.delete(k);
  }
  return value;
}

// ---------------------------------------------------------------- normalising

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function side(raw: Json | undefined): SideStats {
  if (!raw) return { ...EMPTY_SIDE };
  return {
    corners: num(raw.corner_kicks),
    shots: num(raw.total_shots),
    sot: num(raw.shots_on_target),
    soff: num(raw.shots_off_target),
    yc: num(raw.yellow_cards),
    rc: num(raw.red_cards),
    poss: num(raw.ball_possession),
    xg: num(raw.xg?.actual) ?? num(raw.expected_goals),
    bigChances: num(raw.big_chances),
    boxTouches: num(raw.touches_in_penalty_area),
    finalThird: num(raw.final_third_entries),
    shotsInBox: num(raw.shots_inside_box),
    passAcc: num(raw.pass_accuracy_pct),
    clearances: num(raw.clearances),
    fouls: num(raw.fouls),
    offsides: num(raw.offsides),
  };
}

function status(e: Json): MatchStatus {
  const s = String(e.status ?? '').toLowerCase();
  const p = String(e.period ?? '').toLowerCase();
  if (s === 'notstarted' || s === 'upcoming' || s === 'scheduled') return 'upcoming';
  if (s === 'finished' || s === 'ended' || p === 'ft') return 'finished';
  if (s === 'postponed' || s === 'delayed') return 'postponed';
  if (s === 'cancelled' || s === 'canceled' || s === 'abandoned' || s === 'interrupted') return 'cancelled';
  if ((s.includes('half') && s.includes('time')) || p === 'ht' || p.includes('halftime') || s === 'halftime') return 'ht';
  return 'live';
}

async function leagues() {
  if (Date.now() - state.leagues.at < 24 * 3600_000 && state.leagues.map.size) return state.leagues.map;
  try {
    const data = await bsd<Json>('/leagues/?limit=500');
    const list: Json[] = data.results ?? data;
    const map = new Map<number, { name: string; country: string }>();
    for (const l of list) map.set(l.id, { name: l.name, country: l.country ?? '' });
    state.leagues = { at: Date.now(), map };
  } catch {
    // keep the old map; names fall back to "League <id>"
  }
  return state.leagues.map;
}

function toRow(e: Json, leagueMap: Map<number, { name: string; country: string }>): MatchRow {
  const st = state.stats.get(e.id);
  const momentum = st?.momentum ?? null;
  const last = momentum ? momentum.slice(-10) : [];
  const hasScore = typeof e.home_score === 'number' && typeof e.away_score === 'number';
  const l = leagueMap.get(e.league_id);
  return {
    id: e.id,
    homeId: num(e.home_team_id) ?? undefined,
    awayId: num(e.away_team_id) ?? undefined,
    leagueId: e.league_id,
    league: l?.name ?? `League ${e.league_id}`,
    country: l?.country ?? '',
    kickoff: e.event_date,
    status: status(e),
    minute: num(e.current_minute),
    period: String(e.period ?? ''),
    home: e.home_team,
    away: e.away_team,
    score: hasScore ? [e.home_score, e.away_score] : null,
    ht: typeof e.home_score_ht === 'number' ? [e.home_score_ht, e.away_score_ht ?? 0] : null,
    stats: st ? { home: st.home, away: st.away } : null,
    momentum,
    pressure: last.length ? Math.round(last.reduce((s, v) => s + v, 0) / last.length) : null,
    statsAt: st?.at ?? null,
    odds: state.odds.get(e.id)?.value ?? null,
    prediction: state.predictions.get(e.id)?.value ?? null,
  };
}

function toOdds(o: Json | undefined): MatchOdds | null {
  if (!o) return null;
  const v: MatchOdds = {
    home: num(o.home_win), draw: num(o.draw), away: num(o.away_win),
    o15: num(o.over_15_goals), o25: num(o.over_25_goals), o35: num(o.over_35_goals), bttsYes: num(o.btts_yes),
  };
  return Object.values(v).some((x) => x !== null) ? v : null;
}

function toPrediction(p: Json | undefined): MatchPrediction | null {
  const mk = p?.markets;
  if (!mk) return null;
  const rec = p.recommendations ?? {};
  const pred = mk.match_result?.predicted;
  return {
    pHome: num(mk.match_result?.prob_home),
    pDraw: num(mk.match_result?.prob_draw),
    pAway: num(mk.match_result?.prob_away),
    predicted: pred === 'H' || pred === 'D' || pred === 'A' ? pred : null,
    pO15: num(mk.over_under?.prob_over_15),
    pO25: num(mk.over_under?.prob_over_25),
    pO35: num(mk.over_under?.prob_over_35),
    pBtts: num(mk.btts?.prob_yes),
    recOver15: !!rec.over_15,
    recOver25: !!rec.over_25,
    recOver35: !!rec.over_35,
    recBtts: !!rec.btts,
    recWinner: !!rec.winner,
    confidence: num(p.model?.confidence),
  };
}

/** Bulk-load upcoming predictions once an hour, so matches already have them at kick-off. */
async function refreshPredictionsBulk() {
  if (Date.now() - state.predictionsBulkAt < PREDICTIONS_BULK_TTL_MS) return;
  state.predictionsBulkAt = Date.now();
  try {
    let offset = 0;
    for (let page = 0; page < 4; page++) {
      const data = await bsd<Json>(`/predictions/?limit=200&offset=${offset}`);
      const list: Json[] = data.results ?? [];
      for (const p of list) if (p.event?.id) state.predictions.set(p.event.id, { at: Date.now(), value: toPrediction(p) });
      if (!data.next || !list.length) break;
      offset += list.length;
    }
  } catch {
    // next hour
  }
}

/** Odds / prediction for one match, cached for 6 hours (also caches "none"). */
export async function loadExtras(id: number, kinds: ('odds' | 'prediction')[]) {
  const now = Date.now();
  await Promise.allSettled(kinds.map(async (k) => {
    const map = k === 'odds' ? state.odds : state.predictions;
    const hit = map.get(id);
    if (hit && now - hit.at < EXTRAS_TTL_MS) return;
    try {
      const data = await bsd<Json>(k === 'odds' ? `/events/${id}/odds/` : `/events/${id}/prediction/`);
      (map as Map<number, { at: number; value: unknown }>).set(id, { at: now, value: k === 'odds' ? toOdds(data.odds) : toPrediction(data) });
    } catch {
      // failed: try again in about 10 minutes instead of waiting the full 6 hours
      (map as Map<number, { at: number; value: unknown }>).set(id, { at: now - EXTRAS_TTL_MS + 10 * 60_000, value: null });
    }
  }));
}

/** Substitutions made so far, from the incidents feed (cached 2 minutes). */
export async function getSubstitutions(id: number): Promise<{ home: number; away: number } | null> {
  return cached(`subs:${id}`, 120_000, async () => {
    try {
      const data = await bsd<Json>(`/events/${id}/incidents/`);
      const subs = { home: 0, away: 0 };
      for (const i of data.incidents ?? []) {
        if (i.type !== 'substitution') continue;
        if (i.is_home === true) subs.home++;
        else if (i.is_home === false) subs.away++;
      }
      return subs;
    } catch {
      return null;
    }
  });
}

// ---------------------------------------------------------------- live

/** Seconds between stats refreshes per match, so the daily quota lasts. */
function statsTtlSeconds(liveCount: number) {
  const { remaining, resetIn } = state.quota;
  if (remaining === null || liveCount === 0) return MIN_STATS_TTL_S;
  const elapsed = (Date.now() - state.quota.at) / 1000;
  const secondsLeft = Math.max(resetIn - elapsed, 600);
  const liveListRate = 1 / 20; // ~3 list calls per minute while people watch
  const perSecond = Math.max((remaining - QUOTA_RESERVE) / secondsLeft - liveListRate, 0.002);
  const ttl = liveCount / perSecond;
  return Math.round(Math.min(Math.max(ttl, MIN_STATS_TTL_S), MAX_STATS_TTL_S));
}

async function refreshStats(id: number) {
  const data = await bsd<Json>(`/events/${id}/stats/`);
  const momentum: number[] = Array.isArray(data.momentum)
    ? data.momentum.map((p: Json) => Math.round(Number(p.v) || 0))
    : [];
  state.stats.set(id, { at: Date.now(), home: side(data.stats?.home), away: side(data.stats?.away), momentum });
}

// A live request must answer within a few seconds even when the provider is slow:
// stats, odds and predictions are only refreshed while there is time left.
const LIVE_BUDGET_MS = 7000;

async function loadLive(): Promise<LiveSnapshot> {
  const started = Date.now();
  const timeLeft = () => LIVE_BUDGET_MS - (Date.now() - started);
  if (Date.now() - state.live.at >= LIVE_TTL_MS) {
    try {
      const data = await bsd<Json>('/events/live/');
      state.live = { at: Date.now(), events: data.events ?? data.results ?? [] };
    } catch (e) {
      // keep showing the last list for up to 10 minutes rather than an error
      if (!state.live.at || Date.now() - state.live.at > 10 * 60_000) throw e;
    }
  }
  const leagueMap = await leagues();
  // women's matches are left out before any stats are loaded (saves quota too)
  const events = state.live.events.filter((e) => !isWomenMatch({ leagueId: e.league_id ?? e.league?.id, league: e.league_name ?? e.league?.name, home: e.home_team, away: e.away_team }));
  const ttl = statsTtlSeconds(events.length);

  // Pick the matches whose stats are missing or stale; half-time stats barely move.
  const now = Date.now();
  const due = events
    .map((e) => {
      const st = state.stats.get(e.id);
      const factor = status(e) === 'ht' ? 3 : 1;
      const age = st ? (now - st.at) / 1000 : Infinity;
      return { id: e.id as number, age, limit: ttl * factor };
    })
    .filter((x) => x.age >= x.limit)
    .sort((a, b) => b.age - a.age)
    .slice(0, MAX_STATS_PER_REFRESH);

  for (let i = 0; i < due.length && timeLeft() > 2500; i += 4) {
    await Promise.allSettled(due.slice(i, i + 4).map((d) => refreshStats(d.id)));
  }

  // odds + predictions: once per match, a few per refresh
  if (timeLeft() > 2000) await refreshPredictionsBulk().catch(() => undefined);
  const extrasDue: { id: number; kinds: ('odds' | 'prediction')[] }[] = [];
  for (const e of events) {
    const kinds: ('odds' | 'prediction')[] = [];
    if (!state.odds.has(e.id)) kinds.push('odds');
    if (!state.predictions.has(e.id)) kinds.push('prediction');
    if (kinds.length) extrasDue.push({ id: e.id, kinds });
  }
  const extras = extrasDue.slice(0, MAX_EXTRAS_PER_REFRESH);
  for (let i = 0; i < extras.length && timeLeft() > 1500; i += 4) {
    await Promise.allSettled(extras.slice(i, i + 4).map((x) => loadExtras(x.id, x.kinds)));
  }

  // forget stats of matches that are no longer live
  const liveIds = new Set(events.map((e) => e.id));
  for (const id of state.stats.keys()) if (!liveIds.has(id)) state.stats.delete(id);
  for (const map of [state.odds, state.predictions] as Map<number, { at: number }>[]) {
    for (const [id, v] of map) if (!liveIds.has(id) && now - v.at > 24 * 3600_000) map.delete(id);
  }

  return {
    matches: events.map((e) => toRow(e, leagueMap)).filter((m) => !isWomenMatch(m)),
    updatedAt: state.live.at,
    statsRefreshSeconds: ttl,
    quotaRemaining: state.quota.remaining,
  };
}

export async function getLiveSnapshot(): Promise<LiveSnapshot> {
  // one refresh at a time per instance; concurrent callers share it
  if (!state.liveInflight) {
    state.liveInflight = loadLive().finally(() => {
      state.liveInflight = null;
    });
  }
  return state.liveInflight;
}

// ---------------------------------------------------------------- fixtures

export async function getFixtures(from: string, to: string): Promise<MatchRow[]> {
  const includesToday = new Date().toISOString().slice(0, 10) >= from && new Date().toISOString().slice(0, 10) <= to;
  return cached(`fx:${from}:${to}`, includesToday ? 120_000 : 1_800_000, async () => {
    const leagueMap = await leagues();
    const rows: MatchRow[] = [];
    let offset = 0;
    for (let page = 0; page < 5; page++) {
      const data = await bsd<Json>(`/events/?date_from=${from}&date_to=${to}&limit=200&offset=${offset}`);
      const list: Json[] = data.results ?? [];
      for (const e of list) {
        const row = toRow(e, leagueMap);
        if (!isWomenMatch(row)) rows.push(row);
      }
      if (!data.next || list.length === 0) break;
      offset += list.length;
    }
    return rows.sort((a, b) => a.kickoff.localeCompare(b.kickoff));
  });
}

// ---------------------------------------------------------------- detail

export async function getMatchDetail(id: number): Promise<MatchDetail> {
  return cached(`detail:${id}`, 30_000, async () => {
    const [event, stats, incidents] = await Promise.all([
      bsd<Json>(`/events/${id}/`),
      bsd<Json>(`/events/${id}/stats/`).catch(() => null),
      bsd<Json>(`/events/${id}/incidents/`).catch(() => null),
    ]);
    if (stats) {
      state.stats.set(id, {
        at: Date.now(),
        home: side(stats.stats?.home),
        away: side(stats.stats?.away),
        momentum: Array.isArray(stats.momentum) ? stats.momentum.map((p: Json) => Math.round(Number(p.v) || 0)) : [],
      });
    }
    const leagueMap = await leagues();
    const match = toRow(event, leagueMap);
    const half = (h: Json | undefined) => (h ? { home: side(h.home), away: side(h.away) } : null);
    const h2h = event.head_to_head;
    const incidentList: MatchIncident[] = (incidents?.incidents ?? [])
      .filter((i: Json) => ['goal', 'card', 'substitution', 'period', 'varDecision'].includes(i.type))
      .map((i: Json) => ({
        type: i.type,
        minute: Number(i.minute) || 0,
        addedTime: num(i.added_time),
        isHome: typeof i.is_home === 'boolean' ? i.is_home : null,
        player: i.player ?? (i.player_in ? `${i.player_in} ↔ ${i.player_out}` : null),
        detail: i.card_type ?? i.goal_type ?? i.decision ?? i.text ?? null,
        score: typeof i.home_score === 'number' ? [i.home_score, i.away_score] : null,
      }));
    return {
      match,
      halves: { first: half(stats?.stats?.first_half), second: half(stats?.stats?.second_half) },
      xgTimeline: (stats?.xg_per_minute ?? []).map((p: Json) => ({ m: p.m, home: num(p.cum_home) ?? 0, away: num(p.cum_away) ?? 0 })),
      incidents: incidentList,
      h2h: h2h
        ? {
            total: h2h.total_matches ?? 0,
            homeWins: h2h.home_wins ?? 0,
            draws: h2h.draws ?? 0,
            awayWins: h2h.away_wins ?? 0,
            avgGoals: num(h2h.avg_total_goals),
            recent: (h2h.recent_matches ?? []).slice(0, 5).map((r: Json) => ({ date: r.date, home: r.home, away: r.away, score: r.score })),
          }
        : null,
    };
  });
}

export function quotaInfo() {
  return { ...state.quota };
}

/** Status and score of one match (1 request, cached 5 min). Used to settle picks after full time. */
export async function getEventResult(id: number): Promise<{ status: MatchRow['status']; score: [number, number] | null; ht: [number, number] | null }> {
  return cached(`result:${id}`, 300_000, async () => {
    const event = await bsd<Json>(`/events/${id}/`);
    const row = toRow(event, await leagues());
    const hh = Number(event.home_score_ht), ha = Number(event.away_score_ht);
    const ht: [number, number] | null = event.home_score_ht != null && event.away_score_ht != null && Number.isFinite(hh) && Number.isFinite(ha) ? [hh, ha] : null;
    return { status: row.status, score: row.score, ht };
  });
}

export async function getLeagues(): Promise<{ id: number; name: string; country: string }[]> {
  const map = await leagues();
  return [...map.entries()]
    .map(([id, l]) => ({ id, name: l.name, country: l.country }))
    .filter((l) => !isWomenMatch({ leagueId: l.id, league: l.name }))
    .sort((a, b) => a.country.localeCompare(b.country) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------- watch list

/**
 * Upcoming matches (next 30 hours) with the provider's pre-match model, plus odds for the
 * best candidates. One request for the predictions list, at most `oddsFor` for odds; cached.
 */
export async function getWatchlistRaw(oddsFor: number[] = []): Promise<WatchItem[]> {
  const list = await cached('watch:predictions', 30 * 60_000, async () => {
    const leagueMap = await leagues();
    const items: WatchItem[] = [];
    let offset = 0;
    for (let page = 0; page < 2; page++) {
      const data = await bsd<Json>(`/predictions/?limit=200&offset=${offset}`);
      const rows: Json[] = data.results ?? [];
      for (const p of rows) {
        const e = p.event;
        const prediction = toPrediction(p);
        if (!e?.id || !prediction || (e.status && e.status !== 'notstarted')) continue;
        if (isWomenMatch({ leagueId: e.league_id, league: e.league_name, home: e.home_team, away: e.away_team })) continue;
        state.predictions.set(e.id, { at: Date.now(), value: prediction });
        items.push({
          id: e.id,
          kickoff: e.event_date,
          home: e.home_team,
          away: e.away_team,
          leagueId: e.league_id,
          league: e.league_name ?? leagueMap.get(e.league_id)?.name ?? `League ${e.league_id}`,
          prediction,
          odds: null,
        });
      }
      if (!data.next || !rows.length) break;
      offset += rows.length;
    }
    return items;
  });
  if (oddsFor.length) await Promise.allSettled(oddsFor.slice(0, 6).map((id) => loadExtras(id, ['odds'])));
  return list.map((w) => ({ ...w, odds: state.odds.get(w.id)?.value ?? null }));
}

// ---------------------------------------------------------------- team form

/** A team's last 10 finished matches (one request, cached 6 hours). */
export async function getTeamForm(teamId: number): Promise<TeamForm | null> {
  return cached(`form:${teamId}`, 6 * 3600_000, async () => {
    try {
      const data = await bsd<Json>(`/events/?team_id=${teamId}&status=finished&limit=12`);
      const list: Json[] = (data.results ?? []).sort((a: Json, b: Json) => String(b.event_date).localeCompare(String(a.event_date)));
      const f = computeForm(teamId, list);
      return f.n ? f : null;
    } catch {
      return null;
    }
  });
}

/** Odds and prediction already loaded for a match (after loadExtras). */
export function extrasFor(id: number) {
  return { odds: state.odds.get(id)?.value ?? null, prediction: state.predictions.get(id)?.value ?? null };
}

/** In-play consensus odds for one match (the provider refreshes them about every minute). */
export async function getLiveOdds(id: number): Promise<{ market: string; outcome: string; line: number | null; odds: number }[]> {
  return cached(`lodds:${id}`, 50_000, async () => {
    const data = await bsd<Json>(`/odds/?event_id=${id}&is_live=true&limit=200`);
    return ((data.results ?? []) as Json[])
      .map((x) => ({ market: String(x.market), outcome: String(x.outcome).toLowerCase(), line: x.line == null ? null : Number(x.line), odds: Number(x.decimal_odds) }))
      .filter((x) => Number.isFinite(x.odds) && x.odds > 1);
  });
}
