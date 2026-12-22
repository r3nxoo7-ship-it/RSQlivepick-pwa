'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { BarChart3, Clock, Target } from 'lucide-react';
import AuthWrapper from '@/components/AuthWrapper';
import { authHelpers } from '@/lib/supabase';
import Overview from '@/components/analytics/Overview';
import FilterReport from '@/components/analytics/FilterReport';

// Analytics = numbers about your filters. Every single pick lives in Pick history
// (one place, linked from here), and every match opens the same match panel.
type Tab = 'overview' | 'filters';

export default function AnalyticsPage() {
  const [userId, setUserId] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [focus, setFocus] = useState('');

  useEffect(() => {
    const u = authHelpers.getCurrentUser();
    if (u) setUserId(u.id);
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'filters' || t === 'overview') setTab(t);
  }, []);

  const openFilter = (name: string) => { setFocus(name); setTab('filters'); window.scrollTo({ top: 0 }); };

  return (
    <AuthWrapper>
      <div className="min-h-screen px-2 sm:px-4 lg:px-6 py-4 space-y-3 max-w-5xl mx-auto">
        <div className="flex items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl font-display font-bold gradient-text">Analytics</h1>
            <p className="text-xs text-text-muted">How your filters perform, judged by each filter&apos;s own rule</p>
          </div>
          <Link href="/dashboard/history" className="btn-secondary !px-3 !py-2 text-sm flex items-center gap-1.5">
            <Clock className="w-4 h-4" /><span className="hidden sm:inline">Pick history</span>
          </Link>
        </div>

        <div className="flex rounded-xl bg-white/[0.04] p-1">
          {([['overview', 'Overview', BarChart3], ['filters', 'Filter report', Target]] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => { setTab(id); if (id === 'overview') setFocus(''); }}
              className={`flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-sm ${tab === id ? 'bg-accent-cyan/15 text-accent-cyan font-semibold' : 'text-text-secondary'}`}
            >
              <Icon className="w-4 h-4" />{label}
            </button>
          ))}
        </div>

        {userId && tab === 'overview' && <Overview userId={userId} onOpenFilter={openFilter} />}
        {userId && tab === 'filters' && <FilterReport key={focus} userId={userId} initialQuery={focus} />}
      </div>
    </AuthWrapper>
  );
}
