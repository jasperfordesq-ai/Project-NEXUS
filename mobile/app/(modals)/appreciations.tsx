// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { useTranslation } from 'react-i18next';

import {
  getUserAppreciations,
  reactToAppreciation,
  type Appreciation,
  type AppreciationReactionType,
} from '@/lib/api/appreciations';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { useServerMemberName } from '@/lib/hooks/useServerMemberName';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { ApiResponseError } from '@/lib/api/client';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { isRefusalStatus } from '@/lib/api/refusal';
import { withRouteGate } from '@/components/withRouteGate';

const REACTIONS: { key: AppreciationReactionType; icon: keyof typeof Ionicons.glyphMap }[] = [
  { key: 'heart', icon: 'heart-outline' },
  { key: 'clap', icon: 'sparkles-outline' },
  { key: 'star', icon: 'star-outline' },
];

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

function AppreciationsScreen() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const params = useLocalSearchParams<{ userId?: string | string[]; id?: string | string[] }>();
  return (
    <ModalErrorBoundary>
      <AppreciationsScreenInner key={JSON.stringify([tenant?.id ?? tenant?.slug, user?.id, params.userId ?? params.id ?? ''])} />
    </ModalErrorBoundary>
  );
}

function AppreciationsScreenInner() {
  const { t } = useTranslation(['members', 'common']);
  const params = useLocalSearchParams<{ userId?: string | string[]; id?: string | string[] }>();
  const rawUserId = params.userId ?? params.id;
  const numericUserId = typeof rawUserId === 'string' ? Number(rawUserId) : 0;
  const userId = Number.isSafeInteger(numericUserId) && numericUserId > 0 ? String(numericUserId) : '';
  // F-198: never the link's `?name=` — that is whatever the link's author typed.
  // Only the server's description of the member names the wall.
  const titleName = useServerMemberName(userId);
  const { isAuthenticated } = useAuth();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Appreciation[]>([]);
  const [reactingIds, setReactingIds] = useState<Set<number>>(new Set());
  const pendingReactions = useRef(new Set<number>());
  const reactionVersions = useRef(new Map<number, number>());
  const unconfirmedReactions = useRef(new Set<number>());
  const [unconfirmedIds, setUnconfirmedIds] = useState<Set<number>>(new Set());
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    async () => {
      const versions = new Map(reactionVersions.current);
      return { ...await getUserAppreciations(userId, page, 20), requestedPage: page, reactionVersions: versions };
    },
    [userId, page],
    { enabled: userId.trim().length > 0, clearOnRefusal: true },
  );
  /* 🔴 A member whose profile is private, or who has left, answers 403/404 — a Retry
     there is a button that can never work. */
  const refused = isRefusalStatus(errorStatus);

  useEffect(() => {
    if (refused) {
      setItems([]);
      return;
    }
    if (!data?.data) return;
    for (const item of data.data) {
      if (!pendingReactions.current.has(item.id)
        && (reactionVersions.current.get(item.id) ?? 0) === (data.reactionVersions?.get(item.id) ?? 0)) {
        unconfirmedReactions.current.delete(item.id);
      }
    }
    setUnconfirmedIds(new Set(unconfirmedReactions.current));
    setItems((current) => {
      const currentById = new Map(current.map((item) => [item.id, item]));
      // A read begun before/during a reaction cannot confirm that write's result.
      // Fresh reads after settlement remain authoritative, including other members' counts.
      const incoming = data.data.map((item) => {
        const previous = currentById.get(item.id);
        const changedDuringRead = (reactionVersions.current.get(item.id) ?? 0)
          !== (data.reactionVersions?.get(item.id) ?? 0);
        if (previous && (pendingReactions.current.has(item.id) || changedDuringRead)) {
          return { ...item, my_reaction: previous.my_reaction, reactions_count: previous.reactions_count };
        }
        return item;
      });
      if (data.requestedPage === 1) return incoming;
      // Attribute rows to the response's page, never the currently requested page.
      const seen = new Set(current.map((item) => item.id));
      return [...current, ...incoming.filter((item) => !seen.has(item.id))];
    });
  }, [data, refused]);

  const totalPages = useMemo(() => data?.meta?.last_page ?? data?.meta?.total_pages ?? 1, [data?.meta?.last_page, data?.meta?.total_pages]);
  const canLoadMore = page < totalPages;
  const hasUnconfirmedReaction = items.some((item) => unconfirmedIds.has(item.id));

  function handleRefresh() {
    setPage(1);
    refresh();
  }

  function handleLoadMore() {
    if (!isMounted.current || isLoading || error || !canLoadMore || data?.requestedPage !== page) return;
    // Captured callbacks can repeat before React renders the loading state.
    setPage(page + 1);
  }

  async function handleReaction(appreciation: Appreciation, reactionType: AppreciationReactionType) {
    if (!isMounted.current || pendingReactions.current.has(appreciation.id) || unconfirmedReactions.current.has(appreciation.id)) return;
    if (!isAuthenticated) {
      showToast({ title: t('appreciations.signInTitle'), description: t('appreciations.signInMessage'), variant: 'warning' });
      return;
    }
    const priorReaction = appreciation.my_reaction ?? null;
    pendingReactions.current.add(appreciation.id);
    reactionVersions.current.set(appreciation.id, (reactionVersions.current.get(appreciation.id) ?? 0) + 1);
    setReactingIds(new Set(pendingReactions.current));
    setItems((current) =>
      current.map((item) => item.id === appreciation.id
        ? {
            ...item,
            my_reaction: priorReaction === reactionType ? null : reactionType,
            reactions_count: priorReaction === reactionType
              ? Math.max(0, item.reactions_count - 1)
              : priorReaction
                ? item.reactions_count
                : item.reactions_count + 1,
          }
        : item),
    );

    try {
      const response = await reactToAppreciation(appreciation.id, reactionType);
      if (!isMounted.current) return;
      const nextReaction = response.data?.reaction_type ?? null;
      setItems((current) =>
        current.map((item) => item.id === appreciation.id ? { ...item, my_reaction: nextReaction } : item),
      );
    } catch (err) {
      if (!isMounted.current) return;
      if (!(err instanceof ApiResponseError) || err.status === 0 || err.status >= 500) {
        // The toggle may have committed. A second write could undo it: read first.
        unconfirmedReactions.current.add(appreciation.id);
        setUnconfirmedIds(new Set(unconfirmedReactions.current));
        handleRefresh();
        return;
      }
      setItems((current) => current.map((item) => item.id === appreciation.id
        ? { ...item, my_reaction: appreciation.my_reaction, reactions_count: appreciation.reactions_count }
        : item));
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('appreciations.reactionFailed')), variant: 'danger' });
    } finally {
      reactionVersions.current.set(appreciation.id, (reactionVersions.current.get(appreciation.id) ?? 0) + 1);
      pendingReactions.current.delete(appreciation.id);
      if (isMounted.current) setReactingIds(new Set(pendingReactions.current));
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={titleName ? t('appreciations.wallTitleFor', { name: titleName }) : t('appreciations.wallTitle')}
        backLabel={t('common:back')}
        fallbackHref={userId ? { pathname: '/(modals)/member-profile', params: { id: userId } } : '/(tabs)/profile'}
      />
      <FlatList<Appreciation>
        data={refused ? [] : items}
        keyExtractor={(item) => String(item.id)}
        refreshControl={<RefreshControl refreshing={isLoading && page === 1} onRefresh={handleRefresh} tintColor={primary} colors={[primary]} />}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        ListHeaderComponent={
          <>
          <HeroCard variant="default" className="mb-4 overflow-hidden rounded-panel p-0">
            <View className="h-1" style={{ backgroundColor: primary }} />
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-start gap-3">
                <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                  <Ionicons name="chatbubble-ellipses-outline" size={24} color={primary} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-2xl font-bold leading-8" style={{ color: theme.text }}>
                    {t('appreciations.wallTitle')}
                  </Text>
                  <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
                    {t('appreciations.wallSubtitle')}
                  </Text>
                </View>
              </View>
            </HeroCard.Body>
          </HeroCard>
          {hasUnconfirmedReaction && !refused ? (
            <ErrorState title={t('appreciations.reactionUnconfirmed')}
              subtitle={t('appreciations.reactionUnconfirmedBody')}
              onRetry={handleRefresh} isRetrying={isLoading} />
          ) : null}
          {items.length > 0 && !refused && !hasUnconfirmedReaction ? (
            <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
          ) : null}
          </>
        }
        renderItem={({ item }) => (
          <AppreciationCard
            item={item}
            primary={primary}
            isReacting={reactingIds.has(item.id)}
            isUnconfirmed={unconfirmedIds.has(item.id)}
            onReact={(reaction) => void handleReaction(item, reaction)}
          />
        )}
        ListEmptyComponent={
          isLoading && page === 1 ? (
            <View className="items-center justify-center py-16">
              <LoadingSpinner />
            </View>
          ) : (
            <Surface variant="secondary" className="rounded-panel p-4">
              <EmptyState
                icon={error ? 'warning-outline' : 'chatbubble-ellipses-outline'}
                title={!userId ? t('common:errors.notAvailableTitle') : error ? t('appreciations.errorTitle') : t('appreciations.emptyTitle')}
                subtitle={!userId ? t('common:errors.notAvailableHint') : error ?? t('appreciations.emptySubtitle')}
                // 🔴 A private profile answers 403/404 — no Retry can clear that.
                actionLabel={error && !refused ? t('common:buttons.retry') : undefined}
                onAction={error && !refused ? handleRefresh : undefined}
              />
            </Surface>
          )
        }
        ListFooterComponent={
          canLoadMore && !error ? (
            <HeroButton className="mt-4" variant="secondary" onPress={handleLoadMore} isDisabled={isLoading}>
              {isLoading && page > 1 ? <Spinner size="sm" /> : <Ionicons name="chevron-down-outline" size={16} color={primary} />}
              <HeroButton.Label>{t('appreciations.loadMore')}</HeroButton.Label>
            </HeroButton>
          ) : null
        }
      />
    </SafeAreaView>
  );
}

