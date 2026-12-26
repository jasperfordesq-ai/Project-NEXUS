// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';

/**
 * Credits were sent and no answer came back, so they may have gone.
 *
 * 🔴 Never call this a failure. A member told "could not send" changes a word and sends again, and
 * different details are a new payment: the credits leave twice. The same details are safe.
 */
export default function UncertainSendNotice({ reason, isRepeat, onReview }: {
  reason?: string;
  /** The form still holds exactly what was sent. */
  isRepeat: boolean;
  onReview: () => void;
}) {
  const { t } = useTranslation('wallet');
  const primary = usePrimaryColor();
  const theme = useTheme();

  return (
    <View accessibilityRole="alert" className="gap-2 rounded-panel-inner p-4" style={{ borderWidth: 1, borderColor: withAlpha(theme.warning, 0.45) }} testID="wallet-uncertain">
      <Text className="text-base font-bold" style={{ color: theme.text }}>{t('actions.uncertainTitle')}</Text>
      {reason ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{reason}</Text> : null}
      <Text className="text-sm leading-5" style={{ color: theme.text }}>
        {t(isRepeat ? 'actions.uncertainSame' : 'actions.uncertainChanged')}
      </Text>
      <Button size="sm" variant="secondary" className="self-start" style={{ minHeight: 48 }} onPress={onReview} testID="wallet-uncertain-review">
        <Ionicons name="receipt-outline" size={16} color={primary} />
        <Button.Label>{t('actions.reviewHistory')}</Button.Label>
      </Button>
    </View>
  );
}
