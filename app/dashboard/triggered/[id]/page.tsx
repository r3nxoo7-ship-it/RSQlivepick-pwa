'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { authHelpers } from '@/lib/supabase';

// Old "triggered match" links: the details now live in the one match panel, opened from Pick history.
export default function TriggeredRedirect({ params }: { params: { id: string } }) {
  const router = useRouter();
  const [msg, setMsg] = useState('Opening match…');
  useEffect(() => {
    const user = authHelpers.getCurrentUser();
    if (!user) { router.replace('/login'); return; }
    fetch(`/api/triggered-matches/list?user_id=${encodeURIComponent(user.id)}&id=${encodeURIComponent(params.id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j?.match?.match_id) router.replace(`/dashboard/history?open=${j.match.match_id}`);
        else { setMsg('This pick was not found.'); setTimeout(() => router.replace('/dashboard/history'), 1500); }
      })
      .catch(() => router.replace('/dashboard/history'));
  }, [params.id, router]);
  return <div className="min-h-screen flex items-center justify-center text-sm text-text-secondary">{msg}</div>;
}
