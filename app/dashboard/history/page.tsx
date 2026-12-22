'use client';

import Link from 'next/link';
import { BarChart3 } from 'lucide-react';
import AuthWrapper from '@/components/AuthWrapper';
import PickBrowser from '@/components/picks/PickBrowser';

// Pick history: the one place for every match your filters picked.
// Tap a match for its stats, momentum, timeline and your picks; tap "filters" to rate them.
export default function HistoryPage() {
  return (
    <AuthWrapper>
      <div className="min-h-screen px-2 sm:px-4 lg:px-6 py-4 space-y-3 max-w-4xl mx-auto">
        <div className="flex items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl font-display font-bold gradient-text">Pick history</h1>
            <p className="text-xs text-text-muted">Every match your filters picked · live scores update by themselves</p>
          </div>
          <Link href="/dashboard/analytics" className="btn-secondary !px-3 !py-2 text-sm flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4" /><span className="hidden sm:inline">Filter stats</span>
          </Link>
        </div>
        <PickBrowser />
      </div>
    </AuthWrapper>
  );
}
