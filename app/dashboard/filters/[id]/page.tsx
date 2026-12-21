'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import AuthWrapper from '@/components/AuthWrapper';
import FilterForm, { type FilterFormValue } from '@/components/filters/FilterForm';
import { normalizeConditions } from '@/lib/filters/normalize';
import { authHelpers, dbHelpers, type Filter } from '@/lib/supabase';

export default function EditFilterPage() {
  const router = useRouter();
  const params = useParams();
  const filterId = String(params.id);
  const [filter, setFilter] = useState<Filter | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    const user = authHelpers.getCurrentUser();
    if (!user) {
      router.push('/login');
      return;
    }
    dbHelpers.getFilterById(filterId).then((f) => {
      if (!f) setError('Filter not found.');
      else if (f.user_id !== user.id) setError('You can only edit your own filters.');
      else setFilter(f);
      setLoading(false);
    });
  }, [filterId, router]);

  const save = async (v: FilterFormValue) => {
    if (!v.name.trim()) return setError('Please give the filter a name.');
    setSaving(true);
    setError(null);
    const { conditions } = normalizeConditions(v.conditions);
    const { error: err } = await dbHelpers.updateFilter(filterId, {
      name: v.name.trim(),
      description: v.description.trim() || null,
      conditions: conditions as any,
      is_active: v.is_active,
      notification_enabled: v.notification_enabled,
      telegram_enabled: v.telegram_enabled,
    });
    setSaving(false);
    if (err) return setError('Could not save the filter. Please try again.');
    setSuccess('Saved.');
    setTimeout(() => router.push('/dashboard/filters'), 800);
  };

  const remove = async () => {
    if (!filter || !confirm(`Delete "${filter.name}"? Its pick history is kept.`)) return;
    const { error: err } = await dbHelpers.deleteFilter(filterId);
    if (err) return setError('Could not delete the filter.');
    router.push('/dashboard/filters');
  };

  return (
    <AuthWrapper>
      {loading ? (
        <div className="p-10 text-center text-text-secondary">Loading filter…</div>
      ) : !filter ? (
        <div className="p-10 text-center text-accent-red">{error}</div>
      ) : (
        <FilterForm
          title="Edit filter"
          initial={{
            name: filter.name,
            description: filter.description ?? '',
            is_active: filter.is_active,
            notification_enabled: filter.notification_enabled,
            telegram_enabled: filter.telegram_enabled ?? false,
            conditions: (filter.conditions as any) ?? {},
          }}
          saving={saving}
          error={error}
          success={success}
          onSave={save}
          onDelete={remove}
          stats={{ triggers: filter.trigger_count ?? 0, successRate: filter.success_rate, lastTriggered: filter.last_triggered }}
        />
      )}
    </AuthWrapper>
  );
}
