// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import i18n from 'i18next';
import { api, ApiResponseError } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';
import { Platform } from 'react-native';

export interface GroupMember {
  id: number;
  name: string;
  avatar_url: string | null;
}

/** `secret` = not listed: only its members, its owner and the community's admins see it. */
export type GroupVisibility = 'public' | 'private' | 'secret';

/** What the server says the signed-in member may do in a group. */
export interface GroupViewerCapabilities {
  can_join: boolean;
  can_leave: boolean;
  can_cancel_request: boolean;
  can_invite: boolean;
  can_manage_members: boolean;
  can_manage_admins: boolean;
  can_delete: boolean;
}

export interface GroupViewerMembership {
  /** none | invited | pending | active | banned */
  status?: string | null;
  role?: string | null;
  is_admin?: boolean;
  capabilities?: Partial<GroupViewerCapabilities>;
}

export interface GroupTypeRef {
  id: number;
  name: string;
  color: string | null;
}

export interface Group {
  id: number;
  name: string;
  description: string | null;
  visibility: GroupVisibility;
  /** active | pending_review | dormant | archived | rejected */
  status?: string | null;
  /** Not sent by the server, which sends `cover_image_url`; kept for older cached answers. */
  cover_image?: string | null;
  cover_image_url?: string | null;
  image_url?: string | null;
  /** Screen-reader description of the group picture (image_url); null when none was written. */
  image_alt?: string | null;
  /** Screen-reader description of the cover photo; null when none was written. */
  cover_image_alt?: string | null;
  is_featured: boolean;
  member_count: number;
  /** Never sent by the server: do not show a count that is not there (it read "0 posts" on every group). */
  posts_count?: number;
  /** Sent as { id, name, color } by GroupService::enrichGroupData (Sentry NEXUS-MOBILE-9). */
  type?: GroupTypeRef | string | null;
  viewer_membership?: GroupViewerMembership | null;
  is_member: boolean;
  owner_id?: number | null;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  federated_visibility?: 'none' | 'listed' | 'joinable' | string | null;
  parent_id?: number | null;
  has_children?: boolean;
  created_at: string;
  /** Only for groups whose members this member may see. */
  recent_members?: GroupMember[];
}

export interface GroupDetail extends Group {
  long_description?: string | null;
  /**
   * 🔴 NOT sent by `GET /v2/groups/{id}` — measured 2026-08-24. It was declared required,
   * and the detail screen guards with `group.admin ? …`, so the "Admin" section of every
   * group page simply never rendered: a member could not see who runs their own group. The
   * server does send `creator` (id, name, avatar) and `owner_id`, so the screen now falls
   * back to `creator` and the field stays optional here.
   */
  admin?: GroupMember | null;
  creator?: GroupMember | null;
  tags?: string[];
  sub_groups?: GroupSubgroup[];
}

export interface GroupSubgroup {
  id: number;
  name: string;
  description: string | null;
  image_url: string | null;
  visibility: GroupVisibility;
  member_count: number;
  type_id: number | null;
  parent_id: number;
}

export type GroupNotificationFrequency = 'instant' | 'digest' | 'muted';

export interface GroupNotificationPreferences {
  frequency: GroupNotificationFrequency;
  email_enabled: boolean;
  push_enabled: boolean;
  updated_at: string | null;
}

export interface GroupChatroom {
  id: number;
  group_id: number;
  name: string;
  description: string | null;
  category: string | null;
  is_default: boolean;
  is_private: boolean;
  created_by: number;
  created_at: string | null;
}

export interface GroupChatroomMessage {
  id: number;
  body: string;
  user_id: number;
  author: GroupMember;
  created_at: string | null;
  updated_at: string | null;
}

export interface GroupChatroomMessagesResponse extends GroupCollectionResponse<GroupChatroomMessage> {}

export type GroupChallengeMetric = 'posts' | 'discussions' | 'members' | 'files';
export type GroupChallengeReward = 0 | 25 | 50 | 100;
export type GroupChallengeStatus = 'active' | 'completed' | 'expired' | 'cancelled';

export interface GroupChallenge {
  id: number;
  group_id: number;
  title: string;
  description: string;
  metric: GroupChallengeMetric;
  target_value: number;
  current_value: number;
  reward_xp: GroupChallengeReward;
  status: GroupChallengeStatus;
  progress_percentage: number;
  starts_at: string;
  ends_at: string;
  completed_at: string | null;
  creator: { id: number; name: string; avatar_url: string | null };
  created_at: string;
  updated_at: string;
}

export type GroupScheduledPostType = 'discussion' | 'announcement';
export type GroupScheduledPostRecurrence = 'daily' | 'weekly' | 'monthly';

export interface GroupScheduledPost {
  id: number;
  tenant_id: number;
  group_id: number;
  user_id: number;
  post_type: GroupScheduledPostType;
  title: string;
  content: string;
  scheduled_at: string;
  is_recurring: boolean | 0 | 1;
  recurrence_pattern: GroupScheduledPostRecurrence | null;
  status: 'scheduled' | 'processing';
  author_name: string;
}

export interface GroupWelcomeConfig {
  enabled: boolean;
  message: string;
}

export interface GroupMemberListItem extends GroupMember {
  role: 'owner' | 'admin' | 'member' | string;
  joined_at: string | null;
  capabilities?: {
    can_change_role: boolean;
    can_remove: boolean;
  };
}

export interface GroupDiscussion {
  id: number;
  title: string;
  author: GroupMember;
  reply_count: number;
  is_pinned: boolean;
  created_at: string | null;
  last_reply_at: string | null;
}

/** One reply inside a discussion thread. */
export interface GroupDiscussionMessage {
  id: number;
  content: string;
  author: GroupMember;
  is_own: boolean;
  created_at: string | null;
}

/**
 * A discussion opened for reading: the opening post plus a page of replies.
 *
 * The opening post's body lives on `discussion.content` — the list endpoint does not
 * return it, which is why the thread has to be fetched separately.
 */
export interface GroupDiscussionThreadResponse {
  data: {
    discussion: GroupDiscussion & { content: string };
    messages: GroupDiscussionMessage[];
  };
  meta: {
    cursor: string | null;
    per_page?: number;
    has_more: boolean;
  };
}

export interface GroupAnnouncement {
  id: number;
  title: string;
  content: string;
  is_pinned: boolean;
  priority: number;
  is_expired: boolean;
  author: GroupMember;
  created_at: string | null;
  updated_at: string | null;
  expires_at: string | null;
}

export interface GroupFileItem {
  id: number;
  group_id: number;
  file_name: string;
  file_path?: string | null;
  file_type: string;
  file_size: number;
  uploaded_by: number;
  uploader_name?: string | null;
  uploader_avatar?: string | null;
  folder?: string | null;
  description?: string | null;
  download_count?: number;
  capabilities?: {
    can_download: boolean;
    can_delete: boolean;
  };
  created_at: string | null;
}

