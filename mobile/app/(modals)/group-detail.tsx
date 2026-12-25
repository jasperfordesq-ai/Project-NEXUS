// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import ContentTranslation from '@/components/ContentTranslation';
import { downloadAuthenticatedFile, SHARING_UNAVAILABLE } from '@/lib/volunteering/authenticatedFileDownload';
import { pickGroupFile } from '@/lib/media/pickGroupFile';
import {
  completeGroupFileUploadOperation,
  reserveGroupFileUploadOperation,
} from '@/lib/groupFileUploadOperation';
import {
  completeGroupTaskCreationOperation,
  discardGroupTaskCreationOperation,
  loadGroupTaskCreationOperation,
  reserveGroupTaskCreationOperation,
  type GroupTaskCreationOperation,
} from '@/lib/groupTaskCreationOperation';
import {
  completeGroupContentCreationOperation,
  discardGroupContentCreationOperation,
  loadGroupContentCreationOperation,
  reserveGroupContentCreationOperation,
  type GroupContentCreationOperation,
} from '@/lib/groupContentCreationOperation';
import {
  removeGroupMediaDraftAsset,
  retainGroupMediaDraftAsset,
  verifyGroupMediaDraftAsset,
} from '@/lib/groupMediaDraftAsset';
import { buildWebUrl } from '@/lib/utils/webUrl';
import AccentIcon from '@/components/ui/AccentIcon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, type Href } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@/components/ui/Icon';
import { formatEventSchedule } from '@/lib/utils/eventDateTime';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import {
  getEvents,
  type Event,
} from '@/lib/api/events';
import {
  acceptGroupAnswer,
  answerGroupQuestion,
  createGroupAnnouncement,
  createGroupDiscussion,
  createGroupQuestion,
  createGroupTask,
  createGroupWikiPage,
  deleteGroupFile,
  deleteGroupMedia,
  deleteGroupTask,
  deleteGroupAnnouncement,
  deleteGroupWikiPage,
  getGroup,
  getGroupAnalytics,
  getGroupAnalyticsComparative,
  getGroupAnalyticsRetention,
  getGroupAnnouncements,
  getGroupDiscussions,
  getGroupFiles,
  getGroupMembers,
  getGroupMedia,
  getGroupQuestion,
  getGroupQuestions,
  getGroupTasks,
  getGroupTask,
  getGroupTaskStats,
  getGroupWikiPage,
  getGroupWikiPages,
  getGroupWikiRevisions,
  joinGroup,
  leaveGroup,
  updateGroupAnnouncement,
  updateGroupTask,
  updateGroupWikiPage,
  uploadGroupFile,
  uploadGroupMedia,
  voteGroupQA,
  GROUP_MEDIA_CAPTION_MAX_LENGTH,
  type GroupAnnouncement,
  type GroupAnalyticsComparative,
  type GroupAnalyticsDashboard,
  type GroupAnalyticsRetentionCohort,
  type GroupDetail,
  type GroupDiscussion,
  type GroupFileItem,
  type GroupAnnouncementsResponse,
  type GroupCollectionResponse,
  type GroupFilesResponse,
  type GroupMemberListItem,
  type GroupMediaItem,
  type GroupMediaType,
  type GroupQuestion,
  type GroupQuestionDetail,
  type GroupQuestionsResponse,
  type GroupTask,
  type GroupTaskPriority,
  type GroupTaskStats,
  type GroupTaskStatus,
  type GroupWikiPage,
  type GroupWikiPageDetail,
  type GroupWikiRevision,
  removeGroupMember,
  updateGroupMemberRole,
} from '@/lib/api/groups';
import {
  getGroupMarketplaceListings,
  getGroupMarketplaceStats,
  marketplaceHasMore,
  marketplaceNextCursor,
  saveMarketplaceListing,
  unsaveMarketplaceListing,
  type MarketplaceCategory,
  type MarketplaceListingItem,
} from '@/lib/api/marketplace';
import { useApi } from '@/lib/hooks/useApi';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import GroupJoinRequestsCard from '@/components/groups/GroupJoinRequestsCard';
import GroupFeedPanel from '@/components/groups/GroupFeedPanel';
import GroupNotificationPreferencesCard from '@/components/groups/GroupNotificationPreferencesCard';
import GroupChatroomsPanel from '@/components/groups/GroupChatroomsPanel';
import GroupChallengesPanel from '@/components/groups/GroupChallengesPanel';
import GroupSubgroupsPanel, { hasValidSubgroups } from '@/components/groups/GroupSubgroupsPanel';
import GroupAutomationPanel from '@/components/groups/GroupAutomationPanel';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { API_V2 } from '@/lib/constants';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import Avatar from '@/components/ui/Avatar';
import NativePressable from '@/components/ui/NativePressable';
import BottomSheet from '@/components/ui/BottomSheet';
import Input from '@/components/ui/Input';
import TextArea from '@/components/ui/TextArea';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ErrorState from '@/components/ui/ErrorState';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useParamTab } from '@/lib/hooks/useParamTab';
import MarketplaceListingCard from '@/components/marketplace/MarketplaceListingCard';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { ApiResponseError } from '@/lib/api/client';
import { isRefusalStatus } from '@/lib/api/refusal';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { formatDecimal } from '@/lib/utils/decimal';
import { withRouteGate } from '@/components/withRouteGate';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import RemoteImage from '@/components/ui/RemoteImage';
import ItemCover from '@/components/ui/ItemCover';
import { appSeed, colourForSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import { groupPictureDescription } from '@/lib/utils/imageDescription';
import { useReadableColour } from '@/lib/theme/accentForeground';

const CARD_MIN_HEIGHT = 118;

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];
type TabKey = 'overview' | 'feed' | 'discussion' | 'chatrooms' | 'challenges' | 'subgroups' | 'members' | 'events' | 'announcements' | 'files' | 'media' | 'qa' | 'wiki' | 'tasks' | 'automation' | 'analytics' | 'marketplace';
const TAB_KEYS: readonly TabKey[] = ['overview', 'feed', 'discussion', 'chatrooms', 'challenges', 'subgroups', 'members', 'events', 'announcements', 'files', 'media', 'qa', 'wiki', 'tasks', 'automation', 'analytics', 'marketplace'];
const GROUP_TAB_CONFIG_KEYS = {
  discussion: 'tab_discussion',
  chatrooms: 'tab_chatrooms',
  challenges: 'tab_challenges',
  subgroups: 'tab_subgroups',
  members: 'tab_members',
  events: 'tab_events',
  announcements: 'tab_announcements',
  files: 'tab_files',
  media: 'tab_media',
  qa: 'tab_qa',
  wiki: 'tab_wiki',
  tasks: 'tab_tasks',
  analytics: 'tab_analytics',
} as const;
const resolveGroupTab = (raw: string | undefined): TabKey | null =>
  TAB_KEYS.includes(raw as TabKey) ? raw as TabKey : null;
type ApiGroupDetail = GroupDetail & {
  viewer_membership?: { status?: string; role?: string; is_admin?: boolean } | null;
  avatar_url?: string | null;
  image_url?: string | null;
  type?: string | null;
  location?: string | null;
};

function isGroupMember(group: ApiGroupDetail) {
  return group.is_member === true || group.viewer_membership?.status === 'active';
}

function hasPendingJoinRequest(group: ApiGroupDetail) {
  return group.viewer_membership?.status === 'pending';
}

function useAsyncMutationBoundary() {
  const isMountedRef = useRef(true);
  const mutationPendingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  function beginMutation() {
    if (!isMountedRef.current || mutationPendingRef.current) return false;
    mutationPendingRef.current = true;
    return true;
  }

  function finishMutation() {
    mutationPendingRef.current = false;
  }

  return { isMountedRef, beginMutation, finishMutation };
}

function groupImage(group: ApiGroupDetail) {
  return resolveImageUrl(group.cover_image ?? group.image_url ?? group.avatar_url ?? null);
}

