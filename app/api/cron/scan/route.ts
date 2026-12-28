import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { extrasFor, getEventResult, getFixtures, getLiveOdds, getLiveSnapshot, getSubstitutions, getTeamForm, loadExtras } from '@/lib/server/bsd';
import { betFor, minOddsFor, priceOf } from '@/lib/value-bet';
import { normalizeJudge } from '@/lib/judge';
import { confidenceEmoji, goalConfidence, judgeRuleOf, likelyScorer, pickOutcome } from '@/lib/confidence';
import { evaluateFilter, isConsensusFilter, isPrematchFilter, onlyNeedsData, type FilterLike, type Need } from '@/lib/filters/engine';
import { formLetters, type TeamForm } from '@/lib/form';
import type { MatchRow } from '@/lib/match-types';

// database reads must never come from Next's fetch cache (it outlives deployments)
export const fetchCache = 'default-no-store';

// Server-side scanner: runs every 1–2 minutes from an external free scheduler
// (cron-job.org), so alerts arrive even when nobody has the app open.
// Vercel Hobby crons run only once a day, which is why it is triggered externally.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_SENDS_PER_RUN = 60;
const MAX_SETTLE_PER_RUN = 8;

type Db = any; // service-role Supabase client

/**
 * Rates the finished match's unrated picks by your rule: a pick before 50' is 👍 with 2+ more goals,
 * from 50' on with 1+. Under-filters are left for you. Automatic ratings have no feedback_at
 * (your own votes always do) and can be changed in the app at any time.
 */
const slimForm = (f: TeamForm | null) => (f ? { n: f.n, w: f.w, d: f.d, l: f.l, btts: f.btts, o15: f.o15, o25: f.o25, o35: f.o35, scored: f.scored, conceded: f.conceded, goal1h: f.goal1h, gf: f.gf, ga: f.ga } : null);

/** What the match looked like when the alert fired: odds and the main live numbers. */
function pickSnapshot(m: MatchRow) {
  const st = m.stats;
  const both = (k: keyof NonNullable<MatchRow['stats']>['home']) =>
    st ? [st.home[k] ?? null, st.away[k] ?? null] : null;
  return {
    league_id: m.leagueId,
    ht: m.ht,
    pressure: m.pressure,
    odds: m.odds,
    pred: m.prediction ? { h: m.prediction.pHome, d: m.prediction.pDraw, a: m.prediction.pAway } : null,
    xg: both('xg'), sot: both('sot'), shots: both('shots'), corners: both('corners'),
    da: both('finalThird'), box: both('shotsInBox'), poss: both('poss'), red: both('rc'),
    mom: m.momentum ? m.momentum.slice(-20).map((v) => Math.round(v)) : null, // last 20 minutes of momentum
    form: m.form ? { home: slimForm(m.form.home), away: slimForm(m.form.away) } : undefined,
  };
}

/** Saves picks; if the database has no "snapshot" column yet, saves them without it. */
async function insertPicks(db: Db, picks: Record<string, unknown>[]) {
  const res = await db.from('triggered_matches').insert(picks);
  if (res.error && /snapshot/i.test(res.error.message)) {
    return db.from('triggered_matches').insert(picks.map(({ snapshot: _s, ...rest }) => rest));
  }
  return res;
}

async function autoRate(db: Db, matchId: string, final: [number, number], ht: [number, number] | null = null) {
  const { data } = await db
    .from('triggered_matches')
    .select('id,user_id,filter_id,filter_name,match_time,score_home,score_away')
    .eq('match_id', matchId)
    .is('user_feedback', null);
  const all = ((data ?? []) as any[]).filter((r) => r.match_time != null);
  if (!all.length) return;
  const { data: fl } = await db.from('filters').select('id,conditions').in('id', [...new Set(all.map((r) => r.filter_id))]);
  const rules = new Map(((fl ?? []) as any[]).map((f) => [f.id, judgeRuleOf(f.conditions)]));
  const result = (r: any) => pickOutcome({ ...r, final_score_home: final[0], final_score_away: final[1], ht_score_home: ht?.[0] ?? null, ht_score_away: ht?.[1] ?? null }, rules.get(r.filter_id));
  const rows = all.filter((r) => result(r) === 'win' || result(r) === 'loss');
  if (!rows.length) return;
  for (const v of [true, false]) {
    const ids = rows.filter((r) => (result(r) === 'win') === v).map((r) => r.id);
    if (ids.length) await db.from('triggered_matches').update({ user_feedback: v, auto_success: v, feedback_at: null }).in('id', ids).is('user_feedback', null);
  }
  // keep each filter's win rate in step (same formula as manual ratings)
  for (const key of new Set(rows.map((r) => `${r.user_id}|${r.filter_id}`))) {
    const [userId, filterId] = key.split('|');
    const count = (positiveOnly: boolean) => {
      let q = db.from('triggered_matches').select('id', { count: 'exact', head: true }).eq('filter_id', filterId).eq('user_id', userId);
      q = positiveOnly ? q.eq('user_feedback', true) : q.not('user_feedback', 'is', null);
      return q.then((r: any) => r.count ?? 0);
    };
    const [pos, tot] = await Promise.all([count(true), count(false)]);
    if (tot) await db.from('filters').update({ success_rate: Math.round((pos / tot) * 10000) / 100 }).eq('id', filterId);
  }
}

