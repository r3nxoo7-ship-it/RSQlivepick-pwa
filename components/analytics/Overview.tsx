'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Download } from 'lucide-react';

// Analytics overview: one request (the filter report) turned into the numbers that matter:
// results per day, by alert minute, when goals come, best/weak filters and leagues.

interface Band { label: string; n: number; w: number }
interface FRow {
  id: string; name: string; active: boolean; picks: number; finished: number; pending: number; wins: number; losses: number;
  rated: number; timing: { early: number; earlyGoalBeforeHt: number; earlyGoal2h: number; late: number; lateGoal: number };
  noMore: number; bands: Band[];
}
interface Report { picks: number; filters: FRow[]; daily: { day: string; n: number; w: number; l: number }[]; leagues: { name: string; n: number; w: number; l: number }[] }

type Range = '7d' | '30d' | '90d' | 'all';
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const tone = (p: number | null) => (p === null ? 'text-text-muted' : p >= 65 ? 'text-accent-green' : p >= 50 ? 'text-accent-amber' : 'text-accent-red');
const fill = (p: number | null) => (p === null ? 'bg-white/20' : p >= 65 ? 'bg-accent-green' : p >= 50 ? 'bg-accent-amber' : 'bg-accent-red');

function Tile({ label, value, sub, cls = '' }: { label: string; value: string; sub?: string; cls?: string }) {
  return (
    <div className="glass-card !p-3">
      <p className="text-[11px] text-text-muted">{label}</p>
      <p className={`text-2xl font-bold tabular-nums leading-tight ${cls}`}>{value}</p>
      {sub && <p className="text-[11px] text-text-muted">{sub}</p>}
    </div>
  );
}

