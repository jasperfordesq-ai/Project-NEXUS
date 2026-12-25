// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef, useState } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { requestCoordinator, type ThreadSafeguarding } from '@/lib/api/messages';
import { useTheme } from '@/lib/hooks/useTheme';
import { useReadableColour } from '@/lib/theme/accentForeground';

function Notice({ title, message, children }: { title: string; message: string; children?: React.ReactNode }) {
  const theme = useTheme();
  const readable = useReadableColour();
  return (
    <Surface testID="thread-restriction" variant="secondary" className="mx-3 my-2 flex-row items-start gap-3 rounded-panel-inner px-3 py-3">
      <Ionicons name="lock-closed-outline" size={20} color={readable(theme.error)} style={{ marginTop: 1 }} />
      <View className="min-w-0 flex-1 gap-1">
        <Text accessibilityRole="header" className="text-sm font-semibold" style={{ color: theme.text }}>{title}</Text>
        <Text className="text-xs leading-5" style={{ color: theme.textSecondary }}>{message}</Text>
        {children}
      </View>
    </Surface>
  );
}

/** Messaging is switched off for this member, or the server has just said no and why. */
export function RestrictionNotice({ reason }: { reason: string | null }) {
  const { t } = useTranslation('messages');
  return <Notice title={t('thread.messagingRestrictedTitle')} message={reason || t('thread.messagingRestrictedContact')} />;
}

/**
 * Why these two members may not message each other yet, shown before anything is typed, with
 * the way forward: opening a conversation tells nobody, so asking a coordinator is a button.
 */
export function SafeguardingNotice({
  safeguarding,
  partnerId,
  onContactAllowed,
}: {
  safeguarding: ThreadSafeguarding;
  partnerId: number | null;
  /** The server says contact is in fact allowed: read the conversation again. */
  onContactAllowed: () => void;
}) {
  const { t } = useTranslation('messages');
  const theme = useTheme();
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [failure, setFailure] = useState<string | null>(null);
  const inFlightRef = useRef(false);
  const checks = (safeguarding.required_vetting_labels ?? []).filter(Boolean);

  const ask = async () => {
    if (partnerId === null || inFlightRef.current) return;
    inFlightRef.current = true;
    setState('sending');
    setFailure(null);
    try {
      await requestCoordinator(partnerId);
      setState('sent');
      AccessibilityInfo.announceForAccessibility(t('thread.safeguarding.requested'));
    } catch (err) {
      setState('idle');
      if (err instanceof ApiResponseError && err.code === 'SAFEGUARDING_NOT_RESTRICTED') {
        onContactAllowed();
        return;
      }
      const message = describeApiError(err, t('thread.safeguarding.requestFailed'));
      setFailure(message);
      AccessibilityInfo.announceForAccessibility(message);
    } finally {
      inFlightRef.current = false;
    }
  };

  return (
    <Notice
      title={safeguarding.title || t('thread.safeguarding.title')}
      message={safeguarding.message || t('thread.messagingRestrictedContact')}
    >
      {checks.length > 0 ? (
        <Text className="text-xs font-medium leading-5" style={{ color: theme.text }}>
          {t('thread.safeguarding.checks', { checks: checks.join(', ') })}
        </Text>
      ) : null}
      {state === 'sent' ? (
        <Text testID="coordinator-requested" className="text-xs font-medium leading-5" style={{ color: theme.text }}>
          {t('thread.safeguarding.requested')}
        </Text>
      ) : safeguarding.can_request_coordinator && partnerId !== null ? (
        <View className="mt-1 items-start gap-1">
          <HeroButton
            size="sm"
            variant="primary"
            testID="request-coordinator"
            isDisabled={state === 'sending'}
            accessibilityState={{ busy: state === 'sending', disabled: state === 'sending' }}
            onPress={() => void ask()}
          >
            {state === 'sending' ? <Spinner size="sm" /> : null}
            <HeroButton.Label>{t(state === 'sending' ? 'thread.safeguarding.requesting' : 'thread.safeguarding.request')}</HeroButton.Label>
          </HeroButton>
          {failure ? <Text testID="coordinator-failed" className="text-xs leading-5" style={{ color: theme.error }}>{failure}</Text> : null}
        </View>
      ) : null}
    </Notice>
  );
}