function AppreciationCard({
  item,
  primary,
  isReacting,
  isUnconfirmed,
  onReact,
}: {
  item: Appreciation;
  primary: string;
  isReacting: boolean;
  isUnconfirmed: boolean;
  onReact: (reaction: AppreciationReactionType) => void;
}) {
  /*
    🔴 This asked for the `profile` namespace, which has no `appreciations` block — the keys
    live in `members`, which the parent screen already uses. `lib/i18n.ts` sets a `defaultNS`
    but no `fallbackNS`, so i18next returned each key verbatim: every card's three reaction
    buttons read literally "appreciations.react.heart", "appreciations.react.clap" and
    "appreciations.react.star", and a note from a deleted sender was attributed to
    "appreciations.someone". Found by the 2026-09-07 audit (F/F-5).
  */
  const { t } = useTranslation('members');
  const theme = useTheme();
  const senderName = item.sender?.name ?? t('appreciations.someone');
  const senderId = item.sender?.id;
  const sender = (
    <View className="flex-row items-center gap-3" style={{ minHeight: 48 }}>
      <Avatar uri={item.sender?.avatar_url ?? null} name={senderName} size={38} decorative />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-bold" style={{ color: theme.text }}>{senderName}</Text>
        <Text className="text-xs" style={{ color: theme.textSecondary }}>{formatDate(item.created_at)}</Text>
      </View>
    </View>
  );

  return (
    <HeroCard variant="default" className="mb-3 rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <View className="flex-row items-center gap-3">
          {senderId ? (
            <NativePressable
              className="min-w-0 flex-1"
              feedback="highlight"
              accessibilityRole="button"
              accessibilityLabel={[t('memberCard.accessibilityLabel', { name: senderName }), formatDate(item.created_at)].filter(Boolean).join('. ')}
              onPress={() => router.push({ pathname: '/(modals)/member-profile', params: { id: String(senderId) } })}
              testID={`appreciation-sender-${item.id}`}
            >
              {sender}
            </NativePressable>
          ) : <View className="min-w-0 flex-1">{sender}</View>}
          {item.reactions_count > 0 ? (
            <Chip size="sm" variant="secondary">
              <Ionicons name="heart-outline" size={12} color={primary} />
              <Chip.Label>{item.reactions_count}</Chip.Label>
            </Chip>
          ) : null}
        </View>
        <Text className="text-base leading-6" style={{ color: theme.text }}>
          {item.message}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          {REACTIONS.map((reaction) => {
            const selected = item.my_reaction === reaction.key;
            return (
              <HeroButton
                key={reaction.key}
                size="sm"
                variant={selected ? 'secondary' : 'ghost'}
                isDisabled={isReacting || isUnconfirmed}
                onPress={() => onReact(reaction.key)}
                accessibilityLabel={t(`appreciations.reaction.${reaction.key}`)}
              >
                {isReacting && selected ? <Spinner size="sm" /> : <Ionicons name={reaction.icon} size={16} color={selected ? primary : theme.textMuted} />}
                <HeroButton.Label style={{ color: selected ? primary : theme.textSecondary }}>
                  {t(`appreciations.react.${reaction.key}`)}
                </HeroButton.Label>
              </HeroButton>
            );
          })}
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

export default withRouteGate(AppreciationsScreen, 'appreciations');
