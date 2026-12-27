// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ConnectionRow, { type ConnectionAction } from '@/components/ConnectionRow';
import MemberListSkeleton from '@/components/MemberListSkeleton';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import ActionSheet from '@/components/ui/ActionSheet';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import Door from '@/components/ui/Door';
import ErrorState from '@/components/ui/ErrorState';
import type { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import SearchInput from '@/components/ui/SearchInput';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import {
  acceptConnection,
  declineConnection,
  getConnectionCounts,
  getConnections,
  getConnectionStatus,
  removeConnection,
  type Connection,
  type ConnectionCounts,
  type ConnectionListResponse,
  type ConnectionListStatus,
  type ConnectionStatusType,
} from '@/lib/api/connections';
import { displayName } from '@/lib/api/messages';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useParamTab } from '@/lib/hooks/useParamTab';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { onReconnect } from '@/lib/network/reconnectSignal';
import { connectionStatusesSince, connectionStatusMark } from '@/lib/profile/connectionChanges';
import { describeConnectionError } from '@/lib/profile/describeConnectionError';
import { formatDecimal } from '@/lib/utils/decimal';

type ConnectionTab = ConnectionListStatus;

const TABS: { value: ConnectionTab; icon: ComponentProps<typeof Ionicons>['name']; count: keyof ConnectionCounts }[] = [
  { value: 'accepted', icon: 'people-outline', count: 'total_friends' },
  { value: 'pending_received', icon: 'mail-unread-outline', count: 'received' },
  { value: 'pending_sent', icon: 'send-outline', count: 'sent' },
];

/** Where the server says the two stand while a connection belongs in each list. */
const STATUS_IN_TAB: Record<ConnectionTab, ConnectionStatusType> = {
  accepted: 'connected',
  pending_received: 'pending_received',
  pending_sent: 'pending_sent',
};

/** A list shorter than this is read at a glance; a search box would only push it down. */
const SEARCH_FROM = 10;
/** Fewer rows than this may not fill the screen, and a list that cannot scroll never asks for more. */
const TOO_FEW_TO_SCROLL = 6;

const CONNECTION_ALERTS = new Set(['connection_request', 'connection_accepted', 'connection_declined']);

function resolveTab(raw: string | undefined): ConnectionTab | null {
  return TABS.find((option) => option.value === raw)?.value ?? null;
}

function connectionId(connection: Connection): number {
  return connection.connection_id ?? connection.id ?? 0;
}

/**
 * A page of connections, marked with the list (tab, search) it answers. A first page also says
 * what had been heard on profiles when it was asked for: anything heard before that is older
 * than the rows themselves.
 */
type ConnectionsPage = ConnectionListResponse & { listKey: string; heardUpTo: number | null };

function extractPage(response: ConnectionsPage) {
  return {
    items: Array.isArray(response.data) ? response.data : [],
    cursor: response.meta?.cursor ?? null,
    // Trust `has_more` when the server sends it; otherwise a cursor says there is more.
    hasMore: response.meta?.has_more ?? Boolean(response.meta?.cursor),
  };
}

