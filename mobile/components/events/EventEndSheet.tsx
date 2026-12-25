// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { Button } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { archiveEvent, cancelEvent, getEvent, type CanonicalEvent } from '@/lib/api/events';
import { markEventsStale } from '@/lib/events/eventChanges';
import { useTheme } from '@/lib/hooks/useTheme';

export type EventEndAction = 'cancelEvent' | 'archiveEvent';

/** Cancel or archive an event, always with a reason: it is kept, and people who signed up are told. */
export default function EventEndSheet({ event, action, onClose, onDone }: {
  event: CanonicalEvent;
  action: EventEndAction | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation(['events', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const sendingRef = useRef(false);
  // The same request again after a lost reply, not a second one.
  const requestRef = useRef<{ words: string; key: string } | null>(null);
  // The sheet keeps its words while it slides away.
  const shownRef = useRef<EventEndAction>('cancelEvent');
  if (action) shownRef.current = action;
  const shown = shownRef.current;

  async function send() {
    if (sendingRef.current) return;
    const words = reason.trim();
    if (!words) {
      setReasonMissing(true);
      return;
    }
    sendingRef.current = true;
    setIsSending(true);
    const request = `${shown}:${words}`;
    if (requestRef.current?.words !== request) {
      requestRef.current = { words: request, key: `${shown}-${event.id}-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    }
    try {
      try {
        await (shown === 'cancelEvent' ? cancelEvent : archiveEvent)(event.id, words, requestRef.current.key);
      } catch (problem) {
        // A lost reply does not mean that it did not happen.
        const lost = problem instanceof ApiResponseError && problem.status === 0;
        const latest = lost ? await getEvent(event.id).then((reply) => reply.data, () => null) : null;
        const happened = shown === 'cancelEvent'
          ? latest?.schedule.operational_state === 'cancelled'
          : latest?.schedule.publication_state === 'archived';
        if (!happened) throw problem;
      }
      requestRef.current = null;
      markEventsStale();
      setReason('');
      showToast({ title: t(`manage.${shown}.done`), variant: 'success' });
      onClose();
      onDone();
    } catch (problem) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(problem, t(`manage.${shown}.failed`)), variant: 'danger' });
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  }

  return (
    <BottomSheet scrollable visible={action !== null} onClose={onClose} title={t(`manage.${shown}.action`)}>
      <View className="gap-3 pt-2" testID="event-end-sheet">
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t(`manage.${shown}.message`)}</Text>
        {shown === 'cancelEvent' && event.series.recurrence?.is_template ? (
          <Text className="text-sm font-semibold leading-5" style={{ color: theme.text }}>{t('manage.cancelEvent.series')}</Text>
        ) : null}
        <TextArea
          label={t('manage.reason')}
          value={reason}
          onChangeText={(words) => { setReason(words); setReasonMissing(false); }}
          error={reasonMissing ? t('manage.reasonRequired') : undefined}
          maxLength={4000}
          testID="event-end-reason"
        />
        <Button variant="danger" isDisabled={isSending} onPress={() => void send()} testID="event-end-confirm">
          <Button.Label>{t(`manage.${shown}.action`)}</Button.Label>
        </Button>
        <Button variant="ghost" isDisabled={isSending} onPress={onClose}>
          <Button.Label>{t(`manage.${shown}.keep`)}</Button.Label>
        </Button>
      </View>
    </BottomSheet>
  );
}
