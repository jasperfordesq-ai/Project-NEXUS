// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui/Button';
import { GlassCard } from '@/components/ui/GlassCard';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { useDeleteSavedMessage } from './useDeleteSavedMessage';

/**
 * The cover message kept for the next application. The form to apply is only there while a job is
 * open to the member, so what is kept can be read and deleted here as well.
 */
export function SavedMessageCard() {
  const { t } = useTranslation('jobs');
  const toast = useToast();
  const deleteSaved = useDeleteSavedMessage(toast);
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api.get<{ profile?: { cover_text?: string | null } | null }>('/v2/jobs/saved-profile', { signal: controller.signal })
      .then((res) => { if (!controller.signal.aborted && res?.success) setText(res.data?.profile?.cover_text || null); })
      .catch(() => {});
    return () => { controller.abort(); };
  }, []);

  if (!text) return null;
  return (
    <GlassCard className="mb-6 p-4">
      <h2 className="text-sm font-semibold text-theme-primary">{t('saved_profile.heading')}</h2>
      <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm text-theme-muted">{text}</p>
      <Button
        size="sm"
        variant="tertiary"
        color="danger"
        className="mt-2"
        onPress={() => void deleteSaved().then((isDeleted) => { if (isDeleted) setText(null); })}
      >
        {t('saved_profile.delete')}
      </Button>
    </GlassCard>
  );
}
