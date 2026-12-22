'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// The schedule now lives in the Live board (Upcoming tab), which merges two data sources.
export default function UpcomingRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/dashboard/live?view=upcoming');
  }, [router]);
  return <div className="glass-card text-center text-text-muted py-10">Opening upcoming matches…</div>;
}