function ConnectionsRoute() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`}>
      <ConnectionsScreen />
    </ModalErrorBoundary>
  );
}

function ConnectionsScreen() {
  const { t } = useTranslation(['members', 'common']);
  const { tab: requestedTab } = useLocalSearchParams<{ tab?: string }>();
  const { hasFeature, hasModule } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();

  const [tab, setTab] = useParamTab<ConnectionTab>(requestedTab, resolveTab, 'accepted');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 400).trim();
  const query = tab === 'accepted' ? debouncedSearch : '';
  const listKey = `${tab}|${query}`;
  const currentTab = useRef(tab);
  currentTab.current = tab;
  const currentListKey = useRef(listKey);
  currentListKey.current = listKey;

  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);

  // ---- How many ----------------------------------------------------------------------
  const [counts, setCounts] = useState<ConnectionCounts | null>(null);
  const countsAsked = useRef(0);
  /** The numbers are missing and nobody is fetching them: they come with the next list, or once online again. */
  const countsMissing = useRef(false);
  const loadCounts = useCallback(async () => {
    const asked = ++countsAsked.current;
    countsMissing.current = false;
    // No number is better than one that may have changed since.
    const next = await getConnectionCounts().then(({ data }) => data, () => null);
    if (!isMounted.current || asked !== countsAsked.current) return;
    countsMissing.current = next === null;
    setCounts(next);
  }, []);
  useEffect(() => { void loadCounts(); }, [loadCounts]);
  useEffect(() => onReconnect(() => { if (countsMissing.current) void loadCounts(); }), [loadCounts]);

  // ---- The list ----------------------------------------------------------------------
  // Which request failed, and for which list: a failed refresh is said at the top, a failed
  // next page at the end, and neither under a list chosen since.
  const [failure, setFailure] = useState<{ listKey: string; page: 'first' | 'next' } | null>(null);
  const fetchPage = useCallback(async (cursor: string | null): Promise<ConnectionsPage> => {
    const heardUpTo = cursor === null ? connectionStatusMark() : null;
    try {
      return { ...await getConnections(tab, cursor, query || undefined), listKey, heardUpTo };
    } catch (error) {
      if (currentListKey.current === listKey) setFailure({ listKey, page: cursor === null ? 'first' : 'next' });
      throw error;
    }
  }, [listKey, query, tab]);

  const { items: loadedItems, response, isLoading: isFetching, isLoadingMore, error: loadError, hasMore, hasLoadedMore, loadMore, refresh } =
    usePaginatedApi<Connection, ConnectionsPage>(fetchPage, extractPage, [listKey], { getKey: connectionId });

  const heardUpTo = useRef(connectionStatusMark());
  /** The end of the list was reached and what comes next has not been shown yet. */
  const reachedEnd = useRef(false);
  useEffect(() => {
    if (!response) return;
    if (response.heardUpTo === null) reachedEnd.current = false;
    else heardUpTo.current = response.heardUpTo;
    if (countsMissing.current) void loadCounts();
  }, [loadCounts, response]);
  useEffect(() => { reachedEnd.current = false; }, [listKey]);

  /**
   * Rows that have left their list: answered, cancelled or removed here or on a profile.
   *
   * 🔴 They are dropped here and not by a refresh, which would throw a member who has loaded
   * four pages back to the first. It is no guess: the server has already said it is so. Kept
   * per list, because an accepted request leaves Requests with the number it has in Connections.
   */
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const dropRows = useCallback((from: ConnectionTab, ids: number[]) => {
    if (ids.length > 0) setGone((current) => new Set([...current, ...ids.map((id) => `${from}:${id}`)]));
  }, []);

  // The hook starts the new request just after the screen has drawn the new choice, so until
  // then an answer to another list, or its error, counts as still loading.
  const isAnswered = response?.listKey === listKey;
  const items = isAnswered ? loadedItems.filter((connection) => !gone.has(`${tab}:${connectionId(connection)}`)) : [];
  const error = failure?.listKey === listKey ? loadError : null;
  const isLoading = isFetching || (!isAnswered && !error);

  // Somebody who has answered all the requests they can see must not read "no requests" while
  // there are more to come.
  const canLoadMore = isAnswered && hasMore && !error;
  const asksForMore = canLoadMore && items.length < TOO_FEW_TO_SCROLL;
  useEffect(() => {
    // The list says only once that its end was reached, and a refresh may have been under way.
    if (canLoadMore && !isLoading && !isLoadingMore && (asksForMore || reachedEnd.current)) loadMore();
  }, [asksForMore, canLoadMore, isLoading, isLoadingMore, loadMore]);

  const [pulling, setPulling] = useState(false);
  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);

  // ---- Changes made elsewhere --------------------------------------------------------
  /** Ask again without a spinner, unless that would take loaded pages away. */
  const refreshQuietly = () => {
    void loadCounts();
    if (!hasLoadedMore) refresh();
  };
  const onReturn = () => {
    const heard = connectionStatusesSince(heardUpTo.current);
    heardUpTo.current = connectionStatusMark();
    dropRows(tab, items
      .filter(({ user }) => heard.has(user.id) && heard.get(user.id) !== STATUS_IN_TAB[tab])
      .map(connectionId));
    refreshQuietly();
  };
  const latest = useRef({ onReturn, refreshQuietly });
  latest.current = { onReturn, refreshQuietly };

  const visited = useRef(false);
  useFocusEffect(useCallback(() => {
    if (visited.current) latest.current.onReturn();
    visited.current = true;
  }, []));

  // An alert that arrives while the page is open is about this very list.
  useEffect(() => {
    const alerts = Notifications.addNotificationReceivedListener((notification) => {
      const type = (notification.request?.content?.data as Record<string, unknown> | undefined)?.type;
      if (typeof type === 'string' && CONNECTION_ALERTS.has(type)) latest.current.refreshQuietly();
    });
    return () => alerts.remove();
  }, []);

  // ---- What can be done --------------------------------------------------------------
  const [acting, setActing] = useState<{ id: number; action: ConnectionAction } | null>(null);
  const actionPending = useRef(false);
  const [menu, setMenu] = useState<Connection | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  async function performAction(connection: Connection, action: ConnectionAction) {
    const id = connectionId(connection);
    if (!id || actionPending.current) return;
    actionPending.current = true;
    setActing({ id, action });
    const from = tab;
    const name = displayName(connection.user, t('connections.unknownMember'));
    try {
      try {
        if (action === 'accept') await acceptConnection(id);
        else if (action === 'decline') await declineConnection(id);
        else await removeConnection(id, action === 'cancel' ? 'pending' : 'accepted');
      } catch (failed) {
        if (!isMounted.current) return;
        // The answer may have been lost on the way back, or the other person may have acted
        // first. Read where the two stand before asking for a second try that would be refused.
        const now = (await getConnectionStatus(connection.user.id).catch(() => null))?.data.status;
        if (!isMounted.current) return;
        if (now && now !== STATUS_IN_TAB[from]) {
          dropRows(from, [id]);
          void loadCounts();
        }
        // The row is out of date either way, but only this outcome is the one that was asked for.
        if (now !== (action === 'accept' ? 'connected' : 'none')) throw failed;
      }
      if (!isMounted.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      dropRows(from, [id]);
      if (action === 'accept') showToast({ title: t('profile.connected'), description: t('profile.connectedMessage', { name }), variant: 'success' });
      else showToast({ title: t(DONE_KEY[action]), variant: 'success' });
      void loadCounts();
      // Moved to Connections before the answer came: that list was read without the new person.
      if (action === 'accept' && currentTab.current === 'accepted') latest.current.refreshQuietly();
    } catch (failed) {
      if (!isMounted.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('profile.connectionError'), description: describeConnectionError(failed, t, t('connections.actionFailedDescription')), variant: 'danger' });
    } finally {
      actionPending.current = false;
      if (isMounted.current) setActing(null);
    }
  }

  function ask(connection: Connection, action: ConnectionAction) {
    if (action === 'accept') {
      void performAction(connection, action);
      return;
    }
    const name = displayName(connection.user, t('connections.unknownMember'));
    confirm({
      ...(action === 'decline' ? {
        title: t('connections.declineConfirmTitle'),
        message: t('connections.declineConfirmMessage', { name }),
        confirmLabel: t('connections.decline'),
        cancelLabel: t('common:buttons.cancel'),
      } : action === 'cancel' ? {
        title: t('connections.cancelConfirmTitle'),
        message: t('connections.cancelConfirmMessage'),
        confirmLabel: t('connections.cancel'),
        // "Cancel" beside "Cancel request" left it open which of the two kept the request.
        cancelLabel: t('connections.keepRequest'),
      } : {
        title: t('connections.removeConfirmTitle'),
        message: t('connections.removeConfirmMessage'),
        confirmLabel: t('profile.disconnect'),
        cancelLabel: t('common:buttons.cancel'),
      }),
      variant: 'danger',
      onConfirm: () => { void performAction(connection, action); },
    });
  }

  // The rows are memoised, so what they call must stay the same function.
  const askRef = useRef(ask);
  askRef.current = ask;
  const onAction = useCallback((connection: Connection, action: ConnectionAction) => askRef.current(connection, action), []);
  const onMessage = useCallback((connection: Connection) => {
    router.push({
      pathname: '/(modals)/thread',
      params: { recipientId: String(connection.user.id), name: displayName(connection.user, t('connections.unknownMember')) },
    });
  }, [t]);
  const onMore = useCallback((connection: Connection) => {
    setMenu(connection);
    setMenuOpen(true);
  }, []);
  const browseMembers = () => router.push('/(modals)/members' as Href);

  const canMessage = hasModule('messages') && hasFeature('direct_messaging');
  // Without the numbers the list itself says whether it is long, and a box once shown stays.
  const isLong = useRef(false);
  if (counts) isLong.current = counts.total_friends > SEARCH_FROM;
  else if (tab === 'accepted' && !query && isAnswered && (hasMore || items.length > SEARCH_FROM)) isLong.current = true;
  const showsSearch = tab === 'accepted' && (search !== '' || isLong.current);

  function renderEmpty() {
    // Not while an empty list is asked for again: it would flash on every return.
    if (asksForMore || (!isAnswered && !error)) return <MemberListSkeleton />;
    if (error) {
      return (
        <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={error}>
          <HeroButton size="sm" variant="primary" onPress={refresh}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    if (query) {
      return (
        <ListMessage icon="search-outline" title={t('connections.noMatch', { query })}>
          <HeroButton size="sm" variant="primary" onPress={() => setSearch('')}>
            <HeroButton.Label>{t('clearSearch')}</HeroButton.Label>
          </HeroButton>
          <HeroButton size="sm" variant="secondary" onPress={browseMembers}>
            <HeroButton.Label>{t('connections.browseMembers')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    return (
      <ListMessage
        icon={TABS.find((option) => option.value === tab)?.icon ?? 'people-outline'}
        title={t(`connections.empty.${tab}.title`)}
        subtitle={t(`connections.empty.${tab}.description`)}
      >
        {tab === 'pending_received' ? null : (
          <HeroButton size="sm" variant="primary" testID="connections-browse" onPress={browseMembers}>
            <HeroButton.Label>{t('connections.browseMembers')}</HeroButton.Label>
          </HeroButton>
        )}
      </ListMessage>
    );
  }

  function renderListEnd() {
    if (items.length === 0) return null;
    if (error && failure?.page === 'next') {
      return <ErrorState subtitle={error} onRetry={loadMore} isRetrying={isLoading || isLoadingMore} />;
    }
    if (isLoadingMore) return <View className="items-center py-4"><Spinner size="sm" /></View>;
    if (hasMore || error || isLoading) return null;
    return (
      <View className="items-center py-4">
        <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('common:endOfList')}</Text>
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar
        title={t('connections.title')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/profile"
        rightAction={{ accessibilityLabel: t('connections.browseMembers'), icon: 'person-add-outline', onPress: browseMembers }}
      />
      <View className="gap-3 pb-2">
        <ChoiceStrip label={t('connections.title')}>
          {/* No pictures: without them all three fit side by side on most phones. */}
          {TABS.map((option) => {
            const count = counts?.[option.count] ?? 0;
            const label = t(`connections.tabs.${option.value}`);
            return (
              <Choice
                key={option.value}
                testID={`connections-tab-${option.value}`}
                label={count > 0 ? `${label} (${formatDecimal(count)})` : label}
                selected={tab === option.value}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  setTab(option.value);
                }}
              />
            );
          })}
        </ChoiceStrip>
        {showsSearch ? (
          <View className="px-4">
            <SearchInput
              testID="connections-search"
              value={search}
              onChangeText={setSearch}
              placeholder={t('connections.searchPlaceholder')}
              clearLabel={t('clearSearch')}
              returnKeyType="search"
              containerClassName="mb-0"
            />
          </View>
        ) : null}
      </View>
      <FlatList<Connection>
        testID="connections-list"
        // A list of its own for each tab: a new one starts at the top.
        key={tab}
        data={items}
        keyExtractor={(connection) => String(connectionId(connection) || `member-${connection.user.id}`)}
        renderItem={({ item }) => (
          <ConnectionRow
            connection={item}
            tab={tab}
            acting={acting?.id === connectionId(item) ? acting.action : null}
            locked={acting !== null && acting.id !== connectionId(item)}
            canMessage={canMessage}
            onAction={onAction}
            onMessage={onMessage}
            onMore={onMore}
          />
        )}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={error && items.length > 0 && failure?.page === 'first' ? (
          <View className="px-4 pt-1">
            <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
          </View>
        ) : null}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={(
          <>
            {renderListEnd()}
            {hasFeature('federation') ? (
              // People in partner communities are in a list of their own.
              <View className="flex-row px-4 pt-2">
                <Door
                  testID="connections-partner-communities"
                  icon="globe-outline"
                  label={t('connections.partnerCommunities')}
                  onPress={() => router.push('/(modals)/federation-connections' as Href)}
                />
              </View>
            ) : null}
          </>
        )}
        refreshControl={(
          <RefreshControl
            refreshing={pulling}
            onRefresh={() => {
              setPulling(true);
              void loadCounts();
              refresh();
            }}
            tintColor={primary}
            colors={[primary]}
          />
        )}
        onEndReached={() => {
          reachedEnd.current = true;
          loadMore();
        }}
        onEndReachedThreshold={0.3}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
      />
      <ActionSheet
        visible={menuOpen}
        onClose={() => setMenuOpen(false)}
        title={menu ? displayName(menu.user, t('connections.unknownMember')) : undefined}
        actions={menu ? [
          ...(hasModule('profile') ? [{
            label: t('connections.viewProfile'),
            icon: 'person-outline',
            onPress: () => router.push({ pathname: '/(modals)/member-profile', params: { id: String(menu.user.id) } }),
          }] : []),
          { label: t('profile.disconnect'), icon: 'person-remove-outline', onPress: () => ask(menu, 'remove') },
        ] : []}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

const DONE_KEY: Record<Exclude<ConnectionAction, 'accept'>, string> = {
  decline: 'profile.requestDeclined',
  cancel: 'profile.requestCancelled',
  remove: 'profile.connectionRemoved',
};

export default withRouteGate(ConnectionsRoute, 'connections');