export interface GroupQuestionAuthor {
  id: number;
  name: string;
  avatar?: string | null;
  avatar_url?: string | null;
}

export interface GroupQuestion {
  id: number;
  group_id?: number;
  title: string;
  body: string | null;
  vote_count: number;
  user_vote: 1 | -1 | 0;
  answer_count: number;
  has_accepted_answer: boolean;
  is_closed?: boolean;
  author: GroupQuestionAuthor;
  created_at: string | null;
}

export interface GroupAnswer {
  id: number;
  question_id: number;
  body: string;
  vote_count: number;
  user_vote: 1 | -1 | 0;
  is_accepted: boolean;
  author: GroupQuestionAuthor;
  created_at: string | null;
}

export interface GroupQuestionDetail extends GroupQuestion {
  answers: GroupAnswer[];
}

export interface GroupWikiAuthor {
  id: number | null;
  name: string | null;
}

export interface GroupWikiPage {
  id: number;
  title: string;
  slug: string;
  parent_id: number | null;
  sort_order: number;
  is_published: boolean;
  created_by?: number;
  last_edited_by?: number | null;
  author?: GroupWikiAuthor | null;
  created_at?: string | null;
  updated_at: string | null;
}

export interface GroupWikiPageDetail extends GroupWikiPage {
  content: string;
}

export interface GroupWikiRevision {
  id: number;
  content: string;
  change_summary?: string | null;
  created_at?: string | null;
  editor?: {
    id: number | null;
    name: string | null;
  } | null;
}

export type GroupTaskStatus = 'todo' | 'in_progress' | 'done';
export type GroupTaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface GroupTask {
  id: number;
  group_id: number;
  title: string;
  description: string | null;
  status: GroupTaskStatus;
  priority: GroupTaskPriority;
  assigned_to: number | null;
  due_date: string | null;
  created_at: string | null;
  updated_at?: string | null;
  can_update_status?: boolean;
  can_edit?: boolean;
  can_delete?: boolean;
  assignee?: {
    id: number;
    name: string;
    avatar_url?: string | null;
  } | null;
}

export interface GroupTaskStats {
  total: number;
  todo: number;
  in_progress: number;
  done: number;
  overdue: number;
}

export type GroupMediaType = 'image' | 'video';

export interface GroupMediaItem {
  id: number;
  file_path?: string | null;
  url: string | null;
  type: GroupMediaType;
  thumbnail_url?: string | null;
  caption?: string | null;
  /**
   * The uploader's file name. Sent by the server but never used as a screen-reader label —
   * "IMG_0042.jpg" describes nothing. The caption, or a generic label, is read instead.
   */
  original_name?: string | null;
  file_size?: number | null;
  uploaded_by: number | null;
  uploader_name?: string | null;
  created_at: string | null;
  capabilities?: { can_delete?: boolean };
}

export interface GroupAnalyticsOverview {
  total_members: number;
  total_discussions: number;
  total_posts: number;
  total_events: number;
  total_files: number;
  pending_requests: number;
  created_at?: string | null;
  visibility?: string | null;
}

export interface GroupAnalyticsGrowthPoint {
  date: string;
  new_members: number;
  total_members: number;
}

export interface GroupAnalyticsEngagementPoint {
  date: string;
  posts: number;
  discussions: number;
  active_members: number;
}

export interface GroupAnalyticsEngagement {
  timeline: GroupAnalyticsEngagementPoint[];
  summary: {
    total_members: number;
    active_members: number;
    participation_rate: number;
    avg_posts_per_day: number;
  };
}

export interface GroupAnalyticsContributor {
  user_id: number;
  name: string;
  avatar_url?: string | null;
  post_count: number;
}

export interface GroupAnalyticsContentItem {
  id: number;
  title: string;
  created_at?: string | null;
  author_name?: string | null;
  reply_count: number;
  unique_participants: number;
}

export interface GroupAnalyticsActivityBreakdown {
  discussions: number;
  posts: number;
  events: number;
  files: number;
  member_joins: number;
  total: number;
}

export interface GroupAnalyticsRetentionCohort {
  month: string;
  joined: number;
  still_active: number;
  retention_rate: number;
}

export interface GroupAnalyticsComparative {
  group_members: number;
  avg_members: number;
  percentile: number;
  total_groups: number;
  rank: number;
}

export interface GroupAnalyticsDashboard {
  overview: GroupAnalyticsOverview;
  member_growth: GroupAnalyticsGrowthPoint[];
  engagement: GroupAnalyticsEngagement;
  top_contributors: GroupAnalyticsContributor[];
  content_performance: GroupAnalyticsContentItem[];
  activity_breakdown: GroupAnalyticsActivityBreakdown;
}

export interface GroupTemplate {
  id: number;
  name: string;
  description?: string | null;
  icon?: string | null;
  default_visibility?: GroupVisibility | string | null;
  default_type_id?: number | null;
}

export interface GroupParentCandidate {
  id: number;
  name: string;
  parent_id: number | null;
}

/** The community's own limits. Any of them may be missing from an older server. */
export interface GroupFormLimits {
  name_min?: number;
  name_max?: number;
  description_min?: number;
  description_max?: number;
  location_max?: number;
}

export interface GroupFormCapabilities {
  templates: GroupTemplate[];
  parentCandidates: GroupParentCandidate[];
  canSelectParent: boolean;
  /** False only when the server says this member may not start a group; undefined = not said. */
  canCreate?: boolean;
  /** The community's active group types, in the order its admins chose. */
  groupTypes?: GroupTypeRef[];
  /** The privacy choices this community allows; undefined = not said. */
  allowedVisibility?: GroupVisibility[];
  limits?: GroupFormLimits;
}

export interface GroupsResponse {
  data: Group[];
  meta: {
    has_more: boolean;
    cursor: string | null;
  };
}

export interface GroupCollectionResponse<T> {
  data: T[];
  meta: {
    has_more: boolean;
    cursor: string | null;
    per_page?: number;
  };
}

export interface GroupAnnouncementsResponse {
  data: {
    items: GroupAnnouncement[];
    cursor: string | null;
    has_more: boolean;
  };
}

export interface GroupFilesResponse {
  data: {
    items: GroupFileItem[];
    cursor: string | null;
    has_more: boolean;
  };
}

export interface GroupQuestionsResponse {
  data: {
    items: GroupQuestion[];
    cursor: string | null;
    has_more: boolean;
  };
}

export interface GroupWikiPagesResponse {
  data: GroupWikiPage[];
}

export type GroupTasksResponse = GroupCollectionResponse<GroupTask>;

export interface GroupMediaResponse {
  data: {
    items: GroupMediaItem[];
    cursor: string | null;
    has_more: boolean;
  };
}

export interface CreateGroupAnnouncementPayload {
  title: string;
  content: string;
  is_pinned?: boolean;
}

