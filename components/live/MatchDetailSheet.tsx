'use client';

import { useEffect, useState } from 'react';
import { X, RefreshCw } from 'lucide-react';
import type { MatchDetail, MatchRow, SideStats } from '@/lib/match-types';
import type { EvalResult } from '@/lib/filters/engine';
import { MomentumChart, XgChart, type MomentumMarker } from './Momentum';
import FormPanel from './FormPanel';
import { minuteLabel } from './MatchList';
import Link from 'next/link';
import type { Pick } from '@/lib/supabase';
import { useFilterRules } from '@/lib/rules-cache';
import { pickResult } from '@/lib/pick-view';
import { describeJudge } from '@/lib/judge';
import { AlertAt, ResultBadge, Vote } from '@/components/match/PickRow';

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

type Tab = 'picks' | 'momentum' | 'stats' | 'odds' | 'timeline' | 'h2h' | 'form';

export default function MatchDetailSheet({
  match, onClose, filterHits, picks, onPicksChange, initialDetail, initialTab,
}: {
  match: MatchRow;
  onClose: () => void;
  filterHits?: { name: string; result: EvalResult }[];
  /** your saved picks on this match (null while loading) */
  picks?: Pick[] | null;
  onPicksChange?: (p: Pick[]) => void;
  initialDetail?: MatchDetail | null;
  initialTab?: Tab;
}) {
  const [detail, setDetail] = useState<MatchDetail | null>(initialDetail ?? null);
  const { rules } = useFilterRules();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>(initialTab ?? (match.status === 'upcoming' && match.homeId ? 'form' : 'momentum'));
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
    if (initialDetail) setLoading(false); else load();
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

  const formTab = m.homeId && m.awayId ? [{ id: 'form' as Tab, label: 'Form' }] : [];
  const upcoming = m.status === 'upcoming';
  // Same rule as the list: a filter matching right now that already has a saved pick counts once.
  const savedNames = new Set((picks ?? []).map((p) => p.filter_name));
  const pickCount = (picks?.length ?? 0) + (filterHits ?? []).filter((h) => !savedNames.has(h.name)).length;
  const tabs: { id: Tab; label: string }[] = [
    ...(pickCount || initialTab === 'picks' ? [{ id: 'picks' as Tab, label: `Your picks${picks ? ` (${pickCount})` : ''}` }] : []),
    ...(upcoming ? formTab : []),
    { id: 'momentum', label: 'Momentum' },
    { id: 'stats', label: 'Stats' },
    { id: 'odds', label: 'Odds & model' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'h2h', label: 'H2H' },
    ...(upcoming ? [] : formTab),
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

        <nav className="shrink-0 flex gap-1 px-2 pt-2 overflow-x-auto no-scrollbar border-b border-glass-light">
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
          {error && tab !== 'picks' && <p className="text-sm text-accent-red mb-3">{error}</p>}

          {tab === 'picks' && (
            <PicksTab picks={picks ?? null} hits={filterHits} rules={rules} ht={m.ht} onChange={(p) => onPicksChange?.((picks ?? []).map((x) => (x.id === p.id ? p : x)))} />
          )}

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
              <MomentumChart values={detail?.match.momentum ?? match.momentum} home={m.home} away={m.away} markers={markers} pressure={match.pressure ?? detail?.match.pressure} finished={m.status === 'finished'} />
              {detail && detail.xgTimeline.length > 0 && (
                <XgChart
                  points={detail.xgTimeline}
                  home={m.home}
                  away={m.away}
                  score={m.score}
                  goals={markers.filter((k) => k.kind === 'goal')}
                />
              )}
            </div>
          )}

          {tab === 'odds' && (
            <div className="space-y-5">
              <KeyProbabilities pred={pred} odds={odds} />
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

          {tab === 'form' && m.homeId && m.awayId && (
            <FormPanel homeId={m.homeId} awayId={m.awayId} home={m.home} away={m.away} />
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

        </div>
      </div>
    </div>
  );
}


type Rules = Map<string, import('@/lib/confidence').JudgeRule | null>;

function PicksTab({ picks, hits, rules, ht, onChange }: {
  picks: Pick[] | null;
  hits?: { name: string; result: EvalResult }[];
  rules: Rules;
  ht: [number, number] | null;
  onChange: (p: Pick) => void;
}) {
  if (picks === null) return <p className="text-sm text-text-muted text-center py-6">Loading your picks…</p>;
  const saved = new Set(picks.map((p) => p.filter_name));
  const fresh = (hits ?? []).filter((h) => !saved.has(h.name));
  if (!picks.length && !fresh.length) return <p className="text-sm text-text-muted text-center py-6">None of your filters picked this match.</p>;
  return (
    <div className="space-y-3">
      {picks.length > 0 && (
        <ul className="rounded-xl border border-white/10 divide-y divide-white/5 overflow-hidden">
          {picks.map((p) => {
            const rule = rules.get(p.filter_id) ?? null;
            const r = pickResult(p, rule);
            const pht = p.ht_score_home !== null && p.ht_score_home !== undefined && p.ht_score_away !== null && p.ht_score_away !== undefined ? `${p.ht_score_home}-${p.ht_score_away}` : ht ? `${ht[0]}-${ht[1]}` : null;
            const ft = p.final_score_home !== null && p.final_score_away !== null ? `${p.final_score_home}-${p.final_score_away}` : null;
            return (
              <li key={p.id} className="p-3 flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <Link href={`/dashboard/filters/${p.filter_id}`} className="block text-sm font-semibold text-accent-cyan truncate hover:underline">{p.filter_name}</Link>
                  <p className="text-[11px] text-text-secondary mt-0.5 flex flex-wrap gap-x-2">
                    <span>Alert <AlertAt p={p} /></span>
                    {pht && <span>HT <b className="tabular-nums">{pht}</b></span>}
                    {ft && <span>FT <b className="tabular-nums text-text-primary">{ft}</b></span>}
                  </p>
                  {rule && <p className="text-[10px] text-text-muted mt-0.5">{describeJudge(rule)}</p>}
                </div>
                <ResultBadge r={r} />
                <Vote p={p} onChange={onChange} />
              </li>
            );
          })}
        </ul>
      )}
      {fresh.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-text-muted">Matching right now</p>
          {fresh.map((h) => (
            <div key={h.name} className="rounded-xl border border-accent-green/30 bg-accent-green/5 p-3">
              <p className="font-semibold text-accent-green text-sm mb-1">🎯 {h.name}</p>
              <ul className="text-xs text-text-secondary space-y-0.5">
                {h.result.matched.map((c) => <li key={c}>✓ {c}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Model chance vs the bookmaker's implied chance; "value" when the model is clearly higher. */
function KeyProbabilities({ pred, odds }: { pred: MatchRow['prediction']; odds: MatchRow['odds'] }) {
  if (!pred && !odds) return null;
  const items: [string, number | null, number | null][] = [
    ['Home', pred?.pHome ?? null, odds?.home ?? null],
    ['Draw', pred?.pDraw ?? null, odds?.draw ?? null],
    ['Away', pred?.pAway ?? null, odds?.away ?? null],
    ['Over 1.5', pred?.pO15 ?? null, odds?.o15 ?? null],
    ['Over 2.5', pred?.pO25 ?? null, odds?.o25 ?? null],
    ['Over 3.5', pred?.pO35 ?? null, odds?.o35 ?? null],
    ['Both score', pred?.pBtts ?? null, odds?.bttsYes ?? null],
  ];
  const shown = items.filter(([, p, o]) => p !== null || o !== null);
  if (!shown.length) return null;
  return (
    <div>
      <p className="text-xs text-text-muted mb-2">Key probabilities · model vs bookmaker</p>
      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {shown.map(([label, p, o]) => {
          const implied = o ? 100 / o : null;
          const edge = p !== null && implied !== null ? p - implied : null;
          const value = edge !== null && edge >= 5;
          const tone = p === null ? 'border-white/10' : p >= 70 ? 'border-accent-green/50' : p >= 50 ? 'border-accent-amber/40' : 'border-white/10';
          return (
            <div key={label} className={`rounded-lg border ${tone} bg-white/[0.03] p-2`}>
              <p className="text-[10px] text-text-muted truncate">{label}</p>
              <p className="text-lg font-bold tabular-nums leading-tight">{p !== null ? `${Math.round(p)}%` : '–'}</p>
              <p className="text-[10px] text-text-muted tabular-nums">{implied !== null ? `Book ${Math.round(implied)}%` : 'Book –'}</p>
              <div className="flex items-center justify-between mt-0.5">
                <span className="text-xs font-semibold text-accent-amber tabular-nums">{o ? o.toFixed(2) : ''}</span>
                {value && <span className="text-[9px] font-bold px-1 rounded bg-accent-green/20 text-accent-green">VALUE +{Math.round(edge as number)}</span>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