// Picks are stored with match_status 'LIVE'. After the match ends, store the
// final score and mark them 'finished' so History and Analytics can show the result.
async function settlePicks(db: Db, liveIds: Set<string>) {
  const before = new Date(Date.now() - 100 * 60 * 1000).toISOString();
  const { data } = await db
    .from('triggered_matches')
    .select('match_id')
    .eq('match_status', 'LIVE')
    .lt('triggered_at', before)
    .limit(500);
  // Bzzoiro event ids are short; older picks used 9-digit ESPN ids and are settled separately.
  const ids = [...new Set<string>((data ?? []).map((r: any) => String(r.match_id)))].filter((id: string) => Number(id) > 0 && Number(id) < 10_000_000 && !liveIds.has(id)).slice(0, MAX_SETTLE_PER_RUN);
  let settled = 0;
  for (const id of ids) {
    try {
      const r = await getEventResult(Number(id));
      if (r.status === 'finished' && r.score) {
        await (db.from('triggered_matches') as any)
          .update({ match_status: 'finished', final_score_home: r.score[0], final_score_away: r.score[1], ...(r.ht ? { ht_score_home: r.ht[0], ht_score_away: r.ht[1] } : {}) })
          .eq('match_id', id)
          .eq('match_status', 'LIVE');
        await autoRate(db, id, r.score, r.ht).catch(() => undefined);
        settled++;
      } else if (r.status === 'postponed' || r.status === 'cancelled') {
        await (db.from('triggered_matches') as any).update({ match_status: 'cancelled' }).eq('match_id', id).eq('match_status', 'LIVE');
      }
    } catch {
      // try again on the next run
    }
  }
  return settled + await settleOldPicks(db);
}