export interface CreateGroupPayload {
  name: string;
  description?: string;
  visibility?: GroupVisibility;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  federated_visibility?: 'none' | 'listed' | 'joinable';
  parent_id?: number | null;
  type_id?: number | null;
  /** Create only: the server applies the template's features and welcome message. */
  template_id?: number;
  idempotency_key?: string;
}

/**
 * GET /api/v2/groups — list groups for the current tenant (cursor-based pagination).
 * Optionally filter by search query or visibility.
 */
export function getGroups(
  cursor: string | null,
  params?: { search?: string; visibility?: string; memberUserId?: number; typeId?: number },
): Promise<GroupsResponse> {
  const query: Record<string, string> = { per_page: '20' };
  if (cursor) query['cursor'] = cursor;
  if (params?.search) query['q'] = params.search;
  if (params?.visibility) query['visibility'] = params.visibility;
  // "My Groups": the groups this member belongs to — what the website's My Groups filter sends.
  if (params?.memberUserId !== undefined) query['user_id'] = String(params.memberUserId);
  if (params?.typeId !== undefined) query['type_id'] = String(params.typeId);
  return api.get<GroupsResponse>(`${API_V2}/groups`, query);
}

/**
 * GET /api/v2/groups/{id} — get a single group by ID.
 */
export function getGroup(id: number): Promise<{ data: GroupDetail }> {
  return api.get<{ data: GroupDetail }>(`${API_V2}/groups/${id}`);
}

function parseGroupFormCapabilities(value: unknown): GroupFormCapabilities {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid group form capabilities response');
  const root = value as Record<string, unknown>;
  const payload = root.data && typeof root.data === 'object' && !Array.isArray(root.data)
    ? root.data as Record<string, unknown>
    : root;
  const fields = payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)
    ? payload.fields as Record<string, unknown>
    : null;
  if (!Array.isArray(payload.templates) || !Array.isArray(payload.parent_candidates) || !fields) {
    throw new Error('Invalid group form capabilities response');
  }
  const templates = payload.templates.map((raw): GroupTemplate => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid group form capabilities response');
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== 'number' || !Number.isInteger(item.id) || typeof item.name !== 'string' || item.name.trim() === '') throw new Error('Invalid group form capabilities response');
    return {
      id: item.id as number,
      name: item.name,
      description: typeof item.description === 'string' ? item.description : null,
      icon: typeof item.icon === 'string' ? item.icon : null,
      default_visibility: typeof item.default_visibility === 'string' ? item.default_visibility : null,
      default_type_id: Number(item.default_type_id) > 0 ? Number(item.default_type_id) : undefined,
    };
  });
  const parentCandidates = payload.parent_candidates.map((raw): GroupParentCandidate => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid group form capabilities response');
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== 'number' || !Number.isInteger(item.id) || typeof item.name !== 'string' || item.name.trim() === ''
      || (item.parent_id !== null && (typeof item.parent_id !== 'number' || !Number.isInteger(item.parent_id)))) {
      throw new Error('Invalid group form capabilities response');
    }
    return { id: item.id as number, name: item.name, parent_id: item.parent_id as number | null };
  });
  const allowed = payload.capabilities as { can_create?: unknown } | null | undefined;
  const visibilities = Array.isArray(payload.allowed_visibility)
    ? (['public', 'private', 'secret'] as const).filter((value) => (payload.allowed_visibility as unknown[]).includes(value))
    : [];
  return {
    templates,
    parentCandidates,
    canSelectParent: fields.parent === true,
    canCreate: typeof allowed?.can_create === 'boolean' ? allowed.can_create : undefined,
    groupTypes: Array.isArray(payload.group_types)
      ? (payload.group_types as GroupTypeRef[]).filter((type) => typeof type?.id === 'number' && Boolean(type.name))
      : undefined,
    allowedVisibility: visibilities.length > 0 ? visibilities : undefined,
    limits: payload.limits && typeof payload.limits === 'object'
      ? Object.fromEntries(Object.entries(payload.limits).filter(([, value]) => typeof value === 'number'))
      : undefined,
  };
}

export async function getGroupFormCapabilities(): Promise<GroupFormCapabilities> {
  return parseGroupFormCapabilities(await api.get<unknown>(`${API_V2}/groups/form-capabilities`));
}

function parseGroupNotificationPreferences(value: unknown): GroupNotificationPreferences {
  if (!value || typeof value !== 'object') throw new Error('Invalid group notification preferences response');
  const preferences = value as Record<string, unknown>;
  if (!['instant', 'digest', 'muted'].includes(String(preferences.frequency))
    || typeof preferences.email_enabled !== 'boolean'
    || typeof preferences.push_enabled !== 'boolean'
    || (preferences.updated_at !== null
      && (typeof preferences.updated_at !== 'string' || !Number.isFinite(Date.parse(preferences.updated_at))))) {
    throw new Error('Invalid group notification preferences response');
  }
  return preferences as unknown as GroupNotificationPreferences;
}

export async function getGroupNotificationPreferences(groupId: number): Promise<GroupNotificationPreferences> {
  if (!Number.isInteger(groupId) || groupId <= 0) throw new Error('Invalid group');
  const response = await api.get<{ data: GroupNotificationPreferences } | GroupNotificationPreferences>(
    `${API_V2}/groups/${groupId}/notification-prefs`,
  );
  const data = response && typeof response === 'object' && 'data' in response ? response.data : response;
  return parseGroupNotificationPreferences(data);
}

export async function updateGroupNotificationPreferences(
  groupId: number,
  preferences: Pick<GroupNotificationPreferences, 'frequency' | 'email_enabled' | 'push_enabled'>,
): Promise<GroupNotificationPreferences> {
  if (!Number.isInteger(groupId) || groupId <= 0) throw new Error('Invalid group');
  const response = await api.put<
    { data: { preferences: GroupNotificationPreferences } } | { preferences: GroupNotificationPreferences }
  >(`${API_V2}/groups/${groupId}/notification-prefs`, preferences);
  const data = response && typeof response === 'object' && 'data' in response ? response.data : response;
  if (!data || typeof data !== 'object' || !('preferences' in data)) {
    throw new Error('Invalid group notification preferences response');
  }
  return parseGroupNotificationPreferences(data.preferences);
}

/**
 * POST /api/v2/groups — create a community group.
 */
export function createGroup(payload: CreateGroupPayload, idempotencyKey?: string): Promise<{ data: GroupDetail }> {
  return idempotencyKey
    ? api.post<{ data: GroupDetail }>(
        `${API_V2}/groups`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: GroupDetail }>(`${API_V2}/groups`, payload);
}

export function updateGroup(id: number, payload: CreateGroupPayload): Promise<{ data: GroupDetail }> {
  return api.put<{ data: GroupDetail }>(`${API_V2}/groups/${id}`, payload);
}

export function getGroupTemplates(): Promise<{ data: GroupTemplate[] } | GroupTemplate[]> {
  return api.get<{ data: GroupTemplate[] } | GroupTemplate[]>(`${API_V2}/group-templates`);
}

