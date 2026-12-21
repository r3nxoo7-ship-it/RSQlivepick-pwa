'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import AuthWrapper from '@/components/AuthWrapper';
import FilterForm, { type FilterFormValue } from '@/components/filters/FilterForm';
import { normalizeConditions } from '@/lib/filters/normalize';
import { authHelpers, dbHelpers } from '@/lib/supabase';

const EMPTY: FilterFormValue = {
  name: '',
  description: '',
  is_active: true,
  notification_enabled: true,
  telegram_enabled: false,
  conditions: { match_time: { min: 1, max: 90 } },
};

export default function NewFilterPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (v: FilterFormValue) => {
    const user = authHelpers.getCurrentUser();
    if (!user) return router.push('/login');
    if (!v.name.trim()) return setError('Please give the filter a name.');
    const { conditions } = normalizeConditions(v.conditions);
    if (Object.keys(conditions).filter((k) => k !== 'match_time').length === 0) {
      return setError('Add at least one condition besides the minute window, otherwise every match would fire.');
    }
    setSaving(true);
    setError(null);
    const { error: err } = await dbHelpers.createFilter({
      user_id: user.id,
      name: v.name.trim(),
      description: v.description.trim() || null,
      conditions: conditions as any,
      is_active: v.is_active,
      notification_enabled: v.notification_enabled,
      telegram_enabled: v.telegram_enabled,
      trigger_count: 0,
    });
    setSaving(false);
    if (err) return setError('Could not create the filter. Please try again.');
    router.push('/dashboard/filters');
  };

  return (
    <AuthWrapper>
      <FilterForm title="New filter" initial={EMPTY} saving={saving} error={error} success={null} onSave={save} />
    </AuthWrapper>
  );
}
