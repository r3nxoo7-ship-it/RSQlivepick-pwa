'use client';

import { useEffect, useState } from 'react';
import { authHelpers, dbHelpers, type Filter } from '@/lib/supabase';
import { rulesOf } from '@/lib/pick-view';
import type { JudgeRule } from '@/lib/confidence';

// The user's filters, loaded once per few minutes and shared by every list and the match panel.
let cache: { at: number; promise: Promise<Filter[]> } | null = null;

export function loadFilters(): Promise<Filter[]> {
  if (cache && Date.now() - cache.at < 5 * 60_000) return cache.promise;
  const user = authHelpers.getCurrentUser();
  const promise = user ? dbHelpers.getUserFilters(user.id).catch(() => [] as Filter[]) : Promise.resolve([] as Filter[]);
  cache = { at: Date.now(), promise };
  return promise;
}

export function useFilterRules() {
  const [filters, setFilters] = useState<Filter[]>([]);
  const [rules, setRules] = useState<Map<string, JudgeRule | null>>(new Map());
  useEffect(() => {
    let alive = true;
    loadFilters().then((f) => { if (alive) { setFilters(f); setRules(rulesOf(f)); } });
    return () => { alive = false; };
  }, []);
  return { filters, rules };
}
