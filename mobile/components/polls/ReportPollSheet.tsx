// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Report a poll to the community's moderators, with the same reasons as any feed item. */

import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { reportFeedItem } from '@/lib/api/feedModeration';
import { useTheme } from '@/lib/hooks/useTheme';

const REASONS = ['safety_concern', 'inappropriate', 'misleading', 'spam', 'other'] as const;
type Reason = (typeof REASONS)[number];

export default function ReportPollSheet({ pollId, visible, onClose }: { pollId: number; visible: boolean; onClose: () => void }) {
  const { t } = useTranslation(['home', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [reason, setReason] = useState<Reason>('safety_concern');
  const [isSending, setIsSending] = useState(false);
  const sendingRef = useRef(false);

  async function send() {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setIsSending(true);
    try {
      await reportFeedItem(pollId, reason, 'poll');
      showToast({ title: t('reportSentTitle'), description: t('reportSentBody'), variant: 'success' });
      onClose();
    } catch (err) {
      // 409 means "you already reported this": an answer, not a failure.
      if (err instanceof ApiResponseError && err.status === 409) {
        showToast({ title: t('reportAlreadyTitle'), description: t('reportAlreadyBody') });
        onClose();
      } else {
        showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('moderationFailed')), variant: 'danger' });
      }
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} title={t('pollsScreen.reportPoll')}>
      <View className="gap-3 pt-2">
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('reportIntro')}</Text>
        <ChoiceChips
          options={toOptions(REASONS, (value) => t(`reportReason.${value}`))}
          selected={reason}
          onSelect={(value) => { if (value) setReason(value); }}
        />
        <HeroButton isDisabled={isSending} onPress={() => void send()} testID="poll-report-submit">
          <HeroButton.Label>{t('reportSend')}</HeroButton.Label>
        </HeroButton>
      </View>
    </BottomSheet>
  );
}