type UploadGroupImageResponse = {
  data?: { image_url?: string | null } | null;
  image_url?: string | null;
  message?: string;
};

type UploadGroupMediaResponse = {
  data?: GroupMediaItem | null;
  message?: string;
};

type UploadGroupFileResponse = {
  data?: GroupFileItem | null;
  message?: string;
};

export interface GroupFileUploadAsset {
  uri: string;
  fileName: string;
  mimeType?: string | null;
}

/** Matches GroupMediaController::MAX_CAPTION_LENGTH and the website's caption field. */
export const GROUP_MEDIA_CAPTION_MAX_LENGTH = 2000;

export interface GroupMediaUploadAsset {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
  /** Optional caption; it is also what a screen reader reads for the photo. */
  caption?: string | null;
}

function getUploadFilename(uri: string, fallback = 'group.jpg'): string {
  const cleanUri = uri.split('?')[0] ?? uri;
  const lastSegment = cleanUri.split('/').pop();
  return lastSegment && lastSegment.includes('.') ? lastSegment : fallback;
}

function getMimeType(filename: string, fallback?: string | null): string {
  if (fallback?.startsWith('image/') || fallback?.startsWith('video/')) return fallback;
  const extension = filename.split('.').pop()?.toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'mp4') return 'video/mp4';
  if (extension === 'webm') return 'video/webm';
  if (extension === 'mov') return 'video/quicktime';
  if (extension === 'avi') return 'video/x-msvideo';
  return 'image/jpeg';
}

async function appendGroupImageFile(formData: FormData, uri: string): Promise<void> {
  const filename = getUploadFilename(uri);

  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    const blob = await response.blob();
    const type = getMimeType(filename, blob.type);
    if (typeof File !== 'undefined') {
      formData.append('image', new File([blob], filename, { type }));
      return;
    }
    formData.append('image', blob, filename);
    return;
  }

  const type = getMimeType(filename);
  formData.append('image', { uri, name: filename, type } as unknown as Blob);
}

async function appendGroupMediaFile(formData: FormData, asset: GroupMediaUploadAsset): Promise<void> {
  const fallbackName = asset.mimeType?.startsWith('video/') ? 'group-video.mp4' : 'group-media.jpg';
  const filename = asset.fileName || getUploadFilename(asset.uri, fallbackName);

  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    const blob = await response.blob();
    const type = getMimeType(filename, asset.mimeType ?? blob.type);
    if (typeof File !== 'undefined') {
      formData.append('file', new File([blob], filename, { type }));
      return;
    }
    formData.append('file', blob, filename);
    return;
  }

  const type = getMimeType(filename, asset.mimeType);
  formData.append('file', { uri: asset.uri, name: filename, type } as unknown as Blob);
}

async function appendGroupFile(formData: FormData, asset: GroupFileUploadAsset): Promise<void> {
  const type = asset.mimeType || 'application/octet-stream';
  if (Platform.OS === 'web') {
    const response = await fetch(asset.uri);
    const blob = await response.blob();
    const resolvedType = asset.mimeType || blob.type || 'application/octet-stream';
    if (typeof File !== 'undefined') {
      formData.append('file', new File([blob], asset.fileName, { type: resolvedType }));
      return;
    }
    formData.append('file', blob, asset.fileName);
    return;
  }
  formData.append('file', { uri: asset.uri, name: asset.fileName, type } as unknown as Blob);
}

/** `avatar` is the group's own picture; `cover` is the wide photo set on the website. */
export type GroupImageKind = 'avatar' | 'cover';

/**
 * POST /api/v2/groups/{id}/image — upload or replace a group image. A new picture takes the
 * description sent with it, or none.
 */
export async function uploadGroupImage(
  id: number,
  uri: string,
  options: { kind?: GroupImageKind; description?: string } = {},
): Promise<{ data: { image_url: string } }> {
  const formData = new FormData();
  await appendGroupImageFile(formData, uri);
  if (options.description?.trim()) formData.append('image_alt', options.description.trim());

  const response = await api.upload<UploadGroupImageResponse>(
    `${API_V2}/groups/${id}/image?type=${options.kind ?? 'avatar'}`,
    formData,
  );
  const imageUrl = response.data?.image_url ?? response.image_url ?? null;
  if (!imageUrl) {
    throw new ApiResponseError(502, response.message ?? i18n.t('common:errors.uploadIncomplete'));
  }

  return { data: { image_url: imageUrl } };
}

export function deleteGroupImage(id: number, kind: GroupImageKind): Promise<unknown> {
  return api.delete(`${API_V2}/groups/${id}/image?type=${kind}`);
}

export function updateGroupImageDescription(id: number, kind: GroupImageKind, description: string): Promise<unknown> {
  return api.put(`${API_V2}/groups/${id}/image-description`, { type: kind, image_alt: description.trim() });
}

/**
 * GET /api/v2/groups/{id}/members — list active group members.
 */
export function getGroupMembers(
  id: number,
  cursor: string | null = null,
  options: { query?: string; perPage?: number } = {},
): Promise<GroupCollectionResponse<GroupMemberListItem>> {
  const query: Record<string, string> = { per_page: String(options.perPage ?? 20) };
  if (cursor) query['cursor'] = cursor;
  if (options.query?.trim()) query['q'] = options.query.trim();
  return api.get<GroupCollectionResponse<GroupMemberListItem>>(`${API_V2}/groups/${id}/members`, query);
}

export function getGroupChatrooms(groupId: number): Promise<{ data: GroupChatroom[] }> {
  return api.get<{ data: GroupChatroom[] }>(`${API_V2}/groups/${groupId}/chatrooms`);
}

export function createGroupChatroom(
  groupId: number,
  payload: { name: string; description?: string; is_private?: boolean },
  idempotencyKey: string,
): Promise<{ data: GroupChatroom }> {
  return api.post<{ data: GroupChatroom }>(
    `${API_V2}/groups/${groupId}/chatrooms`,
    { ...payload, idempotency_key: idempotencyKey },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );
}

export function deleteGroupChatroom(chatroomId: number): Promise<void> {
  return api.delete<void>(`${API_V2}/group-chatrooms/${chatroomId}`);
}

export function getGroupChatroomMessages(
  chatroomId: number,
  cursor: string | null = null,
): Promise<GroupChatroomMessagesResponse> {
  const query: Record<string, string> = { per_page: '50' };
  if (cursor) query.cursor = cursor;
  return api.get<GroupChatroomMessagesResponse>(`${API_V2}/group-chatrooms/${chatroomId}/messages`, query);
}

export function postGroupChatroomMessage(
  chatroomId: number,
  body: string,
  idempotencyKey: string,
): Promise<{ data: { id: number; _idempotent_replay: boolean } }> {
  return api.post<{ data: { id: number; _idempotent_replay: boolean } }>(
    `${API_V2}/group-chatrooms/${chatroomId}/messages`,
    { body, idempotency_key: idempotencyKey },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );
}

