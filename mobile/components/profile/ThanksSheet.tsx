// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { Button } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { sendAppreciation } from '@/lib/api/appreciations';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import * as Haptics from '@/lib/haptics';
import { useTheme } from '@/lib/hooks/useTheme';
import type { TFunction } from '@/lib/profile/memberProfile';

/** The server's own limit (AppreciationService). */
export const THANKS_MAX = 500;

/** The server answers these refusals with a bare code for a message, so the words are ours. */
function thanksError(error: unknown, name: string, t: TFunction): string {
  switch (error instanceof ApiResponseError ? error.code : null) {
    case 'MESSAGE_TOO_LONG': return t('profile.thanksTooLong', { max: THANKS_MAX });
    case 'RATE_LIMIT_EXCEEDED': return t('profile.thanksTooMany');
    case 'RECEIVER_NOT_FOUND':
    case 'SENDER_NOT_FOUND': return t('profile.thanksUnavailable', { name });
    default: return describeApiError(error, t('profile.thanksError'));
  }
}

/**
 * Write a thank-you note.
 *
 * 🔴 This offered "Everyone can see this", and the server has never honoured it: a note is
 * always private until the person thanked chooses to show it. So it says that instead.
 */
export default function ThanksSheet({ visible, memberId, name, onClose }: { visible: boolean; memberId: number; name: string; onClose: () => void }) {
  const { t } = useTranslation(['members', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);

  async function send() {
    const text = message.trim();
    if (sending || !text) return;
    setSending(true);
    try {
      await sendAppreciation({ receiver_id: memberId, message: text, is_public: false });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setMessage('');
      onClose();
      showToast({ title: t('profile.thanksSentTitle'), description: t('profile.thanksSentMessage', { name }), variant: 'success' });
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: thanksError(error, name, t), variant: 'danger' });
    } finally {
      setSending(false);
    }
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} dismissible={!sending} scrollable title={t('profile.thanksTitle', { name })}>
      <View className="gap-3 p-4" testID="profile-thanks-sheet">
        <Text className="text-base leading-6" style={{ color: theme.textSecondary }}>{t('profile.thanksPrivacy', { name })}</Text>
        <TextArea
          value={message}
          onChangeText={setMessage}
          placeholder={t('profile.thanksPlaceholder')}
          accessibilityLabel={t('profile.thanksPlaceholder')}
          numberOfLines={4}
          maxLength={THANKS_MAX}
          editable={!sending}
          containerClassName="mb-0"
          testID="profile-thanks-input"
        />
        <Text className="text-right text-sm" style={{ color: theme.textSecondary }}>
          {t('common:memberReport.detailsCount', { used: message.length, max: THANKS_MAX })}
        </Text>
        <Button isDisabled={sending || message.trim().length === 0} onPress={() => void send()} accessibilityState={{ busy: sending }} testID="profile-thanks-send">
          {sending ? <Spinner size="sm" /> : null}
          <Button.Label>{sending ? t('profile.thanksSending') : t('profile.thanksSend')}</Button.Label>
        </Button>
      </View>
    </BottomSheet>
  );
}
