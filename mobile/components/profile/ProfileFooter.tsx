// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, useWindowDimensions, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { EventSection } from '@/components/events/EventSection';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import type { MemberConnection } from '@/lib/profile/useMemberConnection';
import { useBottomInset } from '@/lib/ui/rootInsets';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

/**
 * The bar at the foot of someone else's profile: Message, and where the two of you stand.
 *
 * In the normal flow, so the page above always ends where the bar begins, and padded by the
 * inset the app records at its root: inside a modal the usual one is 0 on Android.
 */
export default function ProfileFooter({ connection, onMessage }: {
  /** Null when connecting is switched off here, or not allowed with this member. */
  connection: MemberConnection | null;
  onMessage: (() => void) | null;
}) {
  const { t } = useTranslation('members');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const bottomInset = useBottomInset();
  const { fontScale, width } = useWindowDimensions();

  const status = connection?.status;
  const standing: { icon: IoniconName; colour: string; label: string } | null =
    status === 'connected' ? { icon: 'checkmark-circle', colour: theme.success, label: t('profile.connected') }
      : status === 'pending_sent' ? { icon: 'time-outline', colour: theme.warning, label: t('profile.pendingSent') }
        : null;
  // A request from them is answered at the top of the page, under their name.
  const showsConnect = Boolean(connection) && !standing && status !== 'pending_received';
  const connectLabel = connection?.failed ? t('profile.connectionStatusUnavailable') : t('profile.connect');
  if (!onMessage && !showsConnect && !standing) return null;

  const stacked = fontScale > 1.15 || width < 360 || (showsConnect && connectLabel.length > 16) || t('profile.message').length > 16;

  return (
    <View
      testID="member-profile-footer"
      style={{
        backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.border,
        paddingHorizontal: 16, paddingTop: 12, paddingBottom: Math.max(12, bottomInset + 8),
      }}
    >
      <View className={stacked ? 'gap-3' : 'flex-row items-center gap-3'}>
        {onMessage ? (
          <Button testID="member-profile-message" variant="primary" style={stacked ? undefined : { flex: 1 }} onPress={onMessage} accessibilityLabel={t('profile.sendMessage')}>
            <AccentIcon name="chatbubble-outline" size={18} />
            <Button.Label>{t('profile.message')}</Button.Label>
          </Button>
        ) : null}
        {showsConnect && connection ? (
          <Button
            testID="member-profile-connect"
            variant={onMessage ? 'secondary' : 'primary'}
            style={stacked ? undefined : { flex: 1 }}
            // Not to be pressed until the server has said they are not connected already.
            isDisabled={connection.busy || connection.checking || (status === null && !connection.failed)}
            onPress={() => void (connection.failed ? connection.reload() : connection.connect())}
            accessibilityLabel={connectLabel}
            accessibilityState={{ busy: connection.busy || connection.checking }}
          >
            {connection.busy ? <Spinner size="sm" />
              : onMessage ? <Ionicons name={connection.failed ? 'refresh-outline' : 'person-add-outline'} size={18} color={primary} />
                : <AccentIcon name={connection.failed ? 'refresh-outline' : 'person-add-outline'} size={18} />}
            <Button.Label>{connectLabel}</Button.Label>
          </Button>
        ) : null}
        {standing ? (
          <View
            testID="member-profile-standing"
            accessible
            accessibilityLabel={standing.label}
            accessibilityLiveRegion="polite"
            className="flex-row items-center justify-center gap-2"
            style={[{ minHeight: 44 }, stacked ? null : { flex: 1 }]}
          >
            {connection?.busy ? <Spinner size="sm" /> : <Ionicons name={standing.icon} size={20} color={standing.colour} />}
            <Text className="shrink text-base font-semibold" style={{ color: theme.text }}>{standing.label}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/** Someone is waiting for an answer, so it stands directly under their name. */
export function ConnectionRequestNotice({ name, connection }: { name: string; connection: MemberConnection }) {
  const { t } = useTranslation('members');
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.15;
  return (
    <EventSection testID="member-profile-request">
      <View className="flex-row items-start gap-2">
        <Ionicons name="person-add-outline" size={20} color={theme.warning} />
        <Text className="min-w-0 flex-1 text-base" style={{ color: theme.text }}>{t('profile.requestFrom', { name })}</Text>
      </View>
      <View className={stacked ? 'gap-3' : 'flex-row gap-3'}>
        <Button testID="member-profile-accept" variant="primary" style={stacked ? undefined : { flex: 1 }} isDisabled={connection.busy} onPress={() => void connection.accept()} accessibilityState={{ busy: connection.busy }}>
          <Button.Label>{t('profile.accept')}</Button.Label>
        </Button>
        <Button testID="member-profile-decline" variant="secondary" style={stacked ? undefined : { flex: 1 }} isDisabled={connection.busy} onPress={() => void connection.decline()} accessibilityState={{ busy: connection.busy }}>
          <Button.Label>{t('profile.decline')}</Button.Label>
        </Button>
      </View>
    </EventSection>
  );
}