export function deleteGroupChatroomMessage(messageId: number): Promise<void> {
  return api.delete<void>(`${API_V2}/group-chatroom-messages/${messageId}`);
}

export function getPinnedGroupChatroomMessages(
  groupId: number,
  chatroomId: number,
): Promise<{ data: GroupChatroomMessage[] }> {
  return api.get<{ data: GroupChatroomMessage[] }>(`${API_V2}/groups/${groupId}/chatrooms/${chatroomId}/pinned`);
}

export function pinGroupChatroomMessage(groupId: number, chatroomId: number, messageId: number): Promise<void> {
  return api.post<void>(`${API_V2}/groups/${groupId}/chatrooms/${chatroomId}/pin/${messageId}`, {});
}

export function unpinGroupChatroomMessage(groupId: number, chatroomId: number, messageId: number): Promise<void> {
  return api.delete<void>(`${API_V2}/groups/${groupId}/chatrooms/${chatroomId}/pin/${messageId}`);
}

export function getGroupChallenges(groupId: number): Promise<{ data: GroupChallenge[] }> {
  return api.get<{ data: GroupChallenge[] }>(`${API_V2}/groups/${groupId}/challenges`, { all: '1' });
}

export function createGroupChallenge(
  groupId: number,
  payload: {
    title: string;
    description: string;
    metric: GroupChallengeMetric;
    target_value: number;
    reward_xp: GroupChallengeReward;
    ends_at: string;
  },
  idempotencyKey: string,
): Promise<{ data: GroupChallenge & { _idempotent_replay?: boolean } }> {
  return api.post<{ data: GroupChallenge & { _idempotent_replay?: boolean } }>(
    `${API_V2}/groups/${groupId}/challenges`,
    { ...payload, idempotency_key: idempotencyKey },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );
}

export function cancelGroupChallenge(
  groupId: number,
  challengeId: number,
): Promise<{ data: { challenge: GroupChallenge; changed: boolean; message: string } }> {
  return api.delete<{ data: { challenge: GroupChallenge; changed: boolean; message: string } }>(
    `${API_V2}/groups/${groupId}/challenges/${challengeId}`,
  );
}

export function getGroupScheduledPosts(groupId: number): Promise<{ data: GroupScheduledPost[] }> {
  return api.get<{ data: GroupScheduledPost[] }>(`${API_V2}/groups/${groupId}/scheduled-posts`);
}

export function createGroupScheduledPost(
  groupId: number,
  payload: {
    post_type: GroupScheduledPostType;
    title: string;
    content: string;
    scheduled_at: string;
    is_recurring: boolean;
    recurrence_pattern: GroupScheduledPostRecurrence | null;
  },
  idempotencyKey: string,
): Promise<{ data: { id: number } }> {
  return api.post<{ data: { id: number } }>(
    `${API_V2}/groups/${groupId}/scheduled-posts`,
    { ...payload, idempotency_key: idempotencyKey },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );
}

export function cancelGroupScheduledPost(groupId: number, postId: number): Promise<{ data: { message: string } }> {
  return api.delete<{ data: { message: string } }>(`${API_V2}/groups/${groupId}/scheduled-posts/${postId}`);
}

export function getGroupWelcomeConfig(groupId: number): Promise<{ data: GroupWelcomeConfig }> {
  return api.get<{ data: GroupWelcomeConfig }>(`${API_V2}/groups/${groupId}/welcome`);
}

export function updateGroupWelcomeConfig(groupId: number, config: GroupWelcomeConfig): Promise<{ data: GroupWelcomeConfig }> {
  return api.put<{ data: GroupWelcomeConfig }>(`${API_V2}/groups/${groupId}/welcome`, config);
}

/**
 * Someone waiting at the door of a group.
 *
 * The server sends the same person twice over, flat and nested, for backward
 * compatibility with an older React contract. Both are typed here so neither shape
 * can be read by accident: `user` is the one to prefer.
 */
export interface GroupJoinRequest {
  id: number;
  user_id: number;
  name: string;
  avatar_url: string | null;
  user: { id: number; name: string; avatar: string | null };
  requested_at: string | null;
  created_at?: string | null;
}

/**
 * GET /api/v2/groups/{id}/requests — people waiting to be let into a group.
 *
 * 🔴 Neither this nor the two calls below had a caller in the app. A group admin
 * using the phone could see that people had asked to join — the count is on the
 * overview — and could do absolutely nothing about it. Requests sat there until
 * somebody opened the website. Audit 2026-09-07, fixed 2026-09-08.
 *
 * Answers 403 when the viewer cannot administer the group, so the caller must treat
 * a refusal as "not yours", not as a failure.
 */
export function getGroupJoinRequests(id: number): Promise<{ data: GroupJoinRequest[] }> {
  return api.get<{ data: GroupJoinRequest[] }>(`${API_V2}/groups/${id}/requests`);
}

/**
 * POST /api/v2/groups/{id}/requests/{userId} — let someone in, or turn them away.
 *
 * The server accepts exactly `accept` and `reject`; anything else is a 400. It can
 * also answer 409 when the group is full or the member has hit a membership limit,
 * which is a real answer and not something to retry. A persisted key is carried in
 * both locations so the server rejects mismatched intermediaries and replays exactly.
 */
export function handleGroupJoinRequest(
  id: number,
  userId: number,
  action: 'accept' | 'reject',
  idempotencyKey?: string,
): Promise<unknown> {
  if (!idempotencyKey) {
    return api.post<unknown>(`${API_V2}/groups/${id}/requests/${userId}`, { action });
  }
  return api.post<unknown>(
    `${API_V2}/groups/${id}/requests/${userId}`,
    { action, idempotency_key: idempotencyKey },
    { headers: { 'Idempotency-Key': idempotencyKey } },
  );
}

/**
 * PUT /api/v2/groups/{id}/members/{userId} — change what a member may do.
 *
 * 🔴 The server accepts only `admin` and `member`. `owner` is NOT settable: it is a
 * property of who created the group, and sending it is a 422.
 */
export function updateGroupMemberRole(
  id: number,
  userId: number,
  role: 'admin' | 'member',
): Promise<unknown> {
  return api.put<unknown>(`${API_V2}/groups/${id}/members/${userId}`, { role });
}

/** DELETE /api/v2/groups/{id}/members/{userId} — remove somebody from the group. */
export function removeGroupMember(id: number, userId: number): Promise<unknown> {
  return api.delete<unknown>(`${API_V2}/groups/${id}/members/${userId}`);
}

/**
 * GET /api/v2/groups/{id}/discussions — list member-only discussions.
 */
export function getGroupDiscussions(
  id: number,
  cursor: string | null = null,
): Promise<GroupCollectionResponse<GroupDiscussion>> {
  const query: Record<string, string> = { per_page: '20' };
  if (cursor) query['cursor'] = cursor;
  return api.get<GroupCollectionResponse<GroupDiscussion>>(`${API_V2}/groups/${id}/discussions`, query);
}

