'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, CalendarClock, Eye, Filter as FilterIcon, Flame, Radio, Target, Trophy } from 'lucide-react';
import { authHelpers, dbHelpers, type Filter, type Pick } from '@/lib/supabase';
import { fetchFixtures, useLiveMatches } from '@/hooks/useLiveMatches';
import { scanMatches } from '@/lib/filters/engine';
import { confidenceEmoji, goalConfidence, judgeRuleOf, likelyScorer, pickOutcome } from '@/lib/confidence';
import { MomentumSpark } from '@/components/live/Momentum';
import { minuteLabel } from '@/components/live/MatchList';
import type { MatchRow } from '@/lib/match-types';
import { useMatchSheet } from '@/components/match/MatchSheetProvider';
import { scoreNow } from '@/lib/pick-view';
import type { RankedWatchItem } from '@/lib/watchlist';

// Overview: what is happening now for *your* filters, what starts soon, how your picks did.
// Uses the same cached live feed as the Live board, so it adds no extra server work.

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

const confidenceOf = (m: MatchRow) => {
  const goals = m.score ? m.score[0] + m.score[1] : 0;
  return goalConfidence(m.status === 'ht' ? 46 : m.minute, goals, m.leagueId);
};

const confidenceClass = (p: number) =>
  p >= 75 ? 'bg-accent-green/15 text-accent-green' : p >= 60 ? 'bg-accent-amber/15 text-accent-amber' : 'bg-accent-red/15 text-accent-red';

function Tile({ icon: Icon, value, label, tone, href }: { icon: typeof Radio; value: string | number; label: string; tone: string; href: string }) {
  return (
    <Link href={href} className="glass-card !p-3 flex items-center gap-3 hover:border-accent-cyan/40 transition-colors">
      <span className={`grid place-items-center w-10 h-10 rounded-xl shrink-0 ${tone}`}>
        <Icon className="w-5 h-5" />
      </span>
      <span className="min-w-0">
        <span className="block text-2xl font-bold tabular-nums leading-none">{value}</span>
        <span className="block text-[11px] uppercase tracking-wide text-text-muted mt-1 truncate">{label}</span>
      </span>
    </Link>
  );
}

function SectionTitle({ icon: Icon, title, href, linkLabel }: { icon: typeof Radio; title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="flex items-center justify-between mb-3">
      <h2 className="font-semibold flex items-center gap-2"><Icon className="w-4 h-4 text-accent-cyan" />{title}</h2>
      {href && (
        <Link href={href} className="text-xs text-accent-cyan flex items-center gap-1">
          {linkLabel ?? 'See all'} <ArrowRight className="w-3 h-3" />
        </Link>
      )}
    </div>
  );
}

function kickoffLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(); tomorrow.setDate(today.getDate() + 1);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === today.toDateString()) return time;
  if (d.toDateString() === tomorrow.toDateString()) return `Tom ${time}`;
  return d.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + time;
}

function WatchRow({ w }: { w: RankedWatchItem }) {
  const p = w.prediction;
  return (
    <li className="rounded-lg px-2 py-2 hover:bg-white/[0.04]">
      <div className="flex items-center gap-3">
        <span className="text-xs font-mono text-accent-cyan w-14 shrink-0">{kickoffLabel(w.kickoff)}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm truncate">{w.home} – {w.away}</p>
          <p className="text-[11px] text-text-muted truncate">{w.league}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-1 mt-1.5 pl-[4.25rem]">
        {p.pO25 !== null && <span className="text-[11px] px-1.5 py-0.5 rounded bg-accent-green/15 text-accent-green font-semibold tabular-nums">O2.5 {Math.round(p.pO25)}%</span>}
        {p.pBtts !== null && <span className="text-[11px] px-1.5 py-0.5 rounded bg-accent-cyan/15 text-accent-cyan tabular-nums">BTTS {Math.round(p.pBtts)}%</span>}
        {w.odds?.o25 && (
          <span className={`text-[11px] px-1.5 py-0.5 rounded tabular-nums ${w.edge25 !== null && w.edge25 >= 5 ? 'bg-accent-amber/20 text-accent-amber font-semibold' : 'bg-white/[0.06] text-text-secondary'}`}>
            O2.5 @{w.odds.o25.toFixed(2)}{w.edge25 !== null && w.edge25 >= 5 ? ` · +${w.edge25}% value` : ''}
          </span>
        )}
        {w.leagueAdj >= 3 && <span className="text-[11px] px-1.5 py-0.5 rounded bg-accent-purple/15 text-accent-purple">⭐ strong league</span>}
        {w.leagueAdj <= -4 && <span className="text-[11px] px-1.5 py-0.5 rounded bg-accent-red/15 text-accent-red">weak league</span>}
      </div>
    </li>
  );
}

