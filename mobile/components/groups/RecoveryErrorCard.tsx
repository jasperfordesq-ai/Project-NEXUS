// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTheme } from '@/lib/hooks/useTheme';

/** Something the member had not finished sending could not be read back from this phone. */
export default function RecoveryErrorCard({ message, isRetrying, onRetry, testID }: {
  message: string;
  isRetrying: boolean;
  onRetry: () => void;
  testID: string;
}) {
  const { t } = useTranslation(['common']);
  const theme = useTheme();
  return (
    <HeroCard className="rounded-panel p-0" testID={testID}>
      <HeroCard.Body className="gap-2 p-4">
        <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{message}</Text>
        <HeroButton size="sm" variant="secondary" isDisabled={isRetrying} accessibilityState={{ busy: isRetrying, disabled: isRetrying }} onPress={onRetry}>
          <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
        </HeroButton>
      </HeroCard.Body>
    </HeroCard>
  );
}
