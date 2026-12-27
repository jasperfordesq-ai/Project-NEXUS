// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import MemberLink from '@/components/MemberLink';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { Connection, ConnectionListStatus } from '@/lib/api/connections';
import { displayName } from '@/lib/api/messages';
import { useTheme } from '@/lib/hooks/useTheme';
import { dateLocale } from '@/lib/utils/dateLocale';
import { memberText } from '@/lib/utils/plainText';

export type ConnectionAction = 'accept' | 'decline' | 'cancel' | 'remove';

/** From here two buttons side by side leave their words no room on a narrow phone. */
const STACK_BUTTONS_SCALE = 1.15;
/** And here two round buttons beside the name leave the name none. */
const LARGE_TEXT_SCALE = 1.3;
/** Two lines never hold more than this, and a screen reader should not read out a whole life story. */
const BIO_LENGTH = 200;

function formatDate(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function shortBio(value?: string | null): string {
  const text = memberText(value).replace(/\s+/g, ' ').trim();
  return text.length > BIO_LENGTH ? `${text.slice(0, BIO_LENGTH).trimEnd()}…` : text;
}

interface ConnectionRowProps {
  connection: Connection;
  tab: ConnectionListStatus;
  /** What is being done to this row right now: its button shows the spinner. */
  acting: ConnectionAction | null;
  /** Another row's action is on its way; one at a time. */
  locked: boolean;
  /** This community has messages switched on. */
  canMessage: boolean;
  onAction: (connection: Connection, action: ConnectionAction) => void;
  onMessage: (connection: Connection) => void;
  /** The menu of a connected member. */
  onMore: (connection: Connection) => void;
}

/** One person in the Connections list, in the shape of the members list, with what can be done here. */
function ConnectionRowView({ connection, tab, acting, locked, canMessage, onAction, onMessage, onMore }: ConnectionRowProps) {
  const { t } = useTranslation(['members', 'common']);
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const isLargeText = fontScale > LARGE_TEXT_SCALE;
  const isStacked = fontScale > STACK_BUTTONS_SCALE;

  const isConnected = tab === 'accepted';
  const name = displayName(connection.user, t('connections.unknownMember'));
  const bio = shortBio(connection.user.bio);
  const town = connection.user.location?.trim() ?? '';
  // `created_at` is the day of the request; the two connected on the day it was answered.
  const date = formatDate(isConnected ? connection.updated_at ?? connection.created_at : connection.created_at);
  const since = date ? t(isConnected ? 'connections.connectedSince' : 'connections.requestedOn', { date }) : '';

  // "Accept" on its own does not say who, when a screen reader goes from button to button.
  const spoken = (label: string) => `${label}: ${name}`;

  function answer(action: ConnectionAction, label: string, variant: 'primary' | 'secondary') {
    return (
      <HeroButton
        size="sm"
        variant={variant}
        testID={`connection-${action}-${connection.user.id}`}
        style={isStacked ? undefined : { flex: 1 }}
        isDisabled={locked || acting !== null}
        accessibilityLabel={spoken(label)}
        accessibilityState={{ busy: acting === action }}
        onPress={() => onAction(connection, action)}
      >
        {acting === action ? <Spinner size="sm" /> : null}
        <HeroButton.Label>{label}</HeroButton.Label>
      </HeroButton>
    );
  }

  const connectedButtons = isConnected ? (
    <View className="flex-row gap-1">
      {canMessage ? (
        <HeroButton
          isIconOnly
          size="sm"
          variant="secondary"
          testID={`connection-message-${connection.user.id}`}
          accessibilityLabel={spoken(t('connections.message'))}
          onPress={() => onMessage(connection)}
          style={{ width: 48, height: 48 }}
        >
          <Ionicons name="chatbubble-outline" size={20} color={theme.text} />
        </HeroButton>
      ) : null}
      <HeroButton
        isIconOnly
        size="sm"
        variant="ghost"
        testID={`connection-more-${connection.user.id}`}
        accessibilityLabel={spoken(t('profile.moreActions'))}
        accessibilityState={{ busy: acting === 'remove' }}
        isDisabled={locked || acting !== null}
        onPress={() => onMore(connection)}
        style={{ width: 48, height: 48 }}
      >
        {acting === 'remove'
          ? <Spinner size="sm" />
          : <Ionicons name="ellipsis-horizontal" size={20} color={theme.textSecondary} />}
      </HeroButton>
    </View>
  ) : null;

  return (
    <HeroCard
      variant="default"
      className="mx-4 my-1 overflow-hidden rounded-panel p-0"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <HeroCard.Body className="gap-3 p-3">
        <View className="flex-row items-center gap-2">
          <MemberLink
            memberId={connection.user.id}
            name={name}
            details={[bio, town, since]}
            className="min-w-0 flex-1"
            contentClassName="flex-row items-start gap-3"
            testID={`connection-profile-${connection.user.id}`}
          >
            <Avatar uri={connection.user.avatar_url ?? null} name={name} size={48} decorative />
            <View className="min-h-12 min-w-0 flex-1 justify-center gap-1">
              <Text className="text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={2}>{name}</Text>
              {bio ? (
                // Who somebody is matters most when they ask to connect.
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={isConnected ? 1 : 2}>{bio}</Text>
              ) : null}
              {town ? (
                <View className="flex-row items-center gap-1">
                  <Ionicons name="location-outline" size={13} color={theme.textMuted} />
                  <Text className="min-w-0 flex-1 text-xs leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>{town}</Text>
                </View>
              ) : null}
              {since ? <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{since}</Text> : null}
            </View>
          </MemberLink>
          {isLargeText ? null : connectedButtons}
        </View>

        {isConnected ? (isLargeText ? <View className="flex-row justify-end">{connectedButtons}</View> : null) : (
          <View className={isStacked ? 'gap-2' : 'flex-row gap-2'}>
            {tab === 'pending_received' ? (
              <>
                {answer('accept', t('connections.accept'), 'primary')}
                {answer('decline', t('connections.decline'), 'secondary')}
              </>
            ) : answer('cancel', t('connections.cancel'), 'secondary')}
          </View>
        )}
      </HeroCard.Body>
    </HeroCard>
  );
}

const ConnectionRow = memo(ConnectionRowView);

export default ConnectionRow;
