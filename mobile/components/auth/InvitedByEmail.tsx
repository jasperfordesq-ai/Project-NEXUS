// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Alert } from 'heroui-native';
import Button from '@/components/ui/Button';

/**
 * On the sign-up screen, for someone an administrator has already added.
 *
 * Their invitation email has a "Set your password" button, so they have an account, and the
 * form can only turn them away: their address is taken, and an "Invite only" community also
 * asks for a code they were never given (joining audit, November 2026).
 *
 * Everyone who opens the screen sees the same words, whoever they are, so they give nothing
 * away about which addresses have an account.
 */
export default function InvitedByEmail({ needsCode = false }: {
  /** The form asks for an invite code: say this first, and say it plainly. */
  needsCode?: boolean;
}) {
  const { t } = useTranslation('auth');
  const router = useRouter();
  const chooseYourPassword = (
    <Button
      variant="outline"
      size="sm"
      fullWidth
      onPress={() => router.push('/forgot-password?first=1' as never)}
      accessibilityLabel={t('forgotPassword.firstTitle')}
    >
      {t('forgotPassword.firstTitle')}
    </Button>
  );

  if (needsCode) {
    return (
      <Alert status="accent" className="mb-4">
        <Alert.Indicator />
        <Alert.Content>
          <Alert.Title>{t('register.invitedTitle')}</Alert.Title>
          <Alert.Description>{t('register.invitedBodyCode')}</Alert.Description>
          <View className="mt-2">{chooseYourPassword}</View>
        </Alert.Content>
      </Alert>
    );
  }

  return (
    <View className="w-full items-center gap-2">
      <Text className="text-muted-foreground text-sm text-center">
        {`${t('register.invitedTitle')} ${t('register.invitedBody')}`}
      </Text>
      {chooseYourPassword}
    </View>
  );
}