function RateBars({ rows }: { rows: { label: string; w: number; l: number; n?: number }[] }) {
  return (
    <div className="space-y-1.5">
      {rows.map((r) => {
        const p = pct(r.w, r.w + r.l);
        return (
          <div key={r.label} className="flex items-center gap-2 text-xs" title={`${r.label}: ${r.w} won, ${r.l} lost`}>
            <span className="w-28 sm:w-40 truncate text-text-secondary">{r.label}</span>
            <div className="flex-1 h-2 rounded bg-white/[0.06] overflow-hidden"><div className={`h-full rounded ${fill(p)}`} style={{ width: `${p ?? 0}%` }} /></div>
            <span className={`w-10 text-right tabular-nums font-semibold ${tone(p)}`}>{p === null ? '–' : `${p}%`}</span>
            <span className="w-12 text-right tabular-nums text-text-muted">{r.w + r.l}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function Overview({ userId, onOpenFilter }: { userId: string; onOpenFilter: (name: string) => void }) {
  const [range, setRange] = useState<Range>('30d');
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    setData(null); setError(null);
    fetch(`/api/analytics/filter-report?user_id=${userId}&range=${range}`)
      .then((r) => r.json().then((d) => (r.ok ? d : Promise.reject(new Error(d.error ?? 'Not available')))))
      .then(setData)
      .catch((e) => setError(e.message));
  }, [userId, range]);

  const sum = useMemo(() => {
    if (!data) return null;
    const f = data.filters;
    const w = f.reduce((a, r) => a + r.wins, 0), l = f.reduce((a, r) => a + r.losses, 0);
    const finished = f.reduce((a, r) => a + r.finished, 0), open = f.reduce((a, r) => a + r.pending, 0);
    const rated = f.reduce((a, r) => a + r.rated, 0);
    const bands = new Map<string, { w: number; n: number }>();
    const t = { early: 0, eh: 0, e2: 0, late: 0, lg: 0, noMore: 0 };
    for (const r of f) {
      for (const b of r.bands) { const x = bands.get(b.label) ?? { w: 0, n: 0 }; x.w += b.w; x.n += b.n; bands.set(b.label, x); }
      t.early += r.timing.early; t.eh += r.timing.earlyGoalBeforeHt; t.e2 += r.timing.earlyGoal2h; t.late += r.timing.late; t.lg += r.timing.lateGoal; t.noMore += r.noMore;
    }
    const decided = f.filter((r) => r.wins + r.losses >= 20).map((r) => ({ ...r, rate: pct(r.wins, r.wins + r.losses) as number }));
    const best = [...decided].sort((a, b) => b.rate - a.rate).slice(0, 6);
    const weak = [...decided].filter((r) => r.active).sort((a, b) => a.rate - b.rate).slice(0, 6);
    const lg = data.leagues.map((x) => ({ ...x, rate: pct(x.w, x.w + x.l) as number }));
    const bestL = [...lg].sort((a, b) => b.rate - a.rate).slice(0, 6);
    const weakL = [...lg].sort((a, b) => a.rate - b.rate).slice(0, 6);
    return { w, l, finished, open, rated, bands: [...bands.entries()].map(([label, v]) => ({ label, w: v.w, l: v.n - v.w })), t, best, weak, bestL, weakL };
  }, [data]);

  const exportCsv = () => {
    if (!data) return;
    const head = ['Filter', 'Active', 'Picks', 'Finished', 'Won', 'Lost', 'Win rate %', 'Goal before HT % (alerts <45\')', 'Goal after alert % (alerts 45\'+)'];
    const lines = data.filters.map((r) => [r.name, r.active ? 'yes' : 'no', r.picks, r.finished, r.wins, r.losses, pct(r.wins, r.wins + r.losses) ?? '', pct(r.timing.earlyGoalBeforeHt, r.timing.early) ?? '', pct(r.timing.lateGoal, r.timing.late) ?? '']);
    const csv = [head, ...lines].map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `rsq-filters-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  const maxDay = Math.max(1, ...(data?.daily ?? []).map((d) => d.n));
  const days = (data?.daily ?? []).slice(range === '7d' ? -7 : -30);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {([['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['all', 'All time']] as [Range, string][]).map(([id, label]) => (
          <button key={id} onClick={() => setRange(id)} className={`chip ${range === id ? 'chip-on' : ''}`}>{label}</button>
        ))}
        <button onClick={exportCsv} disabled={!data} className="chip ml-auto !text-text-secondary"><Download className="w-3.5 h-3.5" /> CSV</button>
      </div>

      {error && <div className="glass-card p-4 text-sm text-accent-red">{error}</div>}
      {!data || !sum ? (
        !error && <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-20 rounded-xl" />)}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Tile label="Picks" value={data.picks.toLocaleString('en-GB')} sub={`${sum.finished.toLocaleString('en-GB')} finished`} />
            <Tile label="Win rate" value={pct(sum.w, sum.w + sum.l) === null ? '–' : `${pct(sum.w, sum.w + sum.l)}%`} sub={`${sum.w} won · ${sum.l} lost`} cls={tone(pct(sum.w, sum.w + sum.l))} />
            <Tile label="Open now" value={String(sum.open)} sub="waiting for full time" cls={sum.open ? 'text-accent-amber' : ''} />
            <Tile label="Rated" value={pct(sum.rated, sum.finished) === null ? '–' : `${pct(sum.rated, sum.finished)}%`} sub="of finished picks (you or auto)" />
          </div>

          {days.length > 1 && (
            <section className="glass-card !p-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-semibold">Picks per day</h3>
                <span className="text-[11px] text-text-muted">bar = picks · colour = win rate</span>
              </div>
              <div className="flex items-end gap-[2px] h-28">
                {days.map((d) => {
                  const p = pct(d.w, d.w + d.l);
                  return (
                    <div key={d.day} className="flex-1 h-full flex flex-col justify-end group relative" title={`${new Date(d.day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}: ${d.n} picks · ${d.w} won · ${d.l} lost${p !== null ? ` · ${p}%` : ''}`}>
                      <div className={`rounded-t ${fill(p)} opacity-80 group-hover:opacity-100`} style={{ height: `${Math.max(3, (d.n / maxDay) * 100)}%` }} />
                    </div>
                  );
                })}
              </div>
              <div className="flex justify-between text-[10px] text-text-muted mt-1">
                <span>{new Date(days[0].day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
                <span>{new Date(days[days.length - 1].day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
              </div>
            </section>
          )}

          <div className="grid lg:grid-cols-2 gap-3">
            <section className="glass-card !p-3">
              <h3 className="text-sm font-semibold mb-2">Win rate by alert minute</h3>
              <RateBars rows={sum.bands.filter((b) => b.w + b.l > 0)} />
            </section>
            <section className="glass-card !p-3">
              <h3 className="text-sm font-semibold mb-2">When the goals came</h3>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['Goal before half-time', pct(sum.t.eh, sum.t.early), `alerts before 45' · ${sum.t.early}`],
                  ['Goal in 2nd half', pct(sum.t.e2, sum.t.early), `same alerts`],
                  ['Goal after a late alert', pct(sum.t.lg, sum.t.late), `alerts from 45' · ${sum.t.late}`],
                  ['No more goals', pct(sum.t.noMore, sum.finished), `of ${sum.finished} finished`],
                ] as [string, number | null, string][]).map(([label, v, sub]) => (
                  <div key={label} className="rounded-lg bg-white/[0.04] p-2.5">
                    <p className="text-xl font-bold tabular-nums">{v === null ? '–' : `${v}%`}</p>
                    <p className="text-[11px] text-text-secondary leading-tight">{label}</p>
                    <p className="text-[10px] text-text-muted">{sub}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <div className="grid lg:grid-cols-2 gap-3">
            {([['Best filters', sum.best], ['Weakest active filters', sum.weak]] as const).map(([title, list]) => (
              <section key={title} className="glass-card !p-3">
                <h3 className="text-sm font-semibold mb-1">{title}</h3>
                <p className="text-[11px] text-text-muted mb-2">20+ finished picks · tap for the detail</p>
                {list.length ? (
                  <ul className="divide-y divide-white/5">
                    {list.map((r) => (
                      <li key={r.id}>
                        <button onClick={() => onOpenFilter(r.name)} className="w-full flex items-center gap-2 py-1.5 text-left hover:bg-white/[0.03]">
                          <span className="flex-1 min-w-0 truncate text-sm">{r.name}</span>
                          <span className="text-[11px] text-text-muted tabular-nums">{r.wins}W {r.losses}L</span>
                          <span className={`w-11 text-right text-sm font-bold tabular-nums ${tone(r.rate)}`}>{r.rate}%</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-xs text-text-muted">Not enough finished picks in this period.</p>}
              </section>
            ))}
          </div>

          {(sum.bestL.length > 0) && (
            <div className="grid lg:grid-cols-2 gap-3">
              <section className="glass-card !p-3">
                <h3 className="text-sm font-semibold mb-2">Leagues where your filters win most</h3>
                <RateBars rows={sum.bestL.map((x) => ({ label: x.name, w: x.w, l: x.l }))} />
              </section>
              <section className="glass-card !p-3">
                <h3 className="text-sm font-semibold mb-2">Leagues where they lose most</h3>
                <RateBars rows={sum.weakL.map((x) => ({ label: x.name, w: x.w, l: x.l }))} />
                <p className="text-[10px] text-text-muted mt-2">Leagues with 15+ finished picks. Exclude weak ones in a filter&apos;s league settings.</p>
              </section>
            </div>
          )}

          <Link href="/dashboard/history" className="glass-card !p-3 flex items-center justify-between hover:bg-white/[0.03]">
            <span className="text-sm"><b>Pick history</b> <span className="text-text-muted">· every match, live score, rate picks</span></span>
            <ArrowRight className="w-4 h-4 text-accent-cyan" />
          </Link>
        </>
      )}
    </div>
  );
}
