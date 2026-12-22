// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The polls attached to an event, each with the same card as the polls page. */

import { useCallback, useEffect, useState } from 'react';
import BarChart3 from 'lucide-react/icons/chart-column';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/ui/Skeleton';
import { useAuth } from '@/contexts/AuthContext';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { PollCard } from '@/pages/polls/PollCard';
import { isPoll, type Poll } from '@/pages/polls/types';
import { usePollActions } from '@/pages/polls/usePollActions';

export function EventPolls({ eventId }: { eventId: string }) {
  const { t } = useTranslation('events');
  const { user } = useAuth();
  const [polls, setPolls] = useState<Poll[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setPolls([]);
    api.get<Poll[]>(`/v2/polls?event_id=${eventId}&status=all&per_page=50`)
      .then((response) => {
        if (!cancelled && response.success && Array.isArray(response.data)) setPolls(response.data.filter(isPoll));
      })
      .catch((err) => logError('Failed to load event polls', err))
      .finally(() => { if (!cancelled) setIsLoading(false); });
    return () => { cancelled = true; };
  }, [eventId]);

  const onChange = useCallback((changed: Poll) => {
    setPolls((prev) => prev.map((poll) => (poll.id === changed.id ? changed : poll)));
  }, []);
  const onRemove = useCallback((pollId: number) => {
    setPolls((prev) => prev.filter((poll) => poll.id !== pollId));
  }, []);
  const actions = usePollActions({ onChange, onRemove });

  if (isLoading) {
    return (
      <div role="status" aria-busy="true" aria-label={t('polls.loading')} className="mb-8 space-y-3">
        <Skeleton className="h-6 w-48 rounded-lg" />
        <Skeleton className="h-32 w-full rounded-lg" />
      </div>
    );
  }
  if (polls.length === 0) return null;

  return (
    <section className="mb-8" aria-labelledby="event-polls-heading">
      <h2 id="event-polls-heading" className="mb-4 flex items-center gap-2 text-lg font-semibold text-theme-primary">
        <BarChart3 className="h-5 w-5 text-accent" aria-hidden="true" />
        {t('polls.title')}
      </h2>
      <div className="space-y-4">
        {polls.map((poll) => (
          <PollCard key={poll.id} poll={poll} currentUserId={user?.id} actions={actions} onChange={onChange} headingLevel={3} />
        ))}
      </div>
    </section>
  );
}