const normTeam = (s: string) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\([^)]*\)/g, ' ').replace(/\b(fc|afc|cf|sc|fk|sk|ac|as|club|de|calcio|sv|rc|cd|ud)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim();
function sameTeam(a: string, b: string) {
  const x = normTeam(a), y = normTeam(b);
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const words = new Set(x.split(' ').filter((w) => w.length > 3));
  return y.split(' ').some((w) => w.length > 3 && words.has(w));
}

/** Result of an ESPN match by its id: the score after 90 minutes (extra time and penalties left out) and HT. */
async function espnResult(id: string): Promise<{ state: 'finished' | 'cancelled' | 'open'; score?: [number, number]; ht?: [number, number] | null }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event=${encodeURIComponent(id)}`, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return { state: 'open' };
    const j: any = await res.json();
    const c = j?.header?.competitions?.[0];
    const st: string = c?.status?.type?.name ?? '';
    if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(st)) return { state: 'cancelled' };
    if (!c?.status?.type?.completed) return { state: 'open' };
    const side = (h: 'home' | 'away') => c.competitors.find((x: any) => x.homeAway === h);
    const H = side('home'), A = side('away');
    const ls = (x: any) => (x?.linescores ?? []).map((l: any) => Number(l.displayValue ?? l.value));
    const lh = ls(H), la = ls(A);
    const regular: [number, number] = lh.length >= 2 && la.length >= 2 && lh.length === la.length
      ? [lh[0] + lh[1], la[0] + la[1]] : [Number(H?.score), Number(A?.score)];
    if (!Number.isFinite(regular[0]) || !Number.isFinite(regular[1])) return { state: 'open' };
    const ht: [number, number] | null = lh.length && la.length && Number.isFinite(lh[0]) && Number.isFinite(la[0]) ? [lh[0], la[0]] : null;
    return { state: 'finished', score: regular, ht };
  } catch {
    return { state: 'open' };
  } finally {
    clearTimeout(t);
  }
}

// Picks made by the old in-browser scanner carry ESPN ids. Ask ESPN for that exact match first;
// otherwise find the same match in Bzzoiro's fixtures (by day and team names).
// After 10 days without a result a pick is closed as "cancelled" so it stops counting as open.
async function settleOldPicks(db: Db) {
  const before = new Date(Date.now() - 120 * 60 * 1000).toISOString();
  const recent = new Date(Date.now() - 3 * 86400_000).toISOString();
  const giveUp = new Date(Date.now() - 10 * 86400_000).toISOString();
  const { data } = await db
    .from('triggered_matches')
    .select('match_id,home_team,away_team,score_home,score_away,triggered_at')
    .eq('match_status', 'LIVE')
    .lt('triggered_at', before)
    .order('triggered_at', { ascending: false })
    .limit(500);
  const byMatch = new Map<string, any>();
  for (const r of data ?? []) if (Number(r.match_id) >= 10_000_000 && !byMatch.has(r.match_id)) byMatch.set(r.match_id, r);
  let settled = 0;
  for (const r of [...byMatch.values()].slice(0, 8)) {
    try {
      const e = await espnResult(String(r.match_id));
      if (e.state === 'cancelled' || (e.state === 'open' && r.triggered_at < giveUp)) {
        await db.from('triggered_matches').update({ match_status: 'cancelled' }).eq('match_id', r.match_id).eq('match_status', 'LIVE');
        continue;
      }
      if (e.state === 'finished' && e.score && e.score[0] >= r.score_home && e.score[1] >= r.score_away) {
        await db.from('triggered_matches')
          .update({ match_status: 'finished', final_score_home: e.score[0], final_score_away: e.score[1], ...(e.ht ? { ht_score_home: e.ht[0], ht_score_away: e.ht[1] } : {}) })
          .eq('match_id', r.match_id)
          .eq('match_status', 'LIVE');
        await autoRate(db, String(r.match_id), e.score, e.ht ?? null).catch(() => undefined);
        settled++;
        continue;
      }
      if (r.triggered_at < recent) continue; // the Bzzoiro fixture lookup costs quota: only for recent picks
      const day = r.triggered_at.slice(0, 10);
      const prev = new Date(new Date(day).getTime() - 86400_000).toISOString().slice(0, 10);
      const fixtures = [...await getFixtures(day, day), ...await getFixtures(prev, prev)];
      const m = fixtures.find((x) => sameTeam(x.home, r.home_team) && sameTeam(x.away, r.away_team));
      if (!m || m.status !== 'finished' || !m.score) continue;
      if (m.score[0] < r.score_home || m.score[1] < r.score_away) continue; // not the same match
      await db.from('triggered_matches')
        .update({ match_status: 'finished', final_score_home: m.score[0], final_score_away: m.score[1], ...(m.ht ? { ht_score_home: m.ht[0], ht_score_away: m.ht[1] } : {}) })
        .eq('match_id', r.match_id)
        .eq('match_status', 'LIVE');
      await autoRate(db, String(r.match_id), m.score, m.ht).catch(() => undefined);
      settled++;
    } catch {
      // try again next run
    }
  }
  return settled;
}

function authorized(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = request.headers.get('authorization');
  const key = request.nextUrl.searchParams.get('key');
  return header === `Bearer ${secret}` || key === secret;
}

function escapeHtml(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------------------------------------------------------------- pre-match

/**
 * Upcoming matches whose alert time (kick-off minus the filter's "minutes before") fell in the last
 * 10 minutes. The scanner runs this pass once every 10 minutes, so each match is checked about once.
 * Cheap conditions (leagues, odds, model) are checked first; team form costs 2 requests and is
 * loaded only for matches that pass everything else. `wide` (dry runs) checks the whole window.
 */
async function prematchScan<F extends FilterLike>(filters: F[], wide: boolean) {
  const now = Date.now();
  const day = (o: number) => new Date(now + o * 86_400_000).toISOString().slice(0, 10);
  const rows = await getFixtures(day(0), day(1)).catch(() => [] as MatchRow[]);
  const forms = new Map<number, MatchRow['form']>();
  const hits: { m: MatchRow; f: F; reasons: string[]; pre: true }[] = [];
  let loads = 0;
  for (const f of filters) {
    const before = Number(f.conditions?.prematch?.minutes_before ?? 120) * 60_000;
    const span = wide ? before : 10 * 60_000;
    for (const row of rows) {
      if (row.status !== 'upcoming' || !row.homeId || !row.awayId) continue;
      const kickoff = Date.parse(row.kickoff);
      const alertAt = kickoff - before;
      if (!(alertAt <= now && alertAt > now - span && kickoff > now)) continue;
      let m: MatchRow = { ...row, ...extrasFor(row.id), form: forms.get(row.id) };
      let r = evaluateFilter(m, f);
      if (!r.ok && onlyNeedsData(r) && loads < 40) {
        loads++;
        const kinds = (['odds', 'prediction'] as const).filter((k) => r.needs.includes(k));
        if (kinds.length) await loadExtras(row.id, [...kinds]);
        if (r.needs.includes('form') && !m.form) {
          const [home, away] = await Promise.all([getTeamForm(row.homeId), getTeamForm(row.awayId)]);
          forms.set(row.id, { home, away });
        }
        m = { ...m, ...extrasFor(row.id), form: forms.get(row.id) };
        r = evaluateFilter(m, f);
      }
      if (r.ok) {
        // odds and model for the alert message (1 request, cached)
        if (!m.odds || !m.prediction) { await loadExtras(row.id, ['odds', 'prediction']); m = { ...m, ...extrasFor(row.id) }; }
        hits.push({ m, f, reasons: r.matched, pre: true });
      }
    }
  }
  return hits;
}

/** Links in alerts always open the main app, whichever domain the cron job calls. */
const APP_ORIGIN = (process.env.APP_PUBLIC_URL || 'https://rs-qlivepick-pwa.vercel.app').replace(/\/$/, '');

const KICKOFF_TZ = 'Europe/Bucharest';

function formLine(name: string, f: TeamForm | null | undefined) {
  if (!f) return `${escapeHtml(name)}: no recent matches`;
  const pct = (x: number) => `${x}/${f.n}`;
  return `<b>${escapeHtml(name)}</b>  ${formLetters(f).join('')}\n   BTTS ${pct(f.btts)} · O2.5 ${pct(f.o25)} · O1.5 ${pct(f.o15)} · scored ${pct(f.scored)} · goals ${f.gf}-${f.ga}`;
}

/** Lowest odds worth taking: break-even (1 / win rate) plus a 7% margin (67% → 1.60).
 *  Uses the filter's own judged win rate once it has 20+ picks. */
type FilterRecord = { success_rate?: number | null; trigger_count?: number | null };
function minOddsLine(f: FilterRecord) {
  const min = minOddsFor(f.success_rate, f.trigger_count);
  if (min === null) return null;
  return `💰 Bet only at <b>${min.toFixed(2)}+</b> odds · this filter wins ${Math.round(Number(f.success_rate))}% (break-even ${(100 / Number(f.success_rate)).toFixed(2)})`;
}

/** The bet an alert stands for, its live price and the filter's minimum. */
interface ValueInfo { bet: string | null; price: number | null; min: number | null; rate: number | null }
function valueLine(v: ValueInfo | undefined, rec: FilterRecord) {
  if (!v || (v.price === null && v.min === null)) return minOddsLine(rec);
  const wins = v.rate !== null && v.min !== null ? ` · filter wins ${Math.round(v.rate)}%` : '';
  if (v.price !== null && v.bet) {
    if (v.min === null) return `💰 ${v.bet} now <b>${v.price.toFixed(2)}</b>`;
    return v.price >= v.min
      ? `💰 ${v.bet} now <b>${v.price.toFixed(2)}</b> ✅ worth it at ${v.min.toFixed(2)}+${wins}`
      : `⚠️ ${v.bet} now <b>${v.price.toFixed(2)}</b> · below ${v.min.toFixed(2)}, skip${wins}`;
  }
  return `💰 Bet${v.bet ? ` ${v.bet}` : ''} only at <b>${v.min!.toFixed(2)}+</b>${wins}`;
}

/** Live odds loaded in this run, per match (research picks store a compact copy). */
let liveOddsSeen = new Map<number, { market: string; outcome: string; line: number | null; odds: number }[]>();
function compactOdds(lines: { market: string; outcome: string; odds: number }[] | undefined) {
  if (!lines?.length) return null;
  const out: Record<string, number> = {};
  for (const l of lines) if (/^(1x2|over_under_\d+|btts)$/.test(l.market)) out[`${l.market}:${l.outcome}`] = Math.round(l.odds * 1000) / 1000;
  return Object.keys(out).length ? out : null;
}

/** Live prices for the alerts of this run: one odds request per match that fired (at most 15). */
async function valuesFor(hits: { m: MatchRow; f: { name: string; conditions: any; success_rate?: number | null; trigger_count?: number | null }; pre?: boolean }[]) {
  const ids = [...new Set(hits.filter((h) => !h.pre).map((h) => h.m.id))].slice(0, 15);
  const odds = new Map<number, Awaited<ReturnType<typeof getLiveOdds>>>();
  await Promise.allSettled(ids.map(async (id) => { odds.set(id, await getLiveOdds(id)); }));
  liveOddsSeen = odds;
  return hits.map((h): ValueInfo => {
    const min = minOddsFor(h.f.success_rate, h.f.trigger_count);
    const rate = h.f.success_rate == null ? null : Number(h.f.success_rate);
    if (h.pre) return { bet: null, price: null, min, rate };
    const bet = betFor(normalizeJudge(h.f.conditions?.outcome), h.f.name, h.m.minute, h.m.score ?? [0, 0]);
    const lines = odds.get(h.m.id);
    return { bet: bet?.label ?? null, price: bet && lines ? priceOf(bet, lines) : null, min, rate };
  });
}

function prematchText(m: MatchRow, filterName: string, origin: string, rec: FilterRecord = {}) {
  const ko = new Date(m.kickoff);
  const mins = Math.max(0, Math.round((ko.getTime() - Date.now()) / 60_000));
  const inTxt = mins >= 60 ? `${Math.floor(mins / 60)} h${mins % 60 ? ` ${mins % 60} min` : ''}` : `${mins} min`;
  const time = ko.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: KICKOFF_TZ });
  const o = m.odds;
  const odd = (label: string, v: number | null | undefined) => (v ? `${label} <b>${v.toFixed(2)}</b>` : null);
  const odds = o ? [odd('1', o.home), odd('X', o.draw), odd('2', o.away), odd('O2.5', o.o25), odd('BTTS', o.bttsYes)].filter(Boolean).join(' · ') : '';
  const p = m.prediction;
  const model = p ? [p.pO25 != null ? `O2.5 ${Math.round(p.pO25)}%` : null, p.pBtts != null ? `BTTS ${Math.round(p.pBtts)}%` : null, p.pHome != null ? `1X2 ${Math.round(p.pHome)}/${Math.round(p.pDraw ?? 0)}/${Math.round(p.pAway ?? 0)}%` : null].filter(Boolean).join(' · ') : '';
  return [
    `${/^\p{Extended_Pictographic}/u.test(filterName.trim()) ? '' : '📅 '}<b>${escapeHtml(filterName.trim())}</b>`,
    '',
    `⚽ <b>${escapeHtml(m.home)}</b> vs <b>${escapeHtml(m.away)}</b>`,
    `🏆 ${escapeHtml(m.league)}${m.country ? ` (${escapeHtml(m.country)})` : ''}`,
    `🕒 Kick-off ${time} (in ${inTxt})`,
    '',
    '📋 Last 10 matches',
    formLine(m.home, m.form?.home),
    formLine(m.away, m.form?.away),
    odds ? `\n💰 ${odds}` : null,
    model ? `🤖 Model: ${model}` : null,
    minOddsLine(rec),
    '',
    `<a href="${origin}/dashboard/live?view=upcoming&match=${m.id}">Open in the app →</a>`,
  ].filter((l) => l !== null).join('\n').replace(/\n{3,}/g, '\n\n');
}

function alertText(m: MatchRow, filterName: string, origin: string, agreement?: string, rec: FilterRecord = {}, value?: ValueInfo) {
  const score = m.score ? `${m.score[0]}-${m.score[1]}` : '-';
  const s = m.stats;
  const side = likelyScorer(m);
  const team = (name: string, me: 'home' | 'away') => (side === me ? `<b>${escapeHtml(name)}</b> 🔥` : escapeHtml(name));
  const stats = s
    ? `📊 Corners ${s.home.corners ?? 0}-${s.away.corners ?? 0} · On target ${s.home.sot ?? 0}-${s.away.sot ?? 0} · xG ${(s.home.xg ?? 0).toFixed(2)}-${(s.away.xg ?? 0).toFixed(2)}`
    : '';
  const share = m.pressure === null ? null : Math.round(Math.min(100, Math.max(0, 50 + m.pressure / 2)));
  const pressure = share === null ? '' : `📈 Pressure last 10': ${share}% – ${100 - share}%${side ? ` (${side === 'home' ? escapeHtml(m.home) : escapeHtml(m.away)} pushing)` : ' (balanced)'}`;
  const goals = m.score ? m.score[0] + m.score[1] : 0;
  const conf = m.status === 'ht' ? goalConfidence(46, goals, m.leagueId) : goalConfidence(m.minute, goals, m.leagueId);
  const confidence = conf
    ? `${confidenceEmoji(conf.percent)} <b>${conf.percent}%</b> chance of ${conf.goalsNeeded}+ more goal${conf.goalsNeeded > 1 ? 's' : ''} (your history${conf.leagueAdj ? `, league ${conf.leagueAdj > 0 ? '+' : ''}${conf.leagueAdj}` : ''})`
    : '';
  return [
    `${/^\p{Extended_Pictographic}/u.test(filterName.trim()) ? '' : '🎯 '}<b>${escapeHtml(filterName.trim())}</b>`,
    '',
    `⚽ ${team(m.home, 'home')}  <b>${score}</b>  ${team(m.away, 'away')}`,
    `🏆 ${escapeHtml(m.league)}${m.country ? ` (${escapeHtml(m.country)})` : ''} · ⏱️ ${m.status === 'ht' ? 'Half-time' : `${m.minute ?? '?'}'`}`,
    agreement ? `🤝 ${escapeHtml(agreement.replace(/ \(needs.*\)$/, ''))}` : null,
    pressure,
    stats,
    '',
    confidence,
    valueLine(value, rec),
    `<a href="${origin}/dashboard/live?match=${m.id}">Open match in the app →</a>`,
  ]
    .filter((l) => l !== null && l !== undefined)
    .filter((l, i, arr) => !(l === '' && (i === 0 || arr[i - 1] === '')))
    .filter((l, i, arr) => l !== '' || i < arr.length - 1)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');
}