/**
 * GET /api/v2/groups/{id}/discussions/{discussionId} — open one discussion.
 *
 * Replies come back oldest-first within a page, and the cursor walks BACKWARDS: each
 * further page holds replies older than the ones already shown. A caller paging through
 * therefore prepends, it does not append.
 */
export function getGroupDiscussionThread(
  id: number,
  discussionId: number,
  cursor: string | null = null,
): Promise<GroupDiscussionThreadResponse> {
  const query: Record<string, string> = { per_page: '30' };
  if (cursor) query['cursor'] = cursor;
  return api.get<GroupDiscussionThreadResponse>(
    `${API_V2}/groups/${id}/discussions/${discussionId}`,
    query,
  );
}

/**
 * GET /api/v2/groups/{id}/announcements — list member-only announcements.
 */
export function getGroupAnnouncements(
  id: number,
  cursor: string | null = null,
): Promise<GroupAnnouncementsResponse> {
  const query: Record<string, string> = { limit: '20' };
  if (cursor) query['cursor'] = cursor;
  return api.get<GroupAnnouncementsResponse>(`${API_V2}/groups/${id}/announcements`, query);
}

/**
 * GET /api/v2/groups/{id}/files — list member-only group files.
 */
export function getGroupFiles(
  id: number,
  cursor: string | null = null,
): Promise<GroupFilesResponse> {
  const query: Record<string, string> = { per_page: '20' };
  if (cursor) query['cursor'] = cursor;
  return api.get<GroupFilesResponse>(`${API_V2}/groups/${id}/files`, query);
}

export function deleteGroupFile(id: number, fileId: number): Promise<{ data: { message: string } }> {
  return api.delete<{ data: { message: string } }>(`${API_V2}/groups/${id}/files/${fileId}`);
}

export async function uploadGroupFile(
  id: number,
  asset: GroupFileUploadAsset,
  idempotencyKey?: string,
): Promise<{ data: GroupFileItem }> {
  const formData = new FormData();
  await appendGroupFile(formData, asset);
  if (idempotencyKey) formData.append('idempotency_key', idempotencyKey);
  const response = await api.upload<UploadGroupFileResponse>(
    `${API_V2}/groups/${id}/files`,
    formData,
    idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined,
  );
  if (!response.data) {
    throw new ApiResponseError(502, response.message ?? i18n.t('common:errors.uploadIncomplete'));
  }
  return { data: response.data };
}

/**
 * GET /api/v2/groups/{id}/media — list group gallery media.
 */
export function getGroupMedia(
  id: number,
  params: { type?: GroupMediaType | 'all'; cursor?: string | null } = {},
): Promise<GroupMediaResponse> {
  const query: Record<string, string> = { per_page: '20' };
  if (params.type && params.type !== 'all') query['type'] = params.type;
  if (params.cursor) query['cursor'] = params.cursor;
  return api.get<GroupMediaResponse>(`${API_V2}/groups/${id}/media`, query);
}

export function deleteGroupMedia(id: number, mediaId: number): Promise<{ data: { message: string } }> {
  return api.delete<{ data: { message: string } }>(`${API_V2}/groups/${id}/media/${mediaId}`);
}

export async function uploadGroupMedia(id: number, asset: GroupMediaUploadAsset, idempotencyKey?: string): Promise<{ data: GroupMediaItem }> {
  const formData = new FormData();
  await appendGroupMediaFile(formData, asset);
  // Same field and trimming as the website's upload (react-frontend groups/api/media.ts).
  const caption = asset.caption?.trim();
  if (caption) formData.append('caption', caption);
  if (idempotencyKey) formData.append('idempotency_key', idempotencyKey);
  const response = await api.upload<UploadGroupMediaResponse>(
    `${API_V2}/groups/${id}/media`,
    formData,
    idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : undefined,
  );
  if (!response.data) {
    throw new ApiResponseError(502, response.message ?? i18n.t('common:errors.uploadIncomplete'));
  }
  return { data: response.data };
}

/**
 * GET /api/v2/groups/{id}/analytics — group admin dashboard metrics.
 */
export function getGroupAnalytics(id: number, days = 30): Promise<{ data: GroupAnalyticsDashboard }> {
  return api.get<{ data: GroupAnalyticsDashboard }>(`${API_V2}/groups/${id}/analytics`, {
    days: String(days),
  });
}

export function getGroupAnalyticsRetention(id: number, months = 6): Promise<{ data: GroupAnalyticsRetentionCohort[] }> {
  return api.get<{ data: GroupAnalyticsRetentionCohort[] }>(`${API_V2}/groups/${id}/analytics/retention`, {
    months: String(months),
  });
}

export function getGroupAnalyticsComparative(id: number): Promise<{ data: GroupAnalyticsComparative }> {
  return api.get<{ data: GroupAnalyticsComparative }>(`${API_V2}/groups/${id}/analytics/comparative`);
}

/**
 * GET /api/v2/groups/{id}/questions — list member-only group Q&A questions.
 */
export function getGroupQuestions(
  id: number,
  cursor: string | null = null,
  sort: 'newest' | 'votes' | 'unanswered' = 'newest',
): Promise<GroupQuestionsResponse> {
  const query: Record<string, string> = { per_page: '20', sort };
  if (cursor) query['cursor'] = cursor;
  return api.get<GroupQuestionsResponse>(`${API_V2}/groups/${id}/questions`, query);
}

export function getGroupQuestion(id: number, questionId: number): Promise<{ data: GroupQuestionDetail }> {
  return api.get<{ data: GroupQuestionDetail }>(`${API_V2}/groups/${id}/questions/${questionId}`);
}

export function createGroupQuestion(
  id: number,
  payload: { title: string; body: string },
  idempotencyKey?: string,
): Promise<{ data: { id: number; title: string } }> {
  return idempotencyKey
    ? api.post<{ data: { id: number; title: string } }>(
        `${API_V2}/groups/${id}/questions`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: { id: number; title: string } }>(`${API_V2}/groups/${id}/questions`, payload);
}

export function answerGroupQuestion(
  id: number,
  questionId: number,
  payload: { body: string },
  idempotencyKey?: string,
): Promise<{ data: { id: number; question_id: number } }> {
  const endpoint = `${API_V2}/groups/${id}/questions/${questionId}/answers`;
  return idempotencyKey
    ? api.post<{ data: { id: number; question_id: number } }>(
        endpoint,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: { id: number; question_id: number } }>(endpoint, payload);
}

export function voteGroupQA(
  id: number,
  payload: { type: 'question' | 'answer'; target_id: number; vote: 'up' | 'down' },
): Promise<{ data: { message: string } }> {
  return api.post<{ data: { message: string } }>(`${API_V2}/groups/${id}/qa/vote`, payload);
}

