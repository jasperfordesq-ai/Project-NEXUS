// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect } from 'react';
import { Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { EventSection } from '@/components/events/EventSection';
import PollCard from '@/components/PollCard';
import { Button } from '@/components/ui/NativeButton';
import { getEventPolls, voteEventPoll } from '@/lib/api/events';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useTheme } from '@/lib/hooks/useTheme';

/** Polls the organiser tied to this event. Nothing at all when there are none. */
export default function EventPolls({ eventId, refreshSignal }: { eventId: number; refreshSignal: number }) {
  const { t } = useTranslation(['events', 'common']);
  const theme = useTheme();
  const pollsApi = useApi(() => getEventPolls(eventId), [eventId]);
  const { refresh } = pollsApi;
  useEffect(() => { if (refreshSignal > 0) refresh(); }, [refresh, refreshSignal]);

  const polls = (Array.isArray(pollsApi.data?.data) ? pollsApi.data.data : []).filter((poll) => poll.options?.length);
  const failed = Boolean(pollsApi.error) && !pollsApi.data && !isRefusalStatus(pollsApi.errorStatus);
  if (polls.length === 0 && !failed) return null;

  return (
    <EventSection title={t('detail.eventPolls')} icon="stats-chart-outline" testID="event-polls">
      {failed ? (
        <>
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.pollsLoadError')}</Text>
          <Button variant="secondary" size="sm" className="self-start" onPress={refresh}>
            <Button.Label>{t('common:actions.retry')}</Button.Label>
          </Button>
        </>
      ) : polls.map((poll) => <PollCard key={poll.id} pollData={poll} itemId={poll.id} submitVote={voteEventPoll} />)}
    </EventSection>
  );
}
