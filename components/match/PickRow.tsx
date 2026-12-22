'use client';

import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { dbHelpers, type Pick } from '@/lib/supabase';
import { announceRating, RESULT_STYLE, type PickResult } from '@/lib/pick-view';

export function ResultBadge({ r }: { r: PickResult }) {
  const s = RESULT_STYLE[r];
  return <span className={`shrink-0 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded ${s.cls}`}>{s.label}</span>;
}

/** 👍 / 👎 for one pick, optimistic, tells the other open lists. */
export function Vote({ p, onChange }: { p: Pick; onChange: (p: Pick) => void }) {
  const rate = async (value: boolean) => {
    const next = p.user_feedback === value ? null : value;
    const updated = { ...p, user_feedback: next, feedback_at: next === null ? null : new Date().toISOString() };
    onChange(updated);
    const ok = await dbHelpers.ratePick(p.id, next);
    if (!ok) onChange(p);
    else announceRating(p.id, next);
  };
  return (
    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
      {p.user_feedback !== null && !p.feedback_at && (
        <span className="text-[9px] uppercase tracking-wide text-text-muted" title="Rated automatically by the filter's rule. Tap to change.">auto</span>
      )}
      <button onClick={() => rate(true)} aria-label="Won" className={`p-1.5 rounded-lg border ${p.user_feedback === true ? 'bg-accent-green/20 border-accent-green/50 text-accent-green' : 'border-white/10 text-text-muted hover:text-accent-green'}`}><ThumbsUp className="w-3.5 h-3.5" /></button>
      <button onClick={() => rate(false)} aria-label="Lost" className={`p-1.5 rounded-lg border ${p.user_feedback === false ? 'bg-accent-red/20 border-accent-red/50 text-accent-red' : 'border-white/10 text-text-muted hover:text-accent-red'}`}><ThumbsDown className="w-3.5 h-3.5" /></button>
    </div>
  );
}

/** "55' · 4-1" — the minute and score when the filter fired */
export function AlertAt({ p }: { p: Pick }) {
  return (
    <span className="tabular-nums whitespace-nowrap">
      {p.match_time ? `${p.match_time}'` : 'pre-match'} · <b>{p.score_home}-{p.score_away}</b>
    </span>
  );
}
