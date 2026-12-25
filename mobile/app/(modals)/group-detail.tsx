// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, Share, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import GroupAnnouncementEditor from '@/components/groups/GroupAnnouncementEditor';
import GroupAutomationPanel from '@/components/groups/GroupAutomationPanel';
import GroupChallengesPanel from '@/components/groups/GroupChallengesPanel';
import GroupChatroomsPanel from '@/components/groups/GroupChatroomsPanel';
import GroupFeedPanel from '@/components/groups/GroupFeedPanel';
import GroupJoinRequestsCard from '@/components/groups/GroupJoinRequestsCard';
import GroupNotificationPreferencesCard from '@/components/groups/GroupNotificationPreferencesCard';
import GroupSectionStrip from '@/components/groups/GroupSectionStrip';
import GroupSubgroupsPanel, { hasValidSubgroups } from '@/components/groups/GroupSubgroupsPanel';
import { GroupAnalyticsPanel } from '@/components/groups/panels/GroupAnalyticsPanel';
import { GroupEventsPanel } from '@/components/groups/panels/GroupEventsPanel';
import { GroupFilesPanel } from '@/components/groups/panels/GroupFilesPanel';
import { GroupMarketplacePanel } from '@/components/groups/panels/GroupMarketplacePanel';
import { GroupMediaPanel } from '@/components/groups/panels/GroupMediaPanel';
import { GroupQAPanel } from '@/components/groups/panels/GroupQAPanel';
import { GroupTasksPanel } from '@/components/groups/panels/GroupTasksPanel';
import { GroupWikiPanel } from '@/components/groups/panels/GroupWikiPanel';
import {
  EmptyCard,
  GroupList,
  SectionTitle,
  StatusChip,
  formatDate,
  stripHtml,
  type IoniconName,
} from '@/components/groups/panels/shared';
import AccentIcon from '@/components/ui/AccentIcon';
import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import ItemCover from '@/components/ui/ItemCover';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import RemoteImage from '@/components/ui/RemoteImage';
import SearchInput from '@/components/ui/SearchInput';
import { Chip } from '@/components/ui/StatusChip';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { getEvents, type Event, type EventsResponse } from '@/lib/api/events';
import {
  createGroupAnnouncement,
  createGroupDiscussion,
  createGroupQuestion,
  deleteGroup,
  deleteGroupAnnouncement,
  getGroup,
  getGroupAnnouncements,
  getGroupDiscussions,
  getGroupFiles,
  getGroupMembers,
  getGroupQuestions,
  joinGroup,
  leaveGroup,
  removeGroupMember,
  updateGroupAnnouncement,
  updateGroupMemberRole,
  type GroupAnnouncement,
  type GroupAnnouncementsResponse,
  type GroupCollectionResponse,
  type GroupDetail,
  type GroupDiscussion,
  type GroupFileItem,
  type GroupFilesResponse,
  type GroupMemberListItem,
  type GroupQuestion,
  type GroupQuestionsResponse,
} from '@/lib/api/groups';
import { isRefusalStatus } from '@/lib/api/refusal';
import type { GroupTabKey } from '@/lib/api/tenant';
import {
  completeGroupContentCreationOperation,
  discardGroupContentCreationOperation,
  loadGroupContentCreationOperation,
  reserveGroupContentCreationOperation,
  type GroupContentCreationOperation,
} from '@/lib/groupContentCreationOperation';
import { markGroupsChanged } from '@/lib/groups/listVersion';
import { groupVisibilityDisplay } from '@/lib/groups/visibility';
import * as Haptics from '@/lib/haptics';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useParamTab } from '@/lib/hooks/useParamTab';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { appSeed, colourForSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import { withAlpha } from '@/lib/utils/color';
import { imageDescription } from '@/lib/utils/imageDescription';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { buildWebUrl } from '@/lib/utils/webUrl';

type TabKey = 'overview' | 'feed' | 'discussion' | 'chatrooms' | 'challenges' | 'subgroups' | 'members' | 'events' | 'announcements' | 'files' | 'media' | 'qa' | 'wiki' | 'tasks' | 'automation' | 'analytics' | 'marketplace';

/** Every section in the order it is offered. The strip and the check on a link's `?tab=` both read this. */
const SECTIONS: readonly {
  key: TabKey;
  icon: IoniconName;
  /** The community's own switch for this section. */
  config?: GroupTabKey;
  /** Beside each other in the strip; the rest are under More. */
  main?: boolean;
  /** Hidden from visitors, who would only be told to join. */
  membersOnly?: boolean;
  managersOnly?: boolean;
}[] = [
  { key: 'overview', icon: 'newspaper-outline', main: true },
  { key: 'feed', icon: 'pulse-outline', config: 'tab_feed', main: true },
  { key: 'discussion', icon: 'chatbubble-ellipses-outline', config: 'tab_discussion', main: true },
  { key: 'events', icon: 'calendar-outline', config: 'tab_events', main: true },
  { key: 'members', icon: 'people-outline', config: 'tab_members', main: true, membersOnly: true },
  { key: 'announcements', icon: 'megaphone-outline', config: 'tab_announcements', membersOnly: true },
  { key: 'files', icon: 'folder-open-outline', config: 'tab_files', membersOnly: true },
  { key: 'media', icon: 'images-outline', config: 'tab_media', membersOnly: true },
  { key: 'qa', icon: 'help-circle-outline', config: 'tab_qa', membersOnly: true },
  { key: 'wiki', icon: 'book-outline', config: 'tab_wiki', membersOnly: true },
  { key: 'chatrooms', icon: 'chatbubbles-outline', config: 'tab_chatrooms', membersOnly: true },
  { key: 'tasks', icon: 'checkbox-outline', config: 'tab_tasks', membersOnly: true },
  { key: 'challenges', icon: 'trophy-outline', config: 'tab_challenges', membersOnly: true },
  { key: 'subgroups', icon: 'git-branch-outline', config: 'tab_subgroups' },
  { key: 'marketplace', icon: 'bag-handle-outline', membersOnly: true },
  { key: 'analytics', icon: 'analytics-outline', config: 'tab_analytics', managersOnly: true },
  { key: 'automation', icon: 'timer-outline', managersOnly: true },
];

const resolveGroupTab = (raw: string | undefined): TabKey | null =>
  SECTIONS.find((section) => section.key === raw)?.key ?? null;

type MembershipStatus = NonNullable<GroupDetail['viewer_membership']>['status'];

function membershipOf(group: GroupDetail): MembershipStatus {
  if (group.is_member === true) return 'active';
  return group.viewer_membership?.status ?? 'none';
}

/** The states a member is told about. An active group says nothing. */
const GROUP_STATUS_NOTICES: readonly string[] = ['pending_review', 'dormant', 'archived', 'rejected'];

const GROUP_PICTURE = { width: 64, height: 64, borderRadius: 16 } as const;

function StateMessage({
  title,
  action,
  primary,
  onAction,
  testID,
}: {
  title: string;
  action: string;
  primary: string;
  onAction?: () => void;
  testID?: string;
}) {
  const theme = useTheme();

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }} testID={testID}>
      <AppTopBar title={title} backLabel={action} fallbackHref="/(tabs)/groups" />
      <View className="flex-1 items-center justify-center px-6" style={{ flex: 1, backgroundColor: theme.bg }}>
        <Surface variant="secondary" className="items-center gap-4 rounded-panel p-8">
          <View className="size-12 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
            <Ionicons name="people-outline" size={24} color={primary} />
          </View>
          <Text className="text-center text-sm text-muted-foreground">{title}</Text>
          <HeroButton variant="secondary" onPress={onAction ?? (() => router.back())}>
            <HeroButton.Label>{action}</HeroButton.Label>
          </HeroButton>
        </Surface>
      </View>
    </SafeAreaView>
  );
}

/** An unfinished post could not be read back; writing another before it is would lose it. */
function RecoveryError({ error, isRetrying, onRetry, testID }: {
  error: string;
  isRetrying: boolean;
  onRetry: () => void;
  testID: string;
}) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  return (
    <HeroCard className="rounded-panel p-0" testID={testID}>
      <HeroCard.Body className="gap-2 p-4">
        <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{error}</Text>
        <HeroButton size="sm" variant="secondary" isDisabled={isRetrying} accessibilityState={{ busy: isRetrying, disabled: isRetrying }} onPress={onRetry}>
          {isRetrying ? <Spinner size="sm" /> : null}
          <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
        </HeroButton>
      </HeroCard.Body>
    </HeroCard>
  );
}

function GroupDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`}>
      <GroupDetailScreenInner />
    </ModalErrorBoundary>
  );
}

function GroupDetailScreenInner() {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { t } = useTranslation(['groups', 'common', 'marketplace']);
  const { user } = useAuth();
  const { hasFeature, hasGroupTab, hasModule, tenant } = useTenant();
  const { id, tab, chatroom_id: chatroomIdParam } = useLocalSearchParams<{ id: string; tab?: string | string[]; chatroom_id?: string }>();
  const primary = usePrimaryColor();
  const palette = useItemPalette();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [activeTab, setActiveTab] = useParamTab<TabKey>(tab, resolveGroupTab, 'overview');

  const groupId = Number(id);
  const safeGroupId = Number.isFinite(groupId) && groupId > 0 ? groupId : 0;

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getGroup(safeGroupId),
    [safeGroupId],
    { enabled: safeGroupId > 0 },
  );


  const group = data?.data ?? null;
  // What the member's last action changed, shown until the server's own answer arrives.
  const [localMembership, setLocalMembership] = useState<MembershipStatus | null>(null);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const [updatingMembership, setUpdatingMembership] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [showNotificationSettings, setShowNotificationSettings] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  // Analytics and Marketplace hold nothing the member typed, so a pull simply starts them again.
  const [pullCount, setPullCount] = useState(0);
  // Counts the refreshes of the section that is open, for the sections that load themselves.
  const [sectionRefresh, setSectionRefresh] = useState<{ tab: TabKey; count: number }>({ tab: 'overview', count: 0 });
  const [sectionReturns, setSectionReturns] = useState(0);
  const [showDiscussionComposer, setShowDiscussionComposer] = useState(false);
  const [discussionTitle, setDiscussionTitle] = useState('');
  const [discussionContent, setDiscussionContent] = useState('');
  const [creatingDiscussion, setCreatingDiscussion] = useState(false);
  const [isRestoringDiscussion, setIsRestoringDiscussion] = useState(false);
  const [discussionRecoveryError, setDiscussionRecoveryError] = useState<string | null>(null);
  const [pendingDiscussionOperation, setPendingDiscussionOperation] = useState<GroupContentCreationOperation<'discussion'> | null>(null);
  const [showAnnouncementComposer, setShowAnnouncementComposer] = useState(false);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementContent, setAnnouncementContent] = useState('');
  const [announcementPinned, setAnnouncementPinned] = useState(false);
  const [creatingAnnouncement, setCreatingAnnouncement] = useState(false);
  const [isRestoringAnnouncement, setIsRestoringAnnouncement] = useState(false);
  const [announcementRecoveryError, setAnnouncementRecoveryError] = useState<string | null>(null);
  const [pendingAnnouncementOperation, setPendingAnnouncementOperation] = useState<GroupContentCreationOperation<'announcement'> | null>(null);
  const [updatingAnnouncementId, setUpdatingAnnouncementId] = useState<number | null>(null);
  const [editingAnnouncement, setEditingAnnouncement] = useState<GroupAnnouncement | null>(null);
  const [showQuestionComposer, setShowQuestionComposer] = useState(false);
  const [questionTitle, setQuestionTitle] = useState('');
  const [questionBody, setQuestionBody] = useState('');
  const [creatingQuestion, setCreatingQuestion] = useState(false);
  const [isRestoringQuestion, setIsRestoringQuestion] = useState(false);
  const [questionRecoveryError, setQuestionRecoveryError] = useState<string | null>(null);
  const [pendingQuestionOperation, setPendingQuestionOperation] = useState<GroupContentCreationOperation<'question'> | null>(null);
  const [busyMemberId, setBusyMemberId] = useState<number | null>(null);
  const actionPendingRef = useRef(false);
  const isMountedRef = useRef(true);
  const discussionRestoreVersionRef = useRef(0);
  const announcementRestoreVersionRef = useRef(0);
  const questionRestoreVersionRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  function beginAction(): boolean {
    if (!isMountedRef.current || actionPendingRef.current) return false;
    actionPendingRef.current = true;
    return true;
  }

  function finishAction() {
    actionPendingRef.current = false;
  }

  useEffect(() => {
    setLocalMembership(null);
    setMemberCount(null);
  }, [group]);

  const membership = localMembership ?? (group ? membershipOf(group) : 'none');
  // What the server says this member may do, until they do something that changes it.
  const capabilities = localMembership ? undefined : group?.viewer_membership?.capabilities;
  const currentIsMember = membership === 'active';
  const canManageGroup = group?.viewer_membership?.is_admin === true;
  // A community administrator runs the group without having joined it.
  const canSeeMembers = currentIsMember || canManageGroup;
  const isGroupActive = !group?.status || group.status === 'active';
  const isTabAvailable = (section: (typeof SECTIONS)[number]): boolean => {
    if (section.config && !hasGroupTab(section.config)) return false;
    if (section.key === 'feed' && !hasModule('feed')) return false;
    if ((section.key === 'events' || section.key === 'marketplace') && !hasFeature(section.key)) return false;
    // A link can name a section before the group has loaded to say who may see it.
    if (section.key === 'overview' || !group) return true;
    // The server still shows who is in a dormant or archived group; its other sections are closed.
    const keepsMembers = section.key === 'members' && (group.status === 'dormant' || group.status === 'archived');
    if (!isGroupActive && !keepsMembers) return false;
    if (section.key === 'subgroups') return hasValidSubgroups(group.sub_groups, group.id);
    if (section.managersOnly) return canManageGroup;
    return !section.membersOnly || canSeeMembers;
  };
  const availableSections = SECTIONS.filter(isTabAvailable);
  const visibleTab = availableSections.some((section) => section.key === activeTab) ? activeTab : 'overview';

  useEffect(() => {
    if (activeTab !== visibleTab) setActiveTab(visibleTab);
  }, [activeTab, setActiveTab, visibleTab]);

  const scrollRef = useRef<ScrollView>(null);
  // Sections opened so far. Each list is asked for when its section is first opened, and then kept.
  const openedTabsRef = useRef(new Set<TabKey>());
  const wasOpened = (key: TabKey) => visibleTab === key || openedTabsRef.current.has(key);
  useEffect(() => {
    openedTabsRef.current.add(visibleTab);
    scrollRef.current?.scrollTo?.({ y: 0, animated: false });
  }, [visibleTab]);

  // Whether the member may use each section. Drafts are recovered on these, not on what has loaded.
  const membersEnabled = safeGroupId > 0 && canSeeMembers && hasGroupTab('tab_members');
  const discussionsEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_discussion');
  const announcementsEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_announcements');
  const filesEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_files');
  const questionsEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_qa');
  const eventsEnabled = safeGroupId > 0 && hasFeature('events') && hasGroupTab('tab_events');
  const debouncedMemberSearch = useDebounce(memberSearch.trim());
  // Tasks picks an assignee from the same list, so a search only narrows it on Members.
  const memberQuery = visibleTab === 'members' ? debouncedMemberSearch : '';
  const membersApi = usePaginatedApi<GroupMemberListItem, GroupCollectionResponse<GroupMemberListItem>>(
    (cursor) => getGroupMembers(safeGroupId, cursor, memberQuery ? { query: memberQuery } : {}),
    (response) => ({ items: response.data, cursor: response.meta.cursor, hasMore: response.meta.has_more }),
    [safeGroupId, membersEnabled, memberQuery],
    { enabled: membersEnabled && (wasOpened('members') || wasOpened('tasks')), clearOnRefusal: true },
  );
  const discussionsApi = usePaginatedApi<GroupDiscussion, GroupCollectionResponse<GroupDiscussion>>(
    (cursor) => getGroupDiscussions(safeGroupId, cursor),
    (response) => ({ items: response.data, cursor: response.meta.cursor, hasMore: response.meta.has_more }),
    [safeGroupId, discussionsEnabled],
    { enabled: discussionsEnabled && wasOpened('discussion'), clearOnRefusal: true },
  );
  const announcementsApi = usePaginatedApi<GroupAnnouncement, GroupAnnouncementsResponse>(
    (cursor) => getGroupAnnouncements(safeGroupId, cursor),
    (response) => ({ items: response.data.items, cursor: response.data.cursor, hasMore: response.data.has_more }),
    [safeGroupId, announcementsEnabled],
    { enabled: announcementsEnabled && wasOpened('announcements'), clearOnRefusal: true },
  );
  const filesApi = usePaginatedApi<GroupFileItem, GroupFilesResponse>(
    (cursor) => getGroupFiles(safeGroupId, cursor),
    (response) => ({ items: response.data.items, cursor: response.data.cursor, hasMore: response.data.has_more }),
    [safeGroupId, filesEnabled],
    { enabled: filesEnabled && wasOpened('files'), clearOnRefusal: true },
  );
  const questionsApi = usePaginatedApi<GroupQuestion, GroupQuestionsResponse>(
    (cursor) => getGroupQuestions(safeGroupId, cursor),
    (response) => ({ items: response.data.items, cursor: response.data.cursor, hasMore: response.data.has_more }),
    [safeGroupId, questionsEnabled],
    { enabled: questionsEnabled && wasOpened('qa'), clearOnRefusal: true },
  );
  const eventsApi = usePaginatedApi<Event, EventsResponse>(
    (cursor) => getEvents('upcoming', cursor, 20, { groupId: safeGroupId }),
    (response) => ({ items: response.data, cursor: response.meta.cursor ?? null, hasMore: response.meta.has_more }),
    [safeGroupId],
    { enabled: eventsEnabled && wasOpened('events') },
  );

  const sectionRefreshToken = sectionRefresh.tab === visibleTab ? sectionRefresh.count : 0;

  /**
   * The group itself and the section on screen. The page stays up while they load. `keepPlace`
   * leaves a list alone once the member has loaded more of it: reading it again starts at the
   * first page, which took away the row they had just come back from.
   */
  function refreshOpenSection(keepPlace = false) {
    refresh();
    const lists = {
      members: membersApi, tasks: membersApi, discussion: discussionsApi, announcements: announcementsApi,
      files: filesApi, qa: questionsApi, events: eventsApi,
    };
    const list = lists[visibleTab as keyof typeof lists];
    if (list && !(keepPlace && list.hasLoadedMore)) list.refresh();
    if (keepPlace) setSectionReturns((current) => current + 1);
    // These load their own pages, and nothing on another screen changes a photo or a task.
    const keepsOwnPages = visibleTab === 'feed' || visibleTab === 'media' || visibleTab === 'tasks';
    if (!keepPlace || !keepsOwnPages) setSectionRefresh((current) => ({ tab: visibleTab, count: current.count + 1 }));
  }

  // Coming back from the edit page, a discussion or a new post shows what changed there.
  const refreshOpenSectionRef = useRef(refreshOpenSection);
  useEffect(() => { refreshOpenSectionRef.current = refreshOpenSection; });
  const hasFocusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (hasFocusedOnce.current) refreshOpenSectionRef.current(true);
    hasFocusedOnce.current = true;
  }, []));

  useEffect(() => {
    if (!isLoading && !membersApi.isLoading && !discussionsApi.isLoading && !announcementsApi.isLoading && !filesApi.isLoading && !questionsApi.isLoading && !eventsApi.isLoading) {
      setRefreshing(false);
    }
  }, [announcementsApi.isLoading, discussionsApi.isLoading, eventsApi.isLoading, filesApi.isLoading, isLoading, membersApi.isLoading, questionsApi.isLoading]);

  const restoreDiscussionDraft = useCallback(async () => {
    const version = ++discussionRestoreVersionRef.current;
    setIsRestoringDiscussion(true);
    setDiscussionRecoveryError(null);
    setPendingDiscussionOperation(null);
    if (!discussionsEnabled || visibleTab !== 'discussion') {
      setIsRestoringDiscussion(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(safeGroupId, 'discussion');
      if (!isMountedRef.current || version !== discussionRestoreVersionRef.current) return;
      if (operation) {
        setPendingDiscussionOperation(operation);
        setDiscussionTitle(operation.payload.title);
        setDiscussionContent(operation.payload.content);
        setShowDiscussionComposer(true);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== discussionRestoreVersionRef.current) return;
      setDiscussionRecoveryError(describeApiError(err, t('detail.discussionRecoveryError')));
    } finally {
      if (isMountedRef.current && version === discussionRestoreVersionRef.current) setIsRestoringDiscussion(false);
    }
  // The encrypted operation store owns identity scoping. Avoid restarting recovery when i18n changes function identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discussionsEnabled, safeGroupId, visibleTab]);

  useEffect(() => {
    void restoreDiscussionDraft();
    return () => { discussionRestoreVersionRef.current += 1; };
  }, [restoreDiscussionDraft]);

  const restoreAnnouncementDraft = useCallback(async () => {
    const version = ++announcementRestoreVersionRef.current;
    setIsRestoringAnnouncement(true);
    setAnnouncementRecoveryError(null);
    setPendingAnnouncementOperation(null);
    if (!announcementsEnabled || !canManageGroup || visibleTab !== 'announcements') {
      setIsRestoringAnnouncement(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(safeGroupId, 'announcement');
      if (!isMountedRef.current || version !== announcementRestoreVersionRef.current) return;
      if (operation) {
        setPendingAnnouncementOperation(operation);
        setAnnouncementTitle(operation.payload.title);
        setAnnouncementContent(operation.payload.content);
        setAnnouncementPinned(operation.payload.is_pinned);
        setShowAnnouncementComposer(true);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== announcementRestoreVersionRef.current) return;
      setAnnouncementRecoveryError(describeApiError(err, t('detail.announcementRecoveryError')));
    } finally {
      if (isMountedRef.current && version === announcementRestoreVersionRef.current) setIsRestoringAnnouncement(false);
    }
  // The encrypted operation store owns identity scoping. Avoid restarting recovery when i18n changes function identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [announcementsEnabled, canManageGroup, safeGroupId, visibleTab]);

  useEffect(() => {
    void restoreAnnouncementDraft();
    return () => { announcementRestoreVersionRef.current += 1; };
  }, [restoreAnnouncementDraft]);

  const restoreQuestionDraft = useCallback(async () => {
    const version = ++questionRestoreVersionRef.current;
    setIsRestoringQuestion(true);
    setQuestionRecoveryError(null);
    setPendingQuestionOperation(null);
    if (!questionsEnabled || visibleTab !== 'qa') {
      setIsRestoringQuestion(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(safeGroupId, 'question');
      if (!isMountedRef.current || version !== questionRestoreVersionRef.current) return;
      if (operation) {
        setPendingQuestionOperation(operation);
        setQuestionTitle(operation.payload.title);
        setQuestionBody(operation.payload.body);
        setShowQuestionComposer(true);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== questionRestoreVersionRef.current) return;
      setQuestionRecoveryError(describeApiError(err, t('detail.qa.recoveryError')));
    } finally {
      if (isMountedRef.current && version === questionRestoreVersionRef.current) setIsRestoringQuestion(false);
    }
  // The encrypted operation store owns identity scoping. Avoid restarting recovery when i18n changes function identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionsEnabled, safeGroupId, visibleTab]);

  useEffect(() => {
    void restoreQuestionDraft();
    return () => { questionRestoreVersionRef.current += 1; };
  }, [restoreQuestionDraft]);

  /*
    🔴 A group admin on the phone could see the member list and change nothing about
    it. Promotion, demotion and removal all existed on the server with no caller.
    Audit 2026-09-07, fixed 2026-09-08.
  */
  function confirmMemberRole(member: GroupMemberListItem, role: 'admin' | 'member') {
    const name = member.name || t('common:unknown');
    const promoting = role === 'admin';
    confirm({
      title: t(promoting ? 'detail.manage.promoteTitle' : 'detail.manage.demoteTitle', { name }),
      message: t(promoting ? 'detail.manage.promoteMessage' : 'detail.manage.demoteMessage'),
      confirmLabel: t(promoting ? 'detail.manage.promote' : 'detail.manage.demote'),
      cancelLabel: t('common:buttons.cancel'),
      variant: promoting ? 'primary' : 'danger',
      confirmTestID: 'group-member-role-confirm',
      onConfirm: () => applyMemberRole(member, role),
    });
  }

  async function applyMemberRole(member: GroupMemberListItem, role: 'admin' | 'member') {
    if (busyMemberId !== null || !beginAction()) return;
    setBusyMemberId(member.id);
    try {
      await updateGroupMemberRole(safeGroupId, member.id, role);
      if (!isMountedRef.current) return;
      showToast({ title: t('detail.manage.roleChanged'), variant: 'success' });
      membersApi.refresh();
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('detail.manage.actionFailed')),
        variant: 'danger',
      });
    } finally {
      finishAction();
      if (isMountedRef.current) setBusyMemberId(null);
    }
  }

  async function applyMemberRemoval(member: GroupMemberListItem) {
    if (busyMemberId !== null || !beginAction()) return;
    setBusyMemberId(member.id);
    try {
      await removeGroupMember(safeGroupId, member.id);
      if (!isMountedRef.current) return;
      showToast({ title: t('detail.manage.removed'), variant: 'success' });
      markGroupsChanged();
      membersApi.refresh();
      refresh();
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('detail.manage.actionFailed')),
        variant: 'danger',
      });
    } finally {
      finishAction();
      if (isMountedRef.current) setBusyMemberId(null);
    }
  }

  function confirmRemoveMember(member: GroupMemberListItem) {
    confirm({
      title: t('detail.manage.removeTitle'),
      message: t('detail.manage.removeMessage', { name: member.name || t('common:unknown') }),
      confirmLabel: t('detail.manage.remove'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'group-remove-member-confirm',
      onConfirm: () => applyMemberRemoval(member),
    });
  }

  async function handleShare() {
    if (!group) return;
    try {
      await Share.share({
        // 🔴 S4-10: a bare platform host lands the recipient on the wrong community (or a
        // 404) for anyone whose community has its own domain.
        message: `${group.name} - ${buildWebUrl(tenant?.slug, `/groups/${group.id}`)}`,
      });
    } catch {
      // Native share can be cancelled; no user-facing error needed.
    }
  }

  if (!safeGroupId) {
    return <StateMessage title={t('detail.invalidId')} action={t('detail.goBack')} primary={primary} />;
  }

  if (isLoading && !group) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref="/(tabs)/groups" />
        <View className="flex-1 items-center justify-center" style={{ flex: 1, backgroundColor: theme.bg }}>
          <LoadingSpinner />
        </View>
      </SafeAreaView>
    );
  }

  /* 🔴 A private group, or one this member was removed from, answers 403/404. That was
     rendered with a Retry the member could press for ever (audit F/F-8). */
  if (isRefusalStatus(errorStatus)) {
    return (
      <StateMessage
        title={t('common:errors.notAvailableTitle')}
        action={t('detail.goBack')}
        primary={primary}
        testID="group-detail-refused"
      />
    );
  }

  if (error && !group) {
    return (
      <StateMessage
        title={error}
        action={t('common:buttons.retry')}
        primary={primary}
        onAction={refresh}
      />
    );
  }

  if (!group) {
    return <StateMessage title={t('detail.notFound')} action={t('detail.goBack')} primary={primary} />;
  }

  const loadedGroup = group;
  // `admin` is not in every answer; `creator` is. An admin can change, so it wins when sent.
  const groupOrganiser = loadedGroup.admin ?? loadedGroup.creator ?? null;
  const currentMemberCount = memberCount ?? loadedGroup.member_count ?? 0;
  const displayDescription = loadedGroup.long_description ?? loadedGroup.description;
  const canLeave = currentIsMember && (capabilities?.can_leave ?? loadedGroup.viewer_membership?.role !== 'owner');
  const canCancelRequest = membership === 'pending' && (capabilities?.can_cancel_request ?? true);
  // An invited member may always accept, even where nobody else can ask to join.
  const canJoin = membership === 'invited'
    || (membership === 'none' && (capabilities?.can_join ?? isGroupActive));
  const canInvite = capabilities?.can_invite ?? canManageGroup;
  const canDelete = capabilities?.can_delete === true;

  function openEditGroup() {
    router.push({ pathname: '/(modals)/edit-group', params: { id: String(loadedGroup.id) } } as unknown as Href);
  }

  function openGroupInvitations() {
    router.push({ pathname: '/(modals)/group-invitations', params: { id: String(loadedGroup.id) } } as unknown as Href);
  }

  function openProfile(memberId: number) {
    router.push({ pathname: '/(modals)/member-profile', params: { id: String(memberId) } } as unknown as Href);
  }

  function closePage() {
    if (router.canGoBack()) router.back();
    else router.replace('/(modals)/groups');
  }

  /** What the server holds now, after an answer that never arrived. Null when that is unknown too. */
  async function readMembershipBack(): Promise<GroupDetail | null> {
    try {
      return (await getGroup(loadedGroup.id)).data;
    } catch {
      return null;
    }
  }

  function showMembershipChange(status: MembershipStatus, count: number, toast: { title: string; description?: string }) {
    markGroupsChanged();
    if (!isMountedRef.current) return;
    setLocalMembership(status);
    setMemberCount(count);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast({ ...toast, variant: 'success' });
    refresh();
  }

  function showMembershipError(err: unknown, fallback: string) {
    if (!isMountedRef.current) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, fallback), variant: 'danger' });
  }

  async function handleJoin() {
    if (!beginAction()) return;
    setUpdatingMembership(true);
    const requested = { title: t('joinRequestedTitle'), description: t('joinRequestedBody') };
    const joined = { title: t('detail.membership.joinedNow') };
    try {
      const result = await joinGroup(loadedGroup.id);
      if (result?.data?.status === 'pending' || result?.data?.action === 'requested') {
        // Not a member yet: the organisers of a private group decide.
        showMembershipChange('pending', currentMemberCount, { ...requested, description: result.data.message || requested.description });
      } else {
        showMembershipChange('active', currentMemberCount + 1, joined);
      }
    } catch (err) {
      const latest = err instanceof ApiResponseError && err.status === 0 ? await readMembershipBack() : null;
      const status = latest ? membershipOf(latest) : 'none';
      if (latest && (status === 'active' || status === 'pending')) {
        showMembershipChange(status, latest.member_count ?? currentMemberCount, status === 'active' ? joined : requested);
      } else {
        showMembershipError(err, t('joinError'));
      }
    } finally {
      finishAction();
      if (isMountedRef.current) setUpdatingMembership(false);
    }
  }

  /** Leaving and taking back a request are one call on the server. */
  async function endMembership() {
    if (!beginAction()) return;
    const wasMember = currentIsMember;
    const toast = { title: t(wasMember ? 'detail.membership.leftNow' : 'detail.membership.requestCancelled') };
    // Someone who only asked to join was never counted.
    const count = wasMember ? Math.max(0, currentMemberCount - 1) : currentMemberCount;
    setUpdatingMembership(true);
    try {
      await leaveGroup(loadedGroup.id);
      showMembershipChange('none', count, toast);
    } catch (err) {
      const latest = err instanceof ApiResponseError && err.status === 0 ? await readMembershipBack() : null;
      if (latest && membershipOf(latest) === 'none') {
        showMembershipChange('none', latest.member_count ?? count, toast);
      } else {
        showMembershipError(err, t(wasMember ? 'leaveError' : 'detail.membership.cancelRequestError'));
      }
    } finally {
      finishAction();
      if (isMountedRef.current) setUpdatingMembership(false);
    }
  }

  function handleLeave() {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    confirm({
      title: t('leaveConfirmTitle'),
      message: t('leaveConfirmMessage'),
      confirmLabel: t('leave'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: endMembership,
    });
  }

  function handleCancelRequest() {
    confirm({
      title: t('detail.membership.cancelRequestTitle'),
      message: t('detail.membership.cancelRequestMessage'),
      confirmLabel: t('detail.membership.cancelRequest'),
      cancelLabel: t('detail.membership.keepRequest'),
      variant: 'danger',
      onConfirm: endMembership,
    });
  }

  function handleDeleteGroup() {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    confirm({
      title: t('detail.deleteGroup.title'),
      message: t('detail.deleteGroup.message', { name: loadedGroup.name }),
      confirmLabel: t('detail.deleteGroup.confirm'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'group-delete-confirm',
      onConfirm: async () => {
        if (!beginAction()) return;
        try {
          try {
            await deleteGroup(loadedGroup.id);
          } catch (err) {
            // No answer: the group is gone if the server can no longer find it.
            if (!(err instanceof ApiResponseError) || err.status !== 0) throw err;
            const gone = await getGroup(loadedGroup.id).then(
              () => false,
              (readError: unknown) => readError instanceof ApiResponseError && readError.status === 404,
            );
            if (!gone) throw err;
          }
          markGroupsChanged();
          if (!isMountedRef.current) return;
          showToast({ title: t('detail.deleteGroup.done'), variant: 'success' });
          closePage();
        } catch (err) {
          showMembershipError(err, t('detail.deleteGroup.error'));
        } finally {
          finishAction();
        }
      },
    });
  }

  async function handleCreateDiscussion() {
    const title = discussionTitle.trim();
    const content = discussionContent.trim();
    if (!title || !content) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.discussionRequired'), variant: 'warning' });
      return;
    }

    if (!beginAction()) return;
    setCreatingDiscussion(true);
    let operation: GroupContentCreationOperation<'discussion'> | null = null;
    try {
      operation = await reserveGroupContentCreationOperation(loadedGroup.id, 'discussion', { title, content });
      if (!isMountedRef.current) return;
      setPendingDiscussionOperation(operation);
      await createGroupDiscussion(loadedGroup.id, operation.payload, operation.key);
      await completeGroupContentCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingDiscussionOperation(null);
      setDiscussionTitle('');
      setDiscussionContent('');
      setShowDiscussionComposer(false);
      discussionsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      let displayError = err;
      const definitelyRejected = err instanceof ApiResponseError
        && (err.operationOutcome === 'not_applied'
          || (err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status)));
      if (operation && definitelyRejected) {
        try {
          await discardGroupContentCreationOperation(operation);
          if (isMountedRef.current) setPendingDiscussionOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      if (err instanceof ApiResponseError && isRefusalStatus(err.status)) refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.discussionCreateError')), variant: 'danger' });
    } finally {
      finishAction();
      if (isMountedRef.current) setCreatingDiscussion(false);
    }
  }

  async function handleCreateAnnouncement() {
    const title = announcementTitle.trim();
    const content = announcementContent.trim();
    if (!title || !content) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.announcementRequired'), variant: 'warning' });
      return;
    }

    if (!beginAction()) return;
    setCreatingAnnouncement(true);
    let operation: GroupContentCreationOperation<'announcement'> | null = null;
    try {
      operation = await reserveGroupContentCreationOperation(loadedGroup.id, 'announcement', {
        title,
        content,
        is_pinned: announcementPinned,
      });
      if (!isMountedRef.current) return;
      setPendingAnnouncementOperation(operation);
      await createGroupAnnouncement(loadedGroup.id, operation.payload, operation.key);
      await completeGroupContentCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingAnnouncementOperation(null);
      setAnnouncementTitle('');
      setAnnouncementContent('');
      setAnnouncementPinned(false);
      setShowAnnouncementComposer(false);
      announcementsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('detail.announcementPublished'), variant: 'success' });
    } catch (err) {
      let displayError = err;
      const definitelyRejected = err instanceof ApiResponseError
        && (err.operationOutcome === 'not_applied'
          || (err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status)));
      if (operation && definitelyRejected) {
        try {
          await discardGroupContentCreationOperation(operation);
          if (isMountedRef.current) setPendingAnnouncementOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      if (err instanceof ApiResponseError && isRefusalStatus(err.status)) refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.announcementCreateError')), variant: 'danger' });
    } finally {
      finishAction();
      if (isMountedRef.current) setCreatingAnnouncement(false);
    }
  }

  async function handleToggleAnnouncementPin(announcement: GroupAnnouncement) {
    if (!beginAction()) return;
    setUpdatingAnnouncementId(announcement.id);
    try {
      await updateGroupAnnouncement(loadedGroup.id, announcement.id, { is_pinned: !announcement.is_pinned });
      if (!isMountedRef.current) return;
      announcementsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.announcementUpdateError')), variant: 'danger' });
    } finally {
      finishAction();
      if (isMountedRef.current) setUpdatingAnnouncementId(null);
    }
  }

  function handleDeleteAnnouncement(announcement: GroupAnnouncement) {
    confirm({
      title: t('detail.deleteAnnouncementTitle'),
      message: t('detail.deleteAnnouncementMessage'),
      confirmLabel: t('detail.deleteAnnouncement'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!beginAction()) return;
        setUpdatingAnnouncementId(announcement.id);
        try {
          await deleteGroupAnnouncement(loadedGroup.id, announcement.id);
          if (!isMountedRef.current) return;
          announcementsApi.refresh();
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast({ title: t('detail.announcementDeleted'), variant: 'success' });
        } catch (err) {
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.announcementDeleteError')), variant: 'danger' });
        } finally {
          finishAction();
          if (isMountedRef.current) setUpdatingAnnouncementId(null);
        }
      },
    });
  }

  async function handleCreateQuestion() {
    const title = questionTitle.trim();
    const body = questionBody.trim();
    if (!title || !body) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.qa.validation'), variant: 'warning' });
      return;
    }

    if (!beginAction()) return;
    setCreatingQuestion(true);
    let operation: GroupContentCreationOperation<'question'> | null = null;
    try {
      operation = await reserveGroupContentCreationOperation(loadedGroup.id, 'question', { title, body });
      if (!isMountedRef.current) return;
      setPendingQuestionOperation(operation);
      await createGroupQuestion(loadedGroup.id, operation.payload, operation.key);
      await completeGroupContentCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingQuestionOperation(null);
      setQuestionTitle('');
      setQuestionBody('');
      setShowQuestionComposer(false);
      questionsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      let displayError = err;
      const definitelyRejected = err instanceof ApiResponseError
        && (err.operationOutcome === 'not_applied'
          || (err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status)));
      if (operation && definitelyRejected) {
        try {
          await discardGroupContentCreationOperation(operation);
          if (isMountedRef.current) setPendingQuestionOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      if (err instanceof ApiResponseError && isRefusalStatus(err.status)) refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.qa.createError')), variant: 'danger' });
    } finally {
      finishAction();
      if (isMountedRef.current) setCreatingQuestion(false);
    }
  }

  const sections = availableSections.map(({ key, icon, main }) => ({ key, icon, main, label: t(`detail.tabs.${key}`) }));

  const menuActions = [
    { label: t('share'), icon: 'share-outline', onPress: () => void handleShare() },
    ...(currentIsMember ? [{ label: t('detail.notificationSettings'), icon: 'notifications-outline', onPress: () => setShowNotificationSettings(true) }] : []),
    ...(canInvite ? [{ label: t('detail.invitePeople'), icon: 'person-add-outline', onPress: openGroupInvitations }] : []),
    ...(canManageGroup ? [{ label: t('detail.edit'), icon: 'create-outline', onPress: openEditGroup }] : []),
    ...(canLeave ? [{ label: t('detail.leaveGroup'), icon: 'exit-outline', onPress: handleLeave, destructive: true }] : []),
    ...(canDelete ? [{ label: t('detail.deleteGroup.action'), icon: 'trash-outline', onPress: handleDeleteGroup, destructive: true }] : []),
  ];

  // Joining is the one action worth a button on the page; everything else is in the menu.
  const membershipLabel = membership === 'invited'
    ? t('detail.membership.acceptInvitation')
    : canCancelRequest ? t('detail.membership.cancelRequest')
      : groupVisibilityDisplay(loadedGroup.visibility).labelKey === 'public' ? t('join') : t('detail.membership.askToJoin');
  const membershipAction = membership === 'banned' ? (
    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} testID="group-banned">{t('detail.membership.banned')}</Text>
  ) : membership === 'pending' || canJoin ? (
    <View className="gap-3">
      {membership === 'pending' ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} testID="group-join-requested">{t('joinRequestedBody')}</Text>
      ) : null}
      {canJoin || canCancelRequest ? (
        <HeroButton
          variant={canJoin ? 'primary' : 'secondary'}
          onPress={canJoin ? () => void handleJoin() : handleCancelRequest}
          isDisabled={updatingMembership}
          accessibilityLabel={membershipLabel}
          accessibilityState={{ busy: updatingMembership, disabled: updatingMembership }}
          testID="group-membership-action"
        >
          {updatingMembership ? <Spinner size="sm" /> : null}
          <HeroButton.Label>{membershipLabel}</HeroButton.Label>
        </HeroButton>
      ) : null}
    </View>
  ) : null;

  const coverUrl = resolveImageUrl(loadedGroup.cover_image_url ?? loadedGroup.cover_image ?? null);
  const privacy = groupVisibilityDisplay(loadedGroup.visibility);
  const notice = GROUP_STATUS_NOTICES.includes(loadedGroup.status ?? '') ? t(`detail.status.${loadedGroup.status}`) : null;

  const identity = (
    <HeroCard className="overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }} testID="group-identity">
      {coverUrl ? (
        // The name is right below, so a picture nobody described stays silent.
        <RemoteImage
          uri={coverUrl}
          style={{ width: '100%', height: 120 }}
          accessibilityLabel={imageDescription(loadedGroup.cover_image_alt) ?? undefined}
          testID="group-detail-cover"
        />
      ) : null}
      <HeroCard.Body className="gap-3 p-4">
        <View className={largeText ? 'gap-3' : 'flex-row items-start gap-3'}>
          {coverUrl ? null : (
            <RemoteImage
              uri={resolveImageUrl(loadedGroup.image_url)}
              style={GROUP_PICTURE}
              accessibilityLabel={imageDescription(loadedGroup.image_alt) ?? undefined}
              fallback={(
                <ItemCover
                  // The group's own colour, the same as its card and its page on the website.
                  colour={colourForSeed(appSeed.group(loadedGroup.id), palette)}
                  icon="people-outline"
                  size="sm"
                  style={GROUP_PICTURE}
                />
              )}
              testID="group-detail-picture"
            />
          )}
          <View className={largeText ? 'gap-1' : 'min-w-0 flex-1 gap-1'}>
            <Text accessibilityRole="header" className="text-xl font-bold" style={{ color: theme.text }} testID="group-name">
              {loadedGroup.name}
            </Text>
            <View className="flex-row items-start gap-1">
              <View className="pt-0.5"><Ionicons name={privacy.icon} size={14} color={theme.textMuted} /></View>
              <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.textSecondary }} testID="group-meta">
                {[t(privacy.labelKey), t('members', { count: currentMemberCount }), loadedGroup.location].filter(Boolean).join(' · ')}
              </Text>
            </View>
          </View>
        </View>
        {loadedGroup.is_featured || currentIsMember ? (
          <View className="flex-row flex-wrap gap-2">
            {loadedGroup.is_featured ? <StatusChip icon="star-outline" label={t('featured')} color={theme.warning} /> : null}
            {currentIsMember ? <StatusChip icon="checkmark-circle-outline" label={t('joined')} color={theme.success} /> : null}
          </View>
        ) : null}
        {notice ? (
          <View className="flex-row items-start gap-2" testID="group-status-notice">
            <View className="pt-0.5"><Ionicons name="information-circle-outline" size={16} color={theme.warning} /></View>
            <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.text }}>{notice}</Text>
          </View>
        ) : null}
        {membershipAction}
      </HeroCard.Body>
    </HeroCard>
  );

  const onOverview = visibleTab === 'overview';

  return (
    <SafeAreaView testID="group-detail-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        // The other sections leave out the card that carries the name.
        title={onOverview ? t('detail.title') : loadedGroup.name}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/groups"
        rightAction={{
          accessibilityLabel: t('detail.menu'),
          icon: 'ellipsis-horizontal',
          onPress: () => setShowMenu(true),
        }}
      />
      <GroupSectionStrip sections={sections} selected={visibleTab} onSelect={setActiveTab} />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        ref={scrollRef}
        testID="group-detail-scroll"
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ flexGrow: 1, gap: 16, paddingHorizontal: 16, paddingBottom: 40, backgroundColor: theme.bg }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              setPullCount((count) => count + 1);
              refreshOpenSection();
            }}
            tintColor={primary}
            colors={[primary]}
          />
        }
      >
        <RefreshFailedNotice error={error} onRetry={() => refreshOpenSection()} isRetrying={isLoading} />
        {onOverview ? identity : currentIsMember ? null : membershipAction}

        {onOverview ? (
          <View className="gap-4">
            {displayDescription ? (
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="gap-3 p-4">
                  <SectionTitle title={t('detail.about')} />
                  <Text className="text-sm leading-6" style={{ color: theme.text }}>
                    {toPlainText(displayDescription)}
                  </Text>
                </HeroCard.Body>
              </HeroCard>
            ) : (
              <EmptyCard icon="document-text-outline" message={t('detail.emptyAbout')} />
            )}
            <ContentTranslation contentType="group" contentId={loadedGroup.id} fields={{ name: loadedGroup.name, body: stripHtml(displayDescription) }} />

            {groupOrganiser ? (
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="gap-3 p-4">
                  <SectionTitle title={t('detail.admin')} />
                  <NativePressable
                    feedback="highlight"
                    testID="group-organiser"
                    disabled={!groupOrganiser.id}
                    accessibilityLabel={`${t('detail.viewProfile', { name: groupOrganiser.name ?? t('common:unknown') })}. ${t('detail.groupAdmin')}`}
                    onPress={() => openProfile(groupOrganiser.id)}
                  >
                    <View className="flex-row items-center gap-3">
                      <Avatar uri={groupOrganiser.avatar_url ?? undefined} name={groupOrganiser.name ?? '?'} size={42} decorative />
                      <View className="min-w-0 flex-1">
                        <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                          {groupOrganiser.name ?? t('common:unknown')}
                        </Text>
                        <Text className="text-xs" style={{ color: theme.textSecondary }}>
                          {t('detail.groupAdmin')}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                    </View>
                  </NativePressable>
                </HeroCard.Body>
              </HeroCard>
            ) : null}

            {currentIsMember ? (
              <NativePressable
                feedback="highlight"
                testID="group-notification-settings"
                accessibilityLabel={t('detail.notificationSettings')}
                onPress={() => setShowNotificationSettings(true)}
              >
                <HeroCard className="w-full rounded-panel p-0">
                  <HeroCard.Body className="flex-row items-center gap-3 p-4">
                    <Ionicons name="notifications-outline" size={20} color={primary} />
                    <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }}>
                      {t('detail.notificationSettings')}
                    </Text>
                    <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                  </HeroCard.Body>
                </HeroCard>
              </NativePressable>
            ) : null}
          </View>
        ) : null}

        {visibleTab === 'feed' ? (
          <GroupFeedPanel groupId={loadedGroup.id} canView={currentIsMember} refreshToken={sectionRefreshToken} returnToken={sectionReturns} />
        ) : null}

        {visibleTab === 'chatrooms' ? (
          <GroupChatroomsPanel
            groupId={loadedGroup.id}
            initialChatroomId={Number(chatroomIdParam ?? 0)}
            currentUserId={Number(user?.id ?? 0)}
            canManage={canManageGroup}
            canView={currentIsMember}
            refreshToken={sectionRefreshToken}
          />
        ) : null}

        {visibleTab === 'challenges' ? (
          <GroupChallengesPanel
            key={`challenges-${loadedGroup.id}`}
            groupId={loadedGroup.id}
            canManage={canManageGroup}
            canView={currentIsMember}
            refreshToken={sectionRefreshToken}
          />
        ) : null}

        {visibleTab === 'subgroups' ? (
          <GroupSubgroupsPanel
            key={`subgroups-${loadedGroup.id}`}
            groupId={loadedGroup.id}
            subgroups={loadedGroup.sub_groups}
          />
        ) : null}

        {visibleTab === 'automation' ? (
          <GroupAutomationPanel
            key={`automation-${loadedGroup.id}`}
            groupId={loadedGroup.id}
            discussionEnabled={hasGroupTab('tab_discussion')}
            announcementsEnabled={hasGroupTab('tab_announcements')}
            onAuthorityLost={refresh}
            refreshToken={sectionRefreshToken}
          />
        ) : null}

        {visibleTab === 'discussion' ? (
          <View className="gap-3">
            {!currentIsMember ? (
              <EmptyCard icon="lock-closed-outline" message={t('detail.joinToDiscuss')} />
            ) : (
              <>
                <HeroCard className="rounded-panel p-0">
                  <HeroCard.Body className={largeText ? 'gap-3 p-4' : 'flex-row items-center gap-3 p-4'}>
                    <View className={largeText ? '' : 'min-w-0 flex-1'}>
                      <Text accessibilityRole="header" className="text-base font-semibold" style={{ color: theme.text }}>
                        {t('detail.startDiscussion')}
                      </Text>
                      <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }}>
                        {t('detail.startDiscussionHint')}
                      </Text>
                    </View>
                    <HeroButton
                      testID="group-discussion-composer-open"
                      size="sm"
                      variant="primary"
                      isDisabled={isRestoringDiscussion || Boolean(discussionRecoveryError)}
                      onPress={() => setShowDiscussionComposer(true)}
                    >
                      <HeroButton.Label>{t('detail.newDiscussion')}</HeroButton.Label>
                    </HeroButton>
                  </HeroCard.Body>
                </HeroCard>

                {discussionRecoveryError ? (
                  <RecoveryError
                    error={discussionRecoveryError}
                    isRetrying={isRestoringDiscussion}
                    onRetry={() => void restoreDiscussionDraft()}
                    testID="group-discussion-recovery-error"
                  />
                ) : null}

                <GroupList
                  list={discussionsApi}
                  empty={<EmptyCard icon="chatbubble-ellipses-outline" message={t('detail.emptyDiscussions')} />}
                  refusedMessage={t('detail.joinToDiscuss')}
                  testID="group-discussions"
                >
                  {(discussion) => {
                    const author = discussion.author?.name ?? t('common:unknown');
                    const replies = t('detail.replies', { count: discussion.reply_count ?? 0 });
                    const started = formatDate(discussion.created_at);
                    return (
                      <NativePressable
                        key={discussion.id}
                        feedback="highlight"
                        // The card is one button, so a screen reader reads this label and nothing inside it.
                        accessibilityLabel={[
                          t('detail.discussionReplies.openLabel', { title: discussion.title }),
                          discussion.is_pinned ? t('detail.pinned') : null,
                          author,
                          replies,
                          started,
                        ].filter(Boolean).join('. ')}
                        testID={`group-discussion-${discussion.id}`}
                        onPress={() =>
                          router.push({
                            pathname: '/(modals)/group-discussion',
                            params: { id: String(loadedGroup.id), discussionId: String(discussion.id) },
                          })
                        }
                      >
                        <HeroCard className="w-full rounded-panel p-0">
                          <HeroCard.Body className="gap-3 p-4">
                            <View className="flex-row items-start justify-between gap-3">
                              <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 3}>
                                {discussion.title}
                              </Text>
                              {discussion.is_pinned ? (
                                <Chip size="sm" variant="secondary" color="warning">
                                  <Chip.Label>{t('detail.pinned')}</Chip.Label>
                                </Chip>
                              ) : null}
                            </View>
                            <View className="flex-row items-center gap-3">
                              <Avatar uri={discussion.author?.avatar_url ?? undefined} name={discussion.author?.name ?? '?'} size={32} decorative />
                              <View className="min-w-0 flex-1">
                                <Text className="text-sm font-medium" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 1}>
                                  {author}
                                </Text>
                                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                                  {[replies, started].filter(Boolean).join(' • ')}
                                </Text>
                              </View>
                            </View>
                          </HeroCard.Body>
                        </HeroCard>
                      </NativePressable>
                    );
                  }}
                </GroupList>
              </>
            )}
          </View>
        ) : null}

        {visibleTab === 'members' ? (
          <View className="gap-3">
            <GroupJoinRequestsCard
              groupId={loadedGroup.id}
              canManage={canManageGroup}
              refreshToken={sectionRefreshToken}
              onAccepted={() => { markGroupsChanged(); membersApi.refresh(); refresh(); }}
            />
            <SearchInput
              value={memberSearch}
              onChangeText={setMemberSearch}
              placeholder={t('detail.searchMembers')}
              clearLabel={t('clearSearch')}
              returnKeyType="search"
              testID="group-member-search"
            />
            <GroupList
              list={membersApi}
              empty={(
                <EmptyCard
                  icon="people-outline"
                  message={memberQuery ? t('detail.noMatchingMembers', { query: memberQuery }) : t('detail.emptyMembers')}
                />
              )}
              refusedMessage={t('detail.joinToSeeMembers')}
              testID="group-members"
            >
              {(member) => {
                const name = member.name || t('common:unknown');
                const role = t(`detail.roles.${member.role}`, { defaultValue: member.role });
                const isAdmin = member.role === 'admin';
                const roleAction = t(isAdmin ? 'detail.manage.demote' : 'detail.manage.promote');
                return (
                  <HeroCard key={member.id} className="rounded-panel p-0">
                    <HeroCard.Body className="gap-3 p-4">
                      <NativePressable
                        feedback="highlight"
                        testID={`group-member-${member.id}`}
                        accessibilityLabel={`${t('detail.viewProfile', { name })}. ${role}`}
                        onPress={() => openProfile(member.id)}
                      >
                        <View className="flex-row items-center gap-3">
                          <Avatar uri={member.avatar_url ?? undefined} name={member.name ?? '?'} size={44} decorative />
                          <View className="min-w-0 flex-1">
                            <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 2}>
                              {name}
                            </Text>
                            <Text className="mt-0.5 text-xs" style={{ color: theme.textSecondary }}>
                              {[role, formatDate(member.joined_at)].filter(Boolean).join(' • ')}
                            </Text>
                          </View>
                          <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
                        </View>
                      </NativePressable>
                      {/* The server never allows either against the owner or against yourself. */}
                      {member.capabilities?.can_change_role || member.capabilities?.can_remove ? (
                        <View className="flex-row flex-wrap gap-2">
                          {member.capabilities.can_change_role ? (
                            <HeroButton
                              size="sm"
                              variant="secondary"
                              isDisabled={busyMemberId !== null}
                              testID={`group-member-role-${member.id}`}
                              accessibilityLabel={t('detail.actionFor', { action: roleAction, name })}
                              onPress={() => confirmMemberRole(member, isAdmin ? 'member' : 'admin')}
                            >
                              <HeroButton.Label>{roleAction}</HeroButton.Label>
                            </HeroButton>
                          ) : null}
                          {member.capabilities.can_remove ? (
                            <HeroButton
                              size="sm"
                              variant="danger-soft"
                              isDisabled={busyMemberId !== null}
                              testID={`group-member-remove-${member.id}`}
                              accessibilityLabel={t('detail.actionFor', { action: t('detail.manage.remove'), name })}
                              onPress={() => confirmRemoveMember(member)}
                            >
                              <HeroButton.Label>{t('detail.manage.remove')}</HeroButton.Label>
                            </HeroButton>
                          ) : null}
                        </View>
                      ) : null}
                    </HeroCard.Body>
                  </HeroCard>
                );
              }}
            </GroupList>
          </View>
        ) : null}

        {visibleTab === 'events' ? (
          <GroupEventsPanel groupId={loadedGroup.id} list={eventsApi} canCreate={currentIsMember} />
        ) : null}

        {visibleTab === 'announcements' ? (
          <View className="gap-3">
            {!currentIsMember ? (
              <EmptyCard icon="lock-closed-outline" message={t('detail.joinToSeeAnnouncements')} />
            ) : (
              <>
                {canManageGroup ? (
                  <HeroCard className="rounded-panel p-0">
                    <HeroCard.Body className="gap-3 p-4">
                      <View className={largeText ? 'gap-3' : 'flex-row items-center gap-3'}>
                        <View className={largeText ? '' : 'min-w-0 flex-1'}>
                          <Text accessibilityRole="header" className="text-base font-semibold" style={{ color: theme.text }}>
                            {t('detail.newAnnouncement')}
                          </Text>
                          <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }}>
                            {t('detail.newAnnouncementHint')}
                          </Text>
                        </View>
                        <HeroButton
                          testID="group-announcement-composer-toggle"
                          size="sm"
                          variant={showAnnouncementComposer ? 'secondary' : 'primary'}
                          isDisabled={isRestoringAnnouncement || Boolean(announcementRecoveryError) || Boolean(pendingAnnouncementOperation)}
                          onPress={() => setShowAnnouncementComposer((value) => !value)}
                        >
                          <HeroButton.Label>
                            {showAnnouncementComposer ? t('common:buttons.cancel') : t('detail.createAnnouncement')}
                          </HeroButton.Label>
                        </HeroButton>
                      </View>

                      {showAnnouncementComposer ? (
                        <View className="gap-3">
                          {pendingAnnouncementOperation ? (
                            <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>
                              {t('detail.announcementRecoveryNotice')}
                            </Text>
                          ) : null}
                          <Input
                            label={t('detail.titleLabel')}
                            value={announcementTitle}
                            editable={!creatingAnnouncement && !pendingAnnouncementOperation}
                            onChangeText={setAnnouncementTitle}
                            placeholder={t('detail.announcementTitlePlaceholder')}
                            containerClassName="mb-0"
                          />
                          <TextArea
                            label={t('detail.messageLabel')}
                            value={announcementContent}
                            editable={!creatingAnnouncement && !pendingAnnouncementOperation}
                            onChangeText={setAnnouncementContent}
                            placeholder={t('detail.announcementContentPlaceholder')}
                            numberOfLines={5}
                            containerClassName="mb-0"
                          />
                          <HeroButton
                            size="sm"
                            variant={announcementPinned ? 'primary' : 'secondary'}
                            isDisabled={creatingAnnouncement || Boolean(pendingAnnouncementOperation)}
                            accessibilityState={{ selected: announcementPinned }}
                            onPress={() => setAnnouncementPinned((value) => !value)}
                          >
                            {announcementPinned ? <AccentIcon name="pin-outline" size={16} /> : <Ionicons name="pin-outline" size={16} color={primary} />}
                            <HeroButton.Label>{announcementPinned ? t('detail.pinned') : t('detail.pinAnnouncement')}</HeroButton.Label>
                          </HeroButton>
                          <HeroButton
                            isDisabled={creatingAnnouncement}
                            accessibilityState={{ busy: creatingAnnouncement, disabled: creatingAnnouncement }}
                            onPress={() => void handleCreateAnnouncement()}
                          >
                            {creatingAnnouncement ? <Spinner size="sm" /> : null}
                            <HeroButton.Label>{t('detail.publishAnnouncement')}</HeroButton.Label>
                          </HeroButton>
                        </View>
                      ) : null}
                    </HeroCard.Body>
                  </HeroCard>
                ) : null}

                {announcementRecoveryError ? (
                  <RecoveryError
                    error={announcementRecoveryError}
                    isRetrying={isRestoringAnnouncement}
                    onRetry={() => void restoreAnnouncementDraft()}
                    testID="group-announcement-recovery-error"
                  />
                ) : null}

                <GroupList
                  list={announcementsApi}
                  empty={<EmptyCard icon="megaphone-outline" message={t('detail.emptyAnnouncements')} />}
                  refusedMessage={t('detail.joinToSeeAnnouncements')}
                  testID="group-announcements"
                >
                  {(announcement) => {
                    const busy = updatingAnnouncementId === announcement.id;
                    const labelFor = (action: string) => t('detail.actionFor', { action, name: announcement.title });
                    const pinAction = t(announcement.is_pinned ? 'detail.unpinAnnouncement' : 'detail.pinAnnouncement');
                    return (
                      <HeroCard key={announcement.id} className="rounded-panel p-0">
                        <HeroCard.Body className="gap-3 p-4">
                          <View className="flex-row items-start justify-between gap-3">
                            <Text accessibilityRole="header" className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }}>
                              {announcement.title}
                            </Text>
                            {announcement.is_pinned ? (
                              <Chip size="sm" variant="secondary" color="warning">
                                <Chip.Label>{t('detail.pinned')}</Chip.Label>
                              </Chip>
                            ) : null}
                          </View>
                          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                            {toPlainText(announcement.content)}
                          </Text>
                          <Text className="text-xs" style={{ color: theme.textMuted }}>
                            {[announcement.author?.name, formatDate(announcement.created_at)].filter(Boolean).join(' • ')}
                          </Text>
                          {canManageGroup ? (
                            <View className="flex-row flex-wrap gap-2">
                              <HeroButton
                                size="sm"
                                variant="secondary"
                                isDisabled={busy}
                                accessibilityLabel={labelFor(t('detail.editAnnouncement'))}
                                testID={`group-announcement-edit-${announcement.id}`}
                                onPress={() => setEditingAnnouncement(announcement)}
                              >
                                <Ionicons name="create-outline" size={16} color={primary} />
                                <HeroButton.Label>{t('detail.editAnnouncement')}</HeroButton.Label>
                              </HeroButton>
                              <HeroButton
                                size="sm"
                                variant="secondary"
                                isDisabled={busy}
                                accessibilityLabel={labelFor(pinAction)}
                                accessibilityState={{ busy, disabled: busy }}
                                testID={`group-announcement-pin-${announcement.id}`}
                                onPress={() => void handleToggleAnnouncementPin(announcement)}
                              >
                                {busy ? <Spinner size="sm" /> : <Ionicons name="pin-outline" size={16} color={primary} />}
                                <HeroButton.Label>{pinAction}</HeroButton.Label>
                              </HeroButton>
                              <HeroButton
                                size="sm"
                                variant="danger-soft"
                                isDisabled={busy}
                                accessibilityLabel={labelFor(t('detail.deleteAnnouncement'))}
                                testID={`group-announcement-delete-${announcement.id}`}
                                onPress={() => handleDeleteAnnouncement(announcement)}
                              >
                                <Ionicons name="trash-outline" size={16} color={theme.error} />
                                <HeroButton.Label>{t('detail.deleteAnnouncement')}</HeroButton.Label>
                              </HeroButton>
                            </View>
                          ) : null}
                        </HeroCard.Body>
                      </HeroCard>
                    );
                  }}
                </GroupList>
              </>
            )}
          </View>
        ) : null}

        {visibleTab === 'files' ? (
          <GroupFilesPanel
            groupId={loadedGroup.id}
            files={filesApi.items}
            isLoading={filesApi.isLoading}
            error={filesApi.error}
            hasMore={filesApi.hasMore}
            isLoadingMore={filesApi.isLoadingMore}
            onLoadMore={filesApi.loadMore}
            canView={currentIsMember}
            canManage={canManageGroup}
            currentUserId={user?.id ?? null}
            onRefresh={filesApi.refresh}
          />
        ) : null}

        {visibleTab === 'media' ? (
          <GroupMediaPanel
            groupId={loadedGroup.id}
            canView={currentIsMember}
            canManage={canManageGroup}
            onAuthorityLost={refresh}
            refreshToken={sectionRefreshToken}
          />
        ) : null}

        {visibleTab === 'qa' ? (
          <GroupQAPanel
            groupId={loadedGroup.id}
            questions={questionsApi.items}
            isLoading={questionsApi.isLoading}
            error={questionsApi.error}
            hasMore={questionsApi.hasMore}
            isLoadingMore={questionsApi.isLoadingMore}
            onLoadMore={questionsApi.loadMore}
            canView={currentIsMember}
            canManage={canManageGroup}
            currentUserId={user?.id ?? null}
            showComposer={showQuestionComposer}
            setShowComposer={setShowQuestionComposer}
            title={questionTitle}
            setTitle={setQuestionTitle}
            body={questionBody}
            setBody={setQuestionBody}
            creating={creatingQuestion}
            isRestoring={isRestoringQuestion}
            recoveryError={questionRecoveryError}
            pendingOperation={pendingQuestionOperation}
            onRetryRecovery={() => void restoreQuestionDraft()}
            onCreate={() => void handleCreateQuestion()}
            onRefresh={questionsApi.refresh}
            onAuthorityLost={refresh}
          />
        ) : null}

        {visibleTab === 'wiki' ? (
          <GroupWikiPanel
            groupId={loadedGroup.id}
            canView={currentIsMember}
            canEdit={currentIsMember}
            canManage={canManageGroup}
            onAuthorityLost={refresh}
            refreshToken={sectionRefreshToken}
          />
        ) : null}

        {visibleTab === 'tasks' ? (
          <GroupTasksPanel
            groupId={loadedGroup.id}
            canView={currentIsMember}
            members={membersApi.items}
            refreshToken={sectionRefreshToken}
          />
        ) : null}

        {visibleTab === 'analytics' ? (
          <GroupAnalyticsPanel key={pullCount} groupId={loadedGroup.id} canView={canManageGroup} />
        ) : null}

        {visibleTab === 'marketplace' ? (
          <GroupMarketplacePanel key={pullCount} groupId={loadedGroup.id} canView={currentIsMember} />
        ) : null}
      </ScrollView>
      </KeyboardAvoidingView>

      <ActionSheet visible={showMenu} onClose={() => setShowMenu(false)} title={t('detail.menu')} actions={menuActions} />
      <BottomSheet
        visible={showNotificationSettings && currentIsMember}
        scrollable
        onClose={() => setShowNotificationSettings(false)}
        title={t('detail.notifications.title')}
      >
        <GroupNotificationPreferencesCard groupId={loadedGroup.id} />
      </BottomSheet>
      {editingAnnouncement ? (
        <GroupAnnouncementEditor
          key={editingAnnouncement.id}
          groupId={loadedGroup.id}
          announcement={editingAnnouncement}
          onClose={() => setEditingAnnouncement(null)}
          onSaved={() => {
            setEditingAnnouncement(null);
            announcementsApi.refresh();
          }}
        />
      ) : null}
      <BottomSheet
        visible={showDiscussionComposer}
        scrollable
        onClose={() => setShowDiscussionComposer(false)}
        snapPoints={['88%']}
        title={t('detail.startDiscussion')}
      >
        <View className="gap-4 py-2">
          <Text key={fontScale} className="text-sm leading-5" style={{ color: theme.textSecondary }}>
            {t('detail.startDiscussionHint')}
          </Text>
          {pendingDiscussionOperation ? (
            <Text accessibilityRole="alert" className="text-sm leading-5" style={{ color: theme.textSecondary }}>
              {t('detail.discussionRecoveryNotice')}
            </Text>
          ) : null}
          <Input
            label={t('detail.titleLabel')}
            value={discussionTitle}
            editable={!creatingDiscussion && !pendingDiscussionOperation}
            onChangeText={setDiscussionTitle}
            placeholder={t('detail.discussionTitlePlaceholder')}
            containerClassName="mb-0"
          />
          <TextArea
            label={t('detail.messageLabel')}
            value={discussionContent}
            editable={!creatingDiscussion && !pendingDiscussionOperation}
            onChangeText={setDiscussionContent}
            placeholder={t('detail.discussionContentPlaceholder')}
            numberOfLines={6}
            containerClassName="mb-0"
            inputClassName="min-h-[140px] text-base"
          />
          <View
            testID="group-discussion-actions"
            className={largeText ? 'gap-3' : 'flex-row gap-3'}
          >
            <HeroButton
              className={largeText ? 'w-full' : 'flex-1'}
              variant="secondary"
              isDisabled={creatingDiscussion}
              onPress={() => setShowDiscussionComposer(false)}
            >
              <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              className={largeText ? 'w-full' : 'flex-1'}
              isDisabled={creatingDiscussion}
              accessibilityState={{ busy: creatingDiscussion, disabled: creatingDiscussion }}
              onPress={() => void handleCreateDiscussion()}
            >
              {creatingDiscussion ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t('detail.publishDiscussion')}</HeroButton.Label>
            </HeroButton>
          </View>
        </View>
      </BottomSheet>
      {confirmDialog}
    </SafeAreaView>
  );
}

export default withRouteGate(GroupDetailScreen, 'group-detail');
