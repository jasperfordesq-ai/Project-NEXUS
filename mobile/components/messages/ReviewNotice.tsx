// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';

/**
 * 🔴 The safeguarding notice must stay easy to find. The full wording sits at the top of the
 * conversation, and this one line stays under the header wherever the reader is. Tapping it
 * opens and closes the wording; nothing takes the line itself away.
 */
export function ReviewNoticeBar() {
  const { t } = useTranslation('messages');
  const theme = useTheme();
  const readable = useReadableColour();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ backgroundColor: withAlpha(theme.warning, 0.1) }}>
      <Pressable
        testID="review-notice-bar"
        accessibilityRole="button"
        accessibilityLabel={`${t('thread.notice.title')}. ${t(open ? 'thread.notice.hide' : 'thread.notice.show')}`}
        accessibilityState={{ expanded: open }}
        hitSlop={{ top: 4, bottom: 4 }}
        onPress={() => setOpen((current) => !current)}
        className="flex-row items-center gap-2 px-4"
        style={{ minHeight: 40 }}
      >
        <Ionicons name="shield-checkmark-outline" size={16} color={readable(theme.warning)} />
        <Text className="min-w-0 flex-1 text-xs font-medium" style={{ color: theme.text }}>
          {t('thread.notice.title')}
        </Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textSecondary} />
      </Pressable>
      {open ? (
        <Text testID="review-notice-open" className="px-4 pb-2 text-xs leading-5" style={{ color: theme.textSecondary }}>
          {t('thread.reviewNotice')}
        </Text>
      ) : null}
    </View>
  );
}

/** The full wording, first thing in the conversation itself. */
export function ReviewNoticeText() {
  const { t } = useTranslation('messages');
  const theme = useTheme();
  const readable = useReadableColour();
  return (
    <View
      testID="review-notice-text"
      className="mb-2 flex-row items-start gap-2 rounded-panel-inner px-3 py-2"
      style={{ backgroundColor: withAlpha(theme.warning, 0.1) }}
    >
      <Ionicons name="shield-checkmark-outline" size={15} color={readable(theme.warning)} style={{ marginTop: 1 }} />
      <Text className="min-w-0 flex-1 text-xs leading-5" style={{ color: theme.textSecondary }}>
        {t('thread.reviewNotice')}
      </Text>
    </View>
  );
}
