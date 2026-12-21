'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Radio, Save, Trash2 } from 'lucide-react';
import ConditionEditor from './ConditionEditor';
import { describeConditions, normalizeConditions, type Conditions } from '@/lib/filters/normalize';
import { evaluateConditions } from '@/lib/filters/engine';
import type { MatchRow } from '@/lib/match-types';

export interface FilterFormValue {
  name: string;
  description: string;
  is_active: boolean;
  notification_enabled: boolean;
  telegram_enabled: boolean;
  conditions: Conditions;
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer select-none">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`mt-0.5 relative w-10 h-6 rounded-full shrink-0 transition-colors ${checked ? 'bg-accent-green' : 'bg-glass-strong'}`}
      >
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${checked ? 'translate-x-4' : ''}`} />
      </button>
      <span>
        <span className="text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-text-muted">{hint}</span>}
      </span>
    </label>
  );
}

export default function FilterForm({
  title, initial, saving, error, success, onSave, onDelete, stats,
}: {
  title: string;
  initial: FilterFormValue;
  saving: boolean;
  error: string | null;
  success: string | null;
  onSave: (v: FilterFormValue) => void;
  onDelete?: () => void;
  stats?: { triggers: number; successRate: number | null; lastTriggered: string | null };
}) {
  const report = useMemo(() => normalizeConditions(initial.conditions), [initial.conditions]);
  const [form, setForm] = useState<FilterFormValue>({ ...initial, conditions: report.conditions });
  const [live, setLive] = useState<MatchRow[] | null>(null);

  useEffect(() => {
    fetch('/api/live').then((r) => (r.ok ? r.json() : null)).then((d) => setLive(d?.matches ?? [])).catch(() => setLive([]));
  }, []);

  const summary = describeConditions(form.conditions);
  const problems = normalizeConditions(form.conditions).problems;
  const liveMatches = (live ?? []).filter((m) => m.status === 'live' || m.status === 'ht');
  const passing = liveMatches.filter((m) => evaluateConditions(m, form.conditions).ok);

  return (
    <div className="px-3 sm:px-6 py-4 max-w-6xl mx-auto">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2 min-w-0">
          <Link href="/dashboard/filters" className="p-2 rounded-lg hover:bg-glass-light" aria-label="Back to filters">
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <h1 className="text-xl sm:text-2xl font-display font-bold truncate">{title}</h1>
        </div>
        <div className="flex items-center gap-2">
          {onDelete && (
            <button type="button" onClick={onDelete} className="btn-secondary !px-3 !py-2 !text-accent-red" aria-label="Delete filter">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button type="button" onClick={() => onSave(form)} disabled={saving} className="btn-primary !py-2 flex items-center gap-2">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save
          </button>
        </div>
      </div>

      {error && <div className="glass-card !p-3 mb-3 border-l-4 border-accent-red text-sm text-accent-red">{error}</div>}
      {success && <div className="glass-card !p-3 mb-3 border-l-4 border-accent-green text-sm text-accent-green">{success}</div>}

      <div className="grid lg:grid-cols-[1fr_20rem] gap-4 items-start">
        <div className="space-y-3">
          <section className="glass-card space-y-3">
            <label className="block">
              <span className="text-sm font-medium">Name</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. 0-0 with pressure after 60'" className="input-field mt-1" maxLength={80} />
            </label>
            <label className="block">
              <span className="text-sm font-medium">Description <span className="text-text-muted font-normal">(optional)</span></span>
              <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} className="input-field mt-1" placeholder="What is this strategy for?" maxLength={300} />
            </label>
            <div className="grid sm:grid-cols-3 gap-3 pt-1">
              <Toggle checked={form.is_active} onChange={(v) => setForm({ ...form, is_active: v })} label="Active" hint="Scanned on every live update" />
              <Toggle checked={form.notification_enabled} onChange={(v) => setForm({ ...form, notification_enabled: v })} label="Browser alerts" hint="While the app is open" />
              <Toggle checked={form.telegram_enabled} onChange={(v) => setForm({ ...form, telegram_enabled: v })} label="Telegram" hint="Sent by the server, app can be closed" />
            </div>
          </section>

          <ConditionEditor value={form.conditions} onChange={(conditions) => setForm({ ...form, conditions })} />
        </div>

        <aside className="space-y-3 lg:sticky lg:top-4">
          <section className="glass-card">
            <h2 className="text-sm font-semibold mb-2">Summary</h2>
            {summary.length ? (
              <ul className="flex flex-wrap gap-1.5">
                {summary.map((s) => <li key={s} className="text-xs px-2 py-1 rounded-md bg-glass-light">{s}</li>)}
              </ul>
            ) : <p className="text-xs text-text-muted">Add at least one condition.</p>}
          </section>

          <section className="glass-card">
            <h2 className="text-sm font-semibold mb-2 flex items-center gap-2"><Radio className="w-4 h-4 text-accent-green" /> Live test</h2>
            {live === null ? (
              <p className="text-xs text-text-muted">Checking live matches…</p>
            ) : liveMatches.length === 0 ? (
              <p className="text-xs text-text-muted">No live matches right now.</p>
            ) : (
              <>
                <p className="text-sm"><b className="text-accent-green">{passing.length}</b> of {liveMatches.length} live matches pass now.</p>
                <ul className="mt-2 space-y-1 max-h-48 overflow-y-auto text-xs">
                  {passing.slice(0, 20).map((m) => (
                    <li key={m.id} className="flex justify-between gap-2">
                      <span className="truncate">{m.home} – {m.away}</span>
                      <span className="tabular-nums text-text-muted shrink-0">{m.score?.join('-')} · {m.minute ?? 'HT'}&apos;</span>
                    </li>
                  ))}
                </ul>
                {passing.length > liveMatches.length * 0.4 && liveMatches.length >= 5 && (
                  <p className="mt-2 text-xs text-accent-amber">Very broad: this would alert on many matches.</p>
                )}
              </>
            )}
          </section>

          {(problems.length > 0 || report.notes.length > 0) && (
            <section className="glass-card space-y-2">
              {problems.map((p) => <p key={p} className="text-xs text-accent-amber flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{p}</p>)}
              {report.notes.map((n) => <p key={n} className="text-xs text-text-secondary flex gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-accent-green" />Fixed on load: {n}</p>)}
            </section>
          )}

          {stats && (
            <section className="glass-card grid grid-cols-3 gap-2 text-center">
              <div><p className="text-[11px] text-text-muted">Picks</p><p className="font-bold">{stats.triggers}</p></div>
              <div><p className="text-[11px] text-text-muted">Your win rate</p><p className="font-bold text-accent-green">{stats.successRate !== null ? `${Math.round(stats.successRate)}%` : '–'}</p></div>
              <div><p className="text-[11px] text-text-muted">Last pick</p><p className="font-bold text-xs mt-1">{stats.lastTriggered ? new Date(stats.lastTriggered).toLocaleDateString() : '–'}</p></div>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