function LiveCard({ m, filters }: { m: MatchRow; filters: string[] }) {
  const conf = confidenceOf(m);
  const side = likelyScorer(m);
  const share = m.pressure === null ? null : Math.round(Math.min(100, Math.max(0, 50 + m.pressure / 2)));
  const { openMatch } = useMatchSheet();
  return (
    <button type="button" onClick={() => openMatch(m.id, { row: m })} className="block w-full text-left rounded-xl bg-white/[0.04] border border-white/[0.06] hover:border-accent-cyan/40 p-3 transition-colors">
      <div className="flex items-center justify-between text-[11px] text-text-muted mb-1.5">
        <span className="truncate">{m.league}{m.country ? ` · ${m.country}` : ''}</span>
        <span className="font-mono text-accent-green shrink-0 ml-2">{minuteLabel(m)}</span>
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <p className={`text-sm text-right truncate ${side === 'home' ? 'font-bold text-white' : 'text-text-secondary'}`}>
          {side === 'home' && '🔥 '}{m.home}
        </p>
        <p className="text-lg font-bold tabular-nums px-1">{m.score ? `${m.score[0]}-${m.score[1]}` : '-'}</p>
        <p className={`text-sm truncate ${side === 'away' ? 'font-bold text-white' : 'text-text-secondary'}`}>
          {m.away}{side === 'away' && ' 🔥'}
        </p>
      </div>
      <div className="flex items-center gap-2 mt-2">
        {m.momentum && m.momentum.length > 2 && <MomentumSpark values={m.momentum} width={88} height={22} />}
        {share !== null ? (
          <div className="flex-1 h-1.5 rounded-full bg-accent-amber/40 overflow-hidden" title="Pressure, last 10 minutes">
            <div className="h-full bg-accent-cyan" style={{ width: `${share}%` }} />
          </div>
        ) : (
          <span className="flex-1 text-[11px] text-text-muted">No live stats for this match yet</span>
        )}
        {conf && (
          <span className={`text-xs font-bold px-2 py-0.5 rounded-full tabular-nums shrink-0 ${confidenceClass(conf.percent)}`}>
            {conf.percent}%
          </span>
        )}
      </div>
      {filters.length > 0 && (
        <p className="text-[11px] text-accent-cyan mt-2 truncate">🎯 {filters[0]}{filters.length > 1 ? ` +${filters.length - 1} more` : ''}</p>
      )}
    </button>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<ReturnType<typeof authHelpers.getCurrentUser>>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [today, setToday] = useState<MatchRow[] | null>(null);
  const [watch, setWatch] = useState<RankedWatchItem[] | null>(null);
  const { matches, data, error, loading } = useLiveMatches(true);
  const { openMatch } = useMatchSheet();

  useEffect(() => {
    const u = authHelpers.getCurrentUser();
    if (!u) { router.push('/login'); return; }
    setUser(u);
    dbHelpers.getUserFilters(u.id).then(setFilters);
    fetch(`/api/triggered-matches/list?user_id=${encodeURIComponent(u.id)}&range=7d&limit=1000`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => setPicks(j.matches ?? []))
      .catch(() => setPicks([]));
    fetchFixtures(new Date()).then(setToday).catch(() => setToday([]));
    fetch('/api/watchlist').then((r) => r.json()).then((j) => setWatch(j.items ?? [])).catch(() => setWatch([]));
  }, [router]);

  const live = useMemo(() => matches.filter((m) => m.status === 'live' || m.status === 'ht'), [matches]);
  const active = useMemo(() => filters.filter((f) => f.is_active), [filters]);
  const hits = useMemo(() => scanMatches(live, active), [live, active]);

  const yourLive = useMemo(
    () => live.filter((m) => hits.has(m.id)).sort((a, b) => (confidenceOf(b)?.percent ?? 0) - (confidenceOf(a)?.percent ?? 0)),
    [live, hits]
  );
  const hottest = useMemo(
    () => live.filter((m) => m.stats).sort((a, b) => (confidenceOf(b)?.percent ?? 0) - (confidenceOf(a)?.percent ?? 0)).slice(0, 4),
    [live]
  );
  const soon = useMemo(() => {
    const now = Date.now();
    return (today ?? []).filter((m) => m.status === 'upcoming' && Date.parse(m.kickoff) > now - 5 * 60_000).slice(0, 6);
  }, [today]);

  // one judgement per match: its first pick, by your goal rule
  const rules = useMemo(() => new Map(filters.map((f) => [f.id, judgeRuleOf(f.conditions)])), [filters]);
  const judge = (p: Pick) => pickOutcome(p, rules.get(p.filter_id));

  const { recent, hitRate, judged, bestFilters } = useMemo(() => {
    const list = picks ?? [];
    const byMatch = new Map<string, Pick[]>();
    for (const p of list) byMatch.set(p.match_id, [...(byMatch.get(p.match_id) ?? []), p]);
    const groups = [...byMatch.values()].map((g) => g.sort((a, b) => a.triggered_at.localeCompare(b.triggered_at)));
    groups.sort((a, b) => b[b.length - 1].triggered_at.localeCompare(a[a.length - 1].triggered_at));
    const outcomes = groups.map((g) => judge(g.find((p) => judge(p) !== 'skip') ?? g[0]));
    const wins = outcomes.filter((o) => o === 'win').length;
    const done = outcomes.filter((o) => o === 'win' || o === 'loss').length;

    const perFilter = new Map<string, { w: number; n: number }>();
    for (const g of groups) {
      const seen = new Set<string>();
      for (const p of g) {
        if (seen.has(p.filter_name)) continue;
        seen.add(p.filter_name);
        const o = judge(p);
        if (o !== 'win' && o !== 'loss') continue;
        const s = perFilter.get(p.filter_name) ?? { w: 0, n: 0 };
        s.n++; if (o === 'win') s.w++;
        perFilter.set(p.filter_name, s);
      }
    }
    const best = [...perFilter.entries()]
      .filter(([, s]) => s.n >= 5)
      .map(([name, s]) => ({ name, rate: Math.round((100 * s.w) / s.n), n: s.n }))
      .sort((a, b) => b.rate - a.rate || b.n - a.n)
      .slice(0, 3);
    return {
      recent: groups.slice(0, 5),
      hitRate: done ? Math.round((100 * wins) / done) : null,
      judged: done,
      bestFilters: best,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picks, rules]);

  const updated = data?.updatedAt ? Math.max(0, Math.round((Date.now() - data.updatedAt) / 1000)) : null;

  return (
    <div className="min-h-screen bg-primary p-4 sm:p-6 text-text-primary">
      <div className="max-w-6xl mx-auto space-y-5 min-w-0">
        <header className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-display font-bold gradient-text truncate">
              {greeting()}, {user?.full_name || user?.username || 'there'}
            </h1>
            <p className="text-text-secondary text-sm mt-0.5">
              {live.length > 0
                ? `${live.length} match${live.length === 1 ? '' : 'es'} live · ${yourLive.length} for your filters`
                : 'No matches live right now'}
            </p>
          </div>
          <span className={`flex items-center gap-1.5 text-[11px] font-semibold shrink-0 ${error ? 'text-accent-red' : 'text-accent-green'}`}>
            <span className={`w-2 h-2 rounded-full ${error ? 'bg-accent-red' : 'bg-accent-green animate-pulse'}`} />
            {error ? 'Data delayed' : updated !== null ? `Live · ${updated}s ago` : 'Connecting…'}
          </span>
        </header>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
          <Tile icon={Radio} value={loading && !data ? '…' : live.length} label="Live now" tone="bg-accent-green/15 text-accent-green" href="/dashboard/live" />
          <Tile icon={Target} value={yourLive.length} label="Your filters" tone="bg-accent-cyan/15 text-accent-cyan" href="/dashboard/live?view=picks" />
          <Tile icon={FilterIcon} value={active.length} label={`Filters · ${active.filter((f) => f.telegram_enabled).length} Telegram`} tone="bg-accent-amber/15 text-accent-amber" href="/dashboard/filters" />
          <Tile icon={Trophy} value={hitRate === null ? '–' : `${hitRate}%`} label={`Hit rate 7d · ${judged}`} tone="bg-accent-purple/15 text-accent-purple" href="/dashboard/analytics" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-5 items-start">
          <div className="space-y-5 min-w-0">
            <section className="glass-card">
              <SectionTitle icon={Target} title={yourLive.length ? 'Live now for your filters' : 'Hottest live matches'} href="/dashboard/live" linkLabel="Live board" />
              {loading && !data ? (
                <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-24 rounded-xl" />)}</div>
              ) : (yourLive.length ? yourLive : hottest).length === 0 ? (
                <p className="text-sm text-text-muted text-center py-6">
                  Nothing live at the moment. The server keeps scanning every 2 minutes and alerts you on Telegram.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(yourLive.length ? yourLive.slice(0, 6) : hottest).map((m) => (
                    <LiveCard key={m.id} m={m} filters={(hits.get(m.id) ?? []).map((h) => h.filter.name)} />
                  ))}
                </div>
              )}
              {(yourLive.length > 0 || hottest.length > 0) && (
                <p className="text-[11px] text-text-muted mt-3">
                  % = chance of another goal in matches like this in your history ({confidenceEmoji(80)} 75%+, {confidenceEmoji(65)} 60–74%, {confidenceEmoji(40)} below). 🔥 = side more likely to score.
                </p>
              )}
            </section>

            <section className="glass-card">
              <SectionTitle icon={Flame} title="Recent picks" href="/dashboard/history" linkLabel="Pick history" />
              {picks === null ? (
                <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-12 rounded-lg" />)}</div>
              ) : recent.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-4">No picks in the last 7 days.</p>
              ) : (
                <ul className="divide-y divide-glass-light">
                  {recent.map((g) => {
                    const first = g[0];
                    const last = g[g.length - 1];
                    const o = judge(g.find((p) => judge(p) !== 'skip') ?? first);
                    const names = [...new Set(g.map((p) => p.filter_name))];
                    const now = scoreNow(last, matches.find((x) => String(x.id) === String(first.match_id)));
                    return (
                      <li key={first.match_id}>
                        <button type="button" onClick={() => openMatch(first.match_id, { tab: 'picks' })} className="w-full text-left py-2.5 flex items-center gap-3 hover:bg-white/[0.03]">
                        <span className={`grid place-items-center w-7 h-7 rounded-full text-sm shrink-0 ${o === 'win' ? 'bg-accent-green/15 text-accent-green' : o === 'loss' ? 'bg-accent-red/15 text-accent-red' : 'bg-glass-light text-text-muted'}`}>
                          {o === 'win' ? '✓' : o === 'loss' ? '✗' : '…'}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium truncate">{first.home_team} – {first.away_team}</p>
                          <p className="text-[11px] text-text-muted truncate">
                            {first.match_time}&apos; at {first.score_home}-{first.score_away}
                            {now.state === 'ft' ? ` · FT ${now.score?.[0]}-${now.score?.[1]}` : ''}
                            {' · '}{names[0]}{names.length > 1 ? ` +${names.length - 1}` : ''}
                          </p>
                        </div>
                        {now.state === 'live' || now.state === 'ht' ? (
                          <span className="shrink-0 text-right">
                            <span className="block text-sm font-bold tabular-nums">{now.score?.[0]}-{now.score?.[1]}</span>
                            <span className="block text-[10px] font-semibold text-accent-green">{now.label}</span>
                          </span>
                        ) : now.state === 'unknown' ? <span className="shrink-0 text-[10px] text-accent-amber">in play</span> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          <div className="space-y-5 min-w-0">
            <section className="glass-card">
              <SectionTitle icon={Eye} title="Watch next" href="/dashboard/live?view=upcoming" linkLabel="Fixtures" />
              {watch === null ? (
                <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-14 rounded-lg" />)}</div>
              ) : watch.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-4">No model predictions for the next 30 hours yet.</p>
              ) : (
                <ul className="space-y-0.5">{watch.slice(0, 6).map((w) => <WatchRow key={w.id} w={w} />)}</ul>
              )}
              <p className="text-[11px] text-text-muted mt-2">
                Upcoming matches most likely to bring goals: data model + bookmaker odds + your history per league. &quot;Value&quot; = model chance above the odds.
              </p>
            </section>

            <section className="glass-card">
              <SectionTitle icon={CalendarClock} title="Starting soon" href="/dashboard/live?view=upcoming" linkLabel="All fixtures" />
              {today === null ? (
                <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-10 rounded-lg" />)}</div>
              ) : soon.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-4">No more matches today.</p>
              ) : (
                <ul className="space-y-1.5">
                  {soon.map((m) => (
                    <li key={m.id} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/[0.04]">
                      <span className="text-xs font-mono text-accent-cyan w-11 shrink-0">
                        {new Date(m.kickoff).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm truncate">{m.home} – {m.away}</p>
                        <p className="text-[11px] text-text-muted truncate">{m.league}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="glass-card">
              <SectionTitle icon={Trophy} title="Best filters this week" href="/dashboard/analytics" linkLabel="Analytics" />
              {bestFilters.length === 0 ? (
                <p className="text-sm text-text-muted text-center py-4">Needs at least 5 finished matches per filter.</p>
              ) : (
                <ul className="space-y-2.5">
                  {bestFilters.map((f, i) => (
                    <li key={f.name}>
                      <div className="flex items-center justify-between text-sm mb-1">
                        <span className="truncate pr-2">{['🥇', '🥈', '🥉'][i]} {f.name}</span>
                        <span className="font-bold tabular-nums shrink-0">{f.rate}% <span className="text-text-muted font-normal text-xs">({f.n})</span></span>
                      </div>
                      <div className="h-1.5 rounded-full bg-glass-light overflow-hidden">
                        <div className="h-full bg-gradient-to-r from-accent-cyan to-accent-green" style={{ width: `${f.rate}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-text-muted mt-3">Judged by your rule: before 50&apos; needs 2 more goals, from 50&apos; on 1 more. Under-filters are not counted.</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
