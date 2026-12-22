'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import MatchDetailSheet from '@/components/live/MatchDetailSheet';
import type { EvalResult } from '@/lib/filters/engine';
import type { MatchDetail, MatchRow } from '@/lib/match-types';
import { getLiveRow, useLiveRow } from '@/lib/live-store';
import { authHelpers, type Pick } from '@/lib/supabase';

// One match panel for the whole app: History, Analytics, Home, Live and the old
// "triggered match" links all open this same panel (stats, momentum, timeline, form, your picks).

export interface OpenOptions {
  row?: MatchRow;
  hits?: { name: string; result: EvalResult }[];
  tab?: 'picks' | 'momentum' | 'stats' | 'form';
}

interface Ctx { openMatch: (id: number | string, opts?: OpenOptions) => void }
const MatchSheetContext = createContext<Ctx>({ openMatch: () => {} });
export const useMatchSheet = () => useContext(MatchSheetContext);

interface OpenState { id: number; opts: OpenOptions }

/** Minimal row from a saved pick, so your picks still show when the provider no longer has the match. */
function rowFromPick(p: Pick): MatchRow {
  const ft = p.final_score_home !== null && p.final_score_away !== null;
  const htOk = p.ht_score_home !== null && p.ht_score_home !== undefined && p.ht_score_away !== null && p.ht_score_away !== undefined;
  return {
    id: Number(p.match_id), leagueId: 0, league: p.league_name, country: '', kickoff: p.triggered_at,
    status: ft ? 'finished' : 'live', minute: null, period: '', home: p.home_team, away: p.away_team,
    score: ft ? [p.final_score_home as number, p.final_score_away as number] : [p.score_home, p.score_away],
    ht: htOk ? [p.ht_score_home as number, p.ht_score_away as number] : null,
    stats: null, momentum: null, pressure: null, statsAt: null, odds: null, prediction: null,
  };
}

export default function MatchSheetProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState<OpenState | null>(null);
  const [row, setRow] = useState<MatchRow | null>(null);
  const [detail, setDetail] = useState<MatchDetail | null>(null);
  const [picks, setPicks] = useState<Pick[] | null>(null);
  const [failed, setFailed] = useState(false);
  const live = useLiveRow(open?.id ?? null);

  const openMatch = useCallback((id: number | string, opts: OpenOptions = {}) => {
    const n = Number(id);
    if (!Number.isFinite(n) || n <= 0) return;
    setFailed(false);
    setDetail(null);
    setPicks(null);
    setRow(opts.row ?? getLiveRow(n) ?? null);
    setOpen({ id: n, opts });
  }, []);

  // load the match itself when it is not in the live feed, and your picks on it
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    if (!row) {
      fetch(`/api/match/${open.id}`)
        .then((r) => (r.ok ? r.json() : Promise.reject()))
        .then((d: MatchDetail) => { if (!cancelled) { setDetail(d); setRow(d.match); } })
        .catch(() => { if (!cancelled) setFailed(true); });
    }
    const user = authHelpers.getCurrentUser();
    if (user) {
      fetch(`/api/triggered-matches/list?user_id=${encodeURIComponent(user.id)}&match_id=${open.id}&range=all&limit=100`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : { triggers: [] }))
        .then((j) => { if (!cancelled) setPicks(((j.triggers ?? []) as Pick[]).sort((a, b) => a.triggered_at.localeCompare(b.triggered_at))); })
        .catch(() => { if (!cancelled) setPicks([]); });
    } else setPicks([]);
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // ?open=ID on any dashboard page opens that match (used by old links and alerts)
  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get('open');
    if (!id) return;
    url.searchParams.delete('open');
    window.history.replaceState(null, '', url.pathname + url.search);
    openMatch(id, { tab: 'picks' });
  }, [openMatch]);

  const close = useCallback(() => setOpen(null), []);
  const value = useMemo(() => ({ openMatch }), [openMatch]);
  const shown = live ?? row ?? (failed && picks && picks.length ? rowFromPick(picks[0]) : null);

  return (
    <MatchSheetContext.Provider value={value}>
      {children}
      {open && shown && (
        <MatchDetailSheet
          key={open.id}
          match={shown}
          onClose={close}
          filterHits={open.opts.hits}
          picks={picks}
          onPicksChange={setPicks}
          initialDetail={detail}
          initialTab={open.opts.tab}
        />
      )}
      {open && !shown && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60" onClick={close} role="dialog" aria-modal="true">
          <div className="glass-card p-6 text-center text-sm" onClick={(e) => e.stopPropagation()}>
            {failed && picks !== null ? (
              <>
                <p className="text-text-secondary mb-3">This match is no longer available from the data provider.</p>
                <button onClick={close} className="btn-secondary">Close</button>
              </>
            ) : <p className="text-text-secondary">Loading match…</p>}
          </div>
        </div>
      )}
    </MatchSheetContext.Provider>
  );
}
