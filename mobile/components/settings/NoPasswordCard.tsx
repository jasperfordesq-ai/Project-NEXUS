// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Card as HeroCard, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import Button from '@/components/ui/Button';
import { forgotPassword } from '@/lib/api/auth';
import { describeApiError } from '@/lib/api/describeApiError';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';

/**
 * Shown in place of a password box to a member who signs in with Google or another account
 * and so has no password to type. Without it, changing the password, turning on two-factor
 * and deleting the account were all dead ends on the phone.
 */
export default function NoPasswordCard() {
  const { t } = useTranslation(['settings']);
  const theme = useTheme();
  const { user } = useAuth();
  const email = user?.email ?? '';
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState('');
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  async function send() {
    if (state === 'sending' || !email) return;
    setState('sending');
    setError('');
    try {
      await forgotPassword(email);
      if (isMounted.current) setState('sent');
    } catch (reason) {
      if (!isMounted.current) return;
      setState('idle');
      setError(describeApiError(reason, t('noPassword.failed')));
    }
  }

  return (
    <HeroCard className="rounded-panel p-0" testID="no-password-card">
      <HeroCard.Body className="gap-3 p-4">
        <Text accessibilityRole="header" className="text-lg font-bold" style={{ color: theme.text }}>{t('noPassword.title')}</Text>
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('noPassword.body')}</Text>
        {state === 'sent' ? (
          <View accessibilityLiveRegion="polite">
            <Text testID="no-password-sent" className="text-sm font-semibold leading-5" style={{ color: theme.text }}>
              {t('noPassword.sent')}
            </Text>
          </View>
        ) : (
          <Button fullWidth isLoading={state === 'sending'} disabled={!email} onPress={() => void send()} testID="no-password-send">
            {t('noPassword.action')}
          </Button>
        )}
        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-danger">{error}</Text>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}
