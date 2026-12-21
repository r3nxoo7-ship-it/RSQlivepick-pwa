'use client';

import { memo } from 'react';
import { Pin, Target } from 'lucide-react';
import type { MatchRow, SideStats } from '@/lib/match-types';
import type { ChangeKey } from '@/hooks/useLiveMatches';
import { MomentumSpark } from './Momentum';

const v = (n: number | null | undefined) => (n === null || n === undefined ? '–' : String(n));
const xg = (n: number | null | undefined) => (n === null || n === undefined ? '–' : n.toFixed(2));

export function minuteLabel(m: MatchRow) {
  if (m.status === 'ht') return 'HT';
  if (m.status === 'finished') return 'FT';
  if (m.status === 'postponed') return 'PST';
  if (m.status === 'cancelled') return 'CAN';
  if (m.status === 'upcoming') {
    return new Date(m.kickoff).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return m.minute !== null ? `${m.minute}'` : 'LIVE';
}

function Pair({ h, a, flash, title }: { h: string; a: string; flash?: boolean; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center justify-center gap-1 tabular-nums rounded px-1 ${flash ? 'flash' : ''}`}>
      <span className="text-accent-cyan">{h}</span>
      <span className="text-text-muted">-</span>
      <span className="text-accent-amber">{a}</span>
    </span>
  );
}

function PressureBar({ p }: { p: number | null }) {
  if (p === null) return <span className="text-text-muted">–</span>;
  const w = Math.min(Math.abs(p), 100) / 2;
  return (
    <span className="relative inline-block w-16 h-2 rounded bg-glass-medium align-middle" title={`${p > 0 ? 'Home' : 'Away'} pressure ${Math.abs(p)}`}>
      <span className="absolute top-0 bottom-0 left-1/2 w-px bg-white/30" />
      <span
        className={`absolute top-0 bottom-0 rounded ${p >= 0 ? 'bg-accent-cyan' : 'bg-accent-amber'}`}
        style={p >= 0 ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }}
      />
    </span>
  );
}

const statCells: { key: string; label: string; change?: ChangeKey; get: (h: SideStats, a: SideStats) => [string, string] }[] = [
  { key: 'xg', label: 'xG', change: 'xg', get: (h, a) => [xg(h.xg), xg(a.xg)] },
  { key: 'sot', label: 'On target', change: 'sot', get: (h, a) => [v(h.sot), v(a.sot)] },
  { key: 'shots', label: 'Shots', change: 'shots', get: (h, a) => [v(h.shots), v(a.shots)] },
  { key: 'corners', label: 'Corners', change: 'corners', get: (h, a) => [v(h.corners), v(a.corners)] },
  { key: 'da', label: 'Dang. att.', get: (h, a) => [v(h.finalThird), v(a.finalThird)] },
  { key: 'cards', label: 'Cards', change: 'cards', get: (h, a) => [`${h.yc ?? 0}${h.rc ? `+${h.rc}🟥` : ''}`, `${a.yc ?? 0}${a.rc ? `+${a.rc}🟥` : ''}`] },
  { key: 'poss', label: 'Poss. %', get: (h, a) => [h.poss !== null ? `${h.poss}` : '–', a.poss !== null ? `${a.poss}` : '–'] },
];

interface RowProps {
  m: MatchRow;
  changed?: Set<ChangeKey>;
  pinned: boolean;
  picks: string[];
  onOpen: (m: MatchRow) => void;
  onPin: (id: number) => void;
  showStats: boolean;
}

const Row = memo(function Row({ m, changed, pinned, picks, onOpen, onPin, showStats }: RowProps) {
  const picked = picks.length > 0;
  const live = m.status === 'live' || m.status === 'ht';
  const s = m.stats;
  const score = m.score ? m.score : null;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(m)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(m)}
      className={`group border-b border-glass-light hover:bg-glass-light cursor-pointer transition-colors ${picked ? 'bg-accent-green/5' : ''}`}
    >
      {/* main line: minute | teams | score | (desktop stats) */}
      <div className="grid grid-cols-[3rem_1fr_auto] xl:grid-cols-[3.25rem_minmax(12rem,1.6fr)_3.5rem_6.5rem_repeat(7,minmax(3.6rem,1fr))_2rem] items-center gap-x-2 px-2 py-2 text-sm">
        <span className={`text-center font-mono text-xs font-bold ${live ? 'text-accent-green' : 'text-text-muted'}`}>
          {live && m.status === 'live' && <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent-green mr-1 animate-pulse align-middle" />}
          {minuteLabel(m)}
        </span>

        <div className="min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            {picked && <Target className="w-3.5 h-3.5 text-accent-green shrink-0" aria-label={`${picks.length} filters matched`} />}
            <span className="truncate font-medium">{m.home}</span>
            {s && s.home.rc ? <span className="text-[10px] px-1 rounded bg-accent-red text-white">{s.home.rc}</span> : null}
          </div>
          <div className="flex items-center gap-1 min-w-0">
            <span className="truncate font-medium text-text-secondary">{m.away}</span>
            {s && s.away.rc ? <span className="text-[10px] px-1 rounded bg-accent-red text-white">{s.away.rc}</span> : null}
          </div>
          {picked && (
            <p className="text-[11px] text-accent-green truncate" title={picks.join('\n')}>
              🎯 {picks[0]}{picks.length > 1 ? ` +${picks.length - 1} more` : ''}
            </p>
          )}
        </div>

        <div className={`flex flex-col items-center font-bold tabular-nums rounded px-1 ${changed?.has('score') ? 'flash-goal' : ''}`}>
          <span>{score ? score[0] : ''}</span>
          <span>{score ? score[1] : ''}</span>
        </div>

        {/* desktop-only columns */}
        <div className="hidden xl:flex flex-col items-center gap-1">
          <MomentumSpark values={m.momentum} />
          <PressureBar p={m.pressure} />
        </div>
        {statCells.map((c) => (
          <span key={c.key} className="hidden xl:block text-center text-xs">
            {s ? <Pair h={c.get(s.home, s.away)[0]} a={c.get(s.home, s.away)[1]} flash={!!c.change && !!changed?.has(c.change)} /> : <span className="text-text-muted">–</span>}
          </span>
        ))}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onPin(m.id); }}
          className={`hidden xl:flex justify-center p-1 rounded hover:bg-glass-medium ${pinned ? 'text-accent-amber' : 'text-text-muted opacity-0 group-hover:opacity-100'}`}
          aria-label={pinned ? 'Unpin' : 'Pin to top'}
        >
          <Pin className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* mobile stats strip */}
      {showStats && (live || s) && (
        <div className="xl:hidden flex items-center gap-3 overflow-x-auto no-scrollbar px-2 pb-2 pl-[3.75rem] text-[11px]">
          <MomentumSpark values={m.momentum} width={64} height={20} />
          {s ? statCells.slice(0, 6).map((c) => {
            const [h, a] = c.get(s.home, s.away);
            return (
              <span key={c.key} className="shrink-0 flex flex-col items-center leading-tight">
                <span className="text-text-muted">{c.label}</span>
                <Pair h={h} a={a} flash={!!c.change && !!changed?.has(c.change)} />
              </span>
            );
          }) : <span className="text-text-muted">stats loading…</span>}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onPin(m.id); }}
            className={`shrink-0 p-1 ${pinned ? 'text-accent-amber' : 'text-text-muted'}`}
            aria-label={pinned ? 'Unpin' : 'Pin to top'}
          >
            <Pin className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
});

export function MatchListHeader() {
  return (
    <div className="hidden xl:grid grid-cols-[3.25rem_minmax(12rem,1.6fr)_3.5rem_6.5rem_repeat(7,minmax(3.6rem,1fr))_2rem] gap-x-2 px-2 py-2 text-[11px] uppercase tracking-wide text-text-muted border-b border-glass-medium sticky top-0 bg-primary/95 backdrop-blur z-10">
      <span className="text-center">Min</span>
      <span>Match</span>
      <span className="text-center">Score</span>
      <span className="text-center">Momentum</span>
      {statCells.map((c) => <span key={c.key} className="text-center">{c.label}</span>)}
      <span />
    </div>
  );
}

const NO_PICKS: string[] = [];

export interface Group { key: string; title: string; matches: MatchRow[] }

export function MatchList({
  groups, changes, pins, picks, onOpen, onPin, showStats = true,
}: {
  groups: Group[];
  changes: Map<number, Set<ChangeKey>>;
  pins: Set<number>;
  picks: Map<number, string[]>;
  onOpen: (m: MatchRow) => void;
  onPin: (id: number) => void;
  showStats?: boolean;
}) {
  return (
    <div className="glass-card overflow-hidden p-0">
      {showStats && <MatchListHeader />}
      {groups.map((g) => (
        <section key={g.key}>
          {g.title && (
            <h3 className="px-3 py-1.5 text-xs font-semibold text-text-secondary bg-glass-light border-b border-glass-light truncate">
              {g.title} <span className="text-text-muted font-normal">· {g.matches.length}</span>
            </h3>
          )}
          {g.matches.map((m) => (
            <Row
              key={m.id}
              m={m}
              changed={changes.get(m.id)}
              pinned={pins.has(m.id)}
              picks={picks.get(m.id) ?? NO_PICKS}
              onOpen={onOpen}
              onPin={onPin}
              showStats={showStats}
            />
          ))}
        </section>
      ))}
    </div>
  );
}
