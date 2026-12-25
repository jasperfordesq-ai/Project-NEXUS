// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { isRefusalStatus } from '@/lib/api/refusal';
import { acceptGroupInvite, getGroupInvitePreview } from '@/lib/api/groups';
import { markGroupsChanged } from '@/lib/groups/listVersion';
import { useApi } from '@/lib/hooks/useApi';
import { useTheme } from '@/lib/hooks/useTheme';
import { imageDescription } from '@/lib/utils/imageDescription';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

/** The server's reason for refusing an invitation, in our own words. */
const REASONS: Record<string, string> = {
  EXPIRED: 'groups:invite_accept.error_expired',
  REVOKED: 'groups:invite_accept.error_revoked',
  EMAIL_MISMATCH: 'groups:invite_accept.error_email_mismatch',
  CAPACITY_FULL: 'groups:invite_accept.error_capacity',
  MEMBERSHIP_LIMIT_REACHED: 'groups:invite_accept.error_limit',
  GROUP_UNAVAILABLE: 'groups:invite_accept.error_group_unavailable',
};

function GroupInviteScreen() {
  const { t } = useTranslation(['groups', 'common']);
  const { token = '' } = useLocalSearchParams<{ token?: string }>();
  const theme = useTheme();
  const validToken = /^[A-Za-z0-9]{40}$/.test(token);
  const previewState = useApi(() => getGroupInvitePreview(token), [token], { enabled: validToken });
  const [accepting, setAccepting] = useState(false);
  const [acceptedGroupId, setAcceptedGroupId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const preview = previewState.data;
  const alreadyMember = preview?.membership.status === 'active';

  async function accept() {
    if (accepting) return;
    setAccepting(true);
    setActionError(null);
    try {
      setAcceptedGroupId((await acceptGroupInvite(token)).group.id);
      markGroupsChanged();
    } catch (error) {
      const reason = error instanceof ApiResponseError && error.code ? REASONS[error.code] : undefined;
      setActionError(reason ? t(reason) : describeApiError(error, t('common:errors.generic')));
    } finally {
      setAccepting(false);
    }
  }

  const openGroup = (groupId: number) => router.replace({ pathname: '/(modals)/group-detail', params: { id: String(groupId) } });

  function renderBody() {
    if (validToken && previewState.isLoading && !preview) return <LoadingSpinner />;
    if (!preview) {
      const reason = REASONS[previewState.errorCode ?? ''];
      // Trying again can help with a lost connection or a busy server, never with a refusal.
      const retry = validToken && !reason && !isRefusalStatus(previewState.errorStatus);
      return (
        <EmptyState
          testID={retry ? undefined : 'group-invite-refused'}
          icon="warning-outline"
          title={t('groups:invite_accept.title')}
          subtitle={retry ? previewState.error ?? t('common:errors.generic') : t(reason ?? 'groups:invite_accept.error_invalid')}
          actionLabel={retry ? t('common:buttons.retry') : t('groups:browseGroups')}
          onAction={retry ? previewState.refresh : () => router.replace('/(modals)/groups')}
        />
      );
    }

    const isMember = acceptedGroupId !== null || alreadyMember;
    const picture = resolveImageUrl(preview.group.image_url);
    return (
      <HeroCard className="overflow-hidden rounded-panel p-0">
        {picture ? (
          <RemoteImage
            uri={picture}
            style={{ width: '100%', height: 160 }}
            fallbackIcon="people-outline"
            accessibilityLabel={imageDescription(preview.group.image_alt) ?? undefined}
            testID="group-invite-picture"
          />
        ) : null}
        <HeroCard.Body className="items-center gap-4 p-6">
          <Text accessibilityRole="header" className="text-center text-2xl font-bold" style={{ color: theme.text }}>
            {acceptedGroupId !== null ? t('groups:invite_accept.success_title') : preview.group.name}
          </Text>
          <Chip size="sm" variant="secondary"><Chip.Label>{t('groups:members', { count: preview.group.member_count })}</Chip.Label></Chip>
          <Text className="text-center text-base leading-6" style={{ color: theme.textSecondary }}>
            {isMember ? t('groups:invite_accept.success_description') : t('groups:invite_accept.description')}
          </Text>
          {actionError ? <Text accessibilityRole="alert" className="text-center text-sm text-danger">{actionError}</Text> : null}
          <HeroButton
            className="w-full"
            isDisabled={accepting}
            onPress={() => (isMember ? openGroup(acceptedGroupId ?? preview.group.id) : void accept())}
          >
            <HeroButton.Label>
              {isMember
                ? t('groups:invite_accept.go_to_group')
                : accepting ? t('groups:invite_accept.accepting') : t('groups:invite_accept.accept')}
            </HeroButton.Label>
          </HeroButton>
        </HeroCard.Body>
      </HeroCard>
    );
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('groups:invite_accept.title')} backLabel={t('common:back')} fallbackHref="/(modals)/groups" />
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 16, paddingBottom: 40 }}>
          {renderBody()}
        </ScrollView>
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

export default withRouteGate(GroupInviteScreen, 'group-invite');
