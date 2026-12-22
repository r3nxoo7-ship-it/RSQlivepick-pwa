'use client';

import { useEffect, useState } from 'react';
import { X, RefreshCw } from 'lucide-react';
import type { MatchDetail, MatchRow, SideStats } from '@/lib/match-types';
import type { EvalResult } from '@/lib/filters/engine';
import { MomentumChart, type MomentumMarker } from './Momentum';
import { minuteLabel } from './MatchList';

const ROWS: { label: string; get: (s: SideStats) => number | null; fmt?: (n: number) => string }[] = [
  { label: 'xG', get: (s) => s.xg, fmt: (n) => n.toFixed(2) },
  { label: 'Shots on target', get: (s) => s.sot },
  { label: 'Shots off target', get: (s) => s.soff },
  { label: 'Total shots', get: (s) => s.shots },
  { label: 'Shots in box', get: (s) => s.shotsInBox },
  { label: 'Big chances', get: (s) => s.bigChances },
  { label: 'Touches in box', get: (s) => s.boxTouches },
  { label: 'Final-third entries', get: (s) => s.finalThird },
  { label: 'Corners', get: (s) => s.corners },
  { label: 'Possession %', get: (s) => s.poss },
  { label: 'Pass accuracy %', get: (s) => s.passAcc },
  { label: 'Fouls', get: (s) => s.fouls },
  { label: 'Yellow cards', get: (s) => s.yc },
  { label: 'Red cards', get: (s) => s.rc },
  { label: 'Clearances', get: (s) => s.clearances },
  { label: 'Offsides', get: (s) => s.offsides },
];

