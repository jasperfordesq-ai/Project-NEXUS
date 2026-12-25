// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import VoiceMessageBubble from '@/components/VoiceMessageBubble';
import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatLength } from '@/lib/messages/format';
import { withAlpha } from '@/lib/utils/color';

/** Recording a voice message, then listening to it before deciding to send it. */
export default function VoiceComposerBar({
  isRecording,
  uri,
  seconds,
  isSending,
  canSend,
  onStop,
  onSend,
  onCancel,
}: {
  isRecording: boolean;
  /** The finished recording, on this phone. */
  uri: string | null;
  seconds: number;
  isSending: boolean;
  canSend: boolean;
  onStop: () => void;
  onSend: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('messages');
  const theme = useTheme();
  const primary = usePrimaryColor();

  return (
    <Surface variant="secondary" className="mx-3 mb-2 flex-row items-center gap-3 rounded-panel-inner px-3 py-2">
      {isRecording ? (
        <View className="h-10 w-10 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(theme.error, 0.18) }}>
          <Ionicons name="radio-button-on" size={20} color={theme.error} />
        </View>
      ) : null}
      <View className="min-w-0 flex-1">
        <Text className="text-xs font-semibold" style={{ color: theme.text }}>
          {isRecording ? t('thread.voice.recording') : t('thread.voice.ready')}
        </Text>
        {isRecording || !uri ? (
          <Text className="text-xs" style={{ color: theme.textSecondary }}>{formatLength(seconds)}</Text>
        ) : (
          <VoiceMessageBubble
            audioUrl={uri}
            isLocal
            durationMs={seconds * 1000}
            isOwn={false}
            primaryColor={primary}
            textColor={theme.text}
            textColorSecondary={theme.textSecondary}
          />
        )}
      </View>
      {isRecording ? (
        <HeroButton size="sm" variant="primary" onPress={onStop} accessibilityLabel={t('thread.voice.stop')}>
          <HeroButton.Label>{t('thread.voice.stop')}</HeroButton.Label>
        </HeroButton>
      ) : (
        <HeroButton isIconOnly size="sm" variant="primary" onPress={onSend} isDisabled={isSending || !canSend} accessibilityLabel={t('thread.voice.send')}>
          {isSending ? <Spinner size="sm" /> : <AccentIcon name="send" size={16} />}
        </HeroButton>
      )}
      <HeroButton isIconOnly size="sm" variant="ghost" onPress={onCancel} accessibilityLabel={t('thread.voice.cancel')}>
        <Ionicons name="close-circle-outline" size={18} color={theme.textSecondary} />
      </HeroButton>
    </Surface>
  );
}
