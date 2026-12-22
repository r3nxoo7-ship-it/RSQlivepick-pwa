'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveSnapshot, MatchRow } from '@/lib/match-types';
import { publishLive } from '@/lib/live-store';

/** fetch that gives up after `ms` (a hanging request on a phone must not block the page forever) */
function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

const POLL_MS = 20_000;

function fingerprint(m: MatchRow) {
  const s = m.stats;
  return {
    score: m.score ? `${m.score[0]}-${m.score[1]}` : '',
    corners: s ? `${s.home.corners}-${s.away.corners}` : '',
    sot: s ? `${s.home.sot}-${s.away.sot}` : '',
    shots: s ? `${s.home.shots}-${s.away.shots}` : '',
    cards: s ? `${s.home.yc}-${s.away.yc}-${s.home.rc}-${s.away.rc}` : '',
    xg: s ? `${s.home.xg}-${s.away.xg}` : '',
  };
}

export type ChangeKey = keyof ReturnType<typeof fingerprint>;

/**
 * Polls the CDN-cached /api/live endpoint while the page is visible.
 * Returns the matches plus which values changed in the last update (for flashing),
 * and the ids of matches where a goal was just scored.
 */
export function useLiveMatches(enabled = true) {
  const [data, setData] = useState<LiveSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [changes, setChanges] = useState<Map<number, Set<ChangeKey>>>(new Map());
  const [goals, setGoals] = useState<MatchRow[]>([]);
  const previous = useRef<Map<number, ReturnType<typeof fingerprint>>>(new Map());
  const inflight = useRef(false);

  const refresh = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const res = await fetchWithTimeout('/api/live', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(json.matches)) {
        // say who failed: our server (cause), Vercel (x-vercel-error) or a proxy on the way (neither)
        const who = json.cause || res.headers.get('x-vercel-error') || (json.error ? 'server' : 'proxy or network');
        throw new Error(`${json.error || 'Live data is not available right now.'} (HTTP ${res.status} · ${who})`);
      }
      const snapshot = json as LiveSnapshot;

      const nextChanges = new Map<number, Set<ChangeKey>>();
      const newGoals: MatchRow[] = [];
      const nextPrev = new Map<number, ReturnType<typeof fingerprint>>();
      for (const m of snapshot.matches) {
        const fp = fingerprint(m);
        const old = previous.current.get(m.id);
        if (old) {
          const changed = new Set<ChangeKey>();
          (Object.keys(fp) as ChangeKey[]).forEach((k) => {
            if (fp[k] && old[k] && fp[k] !== old[k]) changed.add(k);
          });
          if (changed.size) nextChanges.set(m.id, changed);
          if (changed.has('score')) newGoals.push(m);
        }
        nextPrev.set(m.id, fp);
      }
      previous.current = nextPrev;
      setChanges(nextChanges);
      setGoals(newGoals);
      setData(snapshot);
      setError(null);
    } catch (e) {
      setError(e instanceof Error && e.message && !e.message.includes('JSON') ? e.message : `Live data is not available right now (${e instanceof Error ? e.name : 'network'}).`);
      // try again soon instead of waiting for the next regular poll
      setTimeout(() => { if (!document.hidden) refreshRef.current?.(); }, 5000);
    } finally {
      inflight.current = false;
      setLoading(false);
    }
  }, []);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!enabled) return;
    refresh();
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, POLL_MS);
    const onVisible = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, refresh]);

  return { data, matches: data?.matches ?? [], error, loading, changes, goals, refresh };
}

export async function fetchFixtures(localDay: Date): Promise<MatchRow[]> {
  const start = new Date(localDay.getFullYear(), localDay.getMonth(), localDay.getDate());
  const end = new Date(start.getTime() + 86_400_000 - 1);
  const from = start.toISOString().slice(0, 10);
  const to = end.toISOString().slice(0, 10);
  let res = await fetchWithTimeout(`/api/fixtures?from=${from}&to=${to}`).catch(() => null);
  if (!res || !res.ok) {
    // one retry after a short pause (provider hiccups are usually brief)
    await new Promise((r) => setTimeout(r, 2000));
    res = await fetchWithTimeout(`/api/fixtures?from=${from}&to=${to}`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(json.matches)) throw new Error(`${json.error || 'Fixtures are not available right now.'} (HTTP ${res.status})`);
  return (json.matches as MatchRow[]).filter((m) => {
    const t = new Date(m.kickoff).getTime();
    return t >= start.getTime() && t <= end.getTime();
  });
}
