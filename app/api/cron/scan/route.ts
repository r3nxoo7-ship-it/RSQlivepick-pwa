import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getEventResult, getLiveSnapshot, getSubstitutions, loadExtras } from '@/lib/server/bsd';
import { evaluateFilter, onlyNeedsData, type Need } from '@/lib/filters/engine';
import type { MatchRow } from '@/lib/match-types';

// Server-side scanner: runs every 1–2 minutes from an external free scheduler
// (cron-job.org), so alerts arrive even when nobody has the app open.
// Vercel Hobby crons run only once a day, which is why it is triggered externally.
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const MAX_SENDS_PER_RUN = 60;
const MAX_SETTLE_PER_RUN = 15;

type Db = any; // service-role Supabase client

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
        settled++;
      } else if (r.status === 'postponed' || r.status === 'cancelled') {
        await (db.from('triggered_matches') as any).update({ match_status: 'cancelled' }).eq('match_id', id).eq('match_status', 'LIVE');
      }
    } catch {
      // try again on the next run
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

function alertText(m: MatchRow, filterName: string, reasons: string[]) {
  const score = m.score ? `${m.score[0]}-${m.score[1]}` : '-';
  const s = m.stats;
  const line = s
    ? `📊 Corners ${s.home.corners ?? 0}-${s.away.corners ?? 0} · On target ${s.home.sot ?? 0}-${s.away.sot ?? 0} · xG ${(s.home.xg ?? 0).toFixed(2)}-${(s.away.xg ?? 0).toFixed(2)}`
    : '';
  return [
    `🎯 <b>${escapeHtml(filterName)}</b>`,
    '',
    `⚽ <b>${escapeHtml(m.home)} ${score} ${escapeHtml(m.away)}</b>`,
    `🏆 ${escapeHtml(m.league)}${m.country ? ` (${escapeHtml(m.country)})` : ''}`,
    `⏱️ ${m.status === 'ht' ? 'Half-time' : `${m.minute ?? '?'}'`}`,
    line,
    '',
    ...reasons.slice(0, 6).map((r) => `✅ ${escapeHtml(r)}`),
  ]
    .filter((l, i, arr) => !(l === '' && arr[i - 1] === ''))
    .join('\n');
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

export async function GET(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: 'Database configuration missing' }, { status: 500 });
  const db = createClient(url, serviceKey, { auth: { persistSession: false } });

  // Querying filters on every run also keeps the free Supabase project from pausing.
  const { data: filters, error: filterError } = await db
    .from('filters')
    .select('id,user_id,name,conditions,is_active,notification_enabled,telegram_enabled,trigger_count')
    .eq('is_active', true);
  if (filterError) return NextResponse.json({ error: filterError.message }, { status: 500 });

  const snapshot = await getLiveSnapshot();
  const live = snapshot.matches.filter((m) => (m.status === 'live' || m.status === 'ht') && m.stats);
  // ?dry=1 shows what would fire without sending or saving anything.
  const dry = request.nextUrl.searchParams.get('dry') === '1';
  const settled = dry ? 0 : await settlePicks(db, new Set(snapshot.matches.map((m) => String(m.id))));
  if (!filters?.length || !live.length) {
    return NextResponse.json({ ok: true, live: snapshot.matches.length, filters: filters?.length ?? 0, picks: 0, settled });
  }

  const hits: { m: MatchRow; f: (typeof filters)[number]; reasons: string[] }[] = [];
  let extraLoads = 0;
  for (const original of live) {
    let m: MatchRow = original;
    for (const f of filters) {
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
        r = evaluateFilter(m, f);
      }
      if (r.ok) hits.push({ m, f, reasons: r.matched });
    }
  }
  if (!hits.length) return NextResponse.json({ ok: true, live: live.length, filters: filters.length, picks: 0, settled });

  // Skip picks already recorded (one alert per user + filter + match).
  const matchIds = [...new Set(hits.map((h) => String(h.m.id)))];
  const { data: existing } = await db
    .from('triggered_matches')
    .select('user_id,filter_id,match_id')
    .in('match_id', matchIds);
  const seen = new Set((existing ?? []).map((e: any) => `${e.user_id}|${e.filter_id}|${e.match_id}`));
  const fresh = hits.filter((h) => !seen.has(`${h.f.user_id}|${h.f.id}|${h.m.id}`)).slice(0, MAX_SENDS_PER_RUN);
  if (!fresh.length) return NextResponse.json({ ok: true, live: live.length, filters: filters.length, picks: 0, settled });
  if (dry) {
    return NextResponse.json({
      ok: true, dry: true, live: live.length, filters: filters.length, picks: fresh.length,
      wouldSend: fresh.map((h) => ({ filter: h.f.name, match: `${h.m.home} - ${h.m.away}`, minute: h.m.minute, reasons: h.reasons })),
    });
  }

  const userIds = [...new Set(fresh.map((h) => h.f.user_id))];
  const { data: profiles } = await db
    .from('profiles')
    .select('id,telegram_chat_id,telegram_enabled')
    .in('id', userIds);
  const profileById = new Map((profiles ?? []).map((p) => [p.id, p]));

  let sent = 0;
  const now = new Date().toISOString();
  for (const h of fresh) {
    const profile = profileById.get(h.f.user_id);
    const wantsTelegram = h.f.telegram_enabled && profile?.telegram_chat_id && profile.telegram_enabled !== false;
    const text = alertText(h.m, h.f.name, h.reasons);
    const delivered = wantsTelegram ? await sendTelegram(String(profile!.telegram_chat_id), text) : false;
    if (delivered) sent++;

    const score = h.m.score ? `${h.m.score[0]}-${h.m.score[1]}` : '-';
    await db.from('notifications_log').insert([{
      user_id: h.f.user_id,
      match_id: String(h.m.id),
      filter_id: h.f.id,
      notification_type: wantsTelegram ? 'telegram' : 'pick',
      title: h.f.name,
      message: `${h.m.home} ${score} ${h.m.away} · ${h.m.league} · ${h.m.minute ?? '?'}'`,
      delivered,
      read: false,
      sent_at: now,
    }]);
    await db.from('triggered_matches').insert([{
      user_id: h.f.user_id,
      match_id: String(h.m.id),
      filter_id: h.f.id,
      filter_name: h.f.name,
      home_team: h.m.home,
      away_team: h.m.away,
      league_name: h.m.league,
      triggered_at: now,
      match_time: h.m.minute ?? 0,
      score_home: h.m.score?.[0] ?? 0,
      score_away: h.m.score?.[1] ?? 0,
      match_status: 'LIVE',
    }]).then(({ error }: any) => { if (error) console.error('[scan] pick not saved:', error.message); });
    await db.from('matches_history').insert([{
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
    }]).then(() => undefined, () => undefined);
    await db.from('filters')
      .update({ last_triggered: now, trigger_count: (h.f.trigger_count ?? 0) + 1 })
      .eq('id', h.f.id)
      .then(() => undefined, () => undefined);
    h.f.trigger_count = (h.f.trigger_count ?? 0) + 1;
  }

  return NextResponse.json({ ok: true, live: live.length, filters: filters.length, picks: fresh.length, telegram: sent, settled });
}

export const POST = GET;
