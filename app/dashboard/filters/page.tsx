'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Bell, Copy, Edit3, Library, Plus, Power, Search, Send, Trash2 } from 'lucide-react';
import AuthWrapper from '@/components/AuthWrapper';
import { authHelpers, dbHelpers, type Filter } from '@/lib/supabase';
import { describeConditions, normalizeConditions } from '@/lib/filters/normalize';

type Sort = 'rate' | 'picks' | 'name' | 'recent';

const stable = (o: unknown): string =>
  o && typeof o === 'object' && !Array.isArray(o)
    ? `{${Object.keys(o as object).sort().map((k) => `${k}:${stable((o as any)[k])}`).join(',')}}`
    : JSON.stringify(o);

export default function FiltersPage() {
  const router = useRouter();
  const [filters, setFilters] = useState<Filter[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<Sort>('rate');
  const [show, setShow] = useState<'all' | 'active' | 'problems' | 'duplicates'>('all');

  useEffect(() => {
    const user = authHelpers.getCurrentUser();
    if (!user) return router.push('/login');
    dbHelpers.getUserFilters(user.id).then((f) => { setFilters(f); setLoading(false); });
  }, [router]);

  // analysis per filter: canonical conditions, problems and duplicates
  const info = useMemo(() => {
    const map = new Map<string, { summary: string[]; problems: string[]; key: string; dupOf: string[] }>();
    const byKey = new Map<string, Filter[]>();
    for (const f of filters) {
      const n = normalizeConditions(f.conditions as any);
      const key = stable(n.conditions);
      byKey.set(key, [...(byKey.get(key) ?? []), f]);
      map.set(f.id, { summary: describeConditions(f.conditions as any), problems: n.problems, key, dupOf: [] });
    }
    byKey.forEach((list) => {
      if (list.length < 2) return;
      for (const f of list) map.get(f.id)!.dupOf = list.filter((x) => x.id !== f.id).map((x) => x.name);
    });
    return map;
  }, [filters]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let rows = filters.filter((f) => !q || `${f.name} ${f.description ?? ''}`.toLowerCase().includes(q));
    if (show === 'active') rows = rows.filter((f) => f.is_active);
    if (show === 'problems') rows = rows.filter((f) => info.get(f.id)!.problems.length);
    if (show === 'duplicates') rows = rows.filter((f) => info.get(f.id)!.dupOf.length);
    return [...rows].sort((a, b) => {
      if (sort === 'rate') return (b.success_rate ?? -1) - (a.success_rate ?? -1);
      if (sort === 'picks') return (b.trigger_count ?? 0) - (a.trigger_count ?? 0);
      if (sort === 'recent') return (b.last_triggered ?? '').localeCompare(a.last_triggered ?? '');
      return a.name.localeCompare(b.name);
    });
  }, [filters, query, sort, show, info]);

  const patch = async (f: Filter, updates: Partial<Filter>) => {
    setFilters((old) => old.map((x) => (x.id === f.id ? { ...x, ...updates } : x)));
    const { error } = await dbHelpers.updateFilter(f.id, updates);
    if (error) {
      setFilters((old) => old.map((x) => (x.id === f.id ? f : x)));
      alert('Could not update the filter.');
    }
  };

  const remove = async (f: Filter) => {
    if (!confirm(`Delete "${f.name}"? Its pick history is kept.`)) return;
    const { error } = await dbHelpers.deleteFilter(f.id);
    if (error) return alert('Could not delete the filter.');
    setFilters((old) => old.filter((x) => x.id !== f.id));
  };

  const duplicate = async (f: Filter) => {
    const user = authHelpers.getCurrentUser();
    if (!user) return;
    const { data } = await dbHelpers.createFilter({
      user_id: user.id,
      name: `${f.name} (copy)`,
      description: f.description,
      conditions: normalizeConditions(f.conditions as any).conditions as any,
      is_active: false,
      notification_enabled: f.notification_enabled,
      telegram_enabled: false,
      trigger_count: 0,
    });
    if (data) router.push(`/dashboard/filters/${data.id}`);
  };

  const counts = {
    active: filters.filter((f) => f.is_active).length,
    telegram: filters.filter((f) => f.is_active && f.telegram_enabled).length,
    problems: filters.filter((f) => info.get(f.id)?.problems.length).length,
    duplicates: filters.filter((f) => info.get(f.id)?.dupOf.length).length,
  };

  return (
    <AuthWrapper>
      <div className="px-3 sm:px-6 py-4 max-w-6xl mx-auto space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-display font-bold">My filters</h1>
            <p className="text-xs text-text-muted">{filters.length} filters · {counts.active} active · {counts.telegram} sending to Telegram</p>
          </div>
          <div className="flex gap-2">
            <Link href="/dashboard/filters/templates" className="btn-secondary !py-2 !px-3 flex items-center gap-1.5 text-sm"><Library className="w-4 h-4" /><span className="hidden sm:inline">Templates</span></Link>
            <Link href="/dashboard/filters/new" className="btn-primary !py-2 !px-3 flex items-center gap-1.5 text-sm"><Plus className="w-4 h-4" />New</Link>
          </div>
        </div>

        <div className="glass-card !p-2 space-y-2">
          <div className="flex flex-wrap gap-2">
            <label className="relative flex-1 min-w-[10rem]">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search filters" className="input-field !py-2 !pl-8 text-sm" />
            </label>
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="input-field !py-2 !w-auto text-sm" aria-label="Sort">
              <option value="rate">Best win rate</option>
              <option value="picks">Most picks</option>
              <option value="recent">Last pick</option>
              <option value="name">Name</option>
            </select>
          </div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {([['all', `All (${filters.length})`], ['active', `Active (${counts.active})`], ['problems', `Need fixing (${counts.problems})`], ['duplicates', `Duplicates (${counts.duplicates})`]] as const).map(([id, label]) => (
              <button key={id} onClick={() => setShow(id)} className={`chip ${show === id ? 'chip-on' : ''}`}>{label}</button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="space-y-2">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-20" />)}</div>
        ) : visible.length === 0 ? (
          <div className="glass-card p-10 text-center text-text-secondary">
            {filters.length === 0 ? (
              <>No filters yet. <Link href="/dashboard/filters/new" className="text-accent-cyan underline">Create one</Link> or start from a <Link href="/dashboard/filters/templates" className="text-accent-cyan underline">template</Link>.</>
            ) : 'No filters match.'}
          </div>
        ) : (
          <ul className="space-y-2">
            {visible.map((f) => {
              const i = info.get(f.id)!;
              const rate = f.success_rate;
              return (
                <li key={f.id} className={`glass-card !p-3 ${f.is_active ? '' : 'opacity-60'}`}>
                  <div className="flex items-start gap-3">
                    <div className={`shrink-0 w-14 text-center rounded-lg py-1.5 ${rate === null ? 'bg-glass-light' : rate >= 70 ? 'bg-accent-green/15 text-accent-green' : rate >= 55 ? 'bg-accent-amber/15 text-accent-amber' : 'bg-accent-red/15 text-accent-red'}`}>
                      <p className="text-base font-bold leading-tight">{rate !== null ? `${Math.round(rate)}%` : '–'}</p>
                      <p className="text-[10px] opacity-80">{f.trigger_count ?? 0} picks</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Link href={`/dashboard/filters/${f.id}`} className="font-semibold hover:text-accent-cyan truncate">{f.name}</Link>
                        {f.telegram_enabled && <Send className="w-3.5 h-3.5 text-accent-cyan" aria-label="Telegram on" />}
                        {f.notification_enabled && <Bell className="w-3.5 h-3.5 text-text-muted" aria-label="Browser alerts on" />}
                        {i.problems.length > 0 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-amber/15 text-accent-amber flex items-center gap-1"><AlertTriangle className="w-3 h-3" />needs fixing</span>}
                        {i.dupOf.length > 0 && <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-red/15 text-accent-red">duplicate</span>}
                      </div>
                      <p className="text-xs text-text-secondary mt-1 line-clamp-2">{i.summary.join(' · ') || 'No conditions'}</p>
                      {i.problems.length > 0 && <p className="text-[11px] text-accent-amber mt-1 line-clamp-2">{i.problems.join(' ')}</p>}
                      {i.dupOf.length > 0 && <p className="text-[11px] text-accent-red mt-1 truncate">Same conditions as: {i.dupOf.join(', ')}</p>}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button onClick={() => patch(f, { is_active: !f.is_active })} className={`p-2 rounded-lg hover:bg-glass-light ${f.is_active ? 'text-accent-green' : 'text-text-muted'}`} title={f.is_active ? 'Deactivate' : 'Activate'}><Power className="w-4 h-4" /></button>
                      <button onClick={() => patch(f, { telegram_enabled: !f.telegram_enabled })} className={`p-2 rounded-lg hover:bg-glass-light hidden sm:block ${f.telegram_enabled ? 'text-accent-cyan' : 'text-text-muted'}`} title="Telegram alerts"><Send className="w-4 h-4" /></button>
                      <Link href={`/dashboard/filters/${f.id}`} className="p-2 rounded-lg hover:bg-glass-light text-text-secondary" title="Edit"><Edit3 className="w-4 h-4" /></Link>
                      <button onClick={() => duplicate(f)} className="p-2 rounded-lg hover:bg-glass-light text-text-secondary hidden sm:block" title="Copy"><Copy className="w-4 h-4" /></button>
                      <button onClick={() => remove(f)} className="p-2 rounded-lg hover:bg-glass-light text-text-muted hover:text-accent-red" title="Delete"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-[11px] text-text-muted text-center">Win rate comes from the picks you rated 👍 / 👎 in the Picks tab.</p>
      </div>
    </AuthWrapper>
  );
}