export function acceptGroupAnswer(id: number, answerId: number): Promise<{ data: { message: string } }> {
  return api.post<{ data: { message: string } }>(`${API_V2}/groups/${id}/answers/${answerId}/accept`, {});
}

/**
 * GET /api/v2/groups/{id}/wiki — list member-viewable group wiki pages.
 */
export function getGroupWikiPages(id: number): Promise<GroupWikiPagesResponse> {
  return api.get<GroupWikiPagesResponse>(`${API_V2}/groups/${id}/wiki`);
}

export function getGroupWikiPage(id: number, slug: string): Promise<{ data: GroupWikiPageDetail }> {
  return api.get<{ data: GroupWikiPageDetail }>(`${API_V2}/groups/${id}/wiki/${encodeURIComponent(slug)}`);
}

export function createGroupWikiPage(
  id: number,
  payload: { title: string; content: string; parent_id?: number | null },
  idempotencyKey?: string,
): Promise<{ data: GroupWikiPageDetail }> {
  return idempotencyKey
    ? api.post<{ data: GroupWikiPageDetail }>(
        `${API_V2}/groups/${id}/wiki`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: GroupWikiPageDetail }>(`${API_V2}/groups/${id}/wiki`, payload);
}

export function updateGroupWikiPage(
  id: number,
  pageId: number,
  payload: { title?: string; content: string; change_summary?: string; expected_updated_at?: string | null },
): Promise<{ data: GroupWikiPageDetail }> {
  return api.put<{ data: GroupWikiPageDetail }>(`${API_V2}/groups/${id}/wiki/${pageId}`, payload);
}

export function deleteGroupWikiPage(id: number, pageId: number): Promise<{ data: { message: string } }> {
  return api.delete<{ data: { message: string } }>(`${API_V2}/groups/${id}/wiki/${pageId}`);
}

export function getGroupWikiRevisions(id: number, pageId: number): Promise<{ data: GroupWikiRevision[] }> {
  return api.get<{ data: GroupWikiRevision[] }>(`${API_V2}/groups/${id}/wiki/${pageId}/revisions`);
}

/**
 * GET /api/v2/groups/{id}/tasks — list member-viewable group team tasks.
 */
export function getGroupTasks(
  id: number,
  params: { status?: GroupTaskStatus | 'all'; cursor?: string | null } = {},
): Promise<GroupTasksResponse> {
  const query: Record<string, string> = { per_page: '50' };
  if (params.status && params.status !== 'all') query['status'] = params.status;
  if (params.cursor) query['cursor'] = params.cursor;
  return api.get<GroupTasksResponse>(`${API_V2}/groups/${id}/tasks`, query);
}

export function getGroupTaskStats(id: number): Promise<{ data: GroupTaskStats }> {
  return api.get<{ data: GroupTaskStats }>(`${API_V2}/groups/${id}/task-stats`);
}

export function getGroupTask(taskId: number): Promise<{ data: GroupTask }> {
  return api.get<{ data: GroupTask }>(`${API_V2}/team-tasks/${taskId}`);
}

export function createGroupTask(
  id: number,
  payload: {
    title: string;
    description?: string | null;
    status?: GroupTaskStatus;
    priority?: GroupTaskPriority;
    assigned_to?: number | null;
    due_date?: string | null;
  },
  idempotencyKey?: string,
): Promise<{ data: GroupTask }> {
  return idempotencyKey
    ? api.post<{ data: GroupTask }>(
        `${API_V2}/groups/${id}/tasks`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: GroupTask }>(`${API_V2}/groups/${id}/tasks`, payload);
}

export function updateGroupTask(
  taskId: number,
  payload: Partial<Pick<GroupTask, 'title' | 'description' | 'assigned_to' | 'status' | 'priority' | 'due_date'>>,
): Promise<{ data: GroupTask }> {
  return api.put<{ data: GroupTask }>(`${API_V2}/team-tasks/${taskId}`, payload);
}

export function deleteGroupTask(taskId: number): Promise<void> {
  return api.delete<void>(`${API_V2}/team-tasks/${taskId}`);
}

/**
 * POST /api/v2/groups/{id}/discussions — start a new member discussion.
 */
export function createGroupDiscussion(
  id: number,
  payload: { title: string; content: string },
  idempotencyKey?: string,
): Promise<{ data: GroupDiscussion }> {
  return idempotencyKey
    ? api.post<{ data: GroupDiscussion }>(
        `${API_V2}/groups/${id}/discussions`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: GroupDiscussion }>(`${API_V2}/groups/${id}/discussions`, payload);
}

/**
 * POST /api/v2/groups/{id}/discussions/{discussionId}/messages — reply to a discussion.
 *
 * Refusals the member has to be told about, rather than shown a generic failure:
 * 403 (not a member any more), 404 (the discussion was deleted) and 409
 * `DISCUSSION_LOCKED` (an admin closed it). All arrive as `ApiResponseError`.
 */
export function postGroupDiscussionMessage(
  id: number,
  discussionId: number,
  payload: { content: string },
  idempotencyKey?: string,
): Promise<{ data: GroupDiscussionMessage }> {
  return idempotencyKey
    ? api.post<{ data: GroupDiscussionMessage }>(
        `${API_V2}/groups/${id}/discussions/${discussionId}/messages`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: GroupDiscussionMessage }>(
        `${API_V2}/groups/${id}/discussions/${discussionId}/messages`,
        payload,
      );
}

/**
 * POST /api/v2/groups/{id}/announcements — create an admin announcement.
 */
export function createGroupAnnouncement(
  id: number,
  payload: CreateGroupAnnouncementPayload,
  idempotencyKey?: string,
): Promise<{ data: GroupAnnouncement }> {
  return idempotencyKey
    ? api.post<{ data: GroupAnnouncement }>(
        `${API_V2}/groups/${id}/announcements`,
        { ...payload, idempotency_key: idempotencyKey },
        { headers: { 'Idempotency-Key': idempotencyKey } },
      )
    : api.post<{ data: GroupAnnouncement }>(`${API_V2}/groups/${id}/announcements`, payload);
}

/**
 * PUT /api/v2/groups/{id}/announcements/{announcementId} — update announcement fields.
 */
export function updateGroupAnnouncement(
  id: number,
  announcementId: number,
  payload: Partial<CreateGroupAnnouncementPayload>,
): Promise<{ data: GroupAnnouncement }> {
  return api.put<{ data: GroupAnnouncement }>(`${API_V2}/groups/${id}/announcements/${announcementId}`, payload);
}

/**
 * DELETE /api/v2/groups/{id}/announcements/{announcementId} — delete an admin announcement.
 */
export function deleteGroupAnnouncement(id: number, announcementId: number): Promise<{ data: { deleted: boolean } }> {
  return api.delete<{ data: { deleted: boolean } }>(`${API_V2}/groups/${id}/announcements/${announcementId}`);
}

/**
 * POST /api/v2/groups/{id}/join — join a group.
 */
