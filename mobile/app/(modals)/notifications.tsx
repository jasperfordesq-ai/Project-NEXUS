// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Swipeable } from 'react-native-gesture-handler';
import { Ionicons } from '@/components/ui/Icon';
import { router, type Href } from 'expo-router';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import {
  deleteAllNotifications,
  deleteNotification,
  getNotificationCounts,
  getNotifications,
  markAllRead,
  markGroupRead,
  markRead,
  type Notification,
  type NotificationListResponse,
} from '@/lib/api/notifications';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme, type Theme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import ActionSheet from '@/components/ui/ActionSheet';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { useRealtimeContext } from '@/lib/context/RealtimeContext';
import Avatar from '@/components/ui/Avatar';
import ChoiceChips from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { ListSkeleton } from '@/components/ui/Skeleton';
import NativePressable from '@/components/ui/NativePressable';
import { normalizeLegacyNotificationLink } from '@/lib/notifications';
import { navigateToLink } from '@/lib/utils/navigateToLink';
import { openExternalUrl } from '@/lib/utils/openExternalUrl';
import { staffWebUrl } from '@/lib/utils/staffWebLink';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { describeApiError } from '@/lib/api/describeApiError';
import { useReadableColour } from '@/lib/theme/accentForeground';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { withRouteGate } from '@/components/withRouteGate';

/** Matches `ActionSheet`'s own `Action`, which that component does not export. */
interface NotificationAction {
  label: string;
  icon?: string;
  onPress: () => void;
  destructive?: boolean;
}

/** One row inside an expanded group — a notification, or an actor when that is all there is. */
interface ExpandableEntry {
  key: string;
  label: string;
  meta?: string;
  unread?: boolean;
  avatarName?: string;
  avatarUrl?: string | null;
  onPress?: () => void;
}

type NotificationFilter = 'all' | 'unread';

function extractNotificationsPage(response: NotificationListResponse) {
  return {
    items: response.data ?? [],
    cursor: response.meta?.cursor ?? null,
    hasMore: Boolean(response.meta?.has_more),
  };
}

