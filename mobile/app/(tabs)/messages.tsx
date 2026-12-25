// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, RefreshControl, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ConversationRow, { LARGE_TEXT_SCALE } from '@/components/messages/ConversationRow';
import { withRouteGate } from '@/components/withRouteGate';
import AccentIcon from '@/components/ui/AccentIcon';
import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import SearchInput from '@/components/ui/SearchInput';
import { ConversationSkeleton } from '@/components/ui/Skeleton';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { archiveConversation, displayName, restoreConversation, type Conversation } from '@/lib/api/messages';
import { useRealtimeContext } from '@/lib/context/RealtimeContext';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { useConversationList } from '@/lib/hooks/useConversationList';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import {
  applyLiveMessage,
  applyReadEvent,
  joinSearchResults,
  matchConversations,
  removeConversation,
} from '@/lib/messages/conversationList';

type MessagesTab = 'inbox' | 'archived';

const SEARCH_DELAY_MS = 300;

function MessagesScreen() {
  const { t } = useTranslation(['messages', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const unknownMemberLabel = t('unknownMember');
  const navigation = useRouter();
  const params = useLocalSearchParams<{
    to?: string | string[];
    to_user?: string | string[];
    user?: string | string[];
    name?: string | string[];
    listing?: string | string[];
    context?: string | string[];
    context_type?: string | string[];
    context_id?: string | string[];
  }>();
  const [searchText, setSearchText] = useState('');
  const [activeTab, setActiveTab] = useState<MessagesTab>('inbox');
  // The sheet keeps its last conversation while it closes, so its wording does not change on the way out.
  const [optionsFor, setOptionsFor] = useState<Conversation | null>(null);
  const [isOptionsOpen, setIsOptionsOpen] = useState(false);
  const handledDeepLinkRef = useRef<string | null>(null);
  const isArchivedTab = activeTab === 'archived';
  const isLargeText = useWindowDimensions().fontScale > LARGE_TEXT_SCALE;

  const inbox = useConversationList();
  const archive = useConversationList({ archived: true });

  /*
    The server searches the names in every conversation; the phone adds the loaded ones whose
    last message matches. The server's rows count only while they answer the words now typed.
  */
  const query = searchText.trim();
  const askedQuery = useDebounce(searchText, SEARCH_DELAY_MS).trim();
  const isSearching = query !== '';
  const search = useConversationList({ archived: isArchivedTab, q: askedQuery, enabled: askedQuery !== '' });
  const isSearchAnswered = isSearching && askedQuery === query && search.isAnswered;
  const hasSearchFailed = isSearching && askedQuery === query && search.hasFailed;

  const tabList = isArchivedTab ? archive : inbox;
  const list = isSearching ? search : tabList;
  const rows = useMemo(() => {
    if (!isSearching) return tabList.items;
    const matched = matchConversations(tabList.items, query, (conversation) => displayName(conversation.other_user, unknownMemberLabel));
    return joinSearchResults(isSearchAnswered ? search.items : [], matched);
  }, [isSearchAnswered, isSearching, query, search.items, tabList.items, unknownMemberLabel]);

  const isLoading = isSearching ? search.isLoading || (!isSearchAnswered && !hasSearchFailed) : tabList.isLoading;
  const error = isSearching ? (hasSearchFailed ? search.error : null) : tabList.error;
  const isOutOfDate = list.isOutOfDate && (!isSearching || askedQuery === query);
  const hasMore = isSearching ? isSearchAnswered && search.hasMore : tabList.hasMore;

  /*
    🔴 The "N unread" line summed the loaded page (about 20 rows) while the tab badge showed
    the server total, so the two disagreed whenever the inbox was longer than a page. The
    server total is the truth; the page sum only fills in before it arrives (audit
    2026-09-07, A/F-06).
  */
  const { unreadMessages: serverUnread, subscribeToInbox, refreshCounts } = useRealtimeContext();
  const loadedUnread = useMemo(
    () => inbox.items.reduce((sum, conversation) => sum + (conversation.unread_count ?? 0), 0),
    [inbox.items],
  );
  const totalUnread = serverUnread > 0 || inbox.items.length === 0 ? serverUnread : loadedUnread;

  const inboxSync = inbox.sync;
  const archiveSync = archive.sync;
  const searchSync = search.sync;

  /*
    Returning from a thread showed the OLD preview and unread count until the member pulled
    to refresh, while the tab-bar badge (refreshed by the tab layout) already showed the new
    total — two numbers for one inbox. Catch up on every return; the first mount already
    fetched, so it is skipped. The rows are merged, never replaced: replacing them dropped the
    pages scrolled through and the reader's place with them. The conversation they opened may
    be on one of those pages, so it is named.
  */
  const hasFocusedOnceRef = useRef(false);
  const openedRef = useRef<Conversation | undefined>(undefined);
  const syncOnReturn = useCallback(() => {
    if (!hasFocusedOnceRef.current) {
      hasFocusedOnceRef.current = true;
      return;
    }
    const opened = openedRef.current;
    openedRef.current = undefined;
    void inboxSync(opened);
    if (isArchivedTab) void archiveSync(opened);
    void searchSync(opened);
  }, [archiveSync, inboxSync, isArchivedTab, searchSync]);
  // Held in a ref: the effect must run on a return to the screen, not when the tab or search changes.
  const syncOnReturnRef = useRef(syncOnReturn);
  syncOnReturnRef.current = syncOnReturn;
  useFocusEffect(useCallback(() => syncOnReturnRef.current(), []));

  /*
    A message arriving while the member is looking at the inbox bumped the badge and left
    the list, its previews and its counts stale until they left and came back. The badge
    changing is the signal that something in the inbox changed, so re-read it.
  */
  const previousServerUnreadRef = useRef(serverUnread);
  useEffect(() => {
    if (previousServerUnreadRef.current === serverUnread) return;
    previousServerUnreadRef.current = serverUnread;
    void inboxSync();
  }, [inboxSync, serverUnread]);

  /*
    Live rows: a message or a read receipt on the member's channel updates the row in place —
    preview, tick, count, position — so the list moves while they watch it, not after the
    next refetch. A conversation we have not loaded (new member, or further down than the
    first page) is fetched instead of invented.
  */
  const { user: authUser } = useAuth();
  const myUserId = authUser?.id ?? null;
  const inboxItemsRef = useRef(inbox.items);
  inboxItemsRef.current = inbox.items;
  const mutateInbox = inbox.mutateItems;
  const mutateArchive = archive.mutateItems;
  const mutateSearch = search.mutateItems;
  useEffect(() => subscribeToInbox({
    message: (otherUserId, message) => {
      // A new message is in the inbox, never in the archive, so archived results keep theirs.
      if (isSearching && !isArchivedTab) mutateSearch((items) => applyLiveMessage(items, otherUserId, message));
      if (!inboxItemsRef.current.some((conversation) => conversation.other_user?.id === otherUserId)) {
        void inboxSync();
        return;
      }
      mutateInbox((items) => applyLiveMessage(items, otherUserId, message));
    },
    read: (event) => {
      for (const mutate of [mutateInbox, mutateArchive, mutateSearch]) {
        mutate((items) => applyReadEvent(items, event, myUserId));
      }
    },
  }), [inboxSync, isArchivedTab, isSearching, mutateArchive, mutateInbox, mutateSearch, myUserId, subscribeToInbox]);

  useEffect(() => {
    const recipientParam = firstParam(params.to) ?? firstParam(params.to_user) ?? firstParam(params.user);
    if (!recipientParam) return;
    const recipientId = Number(recipientParam);
    if (!Number.isFinite(recipientId) || recipientId <= 0) return;
    const recipientName = firstParam(params.name);
    const listing = firstParam(params.listing);
    const contextType = firstParam(params.context_type) ?? firstParam(params.context);
    const contextId = firstParam(params.context_id);
    const deepLinkKey = [recipientId, recipientName ?? '', listing ?? '', contextType ?? '', contextId ?? ''].join(':');
    if (handledDeepLinkRef.current === deepLinkKey) return;
    handledDeepLinkRef.current = deepLinkKey;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const threadParams = new URLSearchParams({ recipientId: String(recipientId) });
      if (recipientName) threadParams.set('name', recipientName);
      if (listing) threadParams.set('listing', listing);
      if (contextType) threadParams.set('context_type', contextType);
      if (contextId) threadParams.set('context_id', contextId);
      window.location.assign(`/thread?${threadParams.toString()}`);
      return;
    }
    void navigation.push({
      pathname: '/(modals)/thread',
      params: {
        recipientId: String(recipientId),
        ...(recipientName ? { name: recipientName } : {}),
        ...(listing ? { listing } : {}),
        ...(contextType ? { context_type: contextType } : {}),
        ...(contextId ? { context_id: contextId } : {}),
      },
    } as never);
  }, [navigation, params.context, params.context_id, params.context_type, params.listing, params.name, params.to, params.to_user, params.user]);

  const openNewMessage = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    navigation.push('/(modals)/new-message');
  }, [navigation]);

  const openConversation = useCallback((conversation: Conversation) => {
    const recipientId = Number(conversation.other_user?.id);
    if (!Number.isFinite(recipientId) || recipientId <= 0) {
      showToast({ title: t('errors.threadUnavailableTitle'), description: t('errors.threadUnavailable'), variant: 'danger' });
      return;
    }
    openedRef.current = conversation;
    void navigation.push({
      pathname: '/(modals)/thread',
      params: { recipientId: String(recipientId), name: displayName(conversation.other_user, unknownMemberLabel) },
    } as never);
  }, [navigation, showToast, t, unknownMemberLabel]);

  const openOptions = useCallback((conversation: Conversation) => {
    setOptionsFor(conversation);
    setIsOptionsOpen(true);
  }, []);

  /** Archive in the inbox, restore in the archive: out of one list at once, into the other. */
  const moveConversation = useCallback((conversation: Conversation) => {
    const leave = (items: Conversation[]) => removeConversation(items, conversation.id);

    if (isArchivedTab) {
      void (async () => {
        try {
          await restoreConversation(conversation.id);
        } catch (err) {
          showToast({ title: t('errors.restoreFailedTitle'), description: describeApiError(err, t('errors.restoreFailed')), variant: 'danger' });
          return;
        }
        mutateArchive(leave);
        mutateSearch(leave);
        void inboxSync(conversation);
        // Archived conversations are not counted, so the badge and the "N unread" line move too.
        refreshCounts(true);
        showToast({ title: t('list.restored'), variant: 'success' });
      })();
      return;
    }

    confirm({
      title: t('archiveConversation'),
      message: t('archiveConfirm', { name: displayName(conversation.other_user, unknownMemberLabel) }),
      confirmLabel: t('archive'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'primary',
      onConfirm: async () => {
        try {
          await archiveConversation(conversation.id);
        } catch (err) {
          showToast({ title: t('errors.archiveFailedTitle'), description: describeApiError(err, t('errors.archiveFailed')), variant: 'danger' });
          return;
        }
        mutateInbox(leave);
        mutateSearch(leave);
        void archiveSync(conversation);
        refreshCounts(true);
        showToast({ title: t('list.archived'), variant: 'success' });
      },
    });
  }, [archiveSync, confirm, inboxSync, isArchivedTab, mutateArchive, mutateInbox, mutateSearch, refreshCounts, showToast, t, unknownMemberLabel]);

  // `confirm` and the toast may be new functions on each render; the rows must not re-render for that.
  const moveRef = useRef(moveConversation);
  moveRef.current = moveConversation;
  const openRef = useRef(openConversation);
  openRef.current = openConversation;
  const moveRow = useCallback((conversation: Conversation) => moveRef.current(conversation), []);
  const openRow = useCallback((conversation: Conversation) => openRef.current(conversation), []);

  /** The chosen tab's own number, or the search's. Nothing when the message below says why the list is empty. */
  function countLabel(): string | null {
    if (rows.length === 0) return isLoading ? t('resultsLoading') : null;
    if (!isSearching && !isArchivedTab && totalUnread > 0) return t('unreadCount', { count: totalUnread });
    // Only the loaded ones can be counted, so "20+" while there are more.
    return t('conversationCount', { count: rows.length, ...(hasMore ? { replace: { count: `${rows.length}+` } } : {}) });
  }

  function chooseTab(tab: MessagesTab) {
    if (tab === activeTab) return;
    setActiveTab(tab);
    if (tab === 'archived') void archiveSync();
  }

  function renderEmpty() {
    if (isLoading) {
      return <><ConversationSkeleton /><ConversationSkeleton /><ConversationSkeleton /><ConversationSkeleton /></>;
    }
    if (error) {
      return (
        <ListMessage icon="warning-outline" iconColor={theme.error} subtitle={error}>
          <HeroButton size="sm" variant="primary" onPress={list.refresh}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    if (isSearching) {
      return (
        <ListMessage icon="search-outline" title={t('empty.searchTitle')} subtitle={t('empty.searchSubtitle')}>
          <HeroButton size="sm" variant="secondary" onPress={() => setSearchText('')}>
            <HeroButton.Label>{t('clearSearch')}</HeroButton.Label>
          </HeroButton>
        </ListMessage>
      );
    }
    if (isArchivedTab) {
      return <ListMessage icon="archive-outline" title={t('empty.archivedTitle')} subtitle={t('empty.archivedSubtitle')} />;
    }
    return (
      <ListMessage icon="chatbubbles-outline" title={t('empty.title')} subtitle={t('empty.subtitle')}>
        <HeroButton size="sm" variant="primary" onPress={openNewMessage}>
          <AccentIcon name="create-outline" size={16} />
          <HeroButton.Label>{t('newMessage')}</HeroButton.Label>
        </HeroButton>
        {archive.items.length > 0 ? (
          <HeroButton size="sm" variant="secondary" onPress={() => chooseTab('archived')}>
            <HeroButton.Label>{t('list.openArchived')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </ListMessage>
    );
  }

  const count = countLabel();
  const header = (
    <View className="gap-2 px-4 pb-1 pt-3">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1">
          <Text accessibilityRole="header" className="text-2xl font-bold" style={{ color: theme.text }}>{t('title')}</Text>
          {count ? (
            <Text testID="messages-count" accessibilityLiveRegion="polite" className="text-sm" style={{ color: theme.textSecondary }}>
              {count}
            </Text>
          ) : null}
        </View>
        <HeroButton testID="messages-new-message" isIconOnly variant="primary" style={{ minHeight: 48, minWidth: 48 }} accessibilityLabel={t('newMessage')} onPress={openNewMessage}>
          <AccentIcon name="create-outline" size={20} />
        </HeroButton>
      </View>

      {/* One under the other at large text: side by side, "Archived" broke in the middle of the word. */}
      <View testID="messages-tabs" className={isLargeText ? 'gap-2' : 'flex-row gap-2'}>
        <TabButton label={t('tabs.inbox')} icon="mail-outline" selected={!isArchivedTab} isStacked={isLargeText} onPress={() => chooseTab('inbox')} />
        <TabButton label={t('tabs.archived')} icon="archive-outline" selected={isArchivedTab} isStacked={isLargeText} onPress={() => chooseTab('archived')} />
      </View>

      <SearchInput
        testID="messages-search"
        value={searchText}
        onChangeText={setSearchText}
        placeholder={t('searchPlaceholder')}
        clearLabel={t('clearSearch')}
        returnKeyType="search"
        containerClassName="mb-0"
      />

      {/* At the top: at the end of a long list nobody would see that the refresh had failed. */}
      {rows.length > 0 && isOutOfDate ? (
        <RefreshFailedNotice error={t('common:errors.refreshFailedTitle')} onRetry={list.refresh} isRetrying={isLoading} />
      ) : null}
    </View>
  );

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <FlatList<Conversation>
        data={rows}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => (
          <ConversationRow
            conversation={item}
            archived={isArchivedTab}
            onOpen={openRow}
            onOptions={openOptions}
            onMove={moveRow}
          />
        )}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={header}
        refreshControl={
          <RefreshControl
            refreshing={list.isLoading && list.items.length > 0}
            onRefresh={list.refresh}
            tintColor={primary}
            colors={[primary]}
          />
        }
        onEndReached={() => { if (hasMore) list.loadMore(); }}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={renderEmpty()}
        ListFooterComponent={
          rows.length === 0 ? null
          : error && !isOutOfDate ? (
            <ErrorState subtitle={error} onRetry={list.retry} isRetrying={isLoading || list.isLoadingMore} />
          ) : list.isLoadingMore || (isSearching && isLoading) ? (
            <View className="items-center py-4"><Spinner size="sm" /></View>
          ) : !hasMore && !isLoading ? (
            <View className="items-center py-4">
              <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('common:endOfList')}</Text>
            </View>
          ) : null
        }
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
      />
      <ActionSheet
        visible={isOptionsOpen}
        onClose={() => setIsOptionsOpen(false)}
        title={optionsFor ? t('list.options', { name: displayName(optionsFor.other_user, unknownMemberLabel) }) : undefined}
        actions={optionsFor ? [
          { label: t('list.open'), icon: 'chatbubble-outline', onPress: () => openRow(optionsFor) },
          isArchivedTab
            ? { label: t('restore'), icon: 'refresh-outline', onPress: () => moveRow(optionsFor) }
            : { label: t('archiveConversation'), icon: 'archive-outline', onPress: () => moveRow(optionsFor) },
        ] : []}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

function TabButton({ label, icon, selected, isStacked, onPress }: {
  label: string;
  isStacked: boolean;
  icon: 'mail-outline' | 'archive-outline';
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <HeroButton
      className={isStacked ? 'w-full' : 'flex-1'}
      style={{ minHeight: 48 }}
      size="sm"
      variant={selected ? 'primary' : 'secondary'}
      accessibilityState={{ selected }}
      onPress={onPress}
    >
      {selected ? <AccentIcon name={icon} size={15} /> : <Ionicons name={icon} size={15} color={theme.textSecondary} />}
      <HeroButton.Label>{label}</HeroButton.Label>
    </HeroButton>
  );
}

export default withRouteGate(MessagesScreen, 'messages');