function stripHtml(value?: string | null) {
  return (value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function formatDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

function formatFileSize(bytes?: number | null) {
  const value = Number(bytes ?? 0);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const amount = value / Math.pow(1024, index);
  // Locale-aware, so a file reads "1,5 MB" where the member's language uses a comma.
  return `${formatDecimal(amount, index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatMetric(value?: number | null, options?: Intl.NumberFormatOptions) {
  const amount = Number(value ?? 0);
  return new Intl.NumberFormat(dateLocale(), options).format(Number.isFinite(amount) ? amount : 0);
}

function StatusChip({ icon, label, color }: { icon: IoniconName; label: string; color: string }) {
  return (
    <Chip size="sm" variant="secondary" color="default">
      <Ionicons name={icon} size={12} color={color} />
      <Chip.Label>{label}</Chip.Label>
    </Chip>
  );
}

function SectionTitle({ title, action }: { title: string; action?: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }} numberOfLines={1}>
        {title}
      </Text>
      {action}
    </View>
  );
}

function StatTile({
  label,
  value,
  tone,
  theme,
}: {
  label: string;
  value: string;
  tone: string;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <Surface variant="secondary" className="min-w-[46%] flex-1 gap-1 rounded-panel-inner p-4">
      <Text className="text-[11px] font-semibold uppercase" style={{ color: theme.textSecondary }} numberOfLines={1}>
        {label}
      </Text>
      <View className="flex-row items-end justify-between gap-2">
        <Text className="text-2xl font-bold" style={{ color: theme.text }} numberOfLines={1}>
          {value}
        </Text>
        <View className="h-1.5 w-10 rounded-full" style={{ backgroundColor: tone }} />
      </View>
    </Surface>
  );
}

/**
 * The end of a paged list inside this screen.
 *
 * 🔴 A button rather than `onEndReached`: the whole screen is one ScrollView with a tab
 * strip, and there is no FlatList per tab to hang infinite scroll on. Turning each tab
 * into its own list would be a large change for the same member-visible result.
 */
function LoadMoreRow({ hasMore, isLoadingMore, onPress, testID }: {
  hasMore: boolean;
  isLoadingMore: boolean;
  onPress: () => void;
  testID: string;
}) {
  const { t } = useTranslation(['common']);
  if (!hasMore) return null;
  return (
    <HeroButton variant="secondary" isDisabled={isLoadingMore} testID={testID} onPress={onPress}>
      {isLoadingMore ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.loadMore')}</HeroButton.Label>}
    </HeroButton>
  );
}

function EmptyCard({ icon, message }: { icon: IoniconName; message: string }) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="min-h-[118px] items-center justify-center gap-3 p-5">
        <View className="size-11 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
          <Ionicons name={icon} size={20} color={primary} />
        </View>
        <Text className="text-center text-sm leading-5" style={{ color: theme.textSecondary }}>
          {message}
        </Text>
      </HeroCard.Body>
    </HeroCard>
  );
}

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

  const group = (data?.data ?? null) as ApiGroupDetail | null;
  const [isMember, setIsMember] = useState<boolean | null>(null);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const [joining, setJoining] = useState(false);
  // Set when the server answers a join with "pending": a private group's organisers
  // decide. It used to be shown as "Joined" and then silently revert (audit 2026-09-07, C/F-2).
  const [joinRequested, setJoinRequested] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [feedRefreshToken, setFeedRefreshToken] = useState(0);
  const [chatroomsRefreshToken, setChatroomsRefreshToken] = useState(0);
  const [challengesRefreshToken, setChallengesRefreshToken] = useState(0);
  const [notificationPreferencesRefreshToken, setNotificationPreferencesRefreshToken] = useState(0);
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
  const [showQuestionComposer, setShowQuestionComposer] = useState(false);
  const [questionTitle, setQuestionTitle] = useState('');
  const [questionBody, setQuestionBody] = useState('');
  const [creatingQuestion, setCreatingQuestion] = useState(false);
  const [isRestoringQuestion, setIsRestoringQuestion] = useState(false);
  const [questionRecoveryError, setQuestionRecoveryError] = useState<string | null>(null);
  const [pendingQuestionOperation, setPendingQuestionOperation] = useState<GroupContentCreationOperation<'question'> | null>(null);
  // 🔴 Deliberately NOT another useApi in this screen. group-detail.test.tsx stubs
  // useApi positionally, so a seventh call shifts every later result by one on each
  // re-render. The join-request queue loads inside its own component for that reason.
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
    if (group) {
      setIsMember(isGroupMember(group));
      setMemberCount(group.member_count ?? 0);
    }
  }, [group]);

  const currentIsMember = group ? (isMember ?? isGroupMember(group)) : false;
  const joinPending = !currentIsMember && Boolean(group && (joinRequested || hasPendingJoinRequest(group)));
  const canManageGroup = group?.viewer_membership?.is_admin === true;
  const isTabAvailable = (key: TabKey): boolean => {
    if (key === 'overview') return true;
    if (key === 'feed') return hasModule('feed');
    if (key === 'marketplace') return hasFeature('marketplace');
    if (key === 'automation' || key === 'analytics') {
      // A cold deep link arrives before the group response that proves manager
      // authority. Preserve the requested tab while that authoritative read is
      // pending; once the group loads, ordinary members still fail closed.
      if (group === null && isLoading) return true;
      return canManageGroup;
    }
    if (key === 'events' && !hasFeature('events')) return false;
    if (key === 'subgroups') {
      return hasGroupTab('tab_subgroups') && (group === null ? isLoading : hasValidSubgroups(group.sub_groups, group.id));
    }
    const configKey = GROUP_TAB_CONFIG_KEYS[key as keyof typeof GROUP_TAB_CONFIG_KEYS];
    return configKey ? hasGroupTab(configKey) : false;
  };
  const visibleTab = isTabAvailable(activeTab) ? activeTab : 'overview';

  useEffect(() => {
    if (activeTab !== visibleTab) setActiveTab(visibleTab);
  }, [activeTab, setActiveTab, visibleTab]);
  /*
    🔴 Five of this screen's tabs asked the server for twenty rows and stopped: members,
    discussions, announcements, files and Q&A. Only the marketplace tab paged. Every one
    of these endpoints has always returned a `cursor` and `has_more` — the screen read
    neither — so the twenty-first member of a group did not exist as far as the phone was
    concerned, and neither did the twenty-first file or question. Audit 2026-09-07.

    Cursor paging, and the whole screen is one ScrollView with no FlatList to hang
    `onEndReached` on, so each list ends in a "Load more" button. That is the same choice
    the ideation list made, for the same reason.
  */
  const membersEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_members');
  const discussionsEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_discussion');
  const announcementsEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_announcements');
  const filesEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_files');
  const questionsEnabled = safeGroupId > 0 && currentIsMember && hasGroupTab('tab_qa');
  const eventsEnabled = safeGroupId > 0 && hasFeature('events') && hasGroupTab('tab_events');
  const membersApi = usePaginatedApi<GroupMemberListItem, GroupCollectionResponse<GroupMemberListItem>>(
    (cursor) => getGroupMembers(safeGroupId, cursor),
    (response) => ({ items: response.data, cursor: response.meta.cursor, hasMore: response.meta.has_more }),
    [safeGroupId, currentIsMember, membersEnabled],
    { enabled: membersEnabled },
  );
  const discussionsApi = usePaginatedApi<GroupDiscussion, GroupCollectionResponse<GroupDiscussion>>(
    (cursor) => getGroupDiscussions(safeGroupId, cursor),
    (response) => ({ items: response.data, cursor: response.meta.cursor, hasMore: response.meta.has_more }),
    [safeGroupId, currentIsMember, discussionsEnabled],
    { enabled: discussionsEnabled },
  );
  const announcementsApi = usePaginatedApi<GroupAnnouncement, GroupAnnouncementsResponse>(
    (cursor) => getGroupAnnouncements(safeGroupId, cursor),
    (response) => ({ items: response.data.items, cursor: response.data.cursor, hasMore: response.data.has_more }),
    [safeGroupId, currentIsMember, announcementsEnabled],
    { enabled: announcementsEnabled },
  );
  const filesApi = usePaginatedApi<GroupFileItem, GroupFilesResponse>(
    (cursor) => getGroupFiles(safeGroupId, cursor),
    (response) => ({ items: response.data.items, cursor: response.data.cursor, hasMore: response.data.has_more }),
    [safeGroupId, currentIsMember, filesEnabled],
    { enabled: filesEnabled },
  );
  const questionsApi = usePaginatedApi<GroupQuestion, GroupQuestionsResponse>(
    (cursor) => getGroupQuestions(safeGroupId, cursor),
    (response) => ({ items: response.data.items, cursor: response.data.cursor, hasMore: response.data.has_more }),
    [safeGroupId, currentIsMember, questionsEnabled],
    { enabled: questionsEnabled },
  );
  const eventsApi = useApi(() => getEvents('upcoming', null, 20, { groupId: safeGroupId }), [safeGroupId], {
    enabled: eventsEnabled,
  });

  const members = membersApi.items;
  const discussions = discussionsApi.items;
  const announcements = announcementsApi.items;
  const files = filesApi.items;
  const questions = questionsApi.items;
  const events = useMemo<Event[]>(() => eventsApi.data?.data ?? [], [eventsApi.data]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    refresh();
    if (visibleTab === 'feed') setFeedRefreshToken(value => value + 1);
    if (visibleTab === 'chatrooms') setChatroomsRefreshToken(value => value + 1);
    if (visibleTab === 'challenges') setChallengesRefreshToken(value => value + 1);
    if (visibleTab === 'overview' && currentIsMember) setNotificationPreferencesRefreshToken(value => value + 1);
    if (membersEnabled) membersApi.refresh();
    if (discussionsEnabled) discussionsApi.refresh();
    if (announcementsEnabled) announcementsApi.refresh();
    if (filesEnabled) filesApi.refresh();
    if (questionsEnabled) questionsApi.refresh();
    if (eventsEnabled) eventsApi.refresh();
  }, [announcementsApi, announcementsEnabled, currentIsMember, discussionsApi, discussionsEnabled, eventsApi, eventsEnabled, filesApi, filesEnabled, membersApi, membersEnabled, questionsApi, questionsEnabled, refresh, visibleTab]);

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
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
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

  if (isLoading) {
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

  if (error) {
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
  /*
    Who runs this group, from whatever the server sent. `admin` is not in the response
    (see the "Admin" card below); `creator` is. Ordered so that a future server that does
    send `admin` wins, because a group's admin can change while its creator cannot.
  */
  const groupOrganiser = loadedGroup?.admin ?? loadedGroup?.creator ?? null;
  const currentMemberCount = memberCount ?? loadedGroup.member_count ?? 0;
  const isUpdating = joining || leaving;
  const displayDescription = loadedGroup.long_description ?? loadedGroup.description;
  const image = groupImage(loadedGroup);
  // The group's own colour, the same as its card and its page on the website.
  const groupCover = (
    <ItemCover colour={colourForSeed(appSeed.group(loadedGroup.id), palette)} icon="people-outline" size="lg" style={{ width: '100%', height: 112 }} testID="group-detail-cover" />
  );
  const userCanSeeMemberContent = currentIsMember;

  function openEditGroup() {
    router.push({ pathname: '/(modals)/edit-group', params: { id: String(loadedGroup.id) } } as unknown as Href);
  }

  function openGroupInvitations() {
    router.push({ pathname: '/(modals)/group-invitations', params: { id: String(loadedGroup.id) } } as unknown as Href);
  }

  async function handleJoin() {
    if (!beginAction()) return;
    const prevIsMember = isMember ?? isGroupMember(loadedGroup);
    const prevMemberCount = memberCount ?? loadedGroup.member_count ?? 0;
    setJoining(true);
    try {
      const result = await joinGroup(loadedGroup.id);
      if (!isMountedRef.current) return;
      const status = result?.data?.status;
      if (status === 'pending' || result?.data?.action === 'requested') {
        // Not a member yet. Keep the membership state truthful while organisers decide.
        setIsMember(prevIsMember);
        setMemberCount(prevMemberCount);
        setJoinRequested(true);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast({ title: t('joinRequestedTitle'), description: result?.data?.message || t('joinRequestedBody'), variant: 'success' });
        refresh();
        return;
      }
      setIsMember(true);
      setMemberCount(prevMemberCount + 1);
      setJoinRequested(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      refresh();
      if (membersEnabled) membersApi.refresh();
      if (discussionsEnabled) discussionsApi.refresh();
      if (announcementsEnabled) announcementsApi.refresh();
      if (filesEnabled) filesApi.refresh();
      if (questionsEnabled) questionsApi.refresh();
      if (eventsEnabled) eventsApi.refresh();
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroup(loadedGroup.id)).data as ApiGroupDetail;
          if (isMountedRef.current && (isGroupMember(latest) || hasPendingJoinRequest(latest))) {
            setIsMember(isGroupMember(latest));
            setMemberCount(latest.member_count ?? prevMemberCount);
            setJoinRequested(hasPendingJoinRequest(latest));
            return;
          }
        } catch {
          // The original response and authoritative readback are both unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      setIsMember(prevIsMember);
      setMemberCount(prevMemberCount);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('joinError')), variant: 'danger' });
    } finally {
      finishAction();
      if (isMountedRef.current) setJoining(false);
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
      onConfirm: async () => {
        if (!beginAction()) return;
        const prevIsMember = isMember ?? isGroupMember(loadedGroup);
        const prevMemberCount = memberCount ?? loadedGroup.member_count ?? 0;
        setLeaving(true);
        try {
          await leaveGroup(loadedGroup.id);
          if (!isMountedRef.current) return;
          setIsMember(false);
          setMemberCount(Math.max(0, prevMemberCount - 1));
          setJoinRequested(false);
          refresh();
        } catch (err) {
          if (err instanceof ApiResponseError && err.status === 0) {
            try {
              const latest = (await getGroup(loadedGroup.id)).data as ApiGroupDetail;
              if (isMountedRef.current && !isGroupMember(latest) && !hasPendingJoinRequest(latest)) {
                setIsMember(false);
                setMemberCount(latest.member_count ?? Math.max(0, prevMemberCount - 1));
                return;
              }
            } catch {
              // The original response and authoritative readback are both unknown.
            }
          }
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          setIsMember(prevIsMember);
          setMemberCount(prevMemberCount);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('leaveError')), variant: 'danger' });
        } finally {
          finishAction();
          if (isMountedRef.current) setLeaving(false);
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
      refresh();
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
      refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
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
          refresh();
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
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

  const tabs: { key: TabKey; label: string; icon: IoniconName }[] = [
    { key: 'overview', label: t('detail.tabs.overview'), icon: 'newspaper-outline' },
    ...(hasModule('feed') ? [{ key: 'feed' as const, label: t('detail.tabs.feed'), icon: 'pulse-outline' as const }] : []),
    ...(hasGroupTab('tab_discussion') ? [{ key: 'discussion' as const, label: t('detail.tabs.discussion'), icon: 'chatbubble-ellipses-outline' as const }] : []),
    ...(hasGroupTab('tab_chatrooms') ? [{ key: 'chatrooms' as const, label: t('detail.tabs.chatrooms'), icon: 'chatbubbles-outline' as const }] : []),
    ...(hasGroupTab('tab_challenges') ? [{ key: 'challenges' as const, label: t('detail.tabs.challenges'), icon: 'trophy-outline' as const }] : []),
    ...(hasGroupTab('tab_subgroups') && hasValidSubgroups(loadedGroup.sub_groups, loadedGroup.id) ? [{ key: 'subgroups' as const, label: t('detail.tabs.subgroups'), icon: 'git-branch-outline' as const }] : []),
    ...(hasGroupTab('tab_members') ? [{ key: 'members' as const, label: t('detail.tabs.members'), icon: 'people-outline' as const }] : []),
    ...(hasFeature('events') && hasGroupTab('tab_events') ? [{ key: 'events' as const, label: t('detail.tabs.events'), icon: 'calendar-outline' as const }] : []),
    ...(hasGroupTab('tab_announcements') ? [{ key: 'announcements' as const, label: t('detail.tabs.announcements'), icon: 'megaphone-outline' as const }] : []),
    ...(hasGroupTab('tab_files') ? [{ key: 'files' as const, label: t('detail.tabs.files'), icon: 'folder-open-outline' as const }] : []),
    ...(hasGroupTab('tab_media') ? [{ key: 'media' as const, label: t('detail.tabs.media'), icon: 'images-outline' as const }] : []),
    ...(hasGroupTab('tab_qa') ? [{ key: 'qa' as const, label: t('detail.tabs.qa'), icon: 'help-circle-outline' as const }] : []),
    ...(hasGroupTab('tab_wiki') ? [{ key: 'wiki' as const, label: t('detail.tabs.wiki'), icon: 'book-outline' as const }] : []),
    ...(hasGroupTab('tab_tasks') ? [{ key: 'tasks' as const, label: t('detail.tabs.tasks'), icon: 'checkbox-outline' as const }] : []),
  ];
  if (canManageGroup && hasGroupTab('tab_analytics')) {
    tabs.push({ key: 'analytics', label: t('detail.tabs.analytics'), icon: 'analytics-outline' });
  }
  if (canManageGroup) {
    tabs.push({ key: 'automation', label: t('detail.tabs.automation'), icon: 'calendar-outline' });
  }
  if (hasFeature('marketplace')) {
    tabs.push({ key: 'marketplace', label: t('detail.tabs.marketplace'), icon: 'bag-handle-outline' });
  }

  return (
    <SafeAreaView testID="group-detail-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={t('detail.title')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/groups"
        rightAction={{
          accessibilityLabel: t('share'),
          icon: 'share-outline',
          onPress: handleShare,
        }}
      />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        testID="group-detail-scroll"
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ flexGrow: 1, gap: 16, paddingHorizontal: 16, paddingBottom: 40, backgroundColor: theme.bg }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            tintColor={primary}
            colors={[primary]}
          />
        }
      >
        <HeroCard className="overflow-hidden rounded-panel p-0">
          {image ? (
            // The group name sits right under the picture, so an undescribed picture stays
            // silent; a written description is read.
            <RemoteImage uri={image} className="h-44 w-full bg-surface-secondary" fallback={groupCover} accessibilityLabel={groupPictureDescription(loadedGroup) ?? undefined} />
          ) : groupCover}
          <HeroCard.Body className="gap-5 p-4">
            <View className="gap-3">
              <View className="flex-row items-start gap-3">
                <View className="min-w-0 flex-1">
                  <Text className="text-2xl font-bold" style={{ color: theme.text }} numberOfLines={2}>
                    {loadedGroup.name}
                  </Text>
                  {loadedGroup.location ? (
                    <View className="mt-2 flex-row items-center gap-1">
                      <Ionicons name="location-outline" size={14} color={theme.textSecondary} />
                      <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={1}>
                        {loadedGroup.location}
                      </Text>
                    </View>
                  ) : null}
                </View>
                {loadedGroup.is_featured ? (
                  <Chip size="sm" variant="secondary" color="warning">
                    <Ionicons name="star-outline" size={12} color="#f59e0b" />
                    <Chip.Label>{t('featured')}</Chip.Label>
                  </Chip>
                ) : null}
              </View>

              <View className="flex-row flex-wrap gap-2">
                <StatusChip
                  icon={loadedGroup.visibility === 'private' ? 'lock-closed-outline' : 'globe-outline'}
                  label={loadedGroup.visibility === 'private' ? t('private') : t('public')}
                  color={theme.textMuted}
                />
                {currentIsMember ? (
                  <StatusChip icon="checkmark-circle-outline" label={t('joined')} color={theme.success} />
                ) : null}
              </View>
            </View>

            <View className="flex-row flex-wrap gap-3">
              <StatTile label={t('detail.stats.members')} value={String(currentMemberCount)} tone={primary} theme={theme} />
              <StatTile label={t('detail.stats.posts')} value={String(loadedGroup.posts_count ?? 0)} tone="#22c55e" theme={theme} />
            </View>

            <HeroButton
              variant={currentIsMember ? 'secondary' : 'primary'}
              onPress={currentIsMember ? () => void handleLeave() : () => void handleJoin()}
              isDisabled={isUpdating || joinPending}
              testID={joinPending ? 'group-join-requested' : undefined}
            >
              {isUpdating ? (
                <Spinner size="sm" />
              ) : (
                <>
                  {currentIsMember ? (
                    <Ionicons name="exit-outline" size={18} color={primary} />
                  ) : (
                    <AccentIcon name="add-outline" size={18} />
                  )}
                  <HeroButton.Label>{currentIsMember ? t('leave') : joinPending ? t('joinRequestedLabel') : t('join')}</HeroButton.Label>
                </>
              )}
            </HeroButton>

            {canManageGroup ? (
              <Surface variant="secondary" className="gap-3 rounded-panel-inner p-4">
                <SectionTitle title={t('detail.ownerTools')} />
                <HeroButton variant="secondary" onPress={openEditGroup}>
                  <Ionicons name="create-outline" size={18} color={primary} />
                  <HeroButton.Label>{t('detail.edit')}</HeroButton.Label>
                </HeroButton>
                <HeroButton variant="secondary" onPress={openGroupInvitations}>
                  <Ionicons name="person-add-outline" size={18} color={primary} />
                  <HeroButton.Label>{t('invite_manage.open')}</HeroButton.Label>
                </HeroButton>
              </Surface>
            ) : null}
          </HeroCard.Body>
        </HeroCard>

        <Surface variant="secondary" className="rounded-panel p-1">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1">
            {tabs.map((tab) => {
              const selected = visibleTab === tab.key;
              return (
                <HeroButton
                  key={tab.key}
                  testID={`group-tab-${tab.key}`}
                  size="sm"
                  variant={selected ? 'primary' : 'ghost'}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    setActiveTab(tab.key);
                  }}
                  className="h-11 min-w-[120px] rounded-panel-inner"
                  style={{ backgroundColor: selected ? withAlpha(primary, 0.18) : 'transparent' }}
                >
                  <Ionicons name={tab.icon} size={16} color={selected ? primary : theme.textSecondary} />
                  <HeroButton.Label style={{ color: selected ? primary : theme.textSecondary }}>
                    {tab.label}
                  </HeroButton.Label>
                </HeroButton>
              );
            })}
          </ScrollView>
        </Surface>

        {visibleTab === 'overview' ? (
          <View className="gap-4">
            {displayDescription ? (
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="gap-3 p-4">
                  <SectionTitle title={t('detail.about')} />
                  <Text className="text-sm leading-6" style={{ color: theme.text }}>
                    {stripHtml(displayDescription)}
                  </Text>
                </HeroCard.Body>
              </HeroCard>
            ) : (
              <EmptyCard icon="document-text-outline" message={t('detail.emptyAbout')} />
            )}
            <ContentTranslation contentType="group" contentId={group.id} fields={{ name: group.name, body: stripHtml(displayDescription) }} />

            {loadedGroup.tags && loadedGroup.tags.length > 0 ? (
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="gap-3 p-4">
                  <SectionTitle title={t('detail.tags')} />
                  <View className="flex-row flex-wrap gap-2">
                    {loadedGroup.tags.map((tag) => (
                      <Chip key={tag} size="sm" variant="secondary" color="default">
                        <Chip.Label>{tag}</Chip.Label>
                      </Chip>
                    ))}
                  </View>
                </HeroCard.Body>
              </HeroCard>
            ) : null}

            {/*
              🔴 `admin` is NOT in the group response — measured against
              `GET /v2/groups/{id}` on 2026-08-24, which sends `creator` and `owner_id`.
              The field was declared required in `GroupDetail`, so this guard was always
              false and **the "Admin" section of every group page never rendered**: a
              member could not see who runs their own group. It falls back to `creator`,
              which is what the server does send.
            */}
            {groupOrganiser ? (
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="gap-3 p-4">
                  <SectionTitle title={t('detail.admin')} />
                  <View className="flex-row items-center gap-3" testID="group-organiser">
                    <Avatar uri={groupOrganiser.avatar_url ?? undefined} name={groupOrganiser.name ?? '?'} size={42} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                        {groupOrganiser.name ?? t('common:unknown')}
                      </Text>
                      <Text className="text-xs" style={{ color: theme.textSecondary }}>
                        {t('detail.groupAdmin')}
                      </Text>
                    </View>
                  </View>
                </HeroCard.Body>
              </HeroCard>
            ) : null}

            {currentIsMember ? (
              <GroupNotificationPreferencesCard
                key={loadedGroup.id}
                groupId={loadedGroup.id}
                refreshToken={notificationPreferencesRefreshToken}
              />
            ) : null}
          </View>
        ) : null}

        {visibleTab === 'feed' ? (
          <GroupFeedPanel groupId={loadedGroup.id} canView={userCanSeeMemberContent} refreshToken={feedRefreshToken} />
        ) : null}

        {visibleTab === 'chatrooms' ? (
          <GroupChatroomsPanel
            groupId={loadedGroup.id}
            initialChatroomId={Number(chatroomIdParam ?? 0)}
            currentUserId={Number(user?.id ?? 0)}
            canManage={canManageGroup}
            canView={userCanSeeMemberContent}
            refreshToken={chatroomsRefreshToken}
          />
        ) : null}

        {visibleTab === 'challenges' ? (
          <GroupChallengesPanel
            key={`challenges-${loadedGroup.id}`}
            groupId={loadedGroup.id}
            canManage={canManageGroup}
            canView={userCanSeeMemberContent}
            refreshToken={challengesRefreshToken}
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
          />
        ) : null}

        {visibleTab === 'discussion' ? (
          <View className="gap-3">
            {!userCanSeeMemberContent ? (
              <EmptyCard icon="lock-closed-outline" message={t('detail.joinToDiscuss')} />
            ) : (
              <>
                <HeroCard className="rounded-panel p-0">
                  <HeroCard.Body className="gap-3 p-4">
                    <View className="flex-row items-center justify-between gap-3">
                      <View className="min-w-0 flex-1">
                        <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={1}>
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
                    </View>
                  </HeroCard.Body>
                </HeroCard>

                {discussionRecoveryError ? (
                  <HeroCard className="rounded-panel p-0" testID="group-discussion-recovery-error">
                    <HeroCard.Body className="gap-2 p-4">
                      <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>
                        {discussionRecoveryError}
                      </Text>
                      <HeroButton size="sm" variant="secondary" isDisabled={isRestoringDiscussion} onPress={() => void restoreDiscussionDraft()}>
                        {isRestoringDiscussion ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>}
                      </HeroButton>
                    </HeroCard.Body>
                  </HeroCard>
                ) : null}

                {discussionsApi.isLoading ? (
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="min-h-[140px] items-center justify-center">
                  <Spinner size="md" />
                </HeroCard.Body>
              </HeroCard>
            ) : discussions.length === 0 ? (
              <EmptyCard icon="chatbubble-ellipses-outline" message={t('detail.emptyDiscussions')} />
            ) : (
              discussions.map((discussion) => (
                // 🔴 These cards were not pressable and there was no screen behind them, so a
                // member could start a discussion and never read a single answer to it. The
                // thread now opens on `group-discussion` (audit 2026-09-07).
                <NativePressable
                  key={discussion.id}
                  accessibilityRole="button"
                  accessibilityLabel={t('detail.discussionReplies.openLabel', { title: discussion.title })}
                  testID={`group-discussion-${discussion.id}`}
                  onPress={() =>
                    router.push({
                      pathname: '/(modals)/group-discussion',
                      params: { id: String(loadedGroup?.id ?? safeGroupId), discussionId: String(discussion.id) },
                    })
                  }
                >
                <HeroCard className="rounded-panel p-0">
                  <HeroCard.Body className="gap-3 p-4" style={{ minHeight: CARD_MIN_HEIGHT }}>
                    <View className="flex-row items-start justify-between gap-3">
                      <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                        {discussion.title}
                      </Text>
                      {discussion.is_pinned ? (
                        <Chip size="sm" variant="secondary" color="warning">
                          <Chip.Label>{t('detail.pinned')}</Chip.Label>
                        </Chip>
                      ) : null}
                    </View>
                    <View className="flex-row items-center gap-3">
                      <Avatar uri={discussion.author?.avatar_url ?? undefined} name={discussion.author?.name ?? '?'} size={32} />
                      <View className="min-w-0 flex-1">
                        <Text className="text-sm font-medium" style={{ color: theme.text }} numberOfLines={1}>
                          {discussion.author?.name ?? t('common:unknown')}
                        </Text>
                        <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
                          {[
                            t('detail.replies', { count: discussion.reply_count ?? 0 }),
                            formatDate(discussion.created_at),
                          ].filter(Boolean).join(' • ')}
                        </Text>
                      </View>
                    </View>
                  </HeroCard.Body>
                </HeroCard>
                </NativePressable>
              ))
            )}
            <LoadMoreRow hasMore={discussionsApi.hasMore} isLoadingMore={discussionsApi.isLoadingMore} onPress={discussionsApi.loadMore} testID="group-discussions-load-more" />
              </>
            )}
          </View>
        ) : null}

        {visibleTab === 'members' ? (
          <View className="gap-3">
            <GroupJoinRequestsCard
              groupId={loadedGroup.id}
              canManage={canManageGroup}
              onAccepted={() => { membersApi.refresh(); refresh(); }}
            />
            {!userCanSeeMemberContent ? (
              <EmptyCard icon="lock-closed-outline" message={t('detail.joinToSeeMembers')} />
            ) : membersApi.isLoading ? (
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="min-h-[140px] items-center justify-center">
                  <Spinner size="md" />
                </HeroCard.Body>
              </HeroCard>
            ) : members.length === 0 ? (
              <EmptyCard icon="people-outline" message={t('detail.emptyMembers')} />
            ) : (
              members.map((member) => (
                <HeroCard key={member.id} className="rounded-panel p-0">
                  <HeroCard.Body className="flex-row items-center gap-3 p-4" style={{ minHeight: 86 }}>
                    <Avatar uri={member.avatar_url ?? undefined} name={member.name ?? '?'} size={44} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                        {member.name || t('common:unknown')}
                      </Text>
                      <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
                        {[
                          t(`detail.roles.${member.role}`, { defaultValue: member.role }),
                          formatDate(member.joined_at),
                        ].filter(Boolean).join(' • ')}
                      </Text>
                    </View>
                    {/*
                      🔴 Never offered against the group's owner or against yourself. The
                      server refuses both, and an admin who demoted themselves would lock
                      themselves out of the screen they are standing on.
                    */}
                    {member.capabilities?.can_change_role || member.capabilities?.can_remove ? (
                      <View className="gap-2">
                        {member.capabilities?.can_change_role ? (
                          <HeroButton
                            size="sm"
                            variant="secondary"
                            isDisabled={busyMemberId !== null}
                            testID={`group-member-role-${member.id}`}
                            onPress={() => void applyMemberRole(member, member.role === 'admin' ? 'member' : 'admin')}
                          >
                            <HeroButton.Label>
                              {member.role === 'admin' ? t('detail.manage.demote') : t('detail.manage.promote')}
                            </HeroButton.Label>
                          </HeroButton>
                        ) : null}
                        {member.capabilities?.can_remove ? (
                          <HeroButton
                            size="sm"
                            variant="danger"
                            isDisabled={busyMemberId !== null}
                            testID={`group-member-remove-${member.id}`}
                            onPress={() => confirmRemoveMember(member)}
                          >
                            <HeroButton.Label>{t('detail.manage.remove')}</HeroButton.Label>
                          </HeroButton>
                        ) : null}
                      </View>
                    ) : null}
                  </HeroCard.Body>
                </HeroCard>
              ))
            )}
            <LoadMoreRow hasMore={membersApi.hasMore} isLoadingMore={membersApi.isLoadingMore} onPress={membersApi.loadMore} testID="group-members-load-more" />
          </View>
        ) : null}

        {visibleTab === 'events' ? (
          <GroupEventsPanel groupId={loadedGroup.id} events={events} isLoading={eventsApi.isLoading} canCreate={userCanSeeMemberContent} />
        ) : null}

        {visibleTab === 'announcements' ? (
          <View className="gap-3">
            {!userCanSeeMemberContent ? (
              <EmptyCard icon="lock-closed-outline" message={t('detail.joinToSeeAnnouncements')} />
            ) : (
              <>
                {canManageGroup ? (
                  <HeroCard className="rounded-panel p-0">
                    <HeroCard.Body className="gap-3 p-4">
                      <View className="flex-row items-center justify-between gap-3">
                        <View className="min-w-0 flex-1">
                          <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                            {t('detail.newAnnouncement')}
                          </Text>
                          <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={2}>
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
                            value={announcementTitle}
                            editable={!creatingAnnouncement && !pendingAnnouncementOperation}
                            onChangeText={setAnnouncementTitle}
                            placeholder={t('detail.announcementTitlePlaceholder')}
                            placeholderTextColor={theme.textMuted}
                            className="text-base"
                            style={{ color: theme.text }}
                            accessibilityLabel={t('detail.announcementTitlePlaceholder')}
                          />
                          <Input
                            value={announcementContent}
                            editable={!creatingAnnouncement && !pendingAnnouncementOperation}
                            onChangeText={setAnnouncementContent}
                            placeholder={t('detail.announcementContentPlaceholder')}
                            placeholderTextColor={theme.textMuted}
                            multiline
                            className="min-h-[104px] text-base"
                            style={{ color: theme.text, textAlignVertical: 'top' }}
                            accessibilityLabel={t('detail.announcementContentPlaceholder')}
                          />
                          <HeroButton
                            size="sm"
                            variant={announcementPinned ? 'primary' : 'secondary'}
                            isDisabled={creatingAnnouncement || Boolean(pendingAnnouncementOperation)}
                            onPress={() => setAnnouncementPinned((value) => !value)}
                          >
                            {announcementPinned ? <AccentIcon name="pin-outline" size={16} /> : <Ionicons name="pin-outline" size={16} color={primary} />}
                            <HeroButton.Label>{announcementPinned ? t('detail.pinned') : t('detail.pinAnnouncement')}</HeroButton.Label>
                          </HeroButton>
                          <HeroButton isDisabled={creatingAnnouncement} onPress={() => void handleCreateAnnouncement()}>
                            {creatingAnnouncement ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.publishAnnouncement')}</HeroButton.Label>}
                          </HeroButton>
                        </View>
                      ) : null}
                    </HeroCard.Body>
                  </HeroCard>
                ) : null}

                {announcementRecoveryError ? (
                  <HeroCard className="rounded-panel p-0" testID="group-announcement-recovery-error">
                    <HeroCard.Body className="gap-2 p-4">
                      <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>
                        {announcementRecoveryError}
                      </Text>
                      <HeroButton size="sm" variant="secondary" isDisabled={isRestoringAnnouncement} onPress={() => void restoreAnnouncementDraft()}>
                        {isRestoringAnnouncement ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>}
                      </HeroButton>
                    </HeroCard.Body>
                  </HeroCard>
                ) : null}

                {announcementsApi.isLoading ? (
                  <HeroCard className="rounded-panel p-0">
                    <HeroCard.Body className="min-h-[140px] items-center justify-center">
                      <Spinner size="md" />
                    </HeroCard.Body>
                  </HeroCard>
                ) : announcements.length === 0 ? (
                  <EmptyCard icon="megaphone-outline" message={t('detail.emptyAnnouncements')} />
                ) : (
                  announcements.map((announcement) => (
                <HeroCard key={announcement.id} className="rounded-panel p-0">
                  <HeroCard.Body className="gap-3 p-4" style={{ minHeight: CARD_MIN_HEIGHT }}>
                    <View className="flex-row items-start justify-between gap-3">
                      <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                        {announcement.title}
                      </Text>
                      {announcement.is_pinned ? (
                        <Chip size="sm" variant="secondary" color="warning">
                          <Chip.Label>{t('detail.pinned')}</Chip.Label>
                        </Chip>
                      ) : null}
                    </View>
                    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={4}>
                      {stripHtml(announcement.content)}
                    </Text>
                    <Text className="text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>
                      {[announcement.author?.name, formatDate(announcement.created_at)].filter(Boolean).join(' • ')}
                    </Text>
                    {canManageGroup ? (
                      <View className="flex-row flex-wrap gap-2">
                        <HeroButton
                          size="sm"
                          variant="secondary"
                          isDisabled={updatingAnnouncementId === announcement.id}
                          onPress={() => void handleToggleAnnouncementPin(announcement)}
                        >
                          {updatingAnnouncementId === announcement.id ? <Spinner size="sm" /> : <Ionicons name="pin-outline" size={16} color={primary} />}
                          <HeroButton.Label>{announcement.is_pinned ? t('detail.unpinAnnouncement') : t('detail.pinAnnouncement')}</HeroButton.Label>
                        </HeroButton>
                        <HeroButton
                          size="sm"
                          variant="danger-soft"
                          isDisabled={updatingAnnouncementId === announcement.id}
                          onPress={() => handleDeleteAnnouncement(announcement)}
                        >
                          <Ionicons name="trash-outline" size={16} color={theme.error} />
                          <HeroButton.Label>{t('detail.deleteAnnouncement')}</HeroButton.Label>
                        </HeroButton>
                      </View>
                    ) : null}
                  </HeroCard.Body>
                </HeroCard>
                  ))
                )}
                <LoadMoreRow hasMore={announcementsApi.hasMore} isLoadingMore={announcementsApi.isLoadingMore} onPress={announcementsApi.loadMore} testID="group-announcements-load-more" />
              </>
            )}
          </View>
        ) : null}

        {visibleTab === 'files' ? (
          <GroupFilesPanel
            groupId={loadedGroup.id}
            files={files}
            isLoading={filesApi.isLoading}
            hasMore={filesApi.hasMore}
            isLoadingMore={filesApi.isLoadingMore}
            onLoadMore={filesApi.loadMore}
            canView={userCanSeeMemberContent}
            canManage={canManageGroup}
            currentUserId={user?.id ?? null}
            onRefresh={filesApi.refresh}
          />
        ) : null}

        {visibleTab === 'media' ? (
          <GroupMediaPanel
            groupId={loadedGroup.id}
            canView={userCanSeeMemberContent}
            canManage={canManageGroup}
            onAuthorityLost={refresh}
          />
        ) : null}

        {visibleTab === 'qa' ? (
          <GroupQAPanel
            groupId={loadedGroup.id}
            questions={questions}
            isLoading={questionsApi.isLoading}
            hasMore={questionsApi.hasMore}
            isLoadingMore={questionsApi.isLoadingMore}
            onLoadMore={questionsApi.loadMore}
            canView={userCanSeeMemberContent}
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
            canView={userCanSeeMemberContent}
            canEdit={userCanSeeMemberContent}
            canManage={canManageGroup}
            onAuthorityLost={refresh}
          />
        ) : null}

        {visibleTab === 'tasks' ? (
          <GroupTasksPanel
            groupId={loadedGroup.id}
            canView={userCanSeeMemberContent}
            members={members}
          />
        ) : null}

        {visibleTab === 'analytics' ? (
          <GroupAnalyticsPanel groupId={loadedGroup.id} canView={canManageGroup} />
        ) : null}

        {visibleTab === 'marketplace' ? (
          <GroupMarketplacePanel groupId={loadedGroup.id} canView={userCanSeeMemberContent} />
        ) : null}
      </ScrollView>
      </KeyboardAvoidingView>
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
            value={discussionTitle}
            editable={!creatingDiscussion && !pendingDiscussionOperation}
            onChangeText={setDiscussionTitle}
            placeholder={t('detail.discussionTitlePlaceholder')}
            placeholderTextColor={theme.textMuted}
            containerClassName="mb-0"
            className="text-base"
            style={{ color: theme.text }}
            accessibilityLabel={t('detail.discussionTitlePlaceholder')}
          />
          <TextArea
            value={discussionContent}
            editable={!creatingDiscussion && !pendingDiscussionOperation}
            onChangeText={setDiscussionContent}
            placeholder={t('detail.discussionContentPlaceholder')}
            placeholderTextColor={theme.textMuted}
            numberOfLines={6}
            containerClassName="mb-0"
            inputClassName="min-h-[140px] text-base"
            style={{ color: theme.text }}
            accessibilityLabel={t('detail.discussionContentPlaceholder')}
          />
          <View
            testID="group-discussion-actions"
            className={fontScale > 1.3 ? 'gap-3' : 'flex-row gap-3'}
          >
            <HeroButton
              className={fontScale > 1.3 ? 'w-full' : 'flex-1'}
              variant="secondary"
              isDisabled={creatingDiscussion}
              onPress={() => setShowDiscussionComposer(false)}
            >
              <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              className={fontScale > 1.3 ? 'w-full' : 'flex-1'}
              isDisabled={creatingDiscussion}
              onPress={() => void handleCreateDiscussion()}
            >
              {creatingDiscussion ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.publishDiscussion')}</HeroButton.Label>}
            </HeroButton>
          </View>
        </View>
      </BottomSheet>
      {confirmDialog}
    </SafeAreaView>
  );
}

function GroupEventsPanel({
  groupId,
  events,
  isLoading,
  canCreate,
}: {
  groupId: number;
  events: Event[];
  isLoading: boolean;
  canCreate: boolean;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();

  function openEvent(eventId: number) {
    router.push({ pathname: '/(modals)/event-detail', params: { id: String(eventId) } } as never);
  }

  function createGroupEvent() {
    router.push({ pathname: '/(modals)/new-event', params: { group_id: String(groupId) } } as never);
  }

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-4 p-4">
          <View className="flex-row items-start gap-3">
            <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha('#f59e0b', 0.16) }}>
              <Ionicons name="calendar-outline" size={23} color="#f59e0b" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t('detail.eventsHeading')}
              </Text>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('detail.eventsSubtitle')}
              </Text>
            </View>
          </View>

          {canCreate ? (
            <HeroButton variant="secondary" onPress={createGroupEvent}>
              <Ionicons name="add-outline" size={16} color={primary} />
              <HeroButton.Label>{t('detail.createEvent')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {isLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : events.length === 0 ? (
        <EmptyCard icon="calendar-outline" message={t('detail.emptyEvents')} />
      ) : (
        events.map((event) => {
          // The event's own zone, like the Events tab and detail (audit 2026-09-07, C/F-16):
          // this panel formatted in the device zone and showed "00:00" for all-day events.
          const schedule = formatEventSchedule({
            start_at: event.start_date,
            end_at: event.end_date ?? null,
            timezone: event.timezone ?? 'UTC',
            all_day: Boolean(event.all_day),
          });
          const eventDate = schedule.dateLabel ?? t('detail.eventDateFallback');
          const eventDateParts = schedule.dayLabel && schedule.monthLabel ? { day: schedule.dayLabel, month: schedule.monthLabel } : null;
          const eventTime = schedule.allDay ? null : schedule.timeLabel;
          const eventLocation = event.is_online ? t('detail.eventOnline') : event.location;
          const attendeeCount = event.attendees_count ?? event.rsvp_counts?.going ?? 0;
          return (
            <HeroButton
              key={event.id}
              variant="ghost"
              feedbackVariant="scale"
              className="w-full p-0"
              accessibilityLabel={event.title}
              onPress={() => openEvent(event.id)}
            >
              <HeroCard className="rounded-panel p-0">
                <HeroCard.Body className="gap-3 p-4">
                  <View className="flex-row items-start gap-3">
                    <View
                      className="w-16 items-center rounded-3xl border px-2 py-3"
                      style={{ backgroundColor: withAlpha('#f59e0b', 0.1), borderColor: withAlpha('#f59e0b', 0.25) }}
                    >
                      <Text className="text-center text-[11px] font-semibold uppercase" style={{ color: '#f59e0b' }} numberOfLines={1}>
                        {eventDateParts?.month ?? eventDate}
                      </Text>
                      <Text className="text-center text-xl font-bold" style={{ color: theme.text }} numberOfLines={1}>
                        {eventDateParts?.day ?? '-'}
                      </Text>
                    </View>
                    <View className="min-w-0 flex-1 gap-2">
                      <View className="flex-row items-start justify-between gap-2">
                        <View className="min-w-0 flex-1">
                          <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                            {event.title}
                          </Text>
                          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2}>
                            {stripHtml(event.description)}
                          </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                      </View>

                      <View className="flex-row flex-wrap gap-2">
                        {eventTime ? <StatusChip icon="time-outline" label={eventTime} color="#f59e0b" /> : null}
                        {eventLocation ? <StatusChip icon={event.is_online ? 'videocam-outline' : 'location-outline'} label={eventLocation} color={primary} /> : null}
                        <StatusChip icon="people-outline" label={t('detail.eventAttending', { count: attendeeCount })} color={theme.textMuted} />
                      </View>
                    </View>
                  </View>
                </HeroCard.Body>
              </HeroCard>
            </HeroButton>
          );
        })
      )}
    </View>
  );
}

function GroupFilesPanel({
  groupId,
  files,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  canView,
  canManage,
  currentUserId,
  onRefresh,
}: {
  groupId: number;
  files: GroupFileItem[];
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  canView: boolean;
  canManage: boolean;
  currentUserId: number | null;
  onRefresh: () => void;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();

  async function handleUpload() {
    if (!beginMutation()) return;
    setUploading(true);
    try {
      const selection = await pickGroupFile();
      if (!isMountedRef.current || selection.status === 'cancelled') return;
      if (selection.status === 'too_large') {
        showToast({ title: t('common:errors.alertTitle'), description: t('detail.files.tooLarge', { max: selection.maxMb }), variant: 'danger' });
        return;
      }
      if (selection.status === 'unsupported_type') {
        showToast({ title: t('common:errors.alertTitle'), description: t('detail.files.unsupportedType'), variant: 'danger' });
        return;
      }
      const intent = JSON.stringify({
        groupId,
        mimeType: selection.file.mimeType,
        name: selection.file.name,
        size: selection.file.size,
      });
      const operation = await reserveGroupFileUploadOperation(intent);
      await uploadGroupFile(groupId, {
        uri: selection.file.uri,
        fileName: selection.file.name,
        mimeType: selection.file.mimeType,
      }, operation.key);
      await completeGroupFileUploadOperation(operation);
      if (!isMountedRef.current) return;
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('detail.files.uploadSuccess'), variant: 'success' });
    } catch (err) {
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.files.uploadError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setUploading(false);
    }
  }

  function openDownload(file: GroupFileItem) {
    /*
      🔴 S4-11: this handed the API URL to the system browser, which carries no bearer token,
      so every Download tap landed on a JSON "Unauthenticated." page. The bytes are fetched
      with the member's own session and handed to the share sheet instead.
    */
    void downloadAuthenticatedFile(`${API_V2}/groups/${groupId}/files/${file.id}/download`, file.file_name)
      .catch((err) => {
        const description = (err as Error)?.message === SHARING_UNAVAILABLE
          ? t('detail.files.sharingUnavailable')
          : describeApiError(err, t('detail.files.downloadFailed'));
        showToast({ title: t('common:errors.alertTitle'), description, variant: 'danger' });
      });
  }

  function confirmDelete(file: GroupFileItem) {
    confirm({
      title: t('detail.files.deleteTitle'),
      message: t('detail.files.deleteMessage', { name: file.file_name }),
      confirmLabel: t('detail.files.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!beginMutation()) return;
        setDeletingId(file.id);
        try {
          await deleteGroupFile(groupId, file.id);
          if (!isMountedRef.current) return;
          onRefresh();
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch (err) {
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.files.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setDeletingId(null);
        }
      },
    });
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.files.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-3 p-4">
          <View className="flex-row items-start gap-3">
            <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
              <Ionicons name="folder-open-outline" size={22} color={primary} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t('detail.files.title')}
              </Text>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('detail.files.subtitle')}
              </Text>
            </View>
          </View>
          <HeroButton
            variant="primary"
            isDisabled={uploading}
            onPress={() => void handleUpload()}
            accessibilityLabel={t('detail.files.uploadLabel')}
            accessibilityState={{ busy: uploading, disabled: uploading }}
          >
            {uploading ? <Spinner size="sm" /> : <AccentIcon name="cloud-upload-outline" size={18} />}
            <HeroButton.Label>{uploading ? t('detail.files.uploading') : t('detail.files.upload')}</HeroButton.Label>
          </HeroButton>
        </HeroCard.Body>
      </HeroCard>

      {isLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : files.length === 0 ? (
        <EmptyCard icon="folder-open-outline" message={t('detail.files.empty')} />
      ) : (
        files.map((file) => (
          <HeroCard key={file.id} className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-start gap-3">
                <View className="size-10 items-center justify-center rounded-panel-inner" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
                  <Ionicons name="document-text-outline" size={19} color={primary} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                    {file.file_name}
                  </Text>
                  {file.description ? (
                    <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={2}>
                      {file.description}
                    </Text>
                  ) : null}
                  <Text className="mt-1 text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>
                    {[formatFileSize(file.file_size), file.folder, file.uploader_name, formatDate(file.created_at)].filter(Boolean).join(' - ')}
                  </Text>
                </View>
              </View>
              <View className="flex-row flex-wrap gap-2">
                <HeroButton
                  size="sm"
                  variant="secondary"
                  onPress={() => openDownload(file)}
                  accessibilityLabel={t('detail.files.downloadLabel', { name: file.file_name })}
                >
                  <Ionicons name="download-outline" size={16} color={primary} />
                  <HeroButton.Label>{t('detail.files.download')}</HeroButton.Label>
                </HeroButton>
                {(file.capabilities?.can_delete ?? (canManage || file.uploaded_by === currentUserId)) ? (
                  <HeroButton
                    size="sm"
                    variant="danger-soft"
                    isDisabled={deletingId === file.id}
                    onPress={() => confirmDelete(file)}
                    accessibilityLabel={t('detail.files.deleteLabel', { name: file.file_name })}
                  >
                    {deletingId === file.id ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.files.delete')}</HeroButton.Label>}
                  </HeroButton>
                ) : null}
              </View>
            </HeroCard.Body>
          </HeroCard>
        ))
      )}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={onLoadMore} testID="group-files-load-more" />
      {confirmDialog}
    </View>
  );
}

function GroupMediaPanel({
  groupId,
  canView,
  canManage,
  onAuthorityLost,
}: {
  groupId: number;
  canView: boolean;
  canManage: boolean;
  onAuthorityLost: () => void;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [filter, setFilter] = useState<GroupMediaType | 'all'>('all');
  const openExternal = useOpenExternalUrl();
  const [items, setItems] = useState<GroupMediaItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [uploadingMediaType, setUploadingMediaType] = useState<GroupMediaType | null>(null);
  const [isRestoringUpload, setIsRestoringUpload] = useState(false);
  const [uploadRecoveryError, setUploadRecoveryError] = useState<string | null>(null);
  const [pendingUploadOperation, setPendingUploadOperation] = useState<GroupContentCreationOperation<'gallery-media'> | null>(null);
  /* The caption is sent with the next upload, the same field the website sends; it is also
     what a screen reader reads for the photo. It travels inside the saved upload operation,
     so a retried upload carries the caption it was started with. */
  const [uploadCaption, setUploadCaption] = useState('');
  /* 🔴 The gallery showed the first twenty items and stopped, though the endpoint has
     always answered with a cursor. Audit 2026-09-07. */
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const loadVersionRef = useRef(0);
  const loadMorePendingRef = useRef(false);
  const uploadRestoreVersionRef = useRef(0);
  const [mediaLoadError, setMediaLoadError] = useState<string | null>(null);
  const mediaPageRef = useRef({ cursor, hasMore, filter, isLoading });
  mediaPageRef.current = { cursor, hasMore, filter, isLoading };

  const loadMedia = useCallback(async (append = false) => {
    if (!canView) return;
    if (append && (loadMorePendingRef.current || mediaPageRef.current.isLoading || !mediaPageRef.current.hasMore || !mediaPageRef.current.cursor)) return;
    if (!append) { loadMorePendingRef.current = false; setIsLoadingMore(false); setMediaLoadError(null); }
    const requestVersion = append ? loadVersionRef.current : ++loadVersionRef.current;
    if (append) loadMorePendingRef.current = true;
    if (append) setIsLoadingMore(true); else setIsLoading(true);
    try {
      const response = await getGroupMedia(groupId, { type: mediaPageRef.current.filter, cursor: append ? mediaPageRef.current.cursor : null });
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      const page = response.data.items ?? [];
      setItems((previous) => (append ? Array.from(new Map([...previous, ...page].map((item) => [item.id, item])).values()) : page));
      setCursor(response.data.cursor ?? null);
      setHasMore(Boolean(response.data.has_more));
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      if (!append) setMediaLoadError(describeApiError(err, t('detail.media.loadError')));
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, append ? t('detail.media.loadMoreError') : t('detail.media.loadError')),
        variant: 'danger',
      });
    } finally {
      if (append && requestVersion === loadVersionRef.current) loadMorePendingRef.current = false;
      if (isMountedRef.current && requestVersion === loadVersionRef.current) {
        if (append) setIsLoadingMore(false); else setIsLoading(false);
      }
    }
    // Pagination and delayed mutation refreshes read current inputs through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId, filter]);

  useEffect(() => {
    setItems([]);
    setCursor(null);
    setHasMore(false);
    void loadMedia();
  }, [loadMedia]);

  const restoreUploadOperation = useCallback(async () => {
    const version = ++uploadRestoreVersionRef.current;
    setIsRestoringUpload(true);
    setUploadRecoveryError(null);
    setPendingUploadOperation(null);
    if (!canView) {
      setIsRestoringUpload(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(groupId, 'gallery-media');
      if (!isMountedRef.current || version !== uploadRestoreVersionRef.current) return;
      if (operation) {
        await verifyGroupMediaDraftAsset(operation.payload);
        if (!isMountedRef.current || version !== uploadRestoreVersionRef.current) return;
        setPendingUploadOperation(operation);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== uploadRestoreVersionRef.current) return;
      setUploadRecoveryError(describeApiError(err, t('detail.media.recoveryError')));
    } finally {
      if (isMountedRef.current && version === uploadRestoreVersionRef.current) setIsRestoringUpload(false);
    }
  // Recovery is scoped by the encrypted operation store; i18n identity must not restart it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  useEffect(() => {
    void restoreUploadOperation();
    return () => { uploadRestoreVersionRef.current += 1; };
  }, [restoreUploadOperation]);

  function openMedia(item: GroupMediaItem) {
    const url = item.url ?? item.thumbnail_url;
    void openExternal(resolveImageUrl(url) ?? url);
  }

  function confirmDelete(item: GroupMediaItem) {
    confirm({
      title: t('detail.media.deleteTitle'),
      message: t('detail.media.deleteMessage'),
      confirmLabel: t('detail.media.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!beginMutation()) return;
        setDeletingId(item.id);
        try {
          await deleteGroupMedia(groupId, item.id);
          if (!isMountedRef.current) return;
          await loadMedia();
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch (err) {
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.media.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setDeletingId(null);
        }
      },
    });
  }

  async function performMediaUpload(operation: GroupContentCreationOperation<'gallery-media'>) {
    setUploadingMediaType(operation.payload.type);
    await verifyGroupMediaDraftAsset(operation.payload);
    await uploadGroupMedia(groupId, {
      uri: operation.payload.uri,
      fileName: operation.payload.fileName,
      mimeType: operation.payload.mimeType ?? undefined,
      ...(operation.payload.caption ? { caption: operation.payload.caption } : {}),
    }, operation.key);
    await completeGroupContentCreationOperation(operation);
    if (isMountedRef.current) setPendingUploadOperation(null);
    await removeGroupMediaDraftAsset(operation.payload.uri).catch(() => undefined);
    if (!isMountedRef.current) return;
    await loadMedia();
    if (!isMountedRef.current) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }

  async function handleMediaUploadError(
    err: unknown,
    operation: GroupContentCreationOperation<'gallery-media'> | null,
  ) {
    let displayError = err;
    const definitelyRejected = err instanceof ApiResponseError
      && (err.operationOutcome === 'not_applied'
        || (err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status)));
    if (operation && definitelyRejected) {
      try {
        await discardGroupContentCreationOperation(operation);
        await removeGroupMediaDraftAsset(operation.payload.uri).catch(() => undefined);
        if (isMountedRef.current) setPendingUploadOperation(null);
      } catch (cleanupError) {
        displayError = cleanupError;
      }
    }
    if (!isMountedRef.current) return;
    if (err instanceof ApiResponseError && isRefusalStatus(err.status)) onAuthorityLost();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.media.uploadError')), variant: 'danger' });
  }

  async function pickMedia(type: GroupMediaType) {
    if (!beginMutation()) return;
    let retainedUri: string | null = null;
    let operation: GroupContentCreationOperation<'gallery-media'> | null = null;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: type === 'video' ? ['videos'] : ['images'],
        allowsMultipleSelection: false,
        quality: 0.82,
      });
      if (!isMountedRef.current || result.canceled) return;

      const asset = result.assets[0];
      if (!asset?.uri) return;

      setUploadingMediaType(type);
      // Photos are shrunk before upload; a video is passed through untouched.
      const prepared = type === 'video' ? asset : await prepareImageForUpload(asset);
      if (!isMountedRef.current) return;
      const retained = await retainGroupMediaDraftAsset({
        type,
        uri: prepared.uri,
        fileName: asset.fileName,
        mimeType: asset.mimeType,
      });
      retainedUri = retained.uri;
      const caption = uploadCaption.trim();
      operation = await reserveGroupContentCreationOperation(groupId, 'gallery-media', {
        ...retained,
        ...(caption ? { caption } : {}),
      });
      if (!isMountedRef.current) return;
      setPendingUploadOperation(operation);
      await performMediaUpload(operation);
      if (isMountedRef.current) setUploadCaption('');
    } catch (err) {
      if (retainedUri && !operation) await removeGroupMediaDraftAsset(retainedUri).catch(() => undefined);
      await handleMediaUploadError(err, operation);
    } finally {
      finishMutation();
      if (isMountedRef.current) setUploadingMediaType(null);
    }
  }

  async function retryPendingUpload() {
    if (!pendingUploadOperation || !beginMutation()) return;
    try {
      await performMediaUpload(pendingUploadOperation);
    } catch (err) {
      await handleMediaUploadError(err, pendingUploadOperation);
    } finally {
      finishMutation();
      if (isMountedRef.current) setUploadingMediaType(null);
    }
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.media.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-3 p-4">
          <View className="flex-row items-start gap-3">
            <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
              <Ionicons name="images-outline" size={22} color={primary} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t('detail.media.title')}
              </Text>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('detail.media.subtitle')}
              </Text>
            </View>
          </View>
          <View className="flex-row flex-wrap gap-2">
            {(['all', 'image', 'video'] as const).map((value) => (
              <HeroButton
                key={value}
                size="sm"
                variant={filter === value ? 'primary' : 'secondary'}
                onPress={() => setFilter(value)}
              >
                <HeroButton.Label>{t(`detail.media.filters.${value}`)}</HeroButton.Label>
              </HeroButton>
            ))}
          </View>
          <Input
            label={t('detail.media.captionLabel')}
            placeholder={t('detail.media.captionPlaceholder')}
            value={uploadCaption}
            onChangeText={setUploadCaption}
            maxLength={GROUP_MEDIA_CAPTION_MAX_LENGTH}
            multiline
            editable={uploadingMediaType === null && !pendingUploadOperation}
          />
          <View className="flex-row flex-wrap gap-2">
            <HeroButton size="sm" variant="secondary" isDisabled={uploadingMediaType !== null || isRestoringUpload || Boolean(uploadRecoveryError) || Boolean(pendingUploadOperation)} onPress={() => void pickMedia('image')}>
              {uploadingMediaType === 'image' ? <Spinner size="sm" /> : <Ionicons name="image-outline" size={16} color={primary} />}
              <HeroButton.Label>{t('detail.media.uploadPhoto')}</HeroButton.Label>
            </HeroButton>
            <HeroButton size="sm" variant="secondary" isDisabled={uploadingMediaType !== null || isRestoringUpload || Boolean(uploadRecoveryError) || Boolean(pendingUploadOperation)} onPress={() => void pickMedia('video')}>
              {uploadingMediaType === 'video' ? <Spinner size="sm" /> : <Ionicons name="film-outline" size={16} color={primary} />}
              <HeroButton.Label>{t('detail.media.uploadVideo')}</HeroButton.Label>
            </HeroButton>
          </View>
          {pendingUploadOperation ? (
            <View className="gap-2" testID="group-media-recovery-card">
              <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.media.recoveryNotice')}</Text>
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{pendingUploadOperation.payload.fileName}</Text>
              <HeroButton size="sm" variant="primary" isDisabled={uploadingMediaType !== null} onPress={() => void retryPendingUpload()}>
                {uploadingMediaType ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.media.retryUpload')}</HeroButton.Label>}
              </HeroButton>
            </View>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {uploadRecoveryError ? (
        <HeroCard className="rounded-panel p-0" testID="group-media-recovery-error">
          <HeroCard.Body className="gap-2 p-4">
            <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{uploadRecoveryError}</Text>
            <HeroButton size="sm" variant="secondary" isDisabled={isRestoringUpload} onPress={() => void restoreUploadOperation()}>
              {isRestoringUpload ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>}
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {isLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : mediaLoadError ? (
        <ErrorState title={t('detail.media.loadError')} subtitle={mediaLoadError} onRetry={() => void loadMedia()} testID="group-media-load-error" />
      ) : items.length === 0 ? (
        <EmptyCard icon="images-outline" message={t('detail.media.empty')} />
      ) : (
        <View className="flex-row flex-wrap gap-3">
          {items.map((item) => {
            const sourceUrl = resolveImageUrl(item.thumbnail_url ?? item.url ?? null);
            return (
              <HeroCard key={item.id} className="w-[47%] rounded-panel p-0">
                <HeroCard.Body className="gap-2 p-3">
                  {item.type === 'image' && sourceUrl ? (
                    // Caption, else a generic label — never `original_name`, the file name.
                    <RemoteImage uri={sourceUrl} className="h-28 w-full rounded-panel-inner" fallbackIcon="image-outline" accessibilityLabel={item.caption?.trim() || t('detail.media.photoAlt')} testID={`group-media-image-${item.id}`} />
                  ) : (
                    <View className="h-28 w-full items-center justify-center rounded-panel-inner" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
                      <Ionicons name={item.type === 'video' ? 'film-outline' : 'image-outline'} size={28} color={primary} />
                    </View>
                  )}
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                    {item.caption || t(`detail.media.type.${item.type}`)}
                  </Text>
                  <Text className="text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>
                    {[item.uploader_name, formatDate(item.created_at)].filter(Boolean).join(' - ')}
                  </Text>
                  <View className="flex-row flex-wrap gap-2">
                    <HeroButton size="sm" variant="secondary" onPress={() => openMedia(item)} accessibilityLabel={t('detail.media.openLabel')}>
                      <HeroButton.Label>{t('detail.media.open')}</HeroButton.Label>
                    </HeroButton>
                    {canManage ? (
                      <HeroButton size="sm" variant="danger-soft" isDisabled={deletingId === item.id} onPress={() => confirmDelete(item)}>
                        {deletingId === item.id ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.media.delete')}</HeroButton.Label>}
                      </HeroButton>
                    ) : null}
                  </View>
                </HeroCard.Body>
              </HeroCard>
            );
          })}
        </View>
      )}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={() => void loadMedia(true)} testID="group-media-load-more" />
      {confirmDialog}
    </View>
  );
}

function GroupQAPanel({
  groupId,
  questions,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  canView,
  canManage,
  currentUserId,
  showComposer,
  setShowComposer,
  title,
  setTitle,
  body,
  setBody,
  creating,
  isRestoring,
  recoveryError,
  pendingOperation,
  onRetryRecovery,
  onCreate,
  onRefresh,
  onAuthorityLost,
}: {
  groupId: number;
  questions: GroupQuestion[];
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  canView: boolean;
  canManage: boolean;
  currentUserId: number | null;
  showComposer: boolean;
  setShowComposer: React.Dispatch<React.SetStateAction<boolean>>;
  title: string;
  setTitle: (value: string) => void;
  body: string;
  setBody: (value: string) => void;
  creating: boolean;
  isRestoring: boolean;
  recoveryError: string | null;
  pendingOperation: GroupContentCreationOperation<'question'> | null;
  onRetryRecovery: () => void;
  onCreate: () => void;
  onRefresh: () => void;
  onAuthorityLost: () => void;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<GroupQuestionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [answerBody, setAnswerBody] = useState('');
  const [answering, setAnswering] = useState(false);
  const [isRestoringAnswer, setIsRestoringAnswer] = useState(false);
  const [answerRecoveryError, setAnswerRecoveryError] = useState<string | null>(null);
  const [pendingAnswerOperation, setPendingAnswerOperation] = useState<GroupContentCreationOperation<'answer'> | null>(null);
  const [votingTarget, setVotingTarget] = useState<string | null>(null);
  const [acceptingAnswerId, setAcceptingAnswerId] = useState<number | null>(null);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const detailRequestVersionRef = useRef(0);
  const answerRestoreVersionRef = useRef(0);

  const restoreAnswerOperation = useCallback(async () => {
    const version = ++answerRestoreVersionRef.current;
    setIsRestoringAnswer(true);
    setAnswerRecoveryError(null);
    setPendingAnswerOperation(null);
    if (!canView) {
      setIsRestoringAnswer(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(groupId, 'answer');
      if (!isMountedRef.current || version !== answerRestoreVersionRef.current) return;
      if (operation) {
        setPendingAnswerOperation(operation);
        setAnswerBody(operation.payload.body);
        setExpandedId(operation.payload.questionId);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== answerRestoreVersionRef.current) return;
      setAnswerRecoveryError(describeApiError(err, t('detail.qa.answerRecoveryError')));
    } finally {
      if (isMountedRef.current && version === answerRestoreVersionRef.current) setIsRestoringAnswer(false);
    }
  // The encrypted operation store owns identity scoping. Avoid restarting recovery when i18n changes function identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  useEffect(() => {
    void restoreAnswerOperation();
    return () => { answerRestoreVersionRef.current += 1; };
  }, [restoreAnswerOperation]);

  async function toggleQuestion(questionId: number) {
    if (expandedId === questionId) {
      detailRequestVersionRef.current += 1;
      setExpandedId(null);
      setDetail(null);
      setAnswerBody('');
      return;
    }

    const requestVersion = ++detailRequestVersionRef.current;
    setExpandedId(questionId);
    setDetail(null);
    setAnswerBody('');
    setLoadingDetail(true);
    try {
      const response = await getGroupQuestion(groupId, questionId);
      if (!isMountedRef.current || requestVersion !== detailRequestVersionRef.current) return;
      setDetail(response.data);
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== detailRequestVersionRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.qa.loadError')), variant: 'danger' });
      setExpandedId(null);
    } finally {
      if (isMountedRef.current && requestVersion === detailRequestVersionRef.current) setLoadingDetail(false);
    }
  }

  async function submitAnswer() {
    const questionId = pendingAnswerOperation?.payload.questionId ?? expandedId;
    const content = pendingAnswerOperation?.payload.body ?? answerBody.trim();
    if (!questionId || !content) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.qa.answerValidation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const selectionVersion = detailRequestVersionRef.current;
    const isCurrentQuestion = () => isMountedRef.current && selectionVersion === detailRequestVersionRef.current;
    let operation: GroupContentCreationOperation<'answer'> | null = null;
    setAnswering(true);
    try {
      operation = await reserveGroupContentCreationOperation(groupId, 'answer', { questionId, body: content });
      if (!isMountedRef.current) return;
      setPendingAnswerOperation(operation);
      await answerGroupQuestion(groupId, questionId, { body: operation.payload.body }, operation.key);
      await completeGroupContentCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingAnswerOperation(null);
      if (isCurrentQuestion()) setAnswerBody('');
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      try {
        const response = await getGroupQuestion(groupId, questionId);
        if (!isCurrentQuestion()) return;
        setDetail(response.data);
      } catch {
        if (!isCurrentQuestion()) return;
        // The answer was accepted. A failed read must not invite another post.
        showToast({ title: t('common:errors.refreshFailedTitle'), description: t('common:errors.refreshFailedSubtitle'), variant: 'warning' });
      }
    } catch (err) {
      let displayError = err;
      const definitelyRejected = err instanceof ApiResponseError
        && (err.operationOutcome === 'not_applied'
          || (err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status)));
      if (operation && definitelyRejected) {
        try {
          await discardGroupContentCreationOperation(operation);
          if (isMountedRef.current) setPendingAnswerOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      if (err instanceof ApiResponseError && isRefusalStatus(err.status)) onAuthorityLost();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.qa.answerError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setAnswering(false);
    }
  }

  async function refreshExpandedQuestion(selectionVersion: number) {
    if (!expandedId || !isMountedRef.current || selectionVersion !== detailRequestVersionRef.current) return;
    const questionId = expandedId;
    try {
      const response = await getGroupQuestion(groupId, questionId);
      if (!isMountedRef.current || selectionVersion !== detailRequestVersionRef.current) return;
      setDetail(response.data);
    } catch {
      if (!isMountedRef.current || selectionVersion !== detailRequestVersionRef.current) return;
      showToast({ title: t('common:errors.refreshFailedTitle'), description: t('common:errors.refreshFailedSubtitle'), variant: 'warning' });
    }
  }

  async function voteTarget(type: 'question' | 'answer', targetId: number, vote: 'up' | 'down') {
    if (!beginMutation()) return;
    const selectionVersion = detailRequestVersionRef.current;
    const targetKey = `${type}:${targetId}:${vote}`;
    setVotingTarget(targetKey);
    try {
      await voteGroupQA(groupId, { type, target_id: targetId, vote });
      if (!isMountedRef.current) return;
      onRefresh();
      if (expandedId) await refreshExpandedQuestion(selectionVersion);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0 && expandedId) {
        try {
          const latest = (await getGroupQuestion(groupId, expandedId)).data;
          if (!isMountedRef.current) return;
          const target = type === 'question' ? latest : latest.answers.find((answer) => answer.id === targetId);
          if (target?.user_vote === (vote === 'up' ? 1 : -1)) {
            if (selectionVersion === detailRequestVersionRef.current) setDetail(latest);
            onRefresh();
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.qa.voteError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setVotingTarget(null);
    }
  }

  async function acceptAnswer(answerId: number) {
    if (!beginMutation()) return;
    const selectionVersion = detailRequestVersionRef.current;
    setAcceptingAnswerId(answerId);
    try {
      await acceptGroupAnswer(groupId, answerId);
      if (!isMountedRef.current) return;
      onRefresh();
      await refreshExpandedQuestion(selectionVersion);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0 && expandedId) {
        try {
          const latest = (await getGroupQuestion(groupId, expandedId)).data;
          if (!isMountedRef.current) return;
          if (latest.answers.some((answer) => answer.id === answerId && answer.is_accepted)) {
            if (selectionVersion === detailRequestVersionRef.current) setDetail(latest);
            onRefresh();
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.qa.acceptError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setAcceptingAnswerId(null);
    }
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.qa.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-3 p-4">
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t('detail.qa.title')}
              </Text>
              <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('detail.qa.subtitle')}
              </Text>
            </View>
            <HeroButton testID="group-question-composer-toggle" size="sm" variant={showComposer ? 'secondary' : 'primary'} isDisabled={isRestoring || Boolean(recoveryError) || Boolean(pendingOperation)} onPress={() => setShowComposer((value) => !value)}>
              <HeroButton.Label>{showComposer ? t('common:buttons.cancel') : t('detail.qa.ask')}</HeroButton.Label>
            </HeroButton>
          </View>

          {showComposer ? (
            <View className="gap-3">
              {pendingOperation ? (
                <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>
                  {t('detail.qa.recoveryNotice')}
                </Text>
              ) : null}
              <Input
                value={title}
                onChangeText={setTitle}
                placeholder={t('detail.qa.titlePlaceholder')}
                editable={!creating && !pendingOperation}
                placeholderTextColor={theme.textMuted}
                className="text-base"
                style={{ color: theme.text }}
                accessibilityLabel={t('detail.qa.titlePlaceholder')}
              />
              <Input
                value={body}
                onChangeText={setBody}
                placeholder={t('detail.qa.bodyPlaceholder')}
                editable={!creating && !pendingOperation}
                placeholderTextColor={theme.textMuted}
                multiline
                className="min-h-[104px] text-base"
                style={{ color: theme.text, textAlignVertical: 'top' }}
                accessibilityLabel={t('detail.qa.bodyPlaceholder')}
              />
              <HeroButton isDisabled={creating} onPress={onCreate}>
                {creating ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.qa.publish')}</HeroButton.Label>}
              </HeroButton>
            </View>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {recoveryError ? (
        <HeroCard className="rounded-panel p-0" testID="group-question-recovery-error">
          <HeroCard.Body className="gap-2 p-4">
            <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{recoveryError}</Text>
            <HeroButton size="sm" variant="secondary" isDisabled={isRestoring} onPress={onRetryRecovery}>
              {isRestoring ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>}
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {answerRecoveryError ? (
        <HeroCard className="rounded-panel p-0" testID="group-answer-recovery-error">
          <HeroCard.Body className="gap-2 p-4">
            <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{answerRecoveryError}</Text>
            <HeroButton size="sm" variant="secondary" isDisabled={isRestoringAnswer} onPress={() => void restoreAnswerOperation()}>
              {isRestoringAnswer ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>}
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {pendingAnswerOperation ? (
        <HeroCard className="rounded-panel p-0" testID="group-answer-recovery">
          <HeroCard.Body className="gap-3 p-4">
            <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.qa.answerRecoveryNotice')}</Text>
            <Text className="text-xs font-semibold" style={{ color: theme.textMuted }}>{t('detail.qa.answerRecoveryQuestion', { id: pendingAnswerOperation.payload.questionId })}</Text>
            <Text className="text-sm leading-5" style={{ color: theme.text }}>{pendingAnswerOperation.payload.body}</Text>
            <HeroButton isDisabled={answering} onPress={() => void submitAnswer()}>
              {answering ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.qa.retryAnswer')}</HeroButton.Label>}
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {isLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : questions.length === 0 ? (
        <EmptyCard icon="help-circle-outline" message={t('detail.qa.empty')} />
      ) : (
        questions.map((question) => {
          const expanded = expandedId === question.id;
          const answers = expanded && detail?.id === question.id ? detail.answers : [];
          const questionAuthorId = detail?.id === question.id ? detail.author?.id : question.author?.id;
          const canAcceptAnswers = canManage || (currentUserId !== null && questionAuthorId === currentUserId);
          return (
            <HeroCard key={question.id} className="rounded-panel p-0">
              <HeroCard.Body className="gap-3 p-4">
                <HeroButton
                  variant="ghost"
                  feedbackVariant="scale"
                  className="w-full justify-start p-0"
                  onPress={() => void toggleQuestion(question.id)}
                  accessibilityLabel={question.title}
                >
                  <View className="w-full gap-2">
                    <View className="flex-row items-start justify-between gap-3">
                      <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                        {question.title}
                      </Text>
                      {question.has_accepted_answer ? (
                        <Chip size="sm" variant="secondary" color="success">
                          <Chip.Label>{t('detail.qa.answered')}</Chip.Label>
                        </Chip>
                      ) : null}
                    </View>
                    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={3}>
                      {stripHtml(question.body)}
                    </Text>
                    <Text className="text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>
                      {[
                        t('detail.qa.answers', { count: question.answer_count ?? 0 }),
                        t('detail.qa.votes', { count: question.vote_count ?? 0 }),
                        question.author?.name,
                        formatDate(question.created_at),
                      ].filter(Boolean).join(' - ')}
                    </Text>
                  </View>
                </HeroButton>

                <View className="flex-row flex-wrap gap-2">
                  <HeroButton
                    size="sm"
                    variant={question.user_vote === 1 ? 'primary' : 'secondary'}
                    isDisabled={votingTarget === `question:${question.id}:up`}
                    onPress={() => void voteTarget('question', question.id, 'up')}
                    accessibilityLabel={t('detail.qa.upvoteQuestion')}
                  >
                    {votingTarget === `question:${question.id}:up` ? <Spinner size="sm" /> : question.user_vote === 1 ? <AccentIcon name="arrow-up-outline" size={15} /> : <Ionicons name="arrow-up-outline" size={15} color={primary} />}
                    <HeroButton.Label>{t('detail.qa.upvote')}</HeroButton.Label>
                  </HeroButton>
                  <HeroButton
                    size="sm"
                    variant={question.user_vote === -1 ? 'primary' : 'secondary'}
                    isDisabled={votingTarget === `question:${question.id}:down`}
                    onPress={() => void voteTarget('question', question.id, 'down')}
                    accessibilityLabel={t('detail.qa.downvoteQuestion')}
                  >
                    {votingTarget === `question:${question.id}:down` ? <Spinner size="sm" /> : question.user_vote === -1 ? <AccentIcon name="arrow-down-outline" size={15} /> : <Ionicons name="arrow-down-outline" size={15} color={primary} />}
                    <HeroButton.Label>{t('detail.qa.downvote')}</HeroButton.Label>
                  </HeroButton>
                </View>

                {expanded ? (
                  <View className="gap-3 border-t pt-3" style={{ borderColor: theme.borderSubtle }}>
                    {loadingDetail ? (
                      <View className="items-center py-4">
                        <Spinner size="sm" />
                      </View>
                    ) : answers.length === 0 ? (
                      <Text className="text-sm" style={{ color: theme.textSecondary }}>
                        {t('detail.qa.noAnswers')}
                      </Text>
                    ) : (
                      answers.map((answer) => (
                        <Surface key={answer.id} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                          <View className="flex-row items-start justify-between gap-2">
                            <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.text }}>
                              {stripHtml(answer.body)}
                            </Text>
                            {answer.is_accepted ? (
                              <Chip size="sm" variant="secondary" color="success">
                                <Chip.Label>{t('detail.qa.accepted')}</Chip.Label>
                              </Chip>
                            ) : null}
                          </View>
                          <Text className="text-xs" style={{ color: theme.textMuted }}>
                            {[answer.author?.name, formatDate(answer.created_at)].filter(Boolean).join(' - ')}
                          </Text>
                          <View className="flex-row flex-wrap gap-2">
                            <HeroButton
                              size="sm"
                              variant={answer.user_vote === 1 ? 'primary' : 'secondary'}
                              isDisabled={votingTarget === `answer:${answer.id}:up`}
                              onPress={() => void voteTarget('answer', answer.id, 'up')}
                              accessibilityLabel={t('detail.qa.upvoteAnswer')}
                            >
                              {votingTarget === `answer:${answer.id}:up` ? <Spinner size="sm" /> : answer.user_vote === 1 ? <AccentIcon name="arrow-up-outline" size={15} /> : <Ionicons name="arrow-up-outline" size={15} color={primary} />}
                              <HeroButton.Label>{t('detail.qa.upvote')}</HeroButton.Label>
                            </HeroButton>
                            <HeroButton
                              size="sm"
                              variant={answer.user_vote === -1 ? 'primary' : 'secondary'}
                              isDisabled={votingTarget === `answer:${answer.id}:down`}
                              onPress={() => void voteTarget('answer', answer.id, 'down')}
                              accessibilityLabel={t('detail.qa.downvoteAnswer')}
                            >
                              {votingTarget === `answer:${answer.id}:down` ? <Spinner size="sm" /> : answer.user_vote === -1 ? <AccentIcon name="arrow-down-outline" size={15} /> : <Ionicons name="arrow-down-outline" size={15} color={primary} />}
                              <HeroButton.Label>{t('detail.qa.downvote')}</HeroButton.Label>
                            </HeroButton>
                            {canAcceptAnswers && !answer.is_accepted ? (
                              <HeroButton
                                size="sm"
                                variant="secondary"
                                isDisabled={acceptingAnswerId === answer.id}
                                onPress={() => void acceptAnswer(answer.id)}
                              >
                                {acceptingAnswerId === answer.id ? <Spinner size="sm" /> : <Ionicons name="checkmark-circle-outline" size={15} color={primary} />}
                                <HeroButton.Label>{t('detail.qa.acceptAnswer')}</HeroButton.Label>
                              </HeroButton>
                            ) : null}
                          </View>
                        </Surface>
                      ))
                    )}
                    {!pendingAnswerOperation ? (
                      <>
                        <Input
                          value={answerBody}
                          editable={!answering}
                          onChangeText={setAnswerBody}
                          placeholder={t('detail.qa.answerPlaceholder')}
                          placeholderTextColor={theme.textMuted}
                          multiline
                          className="min-h-[86px] text-base"
                          style={{ color: theme.text, textAlignVertical: 'top' }}
                          accessibilityLabel={t('detail.qa.answerPlaceholder')}
                        />
                        <HeroButton isDisabled={answering} onPress={() => void submitAnswer()}>
                          {answering ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.qa.postAnswer')}</HeroButton.Label>}
                        </HeroButton>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </HeroCard.Body>
            </HeroCard>
          );
        })
      )}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={onLoadMore} testID="group-questions-load-more" />
    </View>
  );
}

function GroupWikiPanel({
  groupId,
  canView,
  canEdit,
  canManage,
  onAuthorityLost,
}: {
  groupId: number;
  canView: boolean;
  canEdit: boolean;
  canManage: boolean;
  onAuthorityLost: () => void;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [pages, setPages] = useState<GroupWikiPage[]>([]);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [selectedPage, setSelectedPage] = useState<GroupWikiPageDetail | null>(null);
  const selectedPageRef = useRef(selectedPage);
  selectedPageRef.current = selectedPage;
  const [isLoading, setIsLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(false);
  const [showComposer, setShowComposer] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [creating, setCreating] = useState(false);
  const [isRestoringCreate, setIsRestoringCreate] = useState(false);
  const [createRecoveryError, setCreateRecoveryError] = useState<string | null>(null);
  const [pendingCreateOperation, setPendingCreateOperation] = useState<GroupContentCreationOperation<'wiki-page'> | null>(null);
  const [editing, setEditing] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [changeSummary, setChangeSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [revisions, setRevisions] = useState<GroupWikiRevision[]>([]);
  const [showRevisions, setShowRevisions] = useState(false);
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [deletingPage, setDeletingPage] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const pageRequestVersionRef = useRef(0);
  const pagesRequestVersionRef = useRef(0);
  const createRestoreVersionRef = useRef(0);

  async function loadPage(slug: string) {
    const requestVersion = ++pageRequestVersionRef.current;
    setPageLoading(true);
    setEditing(false);
    setShowRevisions(false);
    setRevisions([]);
    setRevisionsLoading(false);
    try {
      const response = await getGroupWikiPage(groupId, slug);
      if (!isMountedRef.current || requestVersion !== pageRequestVersionRef.current) return;
      setSelectedPage(response.data);
      setEditContent(response.data.content ?? '');
      setChangeSummary('');
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== pageRequestVersionRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.pageLoadError')), variant: 'danger' });
    } finally {
      if (isMountedRef.current && requestVersion === pageRequestVersionRef.current) setPageLoading(false);
    }
  }

  async function loadPages(openFirst = false) {
    const requestVersion = ++pagesRequestVersionRef.current;
    const selectionVersion = pageRequestVersionRef.current;
    setIsLoading(true);
    setPagesError(null);
    try {
      const response = await getGroupWikiPages(groupId);
      if (!isMountedRef.current || requestVersion !== pagesRequestVersionRef.current) return;
      const items = Array.isArray(response.data) ? response.data : [];
      setPages(items);
      if (selectionVersion !== pageRequestVersionRef.current) return;
      if (openFirst && items.length > 0) {
        await loadPage(items[0].slug);
      } else if (selectedPageRef.current && !items.some((page) => page.id === selectedPageRef.current?.id)) {
        setSelectedPage(null);
      }
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== pagesRequestVersionRef.current) return;
      setPagesError(describeApiError(err, t('detail.wiki.loadError')));
    } finally {
      if (isMountedRef.current && requestVersion === pagesRequestVersionRef.current) setIsLoading(false);
    }
  }

  useEffect(() => {
    if (canView) void loadPages(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  const restoreCreateOperation = useCallback(async () => {
    const version = ++createRestoreVersionRef.current;
    setIsRestoringCreate(true);
    setCreateRecoveryError(null);
    setPendingCreateOperation(null);
    if (!canEdit) {
      setIsRestoringCreate(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(groupId, 'wiki-page');
      if (!isMountedRef.current || version !== createRestoreVersionRef.current) return;
      if (operation) {
        setPendingCreateOperation(operation);
        setNewTitle(operation.payload.title);
        setNewContent(operation.payload.content);
        setShowComposer(true);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== createRestoreVersionRef.current) return;
      setCreateRecoveryError(describeApiError(err, t('detail.wiki.recoveryError')));
    } finally {
      if (isMountedRef.current && version === createRestoreVersionRef.current) setIsRestoringCreate(false);
    }
  // The encrypted operation store owns identity scoping. Avoid restarting recovery when i18n changes function identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, groupId]);

  useEffect(() => {
    void restoreCreateOperation();
    return () => { createRestoreVersionRef.current += 1; };
  }, [restoreCreateOperation]);

  async function createPage() {
    const title = newTitle.trim();
    const content = newContent.trim();
    if (!title || !content) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.wiki.validation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const selectionVersion = pageRequestVersionRef.current;
    let operation: GroupContentCreationOperation<'wiki-page'> | null = null;
    setCreating(true);
    try {
      operation = await reserveGroupContentCreationOperation(groupId, 'wiki-page', { title, content, parent_id: null });
      if (!isMountedRef.current) return;
      setPendingCreateOperation(operation);
      const response = await createGroupWikiPage(groupId, {
        title: operation.payload.title,
        content: operation.payload.content,
        ...(operation.payload.parent_id === null ? {} : { parent_id: operation.payload.parent_id }),
      }, operation.key);
      await completeGroupContentCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingCreateOperation(null);
      setNewTitle('');
      setNewContent('');
      setShowComposer(false);
      if (selectionVersion === pageRequestVersionRef.current) {
        pageRequestVersionRef.current += 1;
        setSelectedPage(response.data);
        setPageLoading(false);
        setEditing(false);
        setRevisions([]);
        setShowRevisions(false);
        setRevisionsLoading(false);
      }
      await loadPages(false);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      let displayError = err;
      const definitelyRejected = err instanceof ApiResponseError
        && (err.operationOutcome === 'not_applied'
          || (err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status)));
      if (operation && definitelyRejected) {
        try {
          await discardGroupContentCreationOperation(operation);
          if (isMountedRef.current) setPendingCreateOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      if (err instanceof ApiResponseError && isRefusalStatus(err.status)) onAuthorityLost();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.wiki.createError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setCreating(false);
    }
  }

  async function savePage() {
    if (!selectedPage || !editContent.trim()) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.wiki.validation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const page = selectedPage;
    const content = editContent.trim();
    const selectionVersion = pageRequestVersionRef.current;
    setSaving(true);
    try {
      const response = await updateGroupWikiPage(groupId, page.id, {
        title: page.title,
        content,
        change_summary: changeSummary.trim() || undefined,
        expected_updated_at: page.updated_at,
      });
      if (!isMountedRef.current) return;
      if (selectionVersion === pageRequestVersionRef.current) {
        setSelectedPage(response.data);
        setEditing(false);
        setChangeSummary('');
      }
      await loadPages(false);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupWikiPage(groupId, page.slug)).data;
          if (!isMountedRef.current) return;
          if (latest.content.trim() === content && latest.title === page.title) {
            if (selectionVersion === pageRequestVersionRef.current) {
              setSelectedPage(latest);
              setEditing(false);
              setChangeSummary('');
            }
            await loadPages(false);
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.saveError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setSaving(false);
    }
  }

  async function loadRevisions() {
    if (!selectedPage) return;
    const pageId = selectedPage.id;
    const pageVersion = pageRequestVersionRef.current;
    setRevisionsLoading(true);
    try {
      const response = await getGroupWikiRevisions(groupId, pageId);
      if (!isMountedRef.current || pageVersion !== pageRequestVersionRef.current) return;
      setRevisions(response.data ?? []);
      setShowRevisions(true);
    } catch (err) {
      if (!isMountedRef.current || pageVersion !== pageRequestVersionRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.revisionsError')), variant: 'danger' });
    } finally {
      if (isMountedRef.current && pageVersion === pageRequestVersionRef.current) setRevisionsLoading(false);
    }
  }

  function confirmDeletePage() {
    if (!selectedPage) return;
    const selectionVersion = pageRequestVersionRef.current;
    confirm({
      title: t('detail.wiki.deleteTitle'),
      message: t('detail.wiki.deleteMessage', { title: selectedPage.title }),
      confirmLabel: t('detail.wiki.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!selectedPage || selectionVersion !== pageRequestVersionRef.current || !beginMutation()) return;
        const page = selectedPage;
        setDeletingPage(true);
        try {
          await deleteGroupWikiPage(groupId, page.id);
          if (!isMountedRef.current) return;
          if (selectionVersion === pageRequestVersionRef.current) {
            setSelectedPage(null);
            setRevisions([]);
            setShowRevisions(false);
          }
          await loadPages(false);
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch (err) {
          if (err instanceof ApiResponseError && err.status === 0) {
            try {
              const pagesAfterDelete = (await getGroupWikiPages(groupId)).data;
              if (!isMountedRef.current) return;
              if (!pagesAfterDelete.some((candidate) => candidate.id === page.id)) {
                if (selectionVersion === pageRequestVersionRef.current) {
                  setSelectedPage(null);
                  setRevisions([]);
                  setShowRevisions(false);
                }
                setPages(pagesAfterDelete);
                return;
              }
            } catch {
              // Both the response and authoritative readback remain unknown.
            }
          }
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setDeletingPage(false);
        }
      },
    });
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.wiki.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-3 p-4">
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t('detail.wiki.title')}
              </Text>
              <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('detail.wiki.subtitle')}
              </Text>
            </View>
            {canEdit ? (
              <HeroButton testID="group-wiki-composer-toggle" size="sm" variant={showComposer ? 'secondary' : 'primary'} isDisabled={creating || isRestoringCreate || Boolean(createRecoveryError) || Boolean(pendingCreateOperation)} onPress={() => setShowComposer((value) => !value)}>
                <HeroButton.Label>{showComposer ? t('common:buttons.cancel') : t('detail.wiki.newPage')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </View>

          {showComposer ? (
            <View className="gap-3">
              {pendingCreateOperation ? (
                <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.wiki.recoveryNotice')}</Text>
              ) : null}
              <Input
                value={newTitle}
                onChangeText={setNewTitle}
                placeholder={t('detail.wiki.titlePlaceholder')}
                editable={!creating && !pendingCreateOperation}
                placeholderTextColor={theme.textMuted}
                className="text-base"
                style={{ color: theme.text }}
                accessibilityLabel={t('detail.wiki.titlePlaceholder')}
              />
              <Input
                value={newContent}
                onChangeText={setNewContent}
                placeholder={t('detail.wiki.contentPlaceholder')}
                editable={!creating && !pendingCreateOperation}
                placeholderTextColor={theme.textMuted}
                multiline
                className="min-h-[120px] text-base"
                style={{ color: theme.text, textAlignVertical: 'top' }}
                accessibilityLabel={t('detail.wiki.contentPlaceholder')}
              />
              <HeroButton isDisabled={creating} onPress={() => void createPage()}>
                {creating ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.wiki.create')}</HeroButton.Label>}
              </HeroButton>
            </View>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {createRecoveryError ? (
        <HeroCard className="rounded-panel p-0" testID="group-wiki-recovery-error">
          <HeroCard.Body className="gap-2 p-4">
            <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{createRecoveryError}</Text>
            <HeroButton size="sm" variant="secondary" isDisabled={isRestoringCreate} onPress={() => void restoreCreateOperation()}>
              {isRestoringCreate ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>}
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {pagesError ? <ErrorState subtitle={pagesError} onRetry={() => void loadPages(!selectedPageRef.current)} /> : null}
      {isLoading && pages.length === 0 ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : pages.length === 0 ? (
        pagesError ? null : <EmptyCard icon="book-outline" message={t('detail.wiki.empty')} />
      ) : (
        <View className="gap-2">
          {pages.map((page) => (
            <HeroButton
              key={page.id}
              variant={selectedPage?.id === page.id ? 'secondary' : 'ghost'}
              feedbackVariant="scale"
              className="w-full justify-start rounded-panel"
              onPress={() => void loadPage(page.slug)}
              accessibilityLabel={page.title}
            >
              <View className="w-full flex-row items-center gap-3">
                <Ionicons name="document-text-outline" size={18} color={theme.textSecondary} />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                    {page.title}
                  </Text>
                  <Text className="text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>
                    {[page.author?.name, formatDate(page.updated_at)].filter(Boolean).join(' - ')}
                  </Text>
                </View>
                {!page.is_published ? (
                  <Chip size="sm" variant="secondary" color="warning">
                    <Chip.Label>{t('detail.wiki.draft')}</Chip.Label>
                  </Chip>
                ) : null}
              </View>
            </HeroButton>
          ))}
        </View>
      )}

      {pageLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="items-center justify-center py-8">
            <Spinner size="sm" />
          </HeroCard.Body>
        </HeroCard>
      ) : selectedPage ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <View className="gap-3">
              <View className="min-w-0">
                <Text className="text-lg font-semibold" style={{ color: theme.text }}>
                  {selectedPage.title}
                </Text>
                <Text className="mt-1 text-xs" style={{ color: theme.textMuted }}>
                  {[selectedPage.author?.name, formatDate(selectedPage.updated_at)].filter(Boolean).join(' - ')}
                </Text>
              </View>
              {canEdit ? (
                <View className="flex-row flex-wrap gap-2">
                  <HeroButton size="sm" variant="secondary" isDisabled={saving || deletingPage} onPress={() => setEditing((value) => !value)}>
                    <HeroButton.Label>{editing ? t('common:buttons.cancel') : t('detail.wiki.edit')}</HeroButton.Label>
                  </HeroButton>
                  <HeroButton size="sm" variant="secondary" isDisabled={revisionsLoading} onPress={() => void (showRevisions ? setShowRevisions(false) : loadRevisions())}>
                    {revisionsLoading ? <Spinner size="sm" /> : <Ionicons name="time-outline" size={15} color={theme.textSecondary} />}
                    <HeroButton.Label>{showRevisions ? t('detail.wiki.hideRevisions') : t('detail.wiki.revisions')}</HeroButton.Label>
                  </HeroButton>
                  {canManage ? (
                    <HeroButton size="sm" variant="danger-soft" isDisabled={deletingPage} onPress={confirmDeletePage}>
                      {deletingPage ? <Spinner size="sm" /> : <Ionicons name="trash-outline" size={15} color={theme.error} />}
                      <HeroButton.Label>{t('detail.wiki.delete')}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                </View>
              ) : null}
            </View>

            {editing ? (
              <View className="gap-3">
                <Input
                  value={editContent}
                  onChangeText={setEditContent}
                  placeholder={t('detail.wiki.contentPlaceholder')}
                  editable={!saving}
                  placeholderTextColor={theme.textMuted}
                  multiline
                  className="min-h-[160px] text-base"
                  style={{ color: theme.text, textAlignVertical: 'top' }}
                  accessibilityLabel={t('detail.wiki.editContentLabel')}
                />
                <Input
                  value={changeSummary}
                  onChangeText={setChangeSummary}
                  placeholder={t('detail.wiki.changeSummaryPlaceholder')}
                  editable={!saving}
                  placeholderTextColor={theme.textMuted}
                  className="text-base"
                  style={{ color: theme.text }}
                  accessibilityLabel={t('detail.wiki.changeSummaryPlaceholder')}
                />
                <HeroButton isDisabled={saving} onPress={() => void savePage()}>
                  {saving ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.wiki.save')}</HeroButton.Label>}
                </HeroButton>
              </View>
            ) : (
              <Text className="text-sm leading-6" style={{ color: theme.textSecondary }}>
                {stripHtml(selectedPage.content) || t('detail.wiki.emptyContent')}
              </Text>
            )}

            {showRevisions ? (
              <View className="gap-2 border-t pt-3" style={{ borderColor: theme.borderSubtle }}>
                <SectionTitle title={t('detail.wiki.revisions')} />
                {revisions.length === 0 ? (
                  <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.wiki.noRevisions')}</Text>
                ) : (
                  revisions.map((revision) => (
                    <Surface key={revision.id} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                        {[revision.editor?.name, formatDate(revision.created_at)].filter(Boolean).join(' - ') || t('detail.wiki.revisionFallback')}
                      </Text>
                      {revision.change_summary ? (
                        <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={2}>
                          {revision.change_summary}
                        </Text>
                      ) : null}
                      <Text className="text-xs leading-5" style={{ color: theme.textMuted }} numberOfLines={3}>
                        {stripHtml(revision.content) || t('detail.wiki.emptyContent')}
                      </Text>
                    </Surface>
                  ))
                )}
              </View>
            ) : null}
          </HeroCard.Body>
        </HeroCard>
      ) : null}
      {confirmDialog}
    </View>
  );
}

function GroupTaskAssigneePicker({
  groupId,
  initialMembers,
  selectedId,
  selectedMember,
  disabled,
  testIDPrefix,
  onSelect,
}: {
  groupId: number;
  initialMembers: GroupMemberListItem[];
  selectedId: number | null;
  selectedMember?: { id: number; name: string } | null;
  disabled: boolean;
  testIDPrefix: string;
  onSelect: (memberId: number | null) => void;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GroupMemberListItem[]>([]);
  const [chosenMember, setChosenMember] = useState<{ id: number; name: string } | null>(selectedMember ?? null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const requestVersionRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => () => { mountedRef.current = false; }, []);
  useEffect(() => {
    if (selectedId === null) setChosenMember(null);
    else if (selectedMember?.id === selectedId) setChosenMember(selectedMember);
  }, [selectedId, selectedMember]);

  const search = async (append = false) => {
    const cleanQuery = query.trim();
    if (cleanQuery.length < 2 || (append && (!hasMore || !cursor || isSearching))) return;
    const requestVersion = append ? requestVersionRef.current : ++requestVersionRef.current;
    setIsSearching(true);
    if (!append) {
      setHasSearched(true);
      setSearchError(null);
    }
    try {
      const response = await getGroupMembers(groupId, append ? cursor : null, { query: cleanQuery });
      if (!mountedRef.current || requestVersion !== requestVersionRef.current) return;
      const page = response.data ?? [];
      setResults((current) => append
        ? Array.from(new Map([...current, ...page].map((member) => [member.id, member])).values())
        : page);
      setCursor(response.meta?.cursor ?? null);
      setHasMore(Boolean(response.meta?.has_more));
    } catch (err) {
      if (!mountedRef.current || requestVersion !== requestVersionRef.current) return;
      setSearchError(describeApiError(err, t('detail.tasks.assigneeSearchError')));
    } finally {
      if (mountedRef.current && requestVersion === requestVersionRef.current) setIsSearching(false);
    }
  };

  const changeQuery = (value: string) => {
    requestVersionRef.current += 1;
    setQuery(value);
    setResults([]);
    setCursor(null);
    setHasMore(false);
    setHasSearched(false);
    setSearchError(null);
    setIsSearching(false);
  };
  const choose = (member: { id: number; name: string } | null) => {
    setChosenMember(member);
    onSelect(member?.id ?? null);
  };
  const baseMembers = hasSearched ? results : initialMembers;
  const visibleMembers = chosenMember && !baseMembers.some((member) => member.id === chosenMember.id)
    ? [chosenMember, ...baseMembers]
    : baseMembers;

  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap gap-2">
        <HeroButton size="sm" variant={selectedId === null ? 'primary' : 'secondary'} isDisabled={disabled} onPress={() => choose(null)}>
          <HeroButton.Label>{t('detail.tasks.unassigned')}</HeroButton.Label>
        </HeroButton>
        {visibleMembers.map((member) => (
          <HeroButton
            key={member.id}
            size="sm"
            variant={selectedId === member.id ? 'primary' : 'secondary'}
            isDisabled={disabled}
            testID={`${testIDPrefix}-member-${member.id}`}
            onPress={() => choose(member)}
          >
            <HeroButton.Label>{member.name}</HeroButton.Label>
          </HeroButton>
        ))}
      </View>
      <Input
        value={query}
        onChangeText={changeQuery}
        placeholder={t('detail.tasks.assigneeSearchPlaceholder')}
        accessibilityLabel={t('detail.tasks.assigneeSearchPlaceholder')}
        returnKeyType="search"
        editable={!disabled}
        testID={`${testIDPrefix}-search`}
        onSubmitEditing={() => void search()}
      />
      <HeroButton
        size="sm"
        variant="secondary"
        isDisabled={disabled || isSearching || query.trim().length < 2}
        testID={`${testIDPrefix}-search-button`}
        onPress={() => void search()}
      >
        {isSearching ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:search')}</HeroButton.Label>}
      </HeroButton>
      {searchError ? (
        <View className="gap-2" testID={`${testIDPrefix}-error`}>
          <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{searchError}</Text>
          <HeroButton size="sm" variant="secondary" isDisabled={disabled || isSearching} onPress={() => void search()}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}
      {hasSearched && !isSearching && !searchError && results.length === 0 ? (
        <Text className="text-sm" style={{ color: theme.textMuted }}>{t('common:noResults')}</Text>
      ) : null}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isSearching} onPress={() => void search(true)} testID={`${testIDPrefix}-load-more`} />
    </View>
  );
}

function GroupTasksPanel({
  groupId,
  canView,
  members,
}: {
  groupId: number;
  canView: boolean;
  members: GroupMemberListItem[];
}) {
  const { t } = useTranslation(['groups', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [statusFilter, setStatusFilter] = useState<GroupTaskStatus | 'all'>('all');
  const [tasks, setTasks] = useState<GroupTask[]>([]);
  const [stats, setStats] = useState<GroupTaskStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showComposer, setShowComposer] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<GroupTaskPriority>('medium');
  const [assignedTo, setAssignedTo] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState('');
  const [creating, setCreating] = useState(false);
  const [isRestoringTaskDraft, setIsRestoringTaskDraft] = useState(true);
  const [taskRecoveryError, setTaskRecoveryError] = useState<string | null>(null);
  const [pendingTaskOperation, setPendingTaskOperation] = useState<GroupTaskCreationOperation | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<number | null>(null);
  const memberOptions = Array.isArray(members) ? members : [];
  /* 🔴 Fifty tasks and then nothing, though the endpoint answers with a cursor.
     Audit 2026-09-07. */
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const loadVersionRef = useRef(0);
  const loadMorePendingRef = useRef(false);
  const taskRestoreVersionRef = useRef(0);

  const taskPageRef = useRef({ cursor, hasMore, statusFilter, isLoading });
  const [taskLoadError, setTaskLoadError] = useState<string | null>(null);
  taskPageRef.current = { cursor, hasMore, statusFilter, isLoading };

  const loadTasks = useCallback(async (append = false) => {
    if (!canView) return;
    if (append && (loadMorePendingRef.current || taskPageRef.current.isLoading || !taskPageRef.current.hasMore || !taskPageRef.current.cursor)) return;
    if (!append) { loadMorePendingRef.current = false; setIsLoadingMore(false); setTaskLoadError(null); }
    const requestVersion = append ? loadVersionRef.current : ++loadVersionRef.current;
    if (append) loadMorePendingRef.current = true;
    if (append) setIsLoadingMore(true); else setIsLoading(true);
    try {
      const [taskResult, statsResult] = await Promise.allSettled([
        getGroupTasks(groupId, { status: taskPageRef.current.statusFilter, cursor: append ? taskPageRef.current.cursor : null }),
        getGroupTaskStats(groupId),
      ]);
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      setStats(statsResult.status === 'fulfilled' ? statsResult.value.data : null);
      if (taskResult.status === 'rejected') throw taskResult.reason;
      const taskResponse = taskResult.value;
      const page = taskResponse.data ?? [];
      setTasks((previous) => (append ? Array.from(new Map([...previous, ...page].map((item) => [item.id, item])).values()) : page));
      setCursor(taskResponse.meta?.cursor ?? null);
      setHasMore(Boolean(taskResponse.meta?.has_more));
      if (statsResult.status === 'rejected') {
        showToast({ title: t('common:errors.refreshFailedTitle'), description: t('common:errors.refreshFailedSubtitle'), variant: 'warning' });
      }
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      if (!append) setTaskLoadError(describeApiError(err, t('detail.tasks.loadError')));
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, append ? t('detail.tasks.loadMoreError') : t('detail.tasks.loadError')),
        variant: 'danger',
      });
    } finally {
      if (append && requestVersion === loadVersionRef.current) loadMorePendingRef.current = false;
      if (isMountedRef.current && requestVersion === loadVersionRef.current) {
        if (append) setIsLoadingMore(false); else setIsLoading(false);
      }
    }
  // Keep loading tied to data inputs. The i18n function can change identity during test/runtime renders.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId, statusFilter]);

  useEffect(() => {
    setTasks([]);
    setCursor(null);
    setHasMore(false);
    void loadTasks();
  }, [loadTasks]);

  const restoreTaskDraft = useCallback(async () => {
    const version = ++taskRestoreVersionRef.current;
    setIsRestoringTaskDraft(true);
    setTaskRecoveryError(null);
    setPendingTaskOperation(null);
    if (!canView) {
      setIsRestoringTaskDraft(false);
      return;
    }
    try {
      const operation = await loadGroupTaskCreationOperation(groupId);
      if (!isMountedRef.current || version !== taskRestoreVersionRef.current) return;
      if (operation) {
        setPendingTaskOperation(operation);
        setTitle(operation.draft.title);
        setDescription(operation.draft.description);
        setPriority(operation.draft.priority);
        setAssignedTo(operation.draft.assignedTo);
        setDueDate(operation.draft.dueDate);
        setShowComposer(true);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== taskRestoreVersionRef.current) return;
      setTaskRecoveryError(describeApiError(err, t('detail.tasks.recoveryError')));
    } finally {
      if (isMountedRef.current && version === taskRestoreVersionRef.current) setIsRestoringTaskDraft(false);
    }
  // This recovery is scoped to the authenticated identity inside the durable store.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  useEffect(() => {
    void restoreTaskDraft();
    return () => { taskRestoreVersionRef.current += 1; };
  }, [restoreTaskDraft]);

  const cycleStatus = async (task: GroupTask) => {
    if (!beginMutation()) return;
    const nextStatus: GroupTaskStatus = task.status === 'todo' ? 'in_progress' : task.status === 'in_progress' ? 'done' : 'todo';
    setUpdatingTaskId(task.id);
    try {
      await updateGroupTask(task.id, { status: nextStatus });
      if (!isMountedRef.current) return;
      await loadTasks();
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupTask(task.id)).data;
          if (!isMountedRef.current) return;
          if (latest.status === nextStatus) {
            await loadTasks();
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.tasks.updateError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setUpdatingTaskId(null);
    }
  };

  const updateTaskFields = async (
    task: GroupTask,
    payload: Partial<Pick<GroupTask, 'assigned_to' | 'priority'>>,
  ) => {
    if (!beginMutation()) return;
    setUpdatingTaskId(task.id);
    try {
      await updateGroupTask(task.id, payload);
      if (!isMountedRef.current) return;
      await loadTasks();
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupTask(task.id)).data;
          if (!isMountedRef.current) return;
          const matches = Object.entries(payload).every(([key, value]) => latest[key as keyof GroupTask] === value);
          if (matches) {
            await loadTasks();
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.tasks.updateError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setUpdatingTaskId(null);
    }
  };

  const createTask = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.tasks.validation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const payload = {
      title: cleanTitle,
      description: description.trim() || null,
      status: 'todo' as const,
      priority,
      assigned_to: assignedTo,
      due_date: dueDate.trim() || null,
    };
    const intent = JSON.stringify({ groupId, ...payload });
    const draft = {
      title: cleanTitle,
      description: description.trim(),
      priority,
      assignedTo,
      dueDate: dueDate.trim(),
    };
    setCreating(true);
    let operation: GroupTaskCreationOperation | null = null;
    try {
      operation = await reserveGroupTaskCreationOperation(groupId, intent, draft);
      if (!isMountedRef.current) return;
      setPendingTaskOperation(operation);
      await createGroupTask(groupId, payload, operation.key);
      await completeGroupTaskCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingTaskOperation(null);
      setTitle('');
      setDescription('');
      setPriority('medium');
      setAssignedTo(null);
      setDueDate('');
      setShowComposer(false);
      await loadTasks();
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      let displayError = err;
      const definitelyRejected = err instanceof ApiResponseError
        && (err.operationOutcome === 'not_applied'
          || (err.status >= 400 && err.status < 500 && ![408, 409, 425, 429].includes(err.status)));
      if (operation && definitelyRejected) {
        try {
          await discardGroupTaskCreationOperation(operation);
          if (isMountedRef.current) setPendingTaskOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.tasks.createError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setCreating(false);
    }
  };

  const confirmDelete = (task: GroupTask) => {
    confirm({
      title: t('detail.tasks.deleteTitle'),
      message: t('detail.tasks.deleteMessage', { title: task.title }),
      confirmLabel: t('detail.tasks.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!beginMutation()) return;
        setUpdatingTaskId(task.id);
        try {
          await deleteGroupTask(task.id);
          if (!isMountedRef.current) return;
          await loadTasks();
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch (err) {
          if (err instanceof ApiResponseError && err.status === 0) {
            try {
              await getGroupTask(task.id);
            } catch (readError) {
              if (readError instanceof ApiResponseError && readError.status === 404 && isMountedRef.current) {
                await loadTasks();
                return;
              }
            }
          }
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.tasks.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setUpdatingTaskId(null);
        }
      },
    });
  };

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.tasks.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-3 p-4">
          <View className="flex-row items-start justify-between gap-3">
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t('detail.tasks.title')}
              </Text>
              <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('detail.tasks.subtitle')}
              </Text>
            </View>
            <HeroButton testID="group-task-composer-toggle" size="sm" variant={showComposer ? 'secondary' : 'primary'} isDisabled={creating || isRestoringTaskDraft || Boolean(taskRecoveryError)} onPress={() => setShowComposer((value) => !value)}>
              <HeroButton.Label>{showComposer ? t('common:buttons.cancel') : t('detail.tasks.newTask')}</HeroButton.Label>
            </HeroButton>
          </View>

          {taskRecoveryError ? (
            <View className="gap-2" testID="group-task-recovery-error">
              <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.error }}>{taskRecoveryError}</Text>
              <HeroButton size="sm" variant="secondary" isDisabled={isRestoringTaskDraft} onPress={() => void restoreTaskDraft()}>
                {isRestoringTaskDraft ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>}
              </HeroButton>
            </View>
          ) : null}

          {pendingTaskOperation ? (
            <Text className="text-sm" style={{ color: theme.textSecondary }}>
              {t('detail.tasks.recoveryNotice')}
            </Text>
          ) : null}

          {stats ? (
            <View className="flex-row flex-wrap gap-2">
              {(['total', 'todo', 'in_progress', 'done', 'overdue'] as const).map((key) => (
                <Chip key={key} size="sm" variant="secondary" color={key === 'overdue' && stats.overdue > 0 ? 'danger' : key === 'done' ? 'success' : 'default'}>
                  <Chip.Label>{t(`detail.tasks.stats.${key}`, { count: stats[key] })}</Chip.Label>
                </Chip>
              ))}
            </View>
          ) : null}

          <View className="flex-row flex-wrap gap-2">
            {(['all', 'todo', 'in_progress', 'done'] as const).map((status) => (
              <HeroButton
                key={status}
                size="sm"
                variant={statusFilter === status ? 'primary' : 'secondary'}
                onPress={() => setStatusFilter(status)}
              >
                <HeroButton.Label>{t(`detail.tasks.filters.${status}`)}</HeroButton.Label>
              </HeroButton>
            ))}
          </View>

          {showComposer ? (
            <View className="gap-3">
              <Input
                value={title}
                onChangeText={setTitle}
                placeholder={t('detail.tasks.titlePlaceholder')}
                editable={!creating && !pendingTaskOperation}
                placeholderTextColor={theme.textMuted}
                className="text-base"
                style={{ color: theme.text }}
                accessibilityLabel={t('detail.tasks.titlePlaceholder')}
              />
              <Input
                value={description}
                onChangeText={setDescription}
                placeholder={t('detail.tasks.descriptionPlaceholder')}
                editable={!creating && !pendingTaskOperation}
                placeholderTextColor={theme.textMuted}
                multiline
                className="min-h-[88px] text-base"
                style={{ color: theme.text, textAlignVertical: 'top' }}
                accessibilityLabel={t('detail.tasks.descriptionPlaceholder')}
              />
              <Input
                value={dueDate}
                onChangeText={setDueDate}
                placeholder={t('detail.tasks.dueDatePlaceholder')}
                editable={!creating && !pendingTaskOperation}
                placeholderTextColor={theme.textMuted}
                className="text-base"
                style={{ color: theme.text }}
                accessibilityLabel={t('detail.tasks.dueDatePlaceholder')}
              />
              <View className="gap-2">
                <Text className="text-xs font-semibold uppercase" style={{ color: theme.textMuted }}>
                  {t('detail.tasks.priorityLabel')}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {(['low', 'medium', 'high', 'urgent'] as GroupTaskPriority[]).map((value) => (
                    <HeroButton key={value} size="sm" variant={priority === value ? 'primary' : 'secondary'} isDisabled={creating || Boolean(pendingTaskOperation)} onPress={() => setPriority(value)}>
                      <HeroButton.Label>{t(`detail.tasks.priority.${value}`)}</HeroButton.Label>
                    </HeroButton>
                  ))}
                </View>
              </View>
              <View className="gap-2">
                <Text className="text-xs font-semibold uppercase" style={{ color: theme.textMuted }}>
                  {t('detail.tasks.assigneeLabel')}
                </Text>
                <GroupTaskAssigneePicker
                  groupId={groupId}
                  initialMembers={memberOptions}
                  selectedId={assignedTo}
                  selectedMember={memberOptions.find((member) => member.id === assignedTo) ?? null}
                  disabled={creating || Boolean(pendingTaskOperation)}
                  testIDPrefix="group-task-create-assignee"
                  onSelect={setAssignedTo}
                />
              </View>
              <HeroButton isDisabled={creating} onPress={() => void createTask()}>
                {creating ? <Spinner size="sm" /> : <HeroButton.Label>{t('detail.tasks.create')}</HeroButton.Label>}
              </HeroButton>
            </View>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {isLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : taskLoadError ? (
        <ErrorState title={t('detail.tasks.loadError')} subtitle={taskLoadError} onRetry={() => void loadTasks()} testID="group-tasks-load-error" />
      ) : tasks.length === 0 ? (
        <EmptyCard icon="checkbox-outline" message={t('detail.tasks.empty')} />
      ) : (
        tasks.map((task) => (
          <HeroCard key={task.id} className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-start gap-3">
                {task.can_update_status ? (
                  <HeroButton
                    size="sm"
                    variant={task.status === 'done' ? 'primary' : 'secondary'}
                    isDisabled={updatingTaskId === task.id}
                    testID={`group-task-status-${task.id}`}
                    onPress={() => void cycleStatus(task)}
                    accessibilityLabel={t(`detail.tasks.status.${task.status}`)}
                  >
                    {updatingTaskId === task.id ? <Spinner size="sm" /> : <Ionicons name={task.status === 'done' ? 'checkmark-outline' : task.status === 'in_progress' ? 'time-outline' : 'ellipse-outline'} size={16} color={theme.text} />}
                  </HeroButton>
                ) : (
                  <View className="size-10 items-center justify-center" accessible={false}>
                    <Ionicons name={task.status === 'done' ? 'checkmark-outline' : task.status === 'in_progress' ? 'time-outline' : 'ellipse-outline'} size={16} color={theme.textMuted} />
                  </View>
                )}
                <View className="min-w-0 flex-1 gap-2">
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: task.status === 'done' ? theme.textMuted : theme.text }}>
                      {task.title}
                    </Text>
                    <Chip size="sm" variant="secondary" color={task.priority === 'urgent' ? 'danger' : task.priority === 'high' ? 'warning' : 'default'}>
                      <Chip.Label>{t(`detail.tasks.priority.${task.priority}`)}</Chip.Label>
                    </Chip>
                  </View>
                  {task.description ? (
                    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={3}>
                      {task.description}
                    </Text>
                  ) : null}
                  <Text className="text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>
                    {[
                      t(`detail.tasks.status.${task.status}`),
                      task.assignee?.name,
                      task.due_date ? t('detail.tasks.dueDate', { date: formatDate(task.due_date) ?? task.due_date }) : null,
                    ].filter(Boolean).join(' - ')}
                  </Text>
                </View>
                {task.can_delete ? (
                  <HeroButton
                    size="sm"
                    variant="danger-soft"
                    isDisabled={updatingTaskId === task.id}
                    testID={`group-task-delete-${task.id}`}
                    onPress={() => confirmDelete(task)}
                  >
                    <HeroButton.Label>{t('detail.tasks.delete')}</HeroButton.Label>
                  </HeroButton>
                ) : null}
              </View>
              {task.can_edit ? (
                <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3" testID={`group-task-edit-${task.id}`}>
                  <View className="gap-2">
                    <Text className="text-xs font-semibold uppercase" style={{ color: theme.textMuted }}>
                      {t('detail.tasks.quickPriority')}
                    </Text>
                    <View className="flex-row flex-wrap gap-2">
                      {(['low', 'medium', 'high', 'urgent'] as GroupTaskPriority[]).map((value) => (
                        <HeroButton
                          key={value}
                          size="sm"
                          variant={task.priority === value ? 'primary' : 'secondary'}
                          isDisabled={updatingTaskId === task.id}
                          onPress={() => void updateTaskFields(task, { priority: value })}
                        >
                          <HeroButton.Label>{t(`detail.tasks.priority.${value}`)}</HeroButton.Label>
                        </HeroButton>
                      ))}
                    </View>
                  </View>
                  <View className="gap-2">
                    <Text className="text-xs font-semibold uppercase" style={{ color: theme.textMuted }}>
                      {t('detail.tasks.quickAssignee')}
                    </Text>
                    <GroupTaskAssigneePicker
                      groupId={groupId}
                      initialMembers={memberOptions}
                      selectedId={task.assigned_to}
                      selectedMember={task.assignee ?? memberOptions.find((member) => member.id === task.assigned_to) ?? null}
                      disabled={updatingTaskId === task.id}
                      testIDPrefix={`group-task-assignee-${task.id}`}
                      onSelect={(memberId) => void updateTaskFields(task, { assigned_to: memberId })}
                    />
                  </View>
                </Surface>
              ) : null}
            </HeroCard.Body>
          </HeroCard>
        ))
      )}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={() => void loadTasks(true)} testID="group-tasks-load-more" />
      {confirmDialog}
    </View>
  );
}

function GroupAnalyticsPanel({ groupId, canView }: { groupId: number; canView: boolean }) {
  const readable = useReadableColour();
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [days, setDays] = useState(30);
  const [dashboard, setDashboard] = useState<GroupAnalyticsDashboard | null>(null);
  const [retention, setRetention] = useState<GroupAnalyticsRetentionCohort[]>([]);
  const [comparative, setComparative] = useState<GroupAnalyticsComparative | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const loadAnalytics = useCallback(async () => {
    if (!canView) return;
    setIsLoading(true);
    try {
      const [response, retentionResponse, comparativeResponse] = await Promise.all([
        getGroupAnalytics(groupId, days),
        getGroupAnalyticsRetention(groupId, 6),
        getGroupAnalyticsComparative(groupId),
      ]);
      setDashboard(response.data);
      setRetention(retentionResponse.data);
      setComparative(comparativeResponse.data);
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.analytics.loadError')), variant: 'danger' });
    } finally {
      setIsLoading(false);
    }
    // Keep loading tied to data inputs. The i18n function can change identity during test/runtime renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, days, groupId]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.analytics.adminOnly')} />;
  }

  const overview = dashboard?.overview;
  const engagement = dashboard?.engagement.summary;
  const latestGrowth = dashboard?.member_growth.at(-1);
  const latestEngagement = dashboard?.engagement.timeline.at(-1);
  const activity = dashboard?.activity_breakdown;
  const latestRetention = retention.at(-1);

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-4 p-4">
          <View className="flex-row items-start gap-3">
            <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
              <Ionicons name="analytics-outline" size={23} color={primary} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t('detail.analytics.title')}
              </Text>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('detail.analytics.subtitle')}
              </Text>
            </View>
          </View>

          <View className="flex-row flex-wrap gap-2">
            {[7, 30, 90].map((value) => (
              <HeroButton key={value} size="sm" variant={days === value ? 'primary' : 'secondary'} onPress={() => setDays(value)}>
                <HeroButton.Label>{t(`detail.analytics.days.${value}`)}</HeroButton.Label>
              </HeroButton>
            ))}
          </View>
        </HeroCard.Body>
      </HeroCard>

      {isLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : !dashboard ? (
        <EmptyCard icon="analytics-outline" message={t('detail.analytics.empty')} />
      ) : (
        <>
          <View className="flex-row flex-wrap gap-3">
            <StatTile label={t('detail.analytics.metrics.members')} value={formatMetric(overview?.total_members)} tone={primary} theme={theme} />
            <StatTile label={t('detail.analytics.metrics.activeMembers')} value={formatMetric(engagement?.active_members)} tone={theme.success} theme={theme} />
            <StatTile
              label={t('detail.analytics.metrics.participation')}
              value={formatMetric((engagement?.participation_rate ?? 0) / 100, { style: 'percent', maximumFractionDigits: 0 })}
              tone="#f59e0b"
              theme={theme}
            />
            <StatTile label={t('detail.analytics.metrics.postsPerDay')} value={formatMetric(engagement?.avg_posts_per_day, { maximumFractionDigits: 1 })} tone="#0ea5e9" theme={theme} />
          </View>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.activity')} />
              <View className="flex-row flex-wrap gap-2">
                {(['discussions', 'posts', 'events', 'files', 'member_joins'] as const).map((key) => (
                  <Chip key={key} size="sm" variant="secondary" color="default">
                    <Chip.Label>{t(`detail.analytics.breakdown.${key}`, { count: activity?.[key] ?? 0 })}</Chip.Label>
                  </Chip>
                ))}
              </View>
              <View className="gap-2">
                <Text className="text-sm" style={{ color: theme.textSecondary }}>
                  {t('detail.analytics.latestGrowth', {
                    count: latestGrowth?.new_members ?? 0,
                    total: latestGrowth?.total_members ?? overview?.total_members ?? 0,
                  })}
                </Text>
                <Text className="text-sm" style={{ color: theme.textSecondary }}>
                  {t('detail.analytics.latestEngagement', {
                    posts: latestEngagement?.posts ?? 0,
                    discussions: latestEngagement?.discussions ?? 0,
                    active: latestEngagement?.active_members ?? 0,
                  })}
                </Text>
              </View>
            </HeroCard.Body>
          </HeroCard>

          <View className="flex-row flex-wrap gap-3">
            <StatTile
              label={t('detail.analytics.metrics.retention')}
              value={formatMetric((latestRetention?.retention_rate ?? 0) / 100, { style: 'percent', maximumFractionDigits: 0 })}
              tone="#14b8a6"
              theme={theme}
            />
            <StatTile
              label={t('detail.analytics.metrics.rank')}
              value={comparative ? t('detail.analytics.rankValue', { rank: comparative.rank, total: comparative.total_groups }) : '-'}
              tone="#a855f7"
              theme={theme}
            />
          </View>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.retention')} />
              {retention.length === 0 ? (
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.analytics.noRetention')}</Text>
              ) : (
                retention.slice(-6).map((cohort) => (
                  <Surface key={cohort.month} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                    <View className="flex-row items-center justify-between gap-3">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{cohort.month}</Text>
                      <Text className="text-sm font-semibold" style={{ color: readable(primary) }}>
                        {formatMetric((cohort.retention_rate ?? 0) / 100, { style: 'percent', maximumFractionDigits: 0 })}
                      </Text>
                    </View>
                    <Text className="text-xs" style={{ color: theme.textSecondary }}>
                      {t('detail.analytics.retentionDetail', { joined: cohort.joined, active: cohort.still_active })}
                    </Text>
                  </Surface>
                ))
              )}
            </HeroCard.Body>
          </HeroCard>

          {comparative ? (
            <HeroCard className="rounded-panel p-0">
              <HeroCard.Body className="gap-3 p-4">
                <SectionTitle title={t('detail.analytics.comparative')} />
                <View className="flex-row flex-wrap gap-2">
                  <Chip size="sm" variant="secondary" color="default">
                    <Chip.Label>{t('detail.analytics.comparison.members', { count: comparative.group_members })}</Chip.Label>
                  </Chip>
                  <Chip size="sm" variant="secondary" color="default">
                    <Chip.Label>{t('detail.analytics.comparison.average', { count: comparative.avg_members })}</Chip.Label>
                  </Chip>
                  <Chip size="sm" variant="secondary" color="default">
                    <Chip.Label>{t('detail.analytics.comparison.percentile', { count: comparative.percentile })}</Chip.Label>
                  </Chip>
                </View>
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.contributors')} />
              {dashboard.top_contributors.length === 0 ? (
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.analytics.noContributors')}</Text>
              ) : (
                dashboard.top_contributors.slice(0, 5).map((contributor) => (
                  <View key={contributor.user_id} className="flex-row items-center gap-3">
                    <Avatar uri={contributor.avatar_url ?? undefined} name={contributor.name} size={38} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                        {contributor.name}
                      </Text>
                      <Text className="text-xs" style={{ color: theme.textSecondary }}>
                        {t('detail.analytics.postCount', { count: contributor.post_count })}
                      </Text>
                    </View>
                  </View>
                ))
              )}
            </HeroCard.Body>
          </HeroCard>

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle title={t('detail.analytics.content')} />
              {dashboard.content_performance.length === 0 ? (
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.analytics.noContent')}</Text>
              ) : (
                dashboard.content_performance.slice(0, 5).map((item) => (
                  <Surface key={item.id} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                    <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                      {item.title}
                    </Text>
                    <Text className="text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>
                      {[
                        item.author_name,
                        formatDate(item.created_at),
                        t('detail.analytics.replies', { count: item.reply_count }),
                        t('detail.analytics.participants', { count: item.unique_participants }),
                      ].filter(Boolean).join(' - ')}
                    </Text>
                  </Surface>
                ))
              )}
            </HeroCard.Body>
          </HeroCard>
        </>
      )}
    </View>
  );
}

function GroupMarketplacePanel({ groupId, canView }: { groupId: number; canView: boolean }) {
  const { t } = useTranslation(['groups', 'marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [selectedCategory, setSelectedCategory] = useState<number | null>(null);
  const [items, setItems] = useState<MarketplaceListingItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statsApi = useApi(() => getGroupMarketplaceStats(groupId), [groupId], { enabled: canView });
  const stats = statsApi.data?.data;

  const loadListings = useCallback(async (append = false, categoryId = selectedCategory) => {
    if (!canView) return;
    if (append) setIsLoadingMore(true);
    else setIsLoading(true);
    setError(null);

    try {
      const response = await getGroupMarketplaceListings(groupId, {
        category_id: categoryId,
        cursor: append ? cursor : null,
        limit: 20,
        sort: 'newest',
      });
      setCursor(marketplaceNextCursor(response));
      setHasMore(marketplaceHasMore(response));
      setItems((current) => append ? [...current, ...response.data] : response.data);
    } catch (err) {
      if (!append) setError(err instanceof Error ? err.message : t('detail.marketplace.loadFailed'));
      else showToast({ title: t('common:errors.alertTitle'), description: t('detail.marketplace.loadMoreFailed'), variant: 'danger' });
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [canView, cursor, groupId, selectedCategory, showToast, t]);

  useEffect(() => {
    void loadListings(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, selectedCategory, canView]);

  function chooseCategory(category: MarketplaceCategory | null) {
    setCursor(null);
    setSelectedCategory(category?.id ?? null);
  }

  async function toggleSave(item: MarketplaceListingItem) {
    const nextSaved = !item.is_saved;
    setItems((current) => current.map((listing) => listing.id === item.id ? { ...listing, is_saved: nextSaved } : listing));
    try {
      if (nextSaved) await saveMarketplaceListing(item.id);
      else await unsaveMarketplaceListing(item.id);
    } catch (err) {
      setItems((current) => current.map((listing) => listing.id === item.id ? item : listing));
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('marketplace:common.save_failed')), variant: 'danger' });
    }
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.marketplace.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-4 p-4">
          <View className="flex-row items-start gap-3">
            <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
              <Ionicons name="bag-handle-outline" size={23} color={primary} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>{t('detail.marketplace.title')}</Text>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('detail.marketplace.subtitle')}</Text>
            </View>
          </View>

          {stats ? (
            <View className="flex-row flex-wrap gap-2">
              <StatusChip icon="cube-outline" label={t('detail.marketplace.active', { count: stats.active_listings ?? 0 })} color={primary} />
              <StatusChip icon="pricetag-outline" label={t('detail.marketplace.total', { count: stats.total_listed ?? 0 })} color={theme.success} />
              <StatusChip icon="people-outline" label={t('detail.marketplace.sellers', { count: stats.total_sellers ?? 0 })} color={theme.textMuted} />
            </View>
          ) : statsApi.isLoading ? <Spinner size="sm" /> : null}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-2">
            <HeroButton size="sm" variant={selectedCategory === null ? 'primary' : 'secondary'} onPress={() => chooseCategory(null)}>
              <HeroButton.Label>{t('marketplace:filters.allCategories')}</HeroButton.Label>
            </HeroButton>
            {(stats?.categories ?? []).map((category) => (
              <HeroButton key={category.id} size="sm" variant={selectedCategory === category.id ? 'primary' : 'secondary'} onPress={() => chooseCategory(category)}>
                <HeroButton.Label>{category.name}</HeroButton.Label>
              </HeroButton>
            ))}
          </ScrollView>

          <HeroButton variant="secondary" onPress={() => router.push({ pathname: '/(modals)/new-marketplace-listing', params: { group_id: String(groupId) } } as never)}>
            <Ionicons name="add-outline" size={16} color={primary} />
            <HeroButton.Label>{t('detail.marketplace.sellToGroup')}</HeroButton.Label>
          </HeroButton>
        </HeroCard.Body>
      </HeroCard>

      {isLoading ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="min-h-[140px] items-center justify-center">
            <Spinner size="md" />
          </HeroCard.Body>
        </HeroCard>
      ) : items.length === 0 ? (
        <EmptyCard icon="bag-handle-outline" message={error ?? t('detail.marketplace.empty')} />
      ) : (
        <>
          {items.map((item) => (
            <MarketplaceListingCard
              key={item.id}
              item={item}
              onPress={() => router.push({ pathname: '/(modals)/marketplace-detail', params: { id: String(item.id) } } as never)}
              onSavePress={() => void toggleSave(item)}
            />
          ))}
          {hasMore ? (
            <HeroButton variant="secondary" isDisabled={isLoadingMore} onPress={() => void loadListings(true)}>
              {isLoadingMore ? <Spinner size="sm" /> : <HeroButton.Label>{t('marketplace:loadMore')}</HeroButton.Label>}
            </HeroButton>
          ) : null}
        </>
      )}
    </View>
  );
}

export default withRouteGate(GroupDetailScreen, 'group-detail');
