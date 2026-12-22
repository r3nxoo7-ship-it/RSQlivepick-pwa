'use client';

import { useEffect, useState } from 'react';
import { FORM_FIELDS, formLetters, type TeamForm } from '@/lib/form';

const ROWS: (keyof typeof FORM_FIELDS)[] = ['btts', 'over_15', 'over_25', 'over_35', 'scored', 'conceded', 'goal_1h', 'wins', 'clean_sheets', 'failed_to_score'];

/** Last-10 form of both teams, side by side. */
export default function FormPanel({ homeId, awayId, home, away }: { homeId: number; awayId: number; home: string; away: string }) {
  const [data, setData] = useState<{ home: TeamForm | null; away: TeamForm | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/api/form?home=${homeId}&away=${awayId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Form is not available right now.'))))
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [homeId, awayId]);

  if (error) return <p className="text-sm text-text-muted text-center py-6">{error}</p>;
  if (!data) return <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-7 rounded" />)}</div>;

  const letters = (f: TeamForm | null) => (f ? formLetters(f) : []);
  const chip = (r: string, i: number) => (
    <span key={i} className={`w-5 h-5 grid place-items-center rounded text-[10px] font-bold ${r === 'W' ? 'bg-accent-green/80 text-black' : r === 'D' ? 'bg-white/20' : 'bg-accent-red/80'}`}>{r}</span>
  );
  const cell = (f: TeamForm | null, k: keyof typeof FORM_FIELDS) => {
    if (!f) return <span className="text-text-muted">–</span>;
    const v = f[FORM_FIELDS[k].field];
    const strong = v / f.n >= 0.8;
    return <span className={`tabular-nums ${strong ? 'text-accent-green font-semibold' : ''}`}>{v}/{f.n}</span>;
  };

  return (
    <div className="space-y-4">
      <p className="text-xs text-text-muted">Last 10 matches of each team, all competitions. Green = 8 of 10 or more.</p>
      <div className="grid grid-cols-2 gap-3">
        {([['home', home, data.home], ['away', away, data.away]] as const).map(([side, name, f]) => (
          <div key={side} className="min-w-0">
            <p className={`text-sm font-semibold truncate ${side === 'home' ? 'text-accent-cyan' : 'text-accent-amber'}`}>{name}</p>
            <div className="flex flex-wrap gap-0.5 mt-1">{letters(f).map(chip)}</div>
            {f && <p className="text-[11px] text-text-muted mt-1">Goals {f.gf}-{f.ga} · {(f.gf / f.n).toFixed(1)} scored a game</p>}
          </div>
        ))}
      </div>
      <div className="rounded-xl bg-white/[0.03] divide-y divide-white/5">
        {ROWS.map((k) => (
          <div key={k} className="grid grid-cols-[1fr_auto_auto] gap-4 px-3 py-2 text-sm items-center">
            <span className="text-text-secondary">{FORM_FIELDS[k].label}</span>
            <span className="w-12 text-right">{cell(data.home, k)}</span>
            <span className="w-12 text-right">{cell(data.away, k)}</span>
          </div>
        ))}
      </div>
      {([['home', home, data.home], ['away', away, data.away]] as const).map(([side, name, f]) => f && (
        <details key={side} className="text-xs">
          <summary className="cursor-pointer text-text-muted">{name}: match list</summary>
          <ul className="mt-2 space-y-1">
            {f.matches.map((x, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="truncate">{new Date(x.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} · {x.home ? 'vs' : '@'} {x.opponent}</span>
                <span className="tabular-nums shrink-0">{x.gf}-{x.ga}{x.htgf !== null ? <span className="text-text-muted"> ({x.htgf}-{x.htga})</span> : null}</span>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
