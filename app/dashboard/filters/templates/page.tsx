'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Loader2, Plus, Star } from 'lucide-react';
import AuthWrapper from '@/components/AuthWrapper';
import { authHelpers, dbHelpers } from '@/lib/supabase';
import { CATEGORY_LABELS, FILTER_TEMPLATES, type FilterTemplate, type TemplateCategory } from '@/lib/filter-templates';
import { describeConditions } from '@/lib/filters/normalize';

export default function TemplatesPage() {
  const router = useRouter();
  const [category, setCategory] = useState<TemplateCategory | 'all'>('all');
  const [busy, setBusy] = useState<string | null>(null);

  const list = FILTER_TEMPLATES.filter((t) => category === 'all' || t.category === category);

  const use = async (t: FilterTemplate) => {
    const user = authHelpers.getCurrentUser();
    if (!user) return router.push('/login');
    setBusy(t.id);
    const { data, error } = await dbHelpers.createFilter({
      user_id: user.id,
      name: t.name,
      description: `${t.description} Suggested bet: ${t.bet}.`,
      conditions: t.conditions as any,
      is_active: true,
      notification_enabled: true,
      telegram_enabled: false,
      trigger_count: 0,
    });
    setBusy(null);
    if (error || !data) return alert(`Could not add the template${error ? `: ${error}` : '.'}`);
    router.push(`/dashboard/filters/${data.id}`);
  };

  return (
    <AuthWrapper>
      <div className="px-3 sm:px-6 py-4 max-w-6xl mx-auto space-y-4">
        <div className="flex items-center gap-2">
          <Link href="/dashboard/filters" className="p-2 rounded-lg hover:bg-glass-light" aria-label="Back to filters"><ArrowLeft className="w-5 h-5" /></Link>
          <div>
            <h1 className="text-2xl font-display font-bold">Strategy templates</h1>
            <p className="text-xs text-text-muted">Each one fires on a signal before the outcome. Add it, then fine-tune.</p>
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          <button onClick={() => setCategory('all')} className={`chip ${category === 'all' ? 'chip-on' : ''}`}>All ({FILTER_TEMPLATES.length})</button>
          {(Object.keys(CATEGORY_LABELS) as TemplateCategory[]).map((c) => (
            <button key={c} onClick={() => setCategory(c)} className={`chip ${category === c ? 'chip-on' : ''}`}>
              {CATEGORY_LABELS[c]} ({FILTER_TEMPLATES.filter((t) => t.category === c).length})
            </button>
          ))}
        </div>

        <ul className="grid sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {list.map((t) => (
            <li key={t.id} className="glass-card !p-4 flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-semibold">{t.name}</h2>
                <span className="text-[10px] uppercase tracking-wide px-2 py-0.5 rounded bg-glass-light text-text-muted shrink-0">{CATEGORY_LABELS[t.category]}</span>
              </div>
              <p className="text-sm text-text-secondary mt-1">{t.description}</p>
              <p className="text-xs mt-2"><span className="text-text-muted">Suggested bet:</span> <span className="text-accent-cyan">{t.bet}</span></p>
              <ul className="flex flex-wrap gap-1 mt-3">
                {describeConditions(t.conditions).map((s) => <li key={s} className="text-[11px] px-1.5 py-0.5 rounded bg-glass-light">{s}</li>)}
              </ul>
              {t.basedOn && <p className="text-[11px] text-accent-green mt-3 flex items-center gap-1"><Star className="w-3 h-3" />Your rating of {t.basedOn}</p>}
              <button onClick={() => use(t)} disabled={busy !== null} className="btn-primary !py-2 mt-4 flex items-center justify-center gap-2 text-sm self-stretch">
                {busy === t.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                Add to my filters
              </button>
            </li>
          ))}
        </ul>
      </div>
    </AuthWrapper>
  );
}
