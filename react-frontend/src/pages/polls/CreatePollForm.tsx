// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef } from 'react';
import BarChart3 from 'lucide-react/icons/chart-column';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { Separator } from '@/components/ui/Separator';
import { PollEndDateField, PollFormError, PollSettingsFields, PollWordFields } from './PollFields';
import { PRIMARY_ACTION } from './pollStyles';
import { usePollCreate } from './usePollCreate';

export function CreatePollForm({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
  const { t } = useTranslation('polls');
  const create = usePollCreate({ onCreated });
  const { form, isSending, submit } = create;
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => { headingRef.current?.focus(); }, []);

  return (
    <GlassCard className="p-5">
      <h2 ref={headingRef} tabIndex={-1} className="mb-4 flex items-center gap-2 text-lg font-semibold text-[var(--text-primary)] outline-none">
        <BarChart3 className="h-5 w-5 text-[var(--color-warning)]" aria-hidden="true" />
        {t('create_poll')}
      </h2>

      <div className="space-y-5">
        <PollWordFields form={form} />

        <PollSettingsFields create={create} />
        <PollEndDateField form={form} />

        <Separator />
        <PollFormError message={form.errors.form} />

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="tertiary" onPress={onCancel} isDisabled={isSending} className="min-h-11 text-[var(--text-secondary)]">
            {t('confirm_delete.cancel')}
          </Button>
          <Button className={`min-h-11 ${PRIMARY_ACTION}`} onPress={submit} isLoading={isSending}>
            {t('submit')}
          </Button>
        </div>
      </div>
    </GlassCard>
  );
}
