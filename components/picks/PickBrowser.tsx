'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, Filter as FilterIcon, RefreshCw, Search, Trophy, X } from 'lucide-react';
import { authHelpers, type Pick } from '@/lib/supabase';
import { useLiveMap } from '@/lib/live-store';
import { useFilterRules } from '@/lib/rules-cache';
import { pickResult, scoreNow, timeAgo, type PickResult, type ScoreNow } from '@/lib/pick-view';
import { useMatchSheet } from '@/components/match/MatchSheetProvider';
import { AlertAt, ResultBadge, Vote } from '@/components/match/PickRow';
import type { MatchRow } from '@/lib/match-types';
import type { JudgeRule } from '@/lib/confidence';

// One list of your picks for the whole app (History page, Live → Picks, Analytics link).
// Grouped by match or by filter; live matches always show the current score from the shared
// live feed; tap a match to open the one match panel.

type Range = '24h' | '7d' | '30d' | 'all';
type Mode = 'match' | 'filter';
const RANGES: [Range, string][] = [['24h', 'Today'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All']];

interface MatchGroup { key: string; matchId: string; home: string; away: string; league: string; picks: Pick[]; latest: string }
interface FilterGroup { key: string; filterId: string; name: string; picks: Pick[]; latest: string }

function tally(list: Pick[], rules: Map<string, JudgeRule | null>) {
  let w = 0, l = 0, open = 0;
  for (const p of list) {
    const r = pickResult(p, rules.get(p.filter_id));
    if (r === 'win') w++; else if (r === 'loss') l++; else if (r === 'pending') open++;
  }
  return { w, l, open, rate: w + l ? Math.round((w / (w + l)) * 100) : null };
}

function ScoreBlock({ now }: { now: ScoreNow }) {
  const tone = now.state === 'live' ? 'text-accent-green' : now.state === 'ht' ? 'text-accent-amber' : now.state === 'ft' ? 'text-text-muted' : 'text-text-muted';
  return (
    <div className="w-14 shrink-0 text-center">
      <p className="text-lg font-bold tabular-nums leading-none">{now.score ? `${now.score[0]}-${now.score[1]}` : '–'}</p>
      <p className={`text-[10px] font-semibold mt-1 ${tone}`}>
        {now.state === 'live' && <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent-green mr-1 animate-pulse align-middle" />}
        {now.label}
      </p>
    </div>
  );
}

function Tally({ t }: { t: ReturnType<typeof tally> }) {
  return (
    <span className="text-[11px] tabular-nums whitespace-nowrap">
      {t.w > 0 && <span className="text-accent-green font-semibold">{t.w}W </span>}
      {t.l > 0 && <span className="text-accent-red font-semibold">{t.l}L </span>}
      {t.open > 0 && <span className="text-accent-amber">{t.open} open</span>}
    </span>
  );
}

export default function PickBrowser({ compact = false, defaultRange = '24h' }: { compact?: boolean; defaultRange?: Range }) {
  const { openMatch } = useMatchSheet();
  const live = useLiveMap(true);
  const { rules } = useFilterRules();
  const [range, setRange] = useState<Range>(defaultRange);
  const [mode, setMode] = useState<Mode>('match');
  const [query, setQuery] = useState('');
  const [picks, setPicks] = useState<Pick[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async () => {
    const user = authHelpers.getCurrentUser();
    if (!user) return;
    setLoading(true);
    try {
      const limit = range === '24h' ? 400 : 1000;
      const res = await fetch(`/api/triggered-matches/list?user_id=${encodeURIComponent(user.id)}&range=${range}&limit=${limit}`, { cache: 'no-store' });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Could not load picks');
      setPicks(j.triggers ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load picks');
    } finally {
      setLoading(false);
    }
  }, [range]);
  useEffect(() => { load(); }, [load]);

  // refresh now and then while matches are live, so settled results appear
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) load(); }, 3 * 60_000);
    return () => clearInterval(t);
  }, [load]);

  // ratings made in the match panel
  useEffect(() => {
    const on = (e: Event) => {
      const { id, value } = (e as CustomEvent<{ id: string; value: boolean | null }>).detail;
      setPicks((old) => old.map((p) => (p.id === id ? { ...p, user_feedback: value, feedback_at: value === null ? null : new Date().toISOString() } : p)));
    };
    window.addEventListener('rsq:pick-rated', on);
    return () => window.removeEventListener('rsq:pick-rated', on);
  }, []);

  const update = useCallback((p: Pick) => setPicks((old) => old.map((x) => (x.id === p.id ? p : x))), []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return picks;
    return picks.filter((p) => `${p.home_team} ${p.away_team} ${p.league_name} ${p.filter_name}`.toLowerCase().includes(q));
  }, [picks, query]);

  const byMatch: MatchGroup[] = useMemo(() => {
    const map = new Map<string, MatchGroup>();
    for (const p of shown) {
      const key = String(p.match_id);
      let g = map.get(key);
      if (!g) { g = { key, matchId: key, home: p.home_team, away: p.away_team, league: p.league_name, picks: [], latest: p.triggered_at }; map.set(key, g); }
      g.picks.push(p);
      if (p.triggered_at > g.latest) g.latest = p.triggered_at;
    }
    const list = [...map.values()];
    list.forEach((g) => g.picks.sort((a, b) => a.triggered_at.localeCompare(b.triggered_at)));
    // live matches first, then newest
    const isLive = (g: MatchGroup) => { const m = live.get(g.matchId); return !!m && (m.status === 'live' || m.status === 'ht') && g.picks[0].final_score_home === null; };
    return list.sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.latest.localeCompare(a.latest));
  }, [shown, live]);

  const byFilter: FilterGroup[] = useMemo(() => {
    const map = new Map<string, FilterGroup>();
    for (const p of shown) {
      let g = map.get(p.filter_id);
      if (!g) { g = { key: p.filter_id, filterId: p.filter_id, name: p.filter_name, picks: [], latest: p.triggered_at }; map.set(p.filter_id, g); }
      g.picks.push(p);
      if (p.triggered_at > g.latest) g.latest = p.triggered_at;
    }
    return [...map.values()].sort((a, b) => b.picks.length - a.picks.length);
  }, [shown]);

  const total = tally(shown, rules);
  const liveNow = byMatch.filter((g) => { const m = live.get(g.matchId); return m && (m.status === 'live' || m.status === 'ht'); }).length;
  const open = (id: string, row?: MatchRow) => openMatch(id, { row, tab: 'picks' });

  return (
    <div className="space-y-3">
      {!compact && (
        <div className="glass-card !p-2 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-white/[0.04] p-0.5">
              {([['match', 'By match', Trophy], ['filter', 'By filter', FilterIcon]] as const).map(([id, label, Icon]) => (
                <button key={id} onClick={() => { setMode(id); setExpanded(null); }} className={`px-3 py-1.5 rounded-md text-sm flex items-center gap-1.5 ${mode === id ? 'bg-accent-cyan/15 text-accent-cyan font-semibold' : 'text-text-secondary'}`}>
                  <Icon className="w-3.5 h-3.5" />{label}
                </button>
              ))}
            </div>
            <label className="relative flex-1 min-w-[9rem]">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Team, league or filter" className="input-field !py-1.5 !pl-8 text-sm w-full" />
              {query && <button onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted" aria-label="Clear"><X className="w-4 h-4" /></button>}
            </label>
            <button onClick={load} className="btn-secondary !px-2.5 !py-1.5" aria-label="Refresh"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></button>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {RANGES.map(([id, label]) => (
              <button key={id} onClick={() => { setRange(id); setExpanded(null); }} className={`chip ${range === id ? 'chip-on' : ''}`}>{label}</button>
            ))}
          </div>
        </div>
      )}

      {/* summary */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-text-secondary">
        <span><b className="text-text-primary">{byMatch.length}</b> matches · <b className="text-text-primary">{shown.length}</b> picks</span>
        {liveNow > 0 && <span className="text-accent-green">● {liveNow} live now</span>}
        <Tally t={total} />
        {total.rate !== null && <span>Win rate <b className={total.rate >= 60 ? 'text-accent-green' : total.rate >= 45 ? 'text-accent-amber' : 'text-accent-red'}>{total.rate}%</b></span>}
      </div>

      {error && <div className="glass-card p-4 text-sm text-accent-red">{error}</div>}
      {loading && !picks.length ? (
        <div className="glass-card p-2 space-y-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-14 rounded" />)}</div>
      ) : !shown.length ? (
        <div className="glass-card p-8 text-center text-sm text-text-secondary">
          {query ? `Nothing for “${query}”.` : range === '24h' ? 'No picks today yet. Your filters are checked every 2 minutes.' : 'No picks in this period.'}
        </div>
      ) : mode === 'match' || compact ? (
        <ul className="glass-card !p-0 overflow-hidden divide-y divide-white/5">
          {byMatch.map((g) => {
            const row = live.get(g.matchId);
            const now = scoreNow(g.picks[g.picks.length - 1], row);
            const first = g.picks[0];
            const t = tally(g.picks, rules);
            const isOpen = expanded === g.key;
            return (
              <li key={g.key}>
                <div className="flex items-center gap-2 px-2 py-2.5 hover:bg-white/[0.03]">
                  <button onClick={() => open(g.matchId, row)} className="flex items-center gap-2 min-w-0 flex-1 text-left">
                    <ScoreBlock now={now} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{g.home} <span className="text-text-muted font-normal">vs</span> {g.away}</p>
                      <p className="text-[11px] text-text-muted truncate">
                        First alert <span className="text-text-secondary"><AlertAt p={first} /></span>
                        {now.ht && <> · HT <b className="text-text-secondary tabular-nums">{now.ht[0]}-{now.ht[1]}</b></>}
                      </p>
                      <p className="text-[11px] text-text-muted truncate">{g.league} · {timeAgo(g.latest)}</p>
                    </div>
                  </button>
                  <button onClick={() => setExpanded(isOpen ? null : g.key)} className="shrink-0 flex flex-col items-end gap-0.5 px-1.5 py-1 rounded-lg hover:bg-white/[0.05]" aria-label="Show the filters">
                    <span className="flex items-center gap-1 text-xs font-semibold text-accent-cyan">{g.picks.length} {g.picks.length === 1 ? 'filter' : 'filters'}<ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} /></span>
                    <Tally t={t} />
                  </button>
                </div>
                {isOpen && (
                  <ul className="bg-black/20 border-t border-white/5 divide-y divide-white/5">
                    {g.picks.map((p) => (
                      <PickLine key={p.id} p={p} r={pickResult(p, rules.get(p.filter_id))} onChange={update} />
                    ))}
                    <li className="px-3 py-2">
                      <button onClick={() => open(g.matchId, row)} className="text-xs text-accent-cyan hover:underline">Open match: stats, momentum, timeline →</button>
                    </li>
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="glass-card !p-0 overflow-hidden divide-y divide-white/5">
          {byFilter.map((g) => {
            const t = tally(g.picks, rules);
            const isOpen = expanded === g.key;
            return (
              <li key={g.key}>
                <button onClick={() => setExpanded(isOpen ? null : g.key)} className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.03]">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">{g.name}</p>
                    <div className="flex items-center gap-2 mt-1">
                      <div className="h-1.5 flex-1 max-w-[10rem] rounded bg-white/[0.06] overflow-hidden">
                        {t.rate !== null && <div className={`h-full ${t.rate >= 60 ? 'bg-accent-green' : t.rate >= 45 ? 'bg-accent-amber' : 'bg-accent-red'}`} style={{ width: `${t.rate}%` }} />}
                      </div>
                      <span className="text-[11px] text-text-muted">{g.picks.length} picks · last {timeAgo(g.latest)}</span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className={`text-sm font-bold tabular-nums ${t.rate === null ? 'text-text-muted' : t.rate >= 60 ? 'text-accent-green' : t.rate >= 45 ? 'text-accent-amber' : 'text-accent-red'}`}>{t.rate !== null ? `${t.rate}%` : '–'}</p>
                    <Tally t={t} />
                  </div>
                  <ChevronDown className={`w-4 h-4 text-text-muted shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                </button>
                {isOpen && (
                  <ul className="bg-black/20 border-t border-white/5 divide-y divide-white/5">
                    {[...g.picks].sort((a, b) => b.triggered_at.localeCompare(a.triggered_at)).slice(0, 60).map((p) => {
                      const row = live.get(String(p.match_id));
                      const now = scoreNow(p, row);
                      return (
                        <li key={p.id} className="flex items-center gap-2 px-2 py-2">
                          <button onClick={() => open(String(p.match_id), row)} className="flex items-center gap-2 min-w-0 flex-1 text-left">
                            <ScoreBlock now={now} />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold truncate">{p.home_team} – {p.away_team}</p>
                              <p className="text-[11px] text-text-muted truncate">Alert <AlertAt p={p} />{now.ht && <> · HT {now.ht[0]}-{now.ht[1]}</>} · {timeAgo(p.triggered_at)}</p>
                            </div>
                          </button>
                          <ResultBadge r={pickResult(p, rules.get(p.filter_id))} />
                          <Vote p={p} onChange={update} />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PickLine({ p, r, onChange }: { p: Pick; r: PickResult; onChange: (p: Pick) => void }) {
  return (
    <li className="flex items-center gap-2 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-accent-cyan truncate">{p.filter_name}</p>
        <p className="text-[11px] text-text-muted">Alert <AlertAt p={p} />{p.final_score_home !== null && p.final_score_away !== null && <> · FT <b className="text-text-secondary">{p.final_score_home}-{p.final_score_away}</b></>}</p>
      </div>
      <ResultBadge r={r} />
      <Vote p={p} onChange={onChange} />
    </li>
  );
}
