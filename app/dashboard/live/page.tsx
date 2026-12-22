'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, BellOff, Layers, RefreshCw, Search, Target, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import AuthWrapper from '@/components/AuthWrapper';
import { MatchList, type Group } from '@/components/live/MatchList';
import MatchDetailSheet from '@/components/live/MatchDetailSheet';
import { fetchFixtures, useLiveMatches } from '@/hooks/useLiveMatches';
import { QUICK_FILTERS, scanMatches } from '@/lib/filters/engine';
import { authHelpers, dbHelpers, type Filter, type Pick } from '@/lib/supabase';
import type { MatchRow } from '@/lib/match-types';

type View = 'live' | 'upcoming' | 'ended' | 'picks';
type Sort = 'minute' | 'pressure' | 'xg' | 'sot' | 'corners' | 'league';

const SORTS: { id: Sort; label: string }[] = [
  { id: 'league', label: 'League' },
  { id: 'minute', label: 'Minute' },
  { id: 'pressure', label: 'Pressure' },
  { id: 'xg', label: 'Total xG' },
  { id: 'sot', label: 'On target' },
  { id: 'corners', label: 'Corners' },
];

const total = (m: MatchRow, k: 'xg' | 'sot' | 'corners') =>
  m.stats ? (m.stats.home[k] ?? 0) + (m.stats.away[k] ?? 0) : -1;

function usePersisted<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setValue(JSON.parse(raw));
    } catch { /* ignore */ }
  }, [key]);
  const set = useCallback((v: T | ((old: T) => T)) => {
    setValue((old) => {
      const next = typeof v === 'function' ? (v as (o: T) => T)(old) : v;
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, [key]);
  return [value, set] as const;
}

// Clicking the alert opens this match's detail panel (url handled by the service worker).
async function notify(title: string, body: string, tag: string, matchId: number) {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') return;
  const url = `/dashboard/live?match=${matchId}`;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag, icon: '/icons/icon-512x512.svg', data: { url } });
    else {
      const n = new Notification(title, { body, tag });
      n.onclick = () => { window.focus(); window.location.href = url; };
    }
  } catch { /* ignore */ }
}

interface PickGroup { key: string; home: string; away: string; league: string; picks: Pick[]; latest: string }

function groupPicks(list: Pick[]): PickGroup[] {
  const map = new Map<string, PickGroup>();
  for (const p of list) {
    const key = `${p.match_id}|${p.home_team}|${p.away_team}`;
    let g = map.get(key);
    if (!g) { g = { key, home: p.home_team, away: p.away_team, league: p.league_name, picks: [], latest: p.triggered_at }; map.set(key, g); }
    g.picks.push(p);
    if (p.triggered_at > g.latest) g.latest = p.triggered_at;
  }
  const groups = [...map.values()];
  groups.forEach((g) => g.picks.sort((a, b) => a.triggered_at.localeCompare(b.triggered_at)));
  return groups.sort((a, b) => b.latest.localeCompare(a.latest));
}

function dayChips(direction: 1 | -1, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i * direction);
    const label = i === 0 ? 'Today' : i === 1 ? (direction === 1 ? 'Tomorrow' : 'Yesterday') : d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: '2-digit' });
    return { date: d, label, key: d.toDateString() };
  });
}

