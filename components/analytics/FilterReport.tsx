'use client';

import { minOddsFor } from '@/lib/value-bet';
import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { describeJudge, type JudgeRule } from '@/lib/judge';
import { useMatchSheet } from '@/components/match/MatchSheetProvider';
import { useLiveMap } from '@/lib/live-store';

interface Recent {
  at: string; matchId?: string; home: string; away: string; league: string; minute: number | null;
  score: [number, number]; ht: [number, number] | null; ft: [number, number] | null;
  outcome: 'win' | 'loss' | 'pending' | 'skip'; vote: boolean | null; manual: boolean;
}
interface Row {
  id: string; name: string; active: boolean; telegram: boolean; created: string; prematch: boolean; rule: JudgeRule | null;
  savedRate: number | null; picks: number; finished: number; pending: number; wins: number; losses: number;
  rated: number; ratedPos: number; avgGoalsAfter: number | null; noMore: number;
  timing: { early: number; earlyGoalBeforeHt: number; earlyGoal2h: number; late: number; lateGoal: number; withHt: number };
  bands: { label: string; n: number; w: number }[]; recent: Recent[];
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const rateColor = (p: number | null) => (p === null ? 'text-text-muted' : p >= 70 ? 'text-accent-green' : p >= 55 ? 'text-accent-amber' : 'text-accent-red');

/** Every filter with its results (judged by its own rule) and, when opened, HT/FT detail. */
export default function FilterReport({ userId, initialQuery = '' }: { userId: string; initialQuery?: string }) {
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState(initialQuery);
  const [sort, setSort] = useState<'picks' | 'rate' | 'new'>('picks');
  const [onlyActive, setOnlyActive] = useState(!initialQuery);

  useEffect(() => {
    if (!userId) return;
    setRows(null);
    setError(null);
    fetch(`/api/analytics/filter-report?user_id=${userId}&range=${range}`)
      .then((r) => r.json().then((d) => (r.ok ? d : Promise.reject(new Error(d.error ?? 'Report not available')))))
      .then((d) => {
        setRows(d.filters);
        if (initialQuery) { const hit = (d.filters as Row[]).find((r) => r.name === initialQuery); if (hit) setOpen(hit.id); }
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, range]);

  const list = useMemo(() => {
    let l = (rows ?? []).filter((r) => (!onlyActive || r.active) && r.name.toLowerCase().includes(q.trim().toLowerCase()));
    const rate = (r: Row) => pct(r.wins, r.wins + r.losses) ?? -1;
    l = [...l].sort((a, b) => (sort === 'rate' ? rate(b) - rate(a) : sort === 'new' ? b.created.localeCompare(a.created) : b.picks - a.picks));
    return l;
  }, [rows, q, sort, onlyActive]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[10rem]">
          <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search filter" className="input-field !py-2 !pl-8 text-sm w-full" />
        </label>
        <select value={range} onChange={(e) => setRange(e.target.value as typeof range)} className="input-field !py-2 !w-auto text-sm" aria-label="Period">
          <option value="7d">7 days</option><option value="30d">30 days</option><option value="90d">90 days</option><option value="all">All time</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="input-field !py-2 !w-auto text-sm" aria-label="Sort">
          <option value="picks">Most picks</option><option value="rate">Best win rate</option><option value="new">Newest</option>
        </select>
        <button onClick={() => setOnlyActive(!onlyActive)} className={`chip ${onlyActive ? 'chip-on' : ''}`}>Active only</button>
      </div>
      <p className="text-[11px] text-text-muted">Win rate = finished picks judged by each filter&apos;s own rule (your normal goal rule unless the filter has one). Tap a filter for half-time / full-time detail.</p>

      {error && <div className="glass-card p-4 text-sm text-accent-red">{error}</div>}
      {!rows && !error && <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-14 rounded-xl" />)}</div>}

      <div className="space-y-2">
        {list.map((r) => {
          const rate = pct(r.wins, r.wins + r.losses);
          const isNew = Date.now() - Date.parse(r.created) < 14 * 86_400_000;
          return (
            <div key={r.id} className="rounded-xl border border-white/10 bg-white/[0.03] overflow-hidden">
              <button onClick={() => setOpen(open === r.id ? null : r.id)} className="w-full text-left p-3 hover:bg-white/5 transition">
                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold truncate">{r.name}</span>
                      {isNew && <span className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded bg-accent-cyan/15 text-accent-cyan">NEW</span>}
                      {r.prematch && <span className="shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded bg-accent-amber/15 text-accent-amber">PRE-MATCH</span>}
                      {!r.active && <span className="shrink-0 text-[9px] px-1.5 py-0.5 rounded bg-white/10 text-text-muted">OFF</span>}
                    </div>
                    <div className="text-[11px] text-text-muted mt-0.5 truncate">
                      {r.picks} pick{r.picks === 1 ? '' : 's'} · {r.finished} finished{r.pending ? ` · ${r.pending} open` : ''}
                      {r.rule ? ` · ${describeJudge(r.rule)}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className={`text-lg font-bold tabular-nums ${rateColor(rate)}`}>{rate === null ? '–' : `${rate}%`}</div>
                    <div className="text-[10px] text-text-muted">{r.wins + r.losses ? `${r.wins}/${r.wins + r.losses}` : r.picks ? 'waiting' : 'no picks yet'}</div>
                    {rate !== null && rate > 0 && rate < 95 && r.wins + r.losses >= 20 && (
                      <div className="text-[10px] text-accent-amber tabular-nums" title="Lowest odds worth taking: break-even (1 ÷ win rate) plus a 7% margin">
                        odds {minOddsFor(rate, r.wins + r.losses)?.toFixed(2)}+
                      </div>
                    )}
                  </div>
                  <ChevronDown className={`w-4 h-4 text-text-muted transition-transform shrink-0 ${open === r.id ? 'rotate-180' : ''}`} />
                </div>
              </button>
              {open === r.id && <Detail r={r} />}
            </div>
          );
        })}
        {rows && list.length === 0 && <div className="glass-card p-6 text-center text-sm text-text-secondary">No filter matches.</div>}
      </div>
    </div>
  );
}

function Detail({ r }: { r: Row }) {
  const t = r.timing;
  const { openMatch } = useMatchSheet();
  const live = useLiveMap(r.recent.some((p) => !p.ft));
  const tile = (label: string, v: number | null, sub: string) => (
    <div className="rounded-lg bg-white/[0.04] p-2.5">
      <div className={`text-base font-bold tabular-nums ${rateColor(v)}`}>{v === null ? '–' : `${v}%`}</div>
      <div className="text-[11px] text-text-secondary leading-tight">{label}</div>
      <div className="text-[10px] text-text-muted">{sub}</div>
    </div>
  );
  return (
    <div className="border-t border-white/10 p-3 space-y-4">
      {r.finished === 0 ? (
        <p className="text-sm text-text-muted">No finished picks in this period yet. Results show here once matches end.</p>
      ) : (
        <>
          <div>
            <p className="text-xs text-text-muted mb-2">When the goals came after the alert</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {t.early > 0 && tile('Goal before half-time', pct(t.earlyGoalBeforeHt, t.early), `alerts before 45' · ${t.early}`)}
              {t.early > 0 && tile('Goal in 2nd half', pct(t.earlyGoal2h, t.early), `same alerts · ${t.early}`)}
              {t.late > 0 && tile('Goal after alert', pct(t.lateGoal, t.late), `alerts from 45' · ${t.late}`)}
              {tile('No more goals', pct(r.noMore, r.finished), `${r.avgGoalsAfter?.toFixed(1) ?? '–'} goals after, on average`)}
            </div>
          </div>

          <div>
            <p className="text-xs text-text-muted mb-2">Win rate by alert minute</p>
            <div className="space-y-1">
              {r.bands.filter((b) => b.n > 0).map((b) => {
                const p = pct(b.w, b.n)!;
                return (
                  <div key={b.label} className="flex items-center gap-2 text-[11px]">
                    <span className="w-12 text-text-muted tabular-nums">{b.label}</span>
                    <div className="flex-1 h-2 rounded-full bg-white/10 overflow-hidden"><div className={`h-full ${p >= 70 ? 'bg-accent-green' : p >= 55 ? 'bg-accent-amber' : 'bg-accent-red'}`} style={{ width: `${p}%` }} /></div>
                    <span className={`w-10 text-right tabular-nums ${rateColor(p)}`}>{p}%</span>
                    <span className="w-10 text-right text-text-muted tabular-nums">{b.n}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {r.recent.length > 0 && (
        <div>
          <p className="text-xs text-text-muted mb-2">Latest picks · score at alert → HT → FT · tap one for the match</p>
          <div className="divide-y divide-white/5 text-[12px]">
            {r.recent.map((p, i) => {
              const lr = !p.ft && p.matchId ? live.get(String(p.matchId)) : undefined;
              const now = lr?.score ? `${lr.status === 'ht' ? 'HT' : lr.status === 'live' ? `${lr.minute ?? ''}'` : 'FT'} ${lr.score[0]}-${lr.score[1]}` : null;
              return (
              <button key={i} onClick={() => p.matchId && openMatch(p.matchId, { tab: 'picks' })} className="w-full text-left flex items-center gap-2 py-1.5 hover:bg-white/[0.03]">
                <span className={`w-4 text-center font-bold ${p.outcome === 'win' ? 'text-accent-green' : p.outcome === 'loss' ? 'text-accent-red' : 'text-text-muted'}`}>
                  {p.outcome === 'win' ? '✓' : p.outcome === 'loss' ? '✗' : '·'}
                </span>
                <div className="flex-1 min-w-0">
                  <div className="truncate">{p.home} – {p.away}</div>
                  <div className="text-[10px] text-text-muted truncate">{new Date(p.at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · {p.league}</div>
                </div>
                <span className="shrink-0 tabular-nums text-text-muted">{r.prematch ? 'pre' : `${p.minute ?? '?'}'`} <b className="text-white">{p.score[0]}-{p.score[1]}</b></span>
                <span className="shrink-0 tabular-nums w-14 text-right">{p.ht ? `HT ${p.ht[0]}-${p.ht[1]}` : '–'}</span>
                <span className={`shrink-0 tabular-nums w-16 text-right font-semibold ${now && lr?.status !== 'finished' ? 'text-accent-green' : ''}`}>{p.ft ? `FT ${p.ft[0]}-${p.ft[1]}` : now ?? 'open'}</span>
              </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