async function sendTelegram(chatId: string, text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(6000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const prematchState = ((globalThis as any).__rsqPrematch ??= { block: -1 }) as { block: number };

export async function GET(request: NextRequest) {
  const cpuStart = process.cpuUsage();
  const cpuMs = () => { const u = process.cpuUsage(cpuStart); return Math.round((u.user + u.system) / 1000); };
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: 'Database configuration missing' }, { status: 500 });
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  // Querying filters on every run also keeps the free Supabase project from pausing.
  const { data: filters, error: filterError } = await db
    .from('filters')
    .select('id,user_id,name,conditions,is_active,notification_enabled,telegram_enabled,trigger_count,success_rate')
    .eq('is_active', true);
  if (filterError) return NextResponse.json({ error: filterError.message }, { status: 500 });

  const snapshot = await getLiveSnapshot();
  const live = snapshot.matches.filter((m) => (m.status === 'live' || m.status === 'ht') && m.stats);
  // ?dry=1 shows what would fire without sending or saving anything.
  const dry = request.nextUrl.searchParams.get('dry') === '1';
  const settled = dry ? 0 : await settlePicks(db, new Set(snapshot.matches.map((m) => String(m.id))));
  // Pre-match filters: once every 10 minutes (the cron runs every 2), or on demand with ?prematch=1.
  const prematchFilters = (filters ?? []).filter(isPrematchFilter);
  const forcePre = request.nextUrl.searchParams.get('prematch') === '1';
  // Works with a 1- or 2-minute cron: the first run in each 10-minute block does it (a warm instance remembers).
  const block = Math.floor(Date.now() / 600_000);
  const preDue = new Date().getUTCMinutes() % 10 < 2 && prematchState.block !== block;
  if (preDue && !dry) prematchState.block = block;
  const preHits = prematchFilters.length && (forcePre || preDue)
    ? await prematchScan(prematchFilters, forcePre && dry)
    : [];
  if (!filters?.length || (!live.length && !preHits.length)) {
    return NextResponse.json({ ok: true, live: snapshot.matches.length, filters: filters?.length ?? 0, picks: 0, settled, cpuMs: cpuMs() });
  }

  const hits: { m: MatchRow; f: (typeof filters)[number]; reasons: string[]; pre?: boolean }[] = [...preHits];
  const liveFilters = filters.filter((f) => !isPrematchFilter(f));
  const baseFilters = liveFilters.filter((f) => !isConsensusFilter(f));
  const consensusFilters = liveFilters.filter(isConsensusFilter);
  let extraLoads = 0;
  for (const original of live) {
    let m: MatchRow = original;
    for (const f of baseFilters) {
      let r = evaluateFilter(m, f);
      // Everything else passes but odds / prediction / substitutions are missing:
      // load them for this match only (keeps the daily quota small) and check again.
      if (!r.ok && onlyNeedsData(r) && extraLoads < 20) {
        extraLoads++;
        const needs = new Set<Need>(r.needs);
        const kinds = (['odds', 'prediction'] as const).filter((k) => needs.has(k));
        if (kinds.length) {
          await loadExtras(m.id, [...kinds]);
          const fresh = (await getLiveSnapshot()).matches.find((x) => x.id === m.id);
          if (fresh) m = { ...fresh, subs: m.subs };
        }
        if (needs.has('subs') && m.subs === undefined) m = { ...m, subs: await getSubstitutions(m.id) };
        // team form (last 10 matches) for live filters: cached 6 h per team, so a team costs ~4 requests a day
        if (needs.has('form') && !m.form && m.homeId && m.awayId) {
          const [home, away] = await Promise.all([getTeamForm(m.homeId), getTeamForm(m.awayId)]);
          m = { ...m, form: { home, away } };
        }
        r = evaluateFilter(m, f);
      }
      if (r.ok) hits.push({ m, f, reasons: r.matched });
    }
  }

  // Picks already recorded for these matches: used to skip repeats, and to count agreement.
  const matchIds = [...new Set([...(consensusFilters.length ? live.map((m) => String(m.id)) : []), ...hits.map((h) => String(h.m.id))])];
  const { data: existing } = matchIds.length
    ? await db.from('triggered_matches').select('user_id,filter_id,match_id,triggered_at').in('match_id', matchIds)
    : { data: [] as any[] };

  // "Filter agreement" filters: how many of the same user's filters hit this match now or in the last 10 minutes.
  if (consensusFilters.length) {
    const since = Date.now() - 10 * 60_000;
    const agreeing = new Map<string, Set<string>>();
    const add = (user: string, match: string, filter: string) => {
      const k = `${user}|${match}`;
      (agreeing.get(k) ?? agreeing.set(k, new Set()).get(k)!).add(filter);
    };
    const consensusIds = new Set(consensusFilters.map((f) => f.id));
    const researchIds = new Set((filters ?? []).filter((f) => f.conditions?.research === true).map((f) => f.id));
    for (const h of hits) if (h.f.conditions?.research !== true) add(h.f.user_id, String(h.m.id), h.f.id);
    for (const e of (existing ?? []) as any[]) {
      if (!consensusIds.has(e.filter_id) && !researchIds.has(e.filter_id) && Date.parse(e.triggered_at) >= since) add(e.user_id, String(e.match_id), e.filter_id);
    }
    for (const m of live) {
      for (const f of consensusFilters) {
        const agreeIds = agreeing.get(`${f.user_id}|${m.id}`) ?? new Set<string>();
        const r = evaluateFilter(m, f, { agree: agreeIds.size, agreeIds });
        if (r.ok) hits.push({ m, f, reasons: r.matched });
      }
    }
  }
  if (!hits.length) return NextResponse.json({ ok: true, live: live.length, filters: filters.length, picks: 0, settled, cpuMs: cpuMs() });

  // Skip picks already recorded (one alert per user + filter + match).
  const seen = new Set((existing ?? []).map((e: any) => `${e.user_id}|${e.filter_id}|${e.match_id}`));
  // Research (data-collection) picks go last, so they never push a real alert past the per-run cap.
  const isResearch = (h: { f: { conditions: any } }) => h.f.conditions?.research === true;
  const fresh = hits.filter((h) => !seen.has(`${h.f.user_id}|${h.f.id}|${h.m.id}`))
    .sort((a, b) => Number(isResearch(a)) - Number(isResearch(b)))
    .slice(0, MAX_SENDS_PER_RUN);
  if (!fresh.length) return NextResponse.json({ ok: true, live: live.length, filters: filters.length, picks: 0, settled, cpuMs: cpuMs() });
  if (dry) {
    return NextResponse.json({
      ok: true, dry: true, live: live.length, filters: filters.length, picks: fresh.length,
      wouldSend: fresh.map((h) => ({ filter: h.f.name, match: `${h.m.home} - ${h.m.away}`, minute: h.pre ? `kick-off ${h.m.kickoff}` : h.m.minute, reasons: h.reasons })),
      ...(request.nextUrl.searchParams.get('text') === '1' ? { text: fresh.map((h) => (h.pre ? prematchText(h.m, h.f.name, APP_ORIGIN, h.f) : alertText(h.m, h.f.name, APP_ORIGIN, undefined, h.f))) } : {}),
    });
  }

  const userIds = [...new Set(fresh.map((h) => h.f.user_id))];
  const { data: profiles } = await db
    .from('profiles')
    .select('id,telegram_chat_id,telegram_enabled')
    .in('id', userIds);
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

  // Send Telegram messages a few at a time, then save everything in a handful of bulk writes,
  // so a run with many picks still finishes in a few seconds.
  const now = new Date().toISOString();
  const delivered: boolean[] = new Array(fresh.length).fill(false);
  // Live price of each alert's bet. Filters with "value check" on stay quiet on Telegram when the
  // price is below their minimum; the pick is still saved so the statistics stay complete.
  const values = await valuesFor(fresh);
  const tooLow = (k: number) => {
    const v = values[k];
    return !!fresh[k].f.conditions?.value_check && v.price !== null && v.min !== null && v.price < v.min;
  };
  const wants = fresh.map((h, k) => {
    const profile = profileById.get(h.f.user_id);
    return h.f.telegram_enabled && profile?.telegram_chat_id && profile.telegram_enabled !== false && !tooLow(k) ? String(profile.telegram_chat_id) : null;
  });
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < fresh.length) {
      const k = next++;
      const chat = wants[k];
      if (chat) delivered[k] = await sendTelegram(chat, fresh[k].pre
        ? prematchText(fresh[k].m, fresh[k].f.name, APP_ORIGIN, fresh[k].f)
        : alertText(fresh[k].m, fresh[k].f.name, APP_ORIGIN, fresh[k].reasons.find((r) => r.includes('filters agree')), fresh[k].f, values[k]));
    }
  }));
  const sent = delivered.filter(Boolean).length;

  // Odds at the moment of the alert, for later "value" analysis: load them for new picks (at most 12 matches a run).
  const oddsFor = [...new Set(fresh.filter((h) => !h.m.odds).map((h) => h.m.id))].slice(0, 12);
  if (oddsFor.length) {
    await Promise.all(oddsFor.map((id) => loadExtras(id, ['odds'])));
    const snap = await getLiveSnapshot();
    for (const h of fresh) if (!h.m.odds) h.m = { ...h.m, odds: snap.matches.find((x) => x.id === h.m.id)?.odds ?? extrasFor(h.m.id).odds };
  }

  const picks = fresh.map((h, k) => ({
    user_id: h.f.user_id,
    match_id: String(h.m.id),
    filter_id: h.f.id,
    filter_name: h.f.name,
    home_team: h.m.home,
    away_team: h.m.away,
    league_name: h.m.league,
    triggered_at: now,
    match_time: h.pre ? 0 : h.m.minute ?? 0,
    score_home: h.m.score?.[0] ?? 0,
    score_away: h.m.score?.[1] ?? 0,
    match_status: 'LIVE',
    // the bet, its live price and the minimum at alert time: lets Analytics show real profit later
    snapshot: {
      ...pickSnapshot(h.m),
      bet: values[k].bet ? { label: values[k].bet, price: values[k].price, min: values[k].min } : null,
      ...(isResearch(h) ? { live_odds: compactOdds(liveOddsSeen.get(h.m.id)) } : {}),
    },
  }));
  const counts = new Map<string, { f: (typeof filters)[number]; n: number }>();
  fresh.forEach((h) => {
    const c = counts.get(h.f.id) ?? { f: h.f, n: 0 };
    c.n++;
    counts.set(h.f.id, c);
  });

  const results = await Promise.allSettled([
    insertPicks(db, picks),
    db.from('notifications_log').insert(fresh.map((h, k) => ({
      user_id: h.f.user_id,
      match_id: String(h.m.id),
      filter_id: h.f.id,
      notification_type: wants[k] ? 'telegram' : 'pick',
      title: h.f.name,
      message: `${h.m.home} ${h.m.score ? h.m.score.join('-') : '-'} ${h.m.away} · ${h.m.league} · ${h.m.minute ?? '?'}'`,
      delivered: delivered[k],
      read: false,
      sent_at: now,
    }))),
    db.from('matches_history').insert(fresh.map((h) => ({
      filter_id: h.f.id,
      user_id: h.f.user_id,
      match_id: String(h.m.id),
      league_name: h.m.league,
      home_team: h.m.home,
      away_team: h.m.away,
      match_time: String(h.m.minute ?? ''),
      score_home: h.m.score?.[0] ?? null,
      score_away: h.m.score?.[1] ?? null,
      statistics: h.m.stats,
      picked_at: now,
      match_date: h.m.kickoff,
    }))),
    ...[...counts.values()].map(({ f, n }) =>
      db.from('filters').update({ last_triggered: now, trigger_count: (f.trigger_count ?? 0) + n }).eq('id', f.id)),
  ]);
  const pickSave: any = results[0];
  const pickError = pickSave.status === 'rejected' ? String(pickSave.reason) : pickSave.value?.error?.message;
  if (pickError) console.error('[scan] picks not saved:', pickError);

  return NextResponse.json({ ok: !pickError, live: live.length, filters: filters.length, picks: fresh.length, telegram: sent, belowMinOdds: fresh.filter((_, k) => tooLow(k)).length, settled, cpuMs: cpuMs(), ...(pickError ? { error: pickError } : {}) });
}

export const POST = GET;