export default function LivePage() {
  const [view, setView] = usePersisted<View>('lp_view', 'live');
  const { matches, data, error, loading, changes, goals, refresh } = useLiveMatches(true);

  const [query, setQuery] = useState('');
  const [quick, setQuick] = usePersisted<string[]>('lp_quick', []);
  const [onlyMine, setOnlyMine] = usePersisted('lp_only_mine', false);
  const [sort, setSort] = usePersisted<Sort>('lp_sort', 'league');
  const [grouped, setGrouped] = usePersisted('lp_grouped', true);
  const [compact, setCompact] = usePersisted('lp_compact', false);
  const [pinList, setPinList] = usePersisted<number[]>('lp_pins', []);
  const [alerts, setAlerts] = usePersisted('lp_alerts', false);
  const pins = useMemo(() => new Set(pinList), [pinList]);

  const [filters, setFilters] = useState<Filter[]>([]);
  const [history, setHistory] = useState<Pick[]>([]);
  const [open, setOpen] = useState<MatchRow | null>(null);
  const [openFromUrl, setOpenFromUrl] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [dayIndex, setDayIndex] = useState(0);
  const [fixtures, setFixtures] = useState<Record<string, MatchRow[]>>({});
  const [fixturesLoading, setFixturesLoading] = useState(false);
  const [fixturesError, setFixturesError] = useState<string | null>(null);

  // ---- ?view=upcoming | ended | picks | live (links from the menu and notifications)
  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('view');
    if (v === 'live' || v === 'upcoming' || v === 'ended' || v === 'picks') setView(v);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- user filters + pick history
  useEffect(() => {
    const user = authHelpers.getCurrentUser();
    if (!user) return;
    dbHelpers.getUserFilters(user.id).then(setFilters);
    dbHelpers.getPicks(150).then(setHistory);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rate = async (p: Pick, value: boolean) => {
    const next = p.user_feedback === value ? null : value;
    setHistory((old) => old.map((x) => (x.id === p.id ? { ...x, user_feedback: next, feedback_at: next === null ? null : new Date().toISOString() } : x)));
    const ok = await dbHelpers.ratePick(p.id, next);
    if (!ok) setHistory((old) => old.map((x) => (x.id === p.id ? p : x)));
  };

  // ---- evaluate personal filters on every update (no extra network calls)
  const hits = useMemo(() => scanMatches(matches, filters.filter((f) => f.is_active)), [matches, filters]);
  const pickCounts = useMemo(() => {
    const map = new Map<number, string[]>();
    hits.forEach((list, id) => map.set(id, list.map((h) => h.filter.name)));
    return map;
  }, [hits]);

  // ---- browser alerts: new filter picks + goals in pinned matches
  const alerted = useRef<Set<string>>(new Set());
  useEffect(() => {
    try { alerted.current = new Set(JSON.parse(sessionStorage.getItem('lp_alerted') || '[]')); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    if (!alerts) return;
    const byId = new Map(matches.map((m) => [m.id, m]));
    hits.forEach((list, id) => {
      const m = byId.get(id);
      if (!m) return;
      for (const h of list) {
        const key = `${id}:${h.filter.id}`;
        if (alerted.current.has(key)) continue;
        alerted.current.add(key);
        notify(`🎯 ${h.filter.name}`, `${m.home} ${m.score?.join('-') ?? ''} ${m.away} · ${m.minute ?? ''}'`, key, m.id);
      }
    });
    for (const g of goals) {
      if (!pins.has(g.id)) continue;
      notify('⚽ GOAL', `${g.home} ${g.score?.join('-')} ${g.away} · ${g.minute ?? ''}'`, `goal:${g.id}:${g.score?.join('-')}`, g.id);
    }
    try { sessionStorage.setItem('lp_alerted', JSON.stringify([...alerted.current].slice(-500))); } catch { /* ignore */ }
  }, [hits, goals, alerts, matches, pins]);

  const toggleAlerts = async () => {
    if (alerts) return setAlerts(false);
    if (!('Notification' in window)) return alert('This browser does not support notifications. Use Telegram alerts instead.');
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (perm === 'granted') setAlerts(true);
  };

  // ---- fixtures for upcoming / ended
  const days = useMemo(() => (view === 'ended' ? dayChips(-1, 7) : dayChips(1, 7)), [view]);
  // Typing a team name in Upcoming / Finished searches every day, not just the chosen one.
  const searchAll = (view === 'upcoming' || view === 'ended') && query.trim().length >= 2;
  useEffect(() => {
    if (view !== 'upcoming' && view !== 'ended') return;
    const wanted = searchAll ? days : [days[Math.min(dayIndex, days.length - 1)]];
    const missing = wanted.filter((d) => !fixtures[d.key]);
    if (!missing.length) return;
    let cancelled = false;
    setFixturesLoading(true);
    setFixturesError(null);
    Promise.allSettled(missing.map((d) => fetchFixtures(d.date).then((rows) => [d.key, rows] as const)))
      .then((res) => {
        if (cancelled) return;
        const got = res.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
        if (got.length) setFixtures((old) => ({ ...old, ...Object.fromEntries(got) }));
        const failed = res.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failed && !got.length) setFixturesError(failed.reason?.message ?? 'Fixtures are not available right now.');
      })
      .finally(() => { if (!cancelled) setFixturesLoading(false); });
    return () => { cancelled = true; };
  }, [view, dayIndex, days, fixtures, searchAll]);

  // ---- list building
  const source: MatchRow[] = useMemo(() => {
    if (view === 'live') return matches;
    if (view === 'picks') return matches.filter((m) => hits.has(m.id));
    const rows = searchAll
      ? days.flatMap((d) => fixtures[d.key] ?? [])
      : fixtures[days[Math.min(dayIndex, days.length - 1)].key] ?? [];
    return view === 'upcoming'
      ? rows.filter((m) => m.status === 'upcoming' || m.status === 'postponed')
      : rows.filter((m) => m.status === 'finished' || m.status === 'cancelled');
  }, [view, matches, hits, fixtures, days, dayIndex, searchAll]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let rows = source;
    if (q) rows = rows.filter((m) => `${m.home} ${m.away} ${m.league} ${m.country}`.toLowerCase().includes(q));
    if (view === 'live') {
      for (const id of quick) {
        const qf = QUICK_FILTERS.find((f) => f.id === id);
        if (qf) rows = rows.filter(qf.test);
      }
      if (onlyMine) rows = rows.filter((m) => hits.has(m.id));
    }
    const sorted = [...rows].sort((a, b) => {
      switch (sort) {
        case 'minute': return (b.minute ?? -1) - (a.minute ?? -1);
        case 'pressure': return Math.abs(b.pressure ?? 0) - Math.abs(a.pressure ?? 0);
        case 'xg': case 'sot': case 'corners': return total(b, sort) - total(a, sort);
        default: return a.league.localeCompare(b.league) || a.kickoff.localeCompare(b.kickoff);
      }
    });
    // pinned on top
    return [...sorted.filter((m) => pins.has(m.id)), ...sorted.filter((m) => !pins.has(m.id))];
  }, [source, query, quick, onlyMine, hits, sort, pins, view]);

  const groups: Group[] = useMemo(() => {
    const pinned = visible.filter((m) => pins.has(m.id));
    const rest = visible.filter((m) => !pins.has(m.id));
    const out: Group[] = [];
    if (pinned.length) out.push({ key: 'pins', title: '📌 Pinned', matches: pinned });
    if (searchAll) {
      // results from several days: group them by day so the date is clear
      const byDay = new Map<string, MatchRow[]>();
      for (const m of [...rest].sort((a, b) => (view === 'ended' ? b.kickoff.localeCompare(a.kickoff) : a.kickoff.localeCompare(b.kickoff)))) {
        const k = new Date(m.kickoff).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
        byDay.set(k, [...(byDay.get(k) ?? []), m]);
      }
      byDay.forEach((list, k) => out.push({ key: k, title: k, matches: list }));
      return out;
    }
    if (!grouped || sort !== 'league') {
      if (rest.length) out.push({ key: 'all', title: pinned.length ? 'All matches' : '', matches: rest });
      return out;
    }
    const map = new Map<string, MatchRow[]>();
    for (const m of rest) {
      const k = `${m.country ? `${m.country} · ` : ''}${m.league}`;
      map.set(k, [...(map.get(k) ?? []), m]);
    }
    map.forEach((list, k) => out.push({ key: k, title: k, matches: list }));
    return out;
  }, [visible, grouped, sort, pins, searchAll, view]);

  const togglePin = useCallback((id: number) => {
    setPinList((old) => (old.includes(id) ? old.filter((x) => x !== id) : [...old, id].slice(-30)));
  }, [setPinList]);

  const liveCount = matches.filter((m) => m.status === 'live' || m.status === 'ht').length;
  const openHits = open ? (hits.get(open.id) ?? []).map((h) => ({ name: h.filter.name, result: h.result })) : undefined;
  // Arriving from an alert (/dashboard/live?match=ID): open that match once the live data is in.
  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get('match'));
    if (id) setOpenFromUrl(id);
  }, []);
  useEffect(() => {
    if (!openFromUrl || !data) return;
    const id = openFromUrl;
    setOpenFromUrl(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('match');
    window.history.replaceState(null, '', url.pathname + url.search);
    const m = matches.find((x) => x.id === id);
    if (m) { setOpen(m); return; }
    // not live (e.g. a pre-match alert): load the match itself
    fetch(`/api/match/${id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.match && d.match.status !== 'finished') setOpen(d.match);
        else setView('picks'); // already finished: show the pick history instead
      })
      .catch(() => setView('picks'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFromUrl, data]);

  const pickGroups = useMemo(() => groupPicks(history), [history]);
  const openLive = open ? matches.find((m) => m.id === open.id) ?? open : null;

  return (
    <AuthWrapper>
      <div className="min-h-screen px-2 sm:px-4 lg:px-6 py-4 space-y-3 max-w-[1600px] mx-auto">
        {/* header */}
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-display font-bold gradient-text">Live</h1>
            <p className="text-xs text-text-muted">
              {data ? (
                <>
                  {liveCount} live · updated {new Date(data.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  {' · '}stats every ~{data.statsRefreshSeconds}s
                </>
              ) : 'Loading…'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={toggleAlerts} className={`btn-secondary !px-3 !py-2 flex items-center gap-1.5 text-sm ${alerts ? '!text-accent-green' : ''}`} title="Browser alerts for new picks and goals in pinned matches">
              {alerts ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
              <span className="hidden sm:inline">{alerts ? 'Alerts on' : 'Alerts'}</span>
            </button>
            <button onClick={refresh} className="btn-secondary !px-3 !py-2" aria-label="Refresh">
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* tabs */}
        <div className="flex gap-1 overflow-x-auto no-scrollbar">
          {([
            ['picks', `Picks (${hits.size})`],
            ['live', `Live (${liveCount})`],
            ['upcoming', 'Upcoming'],
            ['ended', 'Finished'],
          ] as [View, string][]).map(([id, label]) => (
            <button
              key={id}
              onClick={() => { setView(id); setDayIndex(0); }}
              className={`shrink-0 px-4 py-2 rounded-lg text-sm font-semibold transition-colors ${view === id ? 'bg-accent-cyan/15 text-accent-cyan' : 'text-text-secondary hover:bg-glass-light'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* toolbar */}
        <div className="glass-card !p-2 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative flex-1 min-w-[10rem]">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search team or league"
                className="input-field !py-2 !pl-8 text-sm w-full"
              />
              {query && (
                <button onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted" aria-label="Clear">
                  <X className="w-4 h-4" />
                </button>
              )}
            </label>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="input-field !py-2 !w-auto text-sm" aria-label="Sort">
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            <button
              onClick={() => setGrouped(!grouped)}
              className={`btn-secondary !px-3 !py-2 text-sm flex items-center gap-1 ${grouped ? '!text-accent-cyan' : ''}`}
              title="Group by league"
            >
              <Layers className="w-4 h-4" /><span className="hidden sm:inline">Leagues</span>
            </button>
            <button
              onClick={() => setCompact(!compact)}
              className={`xl:hidden btn-secondary !px-3 !py-2 text-sm ${compact ? '!text-accent-cyan' : ''}`}
            >
              {compact ? 'Show stats' : 'Compact'}
            </button>
          </div>

          {view === 'live' && (
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <button
                onClick={() => setOnlyMine(!onlyMine)}
                className={`chip ${onlyMine ? 'chip-on !text-accent-green !border-accent-green/40' : ''}`}
              >
                <Target className="w-3.5 h-3.5" /> My filters ({hits.size})
              </button>
              {QUICK_FILTERS.map((f) => {
                const on = quick.includes(f.id);
                return (
                  <button
                    key={f.id}
                    onClick={() => setQuick(on ? quick.filter((x) => x !== f.id) : [...quick, f.id])}
                    className={`chip ${on ? 'chip-on' : ''}`}
                  >
                    {f.label}
                  </button>
                );
              })}
              {(quick.length > 0 || onlyMine) && (
                <button onClick={() => { setQuick([]); setOnlyMine(false); }} className="chip !text-accent-red">Reset</button>
              )}
            </div>
          )}

          {(view === 'upcoming' || view === 'ended') && (
            searchAll ? (
              <p className="text-xs text-text-muted px-1">Searching all {days.length} days {view === 'ended' ? 'back' : 'ahead'} for “{query.trim()}”</p>
            ) : (
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {days.map((d, i) => (
                <button key={d.key} onClick={() => setDayIndex(i)} className={`chip ${dayIndex === i ? 'chip-on' : ''}`}>
                  {d.label}
                </button>
              ))}
            </div>
            )
          )}
        </div>

        {/* content */}
        {view === 'live' && error && !data && (
          <div className="glass-card p-6 border-l-4 border-accent-red">
            <p className="text-accent-red font-semibold mb-2">{error}</p>
            <button onClick={refresh} className="btn-primary">Try again</button>
          </div>
        )}
        {fixturesError && (view === 'upcoming' || view === 'ended') && (
          <div className="glass-card p-4 text-accent-red text-sm">{fixturesError}</div>
        )}

        {((view === 'live' || view === 'picks') && loading && !data) || ((view === 'upcoming' || view === 'ended') && fixturesLoading) ? (
          <div className="glass-card p-2 space-y-2">
            {Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-12 rounded" />)}
          </div>
        ) : visible.length > 0 ? (
          <MatchList
            groups={groups}
            changes={changes}
            pins={pins}
            picks={pickCounts}
            onOpen={(m) => m.source !== 'espn' && setOpen(m)}
            onPin={togglePin}
            showStats={(view === 'live' || view === 'picks') && !compact}
          />
        ) : (
          <div className="glass-card p-10 text-center text-text-secondary">
            {view === 'live' && (matches.length === 0 ? 'No live matches right now. See Upcoming.' : 'No match fits the selected filters.')}
            {view === 'picks' && (
              filters.length === 0
                ? <>You have no filters yet. <Link href="/dashboard/filters/new" className="text-accent-cyan underline">Create one</Link> or start from a template.</>
                : 'No live match fits your filters right now.'
            )}
            {(view === 'upcoming' || view === 'ended') && (searchAll ? `No match for “${query.trim()}” in these ${days.length} days.` : 'No matches on this day.')}
          </div>
        )}

        {view === 'picks' && history.length > 0 && (
          <div className="glass-card !p-0 overflow-hidden">
            <div className="px-3 py-2 border-b border-glass-light flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Pick history</h3>
              <span className="text-[11px] text-text-muted">Rate each pick: your ratings set every filter&apos;s win rate</span>
            </div>
            <ul className="divide-y divide-glass-light">
              {pickGroups.map((g) => {
                const last = g.picks[g.picks.length - 1];
                const first = g.picks[0];
                const ft = last.final_score_home !== null && last.final_score_away !== null;
                const isOpen = expanded === g.key;
                const liveMatch = matches.find((m) => String(m.id) === String(first.match_id));
                return (
                  <li key={g.key}>
                    <button onClick={() => setExpanded(isOpen ? null : g.key)} className="w-full px-3 py-2.5 flex items-center gap-3 text-left hover:bg-glass-light">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold truncate">{g.home} – {g.away}</p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                          <span className="px-1.5 py-0.5 rounded bg-glass-light tabular-nums">First pick {first.match_time}&apos;: <b>{first.score_home}-{first.score_away}</b></span>
                          {ft ? (
                            <span className="px-1.5 py-0.5 rounded bg-accent-cyan/15 text-accent-cyan tabular-nums">FT: <b>{last.final_score_home}-{last.final_score_away}</b></span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-accent-amber/15 text-accent-amber">{last.match_status === 'LIVE' ? 'Waiting for full time' : 'No final score'}</span>
                          )}
                          <span className="text-text-muted truncate">{g.league} · {new Date(g.latest).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </div>
                      <span className="shrink-0 text-xs px-2 py-1 rounded-full bg-accent-green/15 text-accent-green font-semibold">{g.picks.length} {g.picks.length === 1 ? 'filter' : 'filters'}</span>
                      <span className={`shrink-0 text-text-muted transition-transform ${isOpen ? 'rotate-180' : ''}`}>▾</span>
                    </button>
                    {isOpen && (
                      <ul className="bg-primary-dark/40 border-t border-glass-light">
                        {liveMatch && (
                          <li className="px-3 py-2">
                            <button onClick={() => setOpen(liveMatch)} className="text-xs text-accent-cyan hover:underline">Live now: open statistics →</button>
                          </li>
                        )}
                        {g.picks.map((p) => (
                          <li key={p.id} className="px-3 py-2 flex items-center gap-3 border-t border-glass-light first:border-t-0">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-accent-cyan truncate">🎯 {p.filter_name}</p>
                              <p className="text-[11px] text-text-muted tabular-nums">At {p.match_time}&apos;: {p.score_home}-{p.score_away}
                                {p.final_score_home !== null && p.final_score_away !== null && <> · FT {p.final_score_home}-{p.final_score_away} (+{p.final_score_home + p.final_score_away - p.score_home - p.score_away} after)</>}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {p.user_feedback !== null && !p.feedback_at && (
                                <span className="text-[10px] uppercase tracking-wide text-text-muted mr-1" title="Rated automatically by your goal rule. Tap to change.">auto</span>
                              )}
                              <button onClick={() => rate(p, true)} aria-label="Won" className={`p-2 rounded-lg border ${p.user_feedback === true ? 'bg-accent-green/20 border-accent-green/50 text-accent-green' : 'border-glass-medium text-text-muted hover:text-accent-green'}`}><ThumbsUp className="w-4 h-4" /></button>
                              <button onClick={() => rate(p, false)} aria-label="Lost" className={`p-2 rounded-lg border ${p.user_feedback === false ? 'bg-accent-red/20 border-accent-red/50 text-accent-red' : 'border-glass-medium text-text-muted hover:text-accent-red'}`}><ThumbsDown className="w-4 h-4" /></button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <p className="text-[11px] text-text-muted text-center px-4">
          Data: Bzzoiro Sports Data (free, 119 competitions). &quot;Dangerous attacks&quot; = final-third entries.
          Telegram alerts are sent by the server every 1–2 minutes, even when the app is closed.
        </p>
      </div>

      {open && openLive && (
        <MatchDetailSheet match={openLive} onClose={() => setOpen(null)} filterHits={openHits} />
      )}
    </AuthWrapper>
  );
}
