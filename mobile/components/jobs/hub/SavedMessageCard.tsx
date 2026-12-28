// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useSavedMessage } from '@/components/jobs/useSavedMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** The cover message kept for the next application. The form to apply is not always there, so it can be deleted here too. */
export default function SavedMessageCard({ isShown }: { isShown: boolean }) {
  const { t } = useTranslation('jobs');
  const theme = useTheme();
  const saved = useSavedMessage(isShown);
  return (
    <>
      {saved.text ? (
        <View className="mx-4 mb-3 items-start gap-1 rounded-2xl px-4 py-3" style={{ backgroundColor: theme.surface }} testID="jobs-saved-message">
          <Text accessibilityRole="header" className="text-sm font-semibold" style={{ color: theme.text }}>{t('saved_profile.heading')}</Text>
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={3}>{saved.text}</Text>
          <HeroButton variant="ghost" size="sm" style={{ minHeight: 48, marginLeft: -12 }} onPress={saved.askToDelete}>
            <HeroButton.Label style={{ color: theme.error }}>{t('saved_profile.delete')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}
      {saved.confirmDialog}
    </>
  );
}