function StatsTable({ home, away }: { home: SideStats; away: SideStats }) {
  return (
    <div className="space-y-2.5">
      {ROWS.map((r) => {
        const h = r.get(home);
        const a = r.get(away);
        if (h === null && a === null) return null;
        const hv = h ?? 0;
        const av = a ?? 0;
        const total = hv + av || 1;
        const f = r.fmt ?? String;
        return (
          <div key={r.label}>
            <div className="flex justify-between text-sm tabular-nums">
              <span className={`font-semibold ${hv > av ? 'text-accent-cyan' : ''}`}>{f(hv)}</span>
              <span className="text-text-muted text-xs">{r.label}</span>
              <span className={`font-semibold ${av > hv ? 'text-accent-amber' : ''}`}>{f(av)}</span>
            </div>
            <div className="flex h-1.5 gap-0.5 mt-1">
              <div className="flex-1 flex justify-end bg-glass-light rounded-l overflow-hidden">
                <div className="bg-accent-cyan" style={{ width: `${(hv / total) * 100}%` }} />
              </div>
              <div className="flex-1 bg-glass-light rounded-r overflow-hidden">
                <div className="bg-accent-amber h-full" style={{ width: `${(av / total) * 100}%` }} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

type Tab = 'momentum' | 'stats' | 'odds' | 'timeline' | 'h2h' | 'filters';

export default function MatchDetailSheet({
  match, onClose, filterHits,
}: {
  match: MatchRow;
  onClose: () => void;
  filterHits?: { name: string; result: EvalResult }[];
}) {
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('momentum');
  const [half, setHalf] = useState<'all' | 'first' | 'second'>('all');

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/match/${match.id}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error);
      setDetail(json);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match.id]);

  // live row data is fresher than the detail snapshot for score/minute
  const m = { ...(detail?.match ?? match), score: match.score ?? detail?.match.score ?? null, minute: match.minute, status: match.status };
  const stats =
    half === 'first' ? detail?.halves.first : half === 'second' ? detail?.halves.second : detail?.match.stats ?? match.stats;

  const tabs: { id: Tab; label: string }[] = [
    { id: 'momentum', label: 'Momentum' },
    { id: 'stats', label: 'Stats' },
    { id: 'odds', label: 'Odds & model' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'h2h', label: 'H2H' },
    ...(filterHits && filterHits.length ? [{ id: 'filters' as Tab, label: `Filters (${filterHits.length})` }] : []),
  ];

  const markers: MomentumMarker[] = (detail?.incidents ?? [])
    .filter((i) => i.type === 'goal' || i.type === 'card')
    .map((i) => ({
      minute: i.minute,
      isHome: i.isHome,
      kind: i.type === 'goal' ? 'goal' : i.detail === 'red' || i.detail === 'yellowRed' ? 'red' : 'yellow',
    }));
  const odds = detail?.match.odds ?? match.odds;
  const pred = detail?.match.prediction ?? match.prediction;

  return (
    <div className="fixed inset-0 z-[70] flex items-end xl:items-stretch xl:justify-end" role="dialog" aria-modal="true">
      <button className="absolute inset-0 bg-black/60" onClick={onClose} aria-label="Close" />
      <div className="relative w-full xl:w-[30rem] max-h-[88vh] max-h-[88dvh] xl:max-h-none bg-primary-light border-t xl:border-t-0 xl:border-l border-glass-medium rounded-t-2xl xl:rounded-none flex flex-col animate-slide-up">
        <div className="xl:hidden mx-auto mt-2 h-1 w-10 rounded-full bg-glass-strong" />
        <header className="p-4 border-b border-glass-medium">
          <div className="flex items-center justify-between text-xs text-text-muted mb-2">
            <span className="truncate">{m.league}{m.country ? ` · ${m.country}` : ''}</span>
            <div className="flex items-center gap-1">
              <button onClick={load} className="p-1.5 rounded hover:bg-glass-light" aria-label="Refresh">
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button onClick={onClose} className="p-1.5 rounded hover:bg-glass-light" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
            <p className="font-semibold text-right text-accent-cyan leading-tight">{m.home}</p>
            <div className="text-center">
              <p className="text-3xl font-bold tabular-nums">{m.score ? `${m.score[0]} - ${m.score[1]}` : 'vs'}</p>
              <p className="text-xs text-accent-green font-mono">{minuteLabel(m as MatchRow)}{m.ht && m.status !== 'upcoming' ? ` · HT ${m.ht[0]}-${m.ht[1]}` : ''}</p>
            </div>
            <p className="font-semibold text-accent-amber leading-tight">{m.away}</p>
          </div>
        </header>

        <nav className="flex gap-1 px-2 pt-2 overflow-x-auto no-scrollbar border-b border-glass-light">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`shrink-0 px-3 py-2 text-sm rounded-t-lg ${tab === t.id ? 'bg-glass-medium text-accent-cyan font-semibold' : 'text-text-secondary'}`}
            >
              {t.label}
            </button>
          ))}
        </nav>

        <div className="flex-1 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {error && <p className="text-sm text-accent-red mb-3">{error}</p>}

          {tab === 'stats' && (
            <>
              <div className="flex gap-1 mb-4 text-xs">
                {(['all', 'first', 'second'] as const).map((h) => (
                  <button key={h} onClick={() => setHalf(h)} className={`px-3 py-1 rounded-full ${half === h ? 'bg-accent-cyan/20 text-accent-cyan' : 'bg-glass-light text-text-secondary'}`}>
                    {h === 'all' ? 'Match' : h === 'first' ? '1st half' : '2nd half'}
                  </button>
                ))}
              </div>
              {stats ? <StatsTable home={stats.home} away={stats.away} /> : (
                <p className="text-sm text-text-muted text-center py-6">{loading ? 'Loading…' : 'No statistics available.'}</p>
              )}
            </>
          )}

          {tab === 'momentum' && (
            <div className="space-y-6">
              <MomentumChart values={detail?.match.momentum ?? match.momentum} home={m.home} away={m.away} markers={markers} pressure={match.pressure ?? detail?.match.pressure} />
              {detail && detail.xgTimeline.length > 0 && (
                <div>
                  <p className="text-xs text-text-muted mb-2">Cumulative xG <span className="text-accent-cyan">home</span> / <span className="text-accent-amber">away</span></p>
                  <XgLine points={detail.xgTimeline} />
                </div>
              )}
            </div>
          )}

          {tab === 'odds' && (
            <div className="space-y-5">
              <div>
                <p className="text-xs text-text-muted mb-2">Bookmaker consensus odds</p>
                {odds ? (
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 text-center">
                    {([['1', odds.home], ['X', odds.draw], ['2', odds.away], ['O 1.5', odds.o15], ['O 2.5', odds.o25], ['O 3.5', odds.o35], ['BTTS', odds.bttsYes]] as [string, number | null][]).map(([k, v]) => (
                      <div key={k} className="rounded-lg bg-glass-light py-2">
                        <p className="text-[11px] text-text-muted">{k}</p>
                        <p className="font-bold tabular-nums">{v !== null ? v.toFixed(2) : '–'}</p>
                      </div>
                    ))}
                  </div>
                ) : <p className="text-sm text-text-muted">No odds loaded for this match yet.</p>}
              </div>
              <div>
                <p className="text-xs text-text-muted mb-2">Pre-match model</p>
                {pred ? (
                  <div className="space-y-2">
                    {([['Home win', pred.pHome, pred.predicted === 'H'], ['Draw', pred.pDraw, pred.predicted === 'D'], ['Away win', pred.pAway, pred.predicted === 'A'], ['Over 1.5', pred.pO15, pred.recOver15], ['Over 2.5', pred.pO25, pred.recOver25], ['Over 3.5', pred.pO35, pred.recOver35], ['Both teams score', pred.pBtts, pred.recBtts]] as [string, number | null, boolean][]).map(([label, v, star]) => (
                      <div key={label}>
                        <div className="flex justify-between text-sm"><span>{label}{star && <span className="ml-1 text-accent-green text-xs">★ pick</span>}</span><span className="tabular-nums font-semibold">{v !== null ? `${Math.round(v)}%` : '–'}</span></div>
                        <div className="h-1.5 rounded bg-glass-light mt-1 overflow-hidden"><div className={`h-full ${star ? 'bg-accent-green' : 'bg-accent-cyan/60'}`} style={{ width: `${v ?? 0}%` }} /></div>
                      </div>
                    ))}
                    {pred.confidence !== null && <p className="text-[11px] text-text-muted">Model confidence {Math.round(pred.confidence * 100)}%</p>}
                  </div>
                ) : <p className="text-sm text-text-muted">No model prediction for this match.</p>}
              </div>
            </div>
          )}

          {tab === 'timeline' && (
            <ul className="space-y-1.5">
              {(detail?.incidents ?? []).length === 0 && <li className="text-sm text-text-muted text-center py-6">{loading ? 'Loading…' : 'No events yet.'}</li>}
              {(detail?.incidents ?? []).map((i, idx) => {
                const icon = i.type === 'goal' ? '⚽' : i.type === 'card' ? (i.detail === 'red' || i.detail === 'yellowRed' ? '🟥' : '🟨') : i.type === 'substitution' ? '🔁' : i.type === 'varDecision' ? '📺' : '⏱️';
                const min = `${i.minute}${i.addedTime ? `+${i.addedTime}` : ''}'`;
                return (
                  <li key={idx} className={`flex items-center gap-2 text-sm ${i.isHome === false ? 'flex-row-reverse text-right' : ''}`}>
                    <span className="w-10 shrink-0 text-xs font-mono text-text-muted text-center">{min}</span>
                    <span>{icon}</span>
                    <span className="truncate">{i.player ?? i.detail ?? i.type}{i.type === 'goal' && i.score ? ` (${i.score[0]}-${i.score[1]})` : ''}</span>
                  </li>
                );
              })}
            </ul>
          )}

          {tab === 'h2h' && (
            detail?.h2h ? (
              <div className="space-y-4">
                <div className="grid grid-cols-3 text-center gap-2">
                  <div className="stat-card"><p className="stat-label">{m.home}</p><p className="text-xl font-bold text-accent-cyan">{detail.h2h.homeWins}</p></div>
                  <div className="stat-card"><p className="stat-label">Draws</p><p className="text-xl font-bold">{detail.h2h.draws}</p></div>
                  <div className="stat-card"><p className="stat-label">{m.away}</p><p className="text-xl font-bold text-accent-amber">{detail.h2h.awayWins}</p></div>
                </div>
                {detail.h2h.avgGoals !== null && <p className="text-sm text-text-secondary text-center">Average goals: <b>{detail.h2h.avgGoals.toFixed(2)}</b> in {detail.h2h.total} matches</p>}
                <ul className="divide-y divide-glass-light">
                  {detail.h2h.recent.map((r, i) => (
                    <li key={i} className="py-2 flex items-center justify-between text-sm gap-2">
                      <span className="text-xs text-text-muted w-20 shrink-0">{new Date(r.date).toLocaleDateString()}</span>
                      <span className="truncate flex-1 text-right">{r.home}</span>
                      <span className="font-bold tabular-nums px-2">{r.score}</span>
                      <span className="truncate flex-1">{r.away}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : <p className="text-sm text-text-muted text-center py-6">{loading ? 'Loading…' : 'No head-to-head history.'}</p>
          )}

          {tab === 'filters' && filterHits && (
            <ul className="space-y-3">
              {filterHits.map((h) => (
                <li key={h.name} className="glass-card p-3">
                  <p className="font-semibold text-accent-green mb-1">🎯 {h.name}</p>
                  <ul className="text-xs text-text-secondary space-y-0.5">
                    {h.result.matched.map((c) => <li key={c}>✓ {c}</li>)}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function XgLine({ points }: { points: { m: number; home: number; away: number }[] }) {
  const w = 600, h = 120;
  const maxM = Math.max(90, ...points.map((p) => p.m));
  const maxX = Math.max(1, ...points.map((p) => Math.max(p.home, p.away)));
  const path = (key: 'home' | 'away') =>
    `M0,${h} ` + points.map((p) => `L${(p.m / maxM) * w},${h - (p[key] / maxX) * (h - 6)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28" preserveAspectRatio="none">
      <path d={path('home')} fill="none" className="stroke-accent-cyan" strokeWidth="2.5" />
      <path d={path('away')} fill="none" className="stroke-accent-amber" strokeWidth="2.5" />
    </svg>
  );
}
