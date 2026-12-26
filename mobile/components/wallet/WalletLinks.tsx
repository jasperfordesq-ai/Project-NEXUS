// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';

/** The pages that belong with a wallet: its statement, the pass for partner venues, and help. */
export default function WalletLinks({ onStatement }: { onStatement: () => void }) {
  const { t } = useTranslation('wallet');
  const primary = usePrimaryColor();
  const { hasFeature } = useTenant();

  const link = (icon: ComponentProps<typeof Ionicons>['name'], label: string, onPress: () => void, testID: string) => (
    <Button key={testID} size="sm" variant="secondary" style={{ minHeight: 48 }} onPress={onPress} testID={testID}>
      <Ionicons name={icon} size={16} color={primary} />
      <Button.Label>{label}</Button.Label>
    </Button>
  );

  return (
    <View className="flex-row flex-wrap gap-2">
      {link('document-text-outline', t('links.statement'), onStatement, 'wallet-link-statement')}
      {hasFeature('partner_venues')
        ? link('qr-code-outline', t('links.venuePass'), () => router.push('/(modals)/venue-pass' as Href), 'wallet-link-venue-pass')
        : null}
      {link('help-circle-outline', t('links.help'), () => router.push({ pathname: '/(modals)/help-guide', params: { section: 'wallet' } } as unknown as Href), 'wallet-link-help')}
    </View>
  );
}