function NotificationsScreen() {
  const readable = useReadableColour();
  const { t } = useTranslation(['notifications', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { tenant } = useTenant();
  const { confirm, confirmDialog } = useConfirm();
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [busyWithAll, setBusyWithAll] = useState(false);
  const [actingId, setActingId] = useState<number | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [actionSheet, setActionSheet] = useState<{ title: string; options: NotificationAction[] } | null>(null);
  const mutationInFlight = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  const {
    items: notifications,
    isLoading,
    isLoadingMore,
    error,
    hasMore,
    loadMore,
    refresh,
    mutateItems,
  } = usePaginatedApi<Notification, NotificationListResponse>(
    (cursor) => getNotifications(cursor, filter === 'unread'),
    extractNotificationsPage,
    [filter],
  );

  /**
   * 🔴 Count unread from the SERVER, not from the page that happens to be loaded: with 26
   * unread the header once read "10", because the list is paged and grouped. The loaded
   * page is only the fallback for when that request fails.
   */
  const countsApi = useApi(() => getNotificationCounts());
  const loadedUnread = notifications.filter((n) => !n.is_read).length;
  const serverUnread = countsApi.data?.data?.total;
  const unreadCount = typeof serverUnread === 'number' ? serverUnread : loadedUnread;

  const { refreshCounts } = useRealtimeContext();
  const refreshUnreadCount = useCallback(() => {
    countsApi.refresh();
    // The tab-bar badge reads the shared realtime counts, not this screen's.
    refreshCounts(true);
  }, [countsApi, refreshCounts]);

  const refreshAll = useCallback(() => {
    refresh();
    refreshUnreadCount();
  }, [refresh, refreshUnreadCount]);

  /**
   * One write at a time. The row is then changed where it stands: refetching the list put a
   * member who had scrolled a long way back at the top after every single tap.
   */
  async function mutate(run: () => Promise<unknown>, apply: () => void, failure: string): Promise<void> {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    try {
      await run();
      if (!isMountedRef.current) return;
      apply();
      refreshUnreadCount();
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, failure), variant: 'danger' });
    } finally {
      mutationInFlight.current = false;
      if (isMountedRef.current) {
        setActingId(null);
        setBusyWithAll(false);
      }
    }
  }

  function markItemRead(item: Notification): Promise<void> {
    return mutate(
      () => (isGroupedNotification(item) && item.group_key ? markGroupRead(item.group_key) : markRead(item.id)),
      () => mutateItems((rows) => rows.map((row) => (row.id === item.id ? asRead(row) : row))),
      t('markError'),
    );
  }

  function markEntryRead(item: Notification, entryId: number): Promise<void> {
    return mutate(
      () => markRead(entryId),
      () => mutateItems((rows) => rows.map((row) => (row.id === item.id ? withEntryRead(row, entryId) : row))),
      t('markError'),
    );
  }

  function handleMarkAll() {
    setBusyWithAll(true);
    void mutate(
      () => markAllRead(),
      () => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        if (filter === 'unread') refresh();
        else mutateItems((rows) => rows.map(asRead));
      },
      t('markError'),
    );
  }

  function handleDeleteAll() {
    confirm({
      title: t('deleteAllTitle'),
      message: t('deleteAllMessage'),
      confirmLabel: t('deleteAll'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => mutate(() => deleteAllNotifications(), () => refresh(), t('deleteAllError')),
    });
  }

  function handleNotificationPress(item: Notification) {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (!item.is_read) void markItemRead(item);
    openNotificationLink(item.link ?? null, item.type);
  }

  /** Staff pages exist only on the website, so they open there; everything else opens here. */
  function openNotificationLink(sentLink: string | null, type: string) {
    const link = sentLink ? normalizeLegacyNotificationLink({ type }, sentLink) : null;
    const staffUrl = staffWebUrl(link, tenant?.slug);
    if (!staffUrl) {
      navigateToLink(link);
      return;
    }
    void openExternalUrl(staffUrl).then((outcome) => {
      if (outcome !== 'opened' && isMountedRef.current) {
        showToast({ title: t('common:errors.alertTitle'), description: t('common:errors.linkOpenFailed'), variant: 'warning' });
      }
    });
  }

  function handleMarkRead(item: Notification) {
    setActingId(item.id);
    void markItemRead(item);
  }

  function handleDelete(item: Notification) {
    setActingId(item.id);
    void mutate(
      () => deleteNotification(item.id),
      () => mutateItems((rows) => rows.filter((row) => row.id !== item.id)),
      t('deleteError'),
    );
  }

  /**
   * Every action the swipe offers, reachable without a gesture: a swipe is invisible to a
   * screen reader, and to plenty of sighted members.
   */
  function openActions(item: Notification) {
    const grouped = isGroupedNotification(item);
    const options: NotificationAction[] = [];

    if (item.link) {
      options.push({
        label: t('openNotification'),
        icon: 'open-outline',
        onPress: () => handleNotificationPress(item),
      });
    }
    if (!item.is_read) {
      options.push({
        label: grouped ? t('markGroupRead') : t('markRead'),
        icon: 'checkmark-outline',
        onPress: () => handleMarkRead(item),
      });
    }
    if (!grouped) {
      options.push({
        label: t('delete'),
        icon: 'trash-outline',
        destructive: true,
        onPress: () => handleDelete(item),
      });
    }

    setActionSheet({ title: textOf(item), options });
  }

  /** A read group has nothing left to do to it, so it gets no menu rather than an empty one. */
  function hasActions(item: Notification): boolean {
    return Boolean(item.link) || !item.is_read || !isGroupedNotification(item);
  }

  function openPageMenu() {
    const options: NotificationAction[] = [{
      label: t('settingsLink'),
      icon: 'options-outline',
      onPress: () => router.push('/(modals)/settings-notifications' as Href),
    }];
    if (notifications.length > 0) {
      options.push({ label: t('deleteAll'), icon: 'trash-outline', destructive: true, onPress: handleDeleteAll });
    }
    setActionSheet({ title: t('title'), options });
  }

  function renderHeader() {
    return (
      <View className="flex-row flex-wrap items-center justify-between gap-2 px-4 pb-2">
        <ChoiceChips<NotificationFilter>
          options={[
            { value: 'all', label: t('filterAll') },
            {
              value: 'unread',
              label: unreadCount > 0 ? `${t('filterUnread')} (${unreadCount})` : t('filterUnread'),
            },
          ]}
          selected={filter}
          onSelect={(value) => { if (value) setFilter(value); }}
          testID="notifications-filter"
        />
        {unreadCount > 0 ? (
          <HeroButton
            size="sm"
            variant="ghost"
            className="h-auto"
            style={{ minHeight: 48, paddingHorizontal: 8 }}
            onPress={handleMarkAll}
            isDisabled={busyWithAll}
            accessibilityLabel={t('markAllRead')}
          >
            <HeroButton.Label style={{ color: readable(primary) }}>
              {busyWithAll ? t('marking') : t('markAllRead')}
            </HeroButton.Label>
          </HeroButton>
        ) : null}
      </View>
    );
  }

  function renderSwipeActions(item: Notification) {
    const isGrouped = isGroupedNotification(item);

    if (item.is_read && isGrouped) {
      return null;
    }

    return (
      <View className="mr-4 mb-2 flex-row items-stretch overflow-hidden rounded-panel">
        {!item.is_read ? (
          <SwipeActionButton
            label={isGrouped ? t('markGroupRead') : t('markRead')}
            accessibilityLabel={isGrouped ? t('swipeMarkGroupRead') : t('swipeMarkRead')}
            icon="checkmark-outline"
            backgroundColor={withAlpha(primary, 0.16)}
            foregroundColor={readable(primary)}
            disabled={actingId === item.id}
            onPress={() => handleMarkRead(item)}
          />
        ) : null}
        {!isGrouped ? (
          <SwipeActionButton
            label={t('delete')}
            accessibilityLabel={t('swipeDelete')}
            icon="trash-outline"
            backgroundColor={theme.error}
            foregroundColor="#fff"
            disabled={actingId === item.id}
            onPress={() => handleDelete(item)}
          />
        ) : null}
      </View>
    );
  }

  function renderItem({ item }: { item: Notification }) {
    const label = textOf(item);
    const category = displayCategory(item);
    const categoryTint = categoryColor(category, theme.textMuted, theme);
    const isGrouped = isGroupedNotification(item);
    const groupKey = item.group_key ?? String(item.id);
    const isExpanded = Boolean(expandedGroups[groupKey]);
    const actors = item.actors ?? [];
    /*
      What "show all" reveals: the group's own notifications when the server sent them,
      otherwise the people involved, and nothing at all when there is neither, which is what
      stops the control being offered.
    */
    const entries: ExpandableEntry[] = !isGrouped
      ? []
      : item.group_items?.length
        ? item.group_items.map((entry) => ({
            key: `n-${entry.id}`,
            label: entry.message || entry.title || '',
            meta: entry.created_at ? formatRelativeTime(entry.created_at) : undefined,
            unread: !entry.is_read,
            onPress: entry.link || !entry.is_read
              ? () => {
                  if (!entry.is_read) void markEntryRead(item, entry.id);
                  if (entry.link) openNotificationLink(entry.link, item.type);
                }
              : undefined,
          }))
        : actors.map((actor) => ({
            key: `a-${actor.id}`,
            label: actor.name ?? t('unknownActor'),
            avatarName: actor.name ?? '?',
            avatarUrl: actor.avatar_url ?? null,
          }));

    // The server sends a group's newest rows only, so a very long group cannot show them all.
    const expandLabel = isExpanded
      ? t('showFewer')
      : (item.remaining_count ?? 0) > 0 && entries.length < (item.group_count ?? 0)
        ? t('showLatestInGroup', { total: entries.length })
        : t('showAllInGroup', { total: item.group_count ?? entries.length });

    return (
      <Swipeable overshootRight={false} renderRightActions={() => renderSwipeActions(item)}>
        <View className="mx-4 mb-2">
          <HeroCard className="overflow-hidden rounded-panel p-0">
            <HeroCard.Body className="p-0">
              <View className="flex-row items-start">
                <NativePressable
                  feedback="scale"
                  className="min-w-0 flex-1"
                  // 🔴 `contentClassName`: with `feedback="scale"` the children sit in an inner
                  // view, so a `flex-row` on `className` never reaches them.
                  contentClassName="flex-row items-start gap-3 py-3 pl-3"
                  onPress={() => handleNotificationPress(item)}
                  accessibilityRole="button"
                  accessibilityLabel={item.is_read ? label : t('unreadItem', { label })}
                >
                  {isGrouped && actors.length > 0 ? (
                    <View className="flex-row items-center">
                      {actors.slice(0, 3).map((actor, index) => (
                        <View key={actor.id} className={index > 0 ? '-ml-5' : ''} style={{ zIndex: 3 - index }}>
                          <Avatar uri={actor.avatar_url ?? null} name={actor.name ?? '?'} size={34} />
                        </View>
                      ))}
                    </View>
                  ) : item.actor ? (
                    <Avatar uri={item.actor.avatar_url ?? null} name={item.actor.name ?? ''} size={38} />
                  ) : (
                    <View
                      className="size-[38px] items-center justify-center rounded-2xl"
                      style={{ backgroundColor: withAlpha(categoryTint, 0.14) }}
                    >
                      <Ionicons name={rowIcon(item, category)} size={19} color={categoryTint} testID={`notification-icon-${item.id}`} />
                    </View>
                  )}

                  <View className="min-w-0 flex-1 gap-1">
                    {/*
                      The message is the notification. A bold line above it used to repeat the
                      type code as English words ("Vol swap requested") in every language;
                      neither website shows it.
                    */}
                    <Text
                      className={`text-[15px] leading-5 ${item.is_read ? '' : 'font-semibold'}`}
                      style={{ color: item.is_read ? theme.textSecondary : theme.text }}
                      numberOfLines={4}
                    >
                      {label}
                    </Text>
                    <View className="flex-row flex-wrap items-center gap-x-1.5">
                      <Text className="text-xs" style={{ color: theme.textMuted }}>
                        {formatRelativeTime(item.created_at)}
                      </Text>
                      <Text className="text-xs" style={{ color: theme.textMuted }}>·</Text>
                      <Text className="text-xs" style={{ color: theme.textSecondary }}>
                        {categoryLabel(category, t)}
                      </Text>
                    </View>
                  </View>
                </NativePressable>

                <View className="w-12 items-center">
                  {hasActions(item) ? (
                    <HeroButton
                      isIconOnly
                      size="sm"
                      variant="ghost"
                      testID={`notification-actions-${item.id}`}
                      className="h-12 w-12 rounded-2xl"
                      isDisabled={actingId === item.id}
                      onPress={() => openActions(item)}
                      accessibilityLabel={t('actionsFor', { label })}
                    >
                      <Ionicons name="ellipsis-horizontal" size={18} color={theme.textSecondary} />
                    </HeroButton>
                  ) : null}
                  {!item.is_read ? (
                    <View
                      className="mb-2 size-2.5 rounded-full"
                      style={{ backgroundColor: readable(primary) }}
                      accessibilityElementsHidden
                      importantForAccessibility="no"
                      testID={`notification-unread-${item.id}`}
                    />
                  ) : null}
                </View>
              </View>

              {entries.length > 0 ? (
                <NativePressable
                  testID={`notification-expand-${item.id}`}
                  contentClassName="flex-row items-center gap-1.5 pl-[62px] pr-3"
                  style={{ minHeight: 48, justifyContent: 'center' }}
                  onPress={() => setExpandedGroups((current) => ({ ...current, [groupKey]: !current[groupKey] }))}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: isExpanded }}
                  accessibilityLabel={expandLabel}
                >
                  <Text className="text-sm font-semibold" style={{ color: readable(primary) }}>
                    {expandLabel}
                  </Text>
                  <Ionicons name={isExpanded ? 'chevron-up-outline' : 'chevron-down-outline'} size={15} color={readable(primary)} />
                </NativePressable>
              ) : null}

              {isExpanded && entries.length > 0 ? (
                <View testID={`notification-group-${item.id}`} className="border-t border-border px-3 py-1">
                  {entries.map((entry) => (
                    <NativePressable
                      key={entry.key}
                      contentClassName="flex-row items-center gap-2 py-2"
                      style={{ minHeight: 48 }}
                      onPress={entry.onPress}
                      accessibilityRole={entry.onPress ? 'button' : undefined}
                      accessibilityLabel={entry.unread ? t('unreadItem', { label: entry.label }) : entry.label}
                    >
                      {entry.avatarName !== undefined ? (
                        <Avatar uri={entry.avatarUrl ?? null} name={entry.avatarName} size={26} />
                      ) : (
                        <View className="size-2 rounded-full" style={{ backgroundColor: entry.unread ? primary : 'transparent' }} />
                      )}
                      <View className="min-w-0 flex-1">
                        <Text className="text-sm leading-5" style={{ color: entry.unread ? theme.text : theme.textSecondary }} numberOfLines={3}>
                          {entry.label}
                        </Text>
                        {entry.meta ? (
                          <Text className="text-xs" style={{ color: theme.textMuted }}>{entry.meta}</Text>
                        ) : null}
                      </View>
                    </NativePressable>
                  ))}
                  {(item.remaining_count ?? 0) > 0 ? (
                    <Text className="py-2 pl-4 text-xs" style={{ color: theme.textMuted }}>
                      {t('andOthers', { count: item.remaining_count ?? 0 })}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        </View>
      </Swipeable>
    );
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar
          title={t('title')}
          backLabel={t('common:back')}
          fallbackHref="/(tabs)/profile"
          rightAction={{ accessibilityLabel: t('moreOptions'), icon: 'ellipsis-vertical', onPress: openPageMenu }}
        />

        <FlatList<Notification>
          data={notifications}
          keyExtractor={(item) => String(item.id)}
          renderItem={renderItem}
          ListHeaderComponent={renderHeader()}
          onEndReached={() => { if (hasMore && !isLoadingMore) loadMore(); }}
          onEndReachedThreshold={0.3}
          ListFooterComponent={isLoadingMore ? <View className="items-center py-4"><Spinner size="sm" /></View> : null}
          refreshControl={
            <RefreshControl refreshing={isLoading && notifications.length > 0} onRefresh={refreshAll} />
          }
          ListEmptyComponent={
            isLoading ? (
              <ListSkeleton rows={5} showLeadingCircle testID="notifications-skeleton" />
            ) : error ? (
              <ErrorState subtitle={error} onRetry={refreshAll} testID="notifications-error" />
            ) : (
              <EmptyState
                icon={filter === 'unread' ? 'checkmark-done-outline' : 'notifications-off-outline'}
                title={filter === 'unread' ? t('allCaughtUp') : t('emptyTitle')}
                subtitle={filter === 'unread' ? t('allCaughtUpSub') : t('emptyBody')}
              />
            )
          }
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
        />
        <ActionSheet
          visible={actionSheet !== null}
          title={actionSheet?.title ?? ''}
          actions={actionSheet?.options ?? []}
          onClose={() => setActionSheet(null)}
        />
        {confirmDialog}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function SwipeActionButton({
  label,
  accessibilityLabel,
  icon,
  backgroundColor,
  foregroundColor,
  disabled,
  onPress,
}: {
  label: string;
  accessibilityLabel: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  backgroundColor: string;
  foregroundColor: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <HeroButton
      accessibilityLabel={accessibilityLabel}
      isDisabled={disabled}
      onPress={onPress}
      className="min-w-[86px] items-center justify-center gap-1 px-3"
      variant="primary"
      style={{ backgroundColor, opacity: disabled ? 0.55 : 1 }}
    >
      <Ionicons name={icon} size={18} color={foregroundColor} />
      <HeroButton.Label className="text-center text-xs font-bold" style={{ color: foregroundColor }} numberOfLines={2}>
        {label}
      </HeroButton.Label>
    </HeroButton>
  );
}

function isGroupedNotification(item: Notification): boolean {
  return Boolean(item.is_grouped && (item.group_count ?? 0) > 1 && item.group_key);
}

/** What the row says. The title is only a fallback: the server makes it from the type code. */
function textOf(item: Notification): string {
  return item.message || item.title || '';
}

function asRead(item: Notification): Notification {
  return {
    ...item,
    is_read: true,
    group_items: item.group_items?.map((entry) => ({ ...entry, is_read: true })),
  };
}

/** One notification inside a group was read; the group is read when none are left. */
function withEntryRead(item: Notification, entryId: number): Notification {
  const entries = (item.group_items ?? []).map((entry) => (entry.id === entryId ? { ...entry, is_read: true } : entry));
  const nothingLeft = (item.remaining_count ?? 0) === 0 && entries.every((entry) => entry.is_read);
  return { ...item, is_read: item.is_read || nothingLeft, group_items: entries };
}

/** The server files these under `system`, whose icon says nothing about them. */
const ACHIEVEMENT_TYPES = ['achievement', 'badge', 'level_up'];

/**
 * The category a row is shown under. A wellbeing alert (`volunteer_wellbeing`) is a
 * safeguarding matter: the server files it there from 21 Oct 2026, and rows stored before
 * that still say `other`, so the type decides for those.
 */
function displayCategory(item: Notification): string | undefined | null {
  if (item.type === 'volunteer_wellbeing') return 'safeguarding';
  if (ACHIEVEMENT_TYPES.includes(item.type)) return 'achievements';
  return item.category;
}

/** A wellbeing alert gets a heart rather than the generic safeguarding shield. */
function rowIcon(item: Notification, category: string | undefined | null): React.ComponentProps<typeof Ionicons>['name'] {
  if (item.type === 'volunteer_wellbeing') return 'heart-circle-outline';
  return categoryIcon(category);
}

function categoryLabel(category: string | undefined | null, t: (key: string) => string): string {
  const known = [
    'messages', 'connections', 'reviews', 'transactions', 'social', 'groups',
    'listings', 'jobs', 'safeguarding', 'system', 'ideation', 'security', 'events',
    'exchanges', 'volunteering', 'marketplace', 'achievements',
  ];
  return category && known.includes(category) ? t(`category.${category}`) : t('category.other');
}


/*
  🔴 These names are the SERVER's, and they are plural.

  Both maps below were keyed on singular guesses — `message`, `listing`, `connection` —
  that `NotificationService` has never produced; its categories have always been
  `messages`, `listings`, `connections`. It did not matter until now only because the field
  was absent from the payload entirely, so every row fell to the default and the whole list
  rendered as identical grey bells. With the category now sent (2026-09-06), the keys have
  to be the real ones or the same thing happens with extra steps.
*/
function categoryIcon(category: string | undefined | null): React.ComponentProps<typeof Ionicons>['name'] {
  switch (category) {
    case 'messages': return 'chatbubble-outline';
    case 'connections': return 'person-add-outline';
    case 'reviews': return 'star-outline';
    case 'transactions': return 'swap-horizontal-outline';
    case 'social': return 'heart-outline';
    case 'groups': return 'people-outline';
    case 'listings': return 'pricetag-outline';
    case 'jobs': return 'briefcase-outline';
    case 'safeguarding': return 'shield-checkmark-outline';
    case 'system': return 'information-circle-outline';
    case 'achievements': return 'trophy-outline';
    case 'ideation': return 'bulb-outline';
    case 'security': return 'lock-closed-outline';
    case 'events': return 'calendar-outline';
    case 'exchanges': return 'swap-horizontal-outline';
    case 'volunteering': return 'hand-left-outline';
    case 'marketplace': return 'cart-outline';
    default: return 'notifications-outline';
  }
}

function categoryColor(category: string | undefined | null, fallback: string, theme: Theme): string {
  switch (category) {
    case 'messages': return theme.info;
    case 'connections': return '#EC4899';
    case 'reviews': return '#F59E0B';
    case 'transactions': return theme.success;
    case 'social': return '#8B5CF6';
    case 'groups': return '#06B6D4';
    case 'listings': return '#10B981';
    case 'jobs': return '#0EA5E9';
    // Safeguarding and security read as "pay attention to this", so they take the
    // warning/danger end of the palette rather than a decorative hue.
    case 'safeguarding': return theme.error;
    case 'security': return theme.warning;
    case 'achievements': return theme.warning;
    case 'system': return theme.info;
    case 'ideation': return '#6366F1';
    case 'events': return '#F97316';
    case 'exchanges': return theme.info;
    case 'volunteering': return '#14B8A6';
    case 'marketplace': return '#A855F7';
    default: return fallback;
  }
}

function NotificationsRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <NotificationsScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`} />;
}

export default withRouteGate(NotificationsRoute, 'notifications');