/**
 * POST /api/v2/groups/{id}/join.
 *
 * A public group answers `status: 'active'` (joined); a private one answers
 * `status: 'pending'` with `action: 'requested'` and a message for the member. The app used
 * to type this as `{ message }` and treat every 2xx as "joined" (audit 2026-09-07, C/F-2).
 */
export interface JoinGroupResult {
  data?: {
    status?: 'active' | 'pending' | string;
    action?: 'joined' | 'requested' | string;
    message?: string;
  };
  message?: string;
}

export function joinGroup(id: number): Promise<JoinGroupResult> {
  return api.post<JoinGroupResult>(`${API_V2}/groups/${id}/join`, {});
}

/** DELETE /api/v2/groups/{id} — delete the whole group, for its owner or an administrator. */
export function deleteGroup(id: number): Promise<void> {
  return api.delete<void>(`${API_V2}/groups/${id}`);
}

/**
 * DELETE /api/v2/groups/{id}/membership — leave a group, or take back a request to join it.
 */
export function leaveGroup(id: number): Promise<void> {
  return api.delete<void>(`${API_V2}/groups/${id}/membership`);
}

export interface GroupInvitePreview {
  group: { id: number; name: string; image_url?: string | null; image_alt?: string | null; visibility: GroupVisibility; member_count: number };
  membership: { status: string };
  invite: { id: number; type: string; status: string; expires_at?: string | null; email_bound?: boolean };
}

export interface GroupInviteAcceptance {
  action: 'joined' | 'already_member';
  group: { id: number; name: string };
  membership: { status: 'active'; role: 'member' };
}

export interface GroupPendingInvite {
  id: number;
  type: 'link' | 'email';
  email?: string | null;
  status: 'pending';
  invite_url: string | null;
  expires_at: string;
  created_at: string;
  invited_by?: number;
  inviter_name?: string;
  capabilities?: { can_revoke: boolean };
}

export interface GroupEmailInviteResult {
  email: string;
  status: 'sent' | 'invalid' | 'already_member' | 'already_invited' | 'limit_reached';
  email_delivered?: boolean | null;
  message?: string;
  invite?: { id: number; type: 'email'; status: 'pending'; expires_at: string };
}

function managerInviteData<T>(response: { data: T } | T): T {
  return response && typeof response === 'object' && 'data' in response ? response.data : response;
}

function parsePendingInvite(value: unknown): GroupPendingInvite {
  if (!value || typeof value !== 'object') throw new Error('Invalid group invitation response');
  const invite = value as Record<string, unknown>;
  const capabilities = invite.capabilities as Record<string, unknown> | undefined;
  if (!Number.isInteger(invite.id) || Number(invite.id) <= 0
    || !['link', 'email'].includes(String(invite.type)) || invite.status !== 'pending'
    || typeof invite.expires_at !== 'string' || !Number.isFinite(Date.parse(invite.expires_at))
    || typeof invite.created_at !== 'string' || !Number.isFinite(Date.parse(invite.created_at))
    || (invite.invite_url !== null && invite.invite_url !== undefined && typeof invite.invite_url !== 'string')
    || (invite.email !== null && invite.email !== undefined && typeof invite.email !== 'string')
    || (invite.invited_by !== undefined && (!Number.isInteger(invite.invited_by) || Number(invite.invited_by) <= 0))
    || (invite.inviter_name !== undefined && typeof invite.inviter_name !== 'string')
    || (capabilities !== undefined
      && (!capabilities || typeof capabilities !== 'object' || typeof capabilities.can_revoke !== 'boolean'))) {
    throw new Error('Invalid group invitation response');
  }
  return value as GroupPendingInvite;
}

function parseEmailInviteResult(value: unknown): GroupEmailInviteResult {
  if (!value || typeof value !== 'object') throw new Error('Invalid group invitation response');
  const result = value as Record<string, unknown>;
  if (typeof result.email !== 'string'
    || !['sent', 'invalid', 'already_member', 'already_invited', 'limit_reached'].includes(String(result.status))
    || (result.status === 'sent' && typeof result.email_delivered !== 'boolean')
    || (result.email_delivered !== undefined && result.email_delivered !== null && typeof result.email_delivered !== 'boolean')) {
    throw new Error('Invalid group invitation response');
  }
  return value as GroupEmailInviteResult;
}

export async function getGroupInvites(groupId: number): Promise<GroupPendingInvite[]> {
  if (!Number.isInteger(groupId) || groupId <= 0) throw new Error('Invalid group');
  const invites = managerInviteData(await api.get<{ data: GroupPendingInvite[] } | GroupPendingInvite[]>(`${API_V2}/groups/${groupId}/invites`));
  if (!Array.isArray(invites)) throw new Error('Invalid group invitation response');
  return invites.map(parsePendingInvite);
}

export async function createGroupInviteLink(groupId: number, expiryDays: number): Promise<GroupPendingInvite> {
  if (!Number.isInteger(groupId) || groupId <= 0) throw new Error('Invalid group');
  if (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 90) throw new Error('Invalid invitation expiry');
  return parsePendingInvite(managerInviteData(await api.post<{ data: GroupPendingInvite } | GroupPendingInvite>(
    `${API_V2}/groups/${groupId}/invites/link`,
    { expiry_days: expiryDays },
  )));
}

export async function sendGroupEmailInvites(
  groupId: number,
  emails: string[],
  message: string,
): Promise<GroupEmailInviteResult[]> {
  if (!Number.isInteger(groupId) || groupId <= 0) throw new Error('Invalid group');
  if (emails.length < 1 || emails.length > 50) throw new Error('Invalid invitation recipients');
  const results = managerInviteData(await api.post<{ data: GroupEmailInviteResult[] } | GroupEmailInviteResult[]>(
    `${API_V2}/groups/${groupId}/invites/email`,
    { emails, message: message.trim() },
  ));
  if (!Array.isArray(results)) throw new Error('Invalid group invitation response');
  return results.map(parseEmailInviteResult);
}

export async function revokeGroupInvite(groupId: number, inviteId: number): Promise<void> {
  if (!Number.isInteger(groupId) || groupId <= 0 || !Number.isInteger(inviteId) || inviteId <= 0) throw new Error('Invalid invitation');
  await api.delete(`${API_V2}/groups/${groupId}/invites/${inviteId}`);
}

export async function getGroupInvitePreview(token: string): Promise<GroupInvitePreview> {
  const response = await api.get<{ data: GroupInvitePreview } | GroupInvitePreview>(`${API_V2}/groups/invite/${encodeURIComponent(token)}`);
  return response && typeof response === 'object' && 'data' in response ? response.data : response;
}

export async function acceptGroupInvite(token: string): Promise<GroupInviteAcceptance> {
  const response = await api.post<{ data: GroupInviteAcceptance } | GroupInviteAcceptance>(`${API_V2}/groups/invite/${encodeURIComponent(token)}/accept`, {});
  return response && typeof response === 'object' && 'data' in response ? response.data : response;
}
