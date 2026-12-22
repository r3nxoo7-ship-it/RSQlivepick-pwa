import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { judgeRuleOf, pickOutcome } from '@/lib/confidence';

// database reads must never come from Next's fetch cache (it outlives deployments)
export const fetchCache = 'default-no-store';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// GET /api/analytics/filter-report?user_id=..&range=30d|90d|all
// Every filter of the user (also ones without picks yet) with results judged by each filter's own
// rule, when the goals came (1st / 2nd half, from the half-time and final scores) and recent picks.

const BANDS: [number, string][] = [[15, "0–15'"], [30, "15–30'"], [45, "30–45'"], [60, "45–60'"], [75, "60–75'"], [200, "75'+"]];

export async function GET(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ error: 'Database configuration missing' }, { status: 500 });
  const userId = request.nextUrl.searchParams.get('user_id');
  if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return NextResponse.json({ error: 'user_id is required' }, { status: 400 });
  const range = request.nextUrl.searchParams.get('range') ?? '30d';
  const days = range === '7d' ? 7 : range === '90d' ? 90 : range === 'all' ? 0 : 30;
  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data: filters, error } = await db.from('filters').select('id,name,is_active,telegram_enabled,conditions,created_at,success_rate').eq('user_id', userId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const since = days ? new Date(Date.now() - days * 86_400_000).toISOString() : null;
  const page = (from: number, count = false) => {
    let q = db.from('triggered_matches')
      .select('filter_id,match_id,home_team,away_team,league_name,triggered_at,match_time,score_home,score_away,ht_score_home,ht_score_away,final_score_home,final_score_away,match_status,user_feedback,feedback_at', count ? { count: 'exact' } : undefined)
      .eq('user_id', userId).order('triggered_at', { ascending: false }).range(from, from + 999);
    if (since) q = q.gte('triggered_at', since);
    return q;
  };
  // first page tells how many rows there are; the rest load 8 pages at a time
  const first = await page(0, true);
  if (first.error) return NextResponse.json({ error: first.error.message }, { status: 500 });
  const rows: any[] = [...(first.data ?? [])];
  const total = Math.min(first.count ?? rows.length, 60_000);
  const offsets: number[] = [];
  for (let o = 1000; o < total; o += 1000) offsets.push(o);
  for (let i = 0; i < offsets.length; i += 8) {
    const res = await Promise.all(offsets.slice(i, i + 8).map((o) => page(o)));
    for (const r of res) {
      if (r.error) return NextResponse.json({ error: r.error.message }, { status: 500 });
      rows.push(...(r.data ?? []));
    }
  }

  const byFilter = new Map<string, any[]>();
  for (const r of rows) (byFilter.get(r.filter_id) ?? byFilter.set(r.filter_id, []).get(r.filter_id)!).push(r);

  // across all filters: results per day and per league (each pick judged by its own filter's rule)
  const ruleOf = new Map((filters ?? []).map((f: any) => [f.id, judgeRuleOf(f.conditions)]));
  const perDay = new Map<string, { n: number; w: number; l: number }>();
  const leagues = new Map<string, { n: number; w: number; l: number }>();
  for (const p of rows) {
    if (!ruleOf.has(p.filter_id)) continue;
    const day = String(p.triggered_at).slice(0, 10);
    const d = perDay.get(day) ?? { n: 0, w: 0, l: 0 };
    const lg = leagues.get(p.league_name) ?? { n: 0, w: 0, l: 0 };
    d.n++; lg.n++;
    if (p.match_status === 'finished' && p.final_score_home !== null) {
      const o = pickOutcome(p, ruleOf.get(p.filter_id));
      if (o === 'win') { d.w++; lg.w++; } else if (o === 'loss') { d.l++; lg.l++; }
    }
    perDay.set(day, d); leagues.set(p.league_name, lg);
  }
  const daily = [...perDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-60).map(([day, v]) => ({ day, ...v }));
  const leagueList = [...leagues.entries()].filter(([, v]) => v.w + v.l >= 15).map(([name, v]) => ({ name, ...v }));

  const report = (filters ?? []).map((f: any) => {
    const rule = judgeRuleOf(f.conditions);
    const picks = byFilter.get(f.id) ?? [];
    const done = picks.filter((p) => p.match_status === 'finished' && p.final_score_home !== null);
    let wins = 0, losses = 0, rated = 0, ratedPos = 0;
    const band = BANDS.map(([, label]) => ({ label, n: 0, w: 0 }));
    // goal timing after the alert
    const t = { early: 0, earlyGoalBeforeHt: 0, earlyGoal2h: 0, late: 0, lateGoal: 0, noMore: 0, withHt: 0, goalsAfter: 0 };
    for (const p of done) {
      const o = pickOutcome(p, rule);
      if (o === 'win') wins++; else if (o === 'loss') losses++;
      if (p.user_feedback !== null) { rated++; if (p.user_feedback) ratedPos++; }
      if (o === 'win' || o === 'loss') {
        const b = BANDS.findIndex(([max]) => (p.match_time ?? 0) < max);
        band[b].n++; if (o === 'win') band[b].w++;
      }
      const atAlert = (p.score_home ?? 0) + (p.score_away ?? 0);
      const ft = p.final_score_home + p.final_score_away;
      t.goalsAfter += Math.max(0, ft - atAlert);
      if (ft === atAlert) t.noMore++;
      if (p.ht_score_home === null || p.ht_score_away === null) continue;
      t.withHt++;
      const ht = p.ht_score_home + p.ht_score_away;
      if ((p.match_time ?? 0) < 45) {
        t.early++;
        if (ht > atAlert) t.earlyGoalBeforeHt++;
        if (ft > ht) t.earlyGoal2h++;
      } else {
        t.late++;
        if (ft > Math.max(atAlert, ht)) t.lateGoal++;
      }
    }
    const recent = picks.slice(0, 15).map((p) => ({
      at: p.triggered_at, matchId: p.match_id, home: p.home_team, away: p.away_team, league: p.league_name, minute: p.match_time,
      score: [p.score_home, p.score_away], ht: p.ht_score_home === null ? null : [p.ht_score_home, p.ht_score_away],
      ft: p.final_score_home === null ? null : [p.final_score_home, p.final_score_away],
      outcome: p.match_status === 'finished' ? pickOutcome(p, rule) : p.match_status === 'cancelled' ? 'skip' : 'pending',
      vote: p.user_feedback, manual: !!p.feedback_at,
    }));
    return {
      id: f.id, name: f.name, active: f.is_active, telegram: f.telegram_enabled, created: f.created_at,
      prematch: !!f.conditions?.prematch, rule, savedRate: f.success_rate,
      picks: picks.length, finished: done.length, pending: picks.filter((p) => p.match_status === 'LIVE').length,
      wins, losses, rated, ratedPos,
      avgGoalsAfter: done.length ? t.goalsAfter / done.length : null,
      noMore: t.noMore,
      timing: t, bands: band, recent,
    };
  });

  return NextResponse.json({ range, picks: rows.length, filters: report, daily, leagues: leagueList }, { headers: { 'Cache-Control': 'private, max-age=60' } });
}
