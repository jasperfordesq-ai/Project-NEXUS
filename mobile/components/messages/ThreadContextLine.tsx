// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import * as Haptics from '@/lib/haptics';
import { useApi } from '@/lib/hooks/useApi';
import { useTheme } from '@/lib/hooks/useTheme';
import { THREAD_CONTEXTS, type ThreadContext } from '@/lib/messages/threadContext';

/** What the conversation is about, in one line: its kind and its own title. Tapping opens it. */
export default function ThreadContextLine({ context }: { context: ThreadContext }) {
  const { t } = useTranslation('messages');
  const theme = useTheme();
  const config = THREAD_CONTEXTS[context.type];
  const { data, errorStatus } = useApi<{ data?: { title?: string | null } | null }>(
    () => config.load(context.id),
    [context.type, context.id],
  );
  const type = t(config.labelKey);
  const title = data?.data?.title?.trim();
  // Taken down, or not for this member. Any other failure may be the connection: still open it.
  const unavailable = !title && (errorStatus === 403 || errorStatus === 404 || errorStatus === 410);
  const words = unavailable ? t('thread.context.unavailable') : title;

  const line = (
    <>
      <Ionicons name={config.icon} size={18} color={theme.textSecondary} />
      <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={1}>
        {type}
        {words ? <Text className="font-semibold" style={{ color: unavailable ? theme.textSecondary : theme.text }}>{`  ${words}`}</Text> : null}
      </Text>
    </>
  );
  const rowClass = 'flex-row items-center gap-2 border-b border-border/50 px-4';

  if (unavailable) {
    return (
      <View testID="thread-context-card" accessible accessibilityLabel={`${type}, ${words}`} className={rowClass} style={{ minHeight: 48 }}>
        {line}
      </View>
    );
  }
  return (
    <Pressable
      testID="thread-context-card"
      accessibilityRole="button"
      accessibilityLabel={title ? t('thread.context.openItem', { type, title }) : `${type}, ${t('context.open')}`}
      className={rowClass}
      style={{ minHeight: 48 }}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        router.push({ pathname: config.pathname, params: { id: String(context.id) } } as never);
      }}
    >
      {line}
      <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
    </Pressable>
  );
}
