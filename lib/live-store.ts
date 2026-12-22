'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { LiveSnapshot, MatchRow } from '@/lib/match-types';

// One shared copy of the live feed for the whole app, so every place that shows a live match
// (History, Analytics, Home, the match panel) shows the same current score and minute.
// The Live page publishes every poll it makes; other pages poll the CDN-cached /api/live
// only while something on screen needs it and the tab is visible.

const POLL_MS = 30_000;
let byId = new Map<string, MatchRow>();
let fetchedAt = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
let users = 0;
let timer: ReturnType<typeof setInterval> | null = null;

export function publishLive(s: LiveSnapshot) {
  const next = new Map(s.matches.map((m) => [String(m.id), m]));
  // a match that left the live feed has just ended: keep its last score until the pick is settled
  byId.forEach((m, id) => {
    if (!next.has(id) && (m.status === 'live' || m.status === 'ht' || m.status === 'finished')) {
      next.set(id, { ...m, status: 'finished' });
    }
  });
  byId = next;
  fetchedAt = Date.now();
  listeners.forEach((l) => l());
}

async function poll(force = false) {
  if (typeof document !== 'undefined' && document.hidden) return;
  if (!force && Date.now() - fetchedAt < POLL_MS - 2000) return;
  if (inflight) return inflight;
  inflight = fetch('/api/live')
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j && Array.isArray(j.matches)) publishLive(j as LiveSnapshot); })
    .catch(() => { /* keep the last copy */ })
    .finally(() => { inflight = null; });
  return inflight;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Current live rows by match id (string). Starts polling while mounted. */
export function useLiveMap(active = true): Map<string, MatchRow> {
  useEffect(() => {
    if (!active) return;
    users++;
    poll();
    if (!timer) timer = setInterval(() => poll(), POLL_MS);
    const onVis = () => poll();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      users--;
      if (users <= 0 && timer) { clearInterval(timer); timer = null; }
    };
  }, [active]);
  return useSyncExternalStore(subscribe, () => byId, () => byId);
}

export function getLiveRow(id: string | number): MatchRow | undefined {
  return byId.get(String(id));
}

/** Live row of one match (undefined when it is not live). */
export function useLiveRow(id: string | number | null | undefined): MatchRow | undefined {
  const map = useLiveMap(id !== null && id !== undefined);
  return id === null || id === undefined ? undefined : map.get(String(id));
}

export const isLiveRow = (m?: MatchRow | null) => !!m && (m.status === 'live' || m.status === 'ht');
