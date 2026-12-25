// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/api/client', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn(), patch: jest.fn(), upload: jest.fn() },
  ApiResponseError: class ApiResponseError extends Error {
    status!: number;
    constructor(status: number, message: string) { super(message); this.status = status; this.name = 'ApiResponseError'; }
  },
  registerUnauthorizedCallback: jest.fn(),
}));
jest.mock('@/lib/constants', () => ({
  API_V2: '/api/v2',
  API_BASE_URL: 'https://test.api',
  STORAGE_KEYS: { AUTH_TOKEN: 'auth_token', REFRESH_TOKEN: 'refresh_token', TENANT_SLUG: 'tenant_slug', USER_DATA: 'user_data' },
  TIMEOUTS: { API_REQUEST: 15_000 },
  DEFAULT_TENANT: 'test-tenant',
}));

import { api } from '@/lib/api/client';
import {
  createGroup,
  createGroupAnnouncement,
  createGroupDiscussion,
  acceptGroupAnswer,
  answerGroupQuestion,
  createGroupTask,
  createGroupWikiPage,
  deleteGroupFile,
  deleteGroupMedia,
  deleteGroupTask,
  deleteGroupAnnouncement,
  deleteGroupWikiPage,
  createGroupQuestion,
  createGroupScheduledPost,
  cancelGroupScheduledPost,
  createGroupInviteLink,
  getGroupInvites,
  handleGroupJoinRequest,
  getGroups,
  getGroup,
  deleteGroupImage,
  getGroupFormCapabilities,
  updateGroupImageDescription,
  uploadGroupImage,
  getGroupNotificationPreferences,
  getGroupScheduledPosts,
  getGroupWelcomeConfig,
  getGroupAnalytics,
  getGroupAnalyticsComparative,
  getGroupAnalyticsRetention,
  getGroupAnnouncements,
  getGroupFiles,
  getGroupQuestion,
  getGroupQuestions,
  getGroupMedia,
  getGroupMembers,
  getGroupTasks,
  getGroupTask,
  getGroupTaskStats,
  getGroupTemplates,
  getGroupWikiPage,
  getGroupWikiPages,
  getGroupWikiRevisions,
  joinGroup,
  leaveGroup,
  deleteGroup,
  postGroupDiscussionMessage,
  revokeGroupInvite,
  sendGroupEmailInvites,
  updateGroup,
  updateGroupNotificationPreferences,
  updateGroupWelcomeConfig,
  updateGroupAnnouncement,
  updateGroupTask,
  updateGroupWikiPage,
  uploadGroupFile,
  uploadGroupMedia,
  voteGroupQA,
} from './groups';
import type { GroupsResponse, GroupDetail } from './groups';

const mockGroupsResponse: GroupsResponse = {
  data: [
    {
      id: 1,
      name: 'Test Group',
      description: 'A test group',
      visibility: 'public',
      cover_image: null,
      is_featured: false,
      member_count: 5,
      posts_count: 10,
      is_member: false,
      created_at: '2026-01-01T00:00:00Z',
      recent_members: [],
    },
  ],
  meta: { has_more: false, cursor: null },
};

const mockGroupDetail: GroupDetail = {
  id: 1,
  name: 'Test Group',
  description: 'A test group',
  visibility: 'public',
  cover_image: null,
  is_featured: false,
  member_count: 5,
  posts_count: 10,
  is_member: false,
  created_at: '2026-01-01T00:00:00Z',
  recent_members: [],
  /*
    🔴 `admin` is NOT in `GET /v2/groups/{id}` — measured 2026-08-24. The server sends
    `creator` and `owner_id`. Kept here only to prove the optional field still passes
    through when something does supply it; the creator below is what a real response has.
  */
  admin: { id: 99, name: 'Admin User', avatar_url: null },
  creator: { id: 674, name: 'E2E UserA', avatar_url: null },
  tags: ['community'],
};

describe('getGroups', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('calls the correct endpoint with per_page and no cursor on first page', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockGroupsResponse);
    const result = await getGroups(null);
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups', { per_page: '20' });
    expect(result.data).toHaveLength(1);
    expect(result.meta.has_more).toBe(false);
  });

  it('includes cursor when provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockGroupsResponse);
    await getGroups('cursor-abc');
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups', { per_page: '20', cursor: 'cursor-abc' });
  });

  it('includes search param when provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockGroupsResponse);
    await getGroups(null, { search: 'gardening' });
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups', { per_page: '20', q: 'gardening' });
  });

  it('includes visibility param when provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockGroupsResponse);
    await getGroups(null, { visibility: 'public' });
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups', { per_page: '20', visibility: 'public' });
  });

  it('asks for one group type', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockGroupsResponse);
    await getGroups(null, { typeId: 3 });
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups', { per_page: '20', type_id: '3' });
  });

  it('includes all optional params together with cursor', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockGroupsResponse);
    await getGroups('next-cursor', { search: 'sport', visibility: 'private' });
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups', {
      per_page: '20',
      cursor: 'next-cursor',
      q: 'sport',
      visibility: 'private',
    });
  });

  it('omits search and visibility when not provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockGroupsResponse);
    await getGroups(null, {});
    const call = (api.get as jest.Mock).mock.calls[0][1] as Record<string, string>;
    expect(call).not.toHaveProperty('search');
    expect(call).not.toHaveProperty('visibility');
  });
});

describe('getGroup', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('calls the correct endpoint with the group ID', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: mockGroupDetail });
    const result = await getGroup(42);
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/42');
    expect(result.data.id).toBe(1);
    expect(result.data.admin?.name).toBe('Admin User');
    // What a real response actually carries, and what the screen now falls back to.
    expect(result.data.creator?.name).toBe('E2E UserA');
  });
});

describe('getGroupTemplates', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('calls the group templates endpoint', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [{ id: 1, name: 'Club', default_visibility: 'private' }] });

    const result = await getGroupTemplates();

    expect(api.get).toHaveBeenCalledWith('/api/v2/group-templates');
    expect(Array.isArray('data' in result ? result.data : result)).toBe(true);
  });
});

describe('getGroupFormCapabilities', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('normalizes authoritative templates and manageable parent candidates', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: {
      templates: [{ id: 1, name: 'Club', description: null, icon: 'people', default_visibility: 'private' }],
      parent_candidates: [{ id: 8, name: 'Regional network', parent_id: null }],
      fields: { parent: true },
    } });

    await expect(getGroupFormCapabilities()).resolves.toEqual({
      templates: [{ id: 1, name: 'Club', description: null, icon: 'people', default_visibility: 'private' }],
      parentCandidates: [{ id: 8, name: 'Regional network', parent_id: null }],
      canSelectParent: true,
    });
    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/form-capabilities');
  });

  it('reads who may start a group and the group types', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: {
      templates: [], parent_candidates: [], fields: {},
      group_types: [{ id: 3, name: 'Local hubs', color: null }, null, { id: 'x' }],
      capabilities: { can_create: false },
    } });
    await expect(getGroupFormCapabilities()).resolves.toMatchObject({
      canCreate: false, groupTypes: [{ id: 3, name: 'Local hubs', color: null }],
    });
  });

  it('reads the privacy choices, the length limits and a template type', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: {
      templates: [{ id: 1, name: 'Support circle', default_visibility: 'secret', default_type_id: 4 }],
      parent_candidates: [], fields: {},
      allowed_visibility: ['public', 'secret', 'unknown'],
      limits: { name_min: 3, name_max: 255, description_min: 10, description_max: 5000 },
    } });
    await expect(getGroupFormCapabilities()).resolves.toMatchObject({
      allowedVisibility: ['public', 'secret'],
      limits: { name_min: 3, name_max: 255, description_min: 10, description_max: 5000 },
      templates: [{ default_visibility: 'secret', default_type_id: 4 }],
    });
  });

  it('rejects malformed parent candidates instead of exposing them', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: {
      templates: [],
      parent_candidates: [{ id: 8, name: '', parent_id: 'outside' }],
      fields: { parent: true },
    } });
    await expect(getGroupFormCapabilities()).rejects.toThrow('Invalid group form capabilities response');
  });
});

describe('group pictures', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends the picture with its description to the right place', async () => {
    (api.upload as jest.Mock).mockResolvedValue({ data: { image_url: '/uploads/g.jpg' } });
    const append = jest.spyOn(FormData.prototype, 'append');
    await uploadGroupImage(9, 'file:///tmp/g.jpg', { kind: 'cover', description: ' A garden ' });
    expect(api.upload).toHaveBeenCalledWith('/api/v2/groups/9/image?type=cover', expect.any(FormData));
    expect(append).toHaveBeenCalledWith('image_alt', 'A garden');
    append.mockClear();
    await uploadGroupImage(9, 'file:///tmp/g.jpg');
    expect(api.upload).toHaveBeenLastCalledWith('/api/v2/groups/9/image?type=avatar', expect.any(FormData));
    expect(append).not.toHaveBeenCalledWith('image_alt', expect.anything());
    append.mockRestore();
  });

  it('removes and describes one picture', async () => {
    await deleteGroupImage(9, 'cover');
    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/9/image?type=cover');
    await updateGroupImageDescription(9, 'avatar', ' A bench ');
    expect(api.put).toHaveBeenCalledWith('/api/v2/groups/9/image-description', { type: 'avatar', image_alt: 'A bench' });
  });
});

describe('updateGroup', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends PUT to the group endpoint with editable group fields', async () => {
    (api.put as jest.Mock).mockResolvedValue({ data: { ...mockGroupDetail, name: 'Updated Group' } });

    const result = await updateGroup(42, {
      name: 'Updated Group',
      description: 'An updated group description that meets the mobile parity rules.',
      visibility: 'private',
      location: 'Community hall',
      federated_visibility: 'listed',
    });

    expect(api.put).toHaveBeenCalledWith('/api/v2/groups/42', {
      name: 'Updated Group',
      description: 'An updated group description that meets the mobile parity rules.',
      visibility: 'private',
      location: 'Community hall',
      federated_visibility: 'listed',
    });
    expect(result.data.name).toBe('Updated Group');
  });
});

describe('group announcement helpers', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads group announcements with the mobile page limit', async () => {
    const response = { data: { items: [], cursor: null, has_more: false } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupAnnouncements(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/announcements', { limit: '20' });
    expect(result.data.items).toEqual([]);
  });

  it('creates a group announcement', async () => {
    const payload = { title: 'Spring update', content: 'Seeds arrive Friday.', is_pinned: true };
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 9, ...payload } });

    await createGroupAnnouncement(7, payload);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/announcements', payload);
  });

  it('sends durable operation identity with group content creation', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 9 } });

    await createGroupDiscussion(7, { title: 'Rota', content: 'Who is free?' }, 'discussion-key-1');
    await createGroupAnnouncement(7, { title: 'Update', content: 'Seeds arrived.' }, 'announcement-key-1');
    await createGroupQuestion(7, { title: 'Which bin?', body: 'Please advise.' }, 'question-key-1');
    await answerGroupQuestion(7, 8, { body: 'Use a lidded bin.' }, 'answer-key-1');
    await createGroupWikiPage(7, { title: 'Guide', content: 'Keep tools dry.' }, 'wiki-key-1');
    await createGroupTask(7, { title: 'Water seedlings', status: 'todo' }, 'task-key-1');

    expect(api.post).toHaveBeenNthCalledWith(1, '/api/v2/groups/7/discussions', {
      title: 'Rota', content: 'Who is free?', idempotency_key: 'discussion-key-1',
    }, { headers: { 'Idempotency-Key': 'discussion-key-1' } });
    expect(api.post).toHaveBeenNthCalledWith(2, '/api/v2/groups/7/announcements', {
      title: 'Update', content: 'Seeds arrived.', idempotency_key: 'announcement-key-1',
    }, { headers: { 'Idempotency-Key': 'announcement-key-1' } });
    expect(api.post).toHaveBeenNthCalledWith(3, '/api/v2/groups/7/questions', {
      title: 'Which bin?', body: 'Please advise.', idempotency_key: 'question-key-1',
    }, { headers: { 'Idempotency-Key': 'question-key-1' } });
    expect(api.post).toHaveBeenNthCalledWith(4, '/api/v2/groups/7/questions/8/answers', {
      body: 'Use a lidded bin.', idempotency_key: 'answer-key-1',
    }, { headers: { 'Idempotency-Key': 'answer-key-1' } });
    expect(api.post).toHaveBeenNthCalledWith(5, '/api/v2/groups/7/wiki', {
      title: 'Guide', content: 'Keep tools dry.', idempotency_key: 'wiki-key-1',
    }, { headers: { 'Idempotency-Key': 'wiki-key-1' } });
    expect(api.post).toHaveBeenNthCalledWith(6, '/api/v2/groups/7/tasks', {
      title: 'Water seedlings', status: 'todo', idempotency_key: 'task-key-1',
    }, { headers: { 'Idempotency-Key': 'task-key-1' } });
  });

  it('sends the same durable operation identity for a discussion reply', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 10 } });

    await postGroupDiscussionMessage(7, 9, { content: 'I can help.' }, 'reply-key-1');

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/discussions/9/messages', {
      content: 'I can help.',
      idempotency_key: 'reply-key-1',
    }, { headers: { 'Idempotency-Key': 'reply-key-1' } });
  });

  it('sends durable operation identity with group creation', async () => {
    const payload = { name: 'Repair club', description: 'Share practical repair skills.' };
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 21 } });

    await createGroup(payload, 'group-create-key-1');

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups', {
      ...payload,
      idempotency_key: 'group-create-key-1',
    }, { headers: { 'Idempotency-Key': 'group-create-key-1' } });
  });

  it('updates a group announcement', async () => {
    (api.put as jest.Mock).mockResolvedValue({ data: { id: 9, is_pinned: false } });

    await updateGroupAnnouncement(7, 9, { is_pinned: false });

    expect(api.put).toHaveBeenCalledWith('/api/v2/groups/7/announcements/9', { is_pinned: false });
  });

  it('deletes a group announcement', async () => {
    (api.delete as jest.Mock).mockResolvedValue({ data: { deleted: true } });

    await deleteGroupAnnouncement(7, 9);

    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7/announcements/9');
  });
});

describe('group file helpers', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads group files with the mobile page size', async () => {
    const response = { data: { items: [], cursor: null, has_more: false } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupFiles(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/files', { per_page: '20' });
    expect(result.data.items).toEqual([]);
  });

  it('deletes a group file', async () => {
    (api.delete as jest.Mock).mockResolvedValue({ data: { message: 'Deleted' } });

    await deleteGroupFile(7, 31);

    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7/files/31');
  });

  it('uploads a group file as multipart form data', async () => {
    (api.upload as jest.Mock).mockResolvedValue({
      data: {
        id: 32,
        group_id: 7,
        file_name: 'group-notes.txt',
        file_type: 'text/plain',
        file_size: 1024,
        uploaded_by: 10,
        created_at: '2026-06-01T00:00:00Z',
        capabilities: { can_download: true, can_delete: true },
      },
    });

    const result = await uploadGroupFile(7, {
      uri: 'file:///tmp/group-notes.txt',
      fileName: 'group-notes.txt',
      mimeType: 'text/plain',
    });

    expect(api.upload).toHaveBeenCalledWith('/api/v2/groups/7/files', expect.any(FormData), undefined);
    expect(result.data.file_name).toBe('group-notes.txt');
  });

  it('sends durable operation identity with a group file upload', async () => {
    (api.upload as jest.Mock).mockResolvedValue({
      data: { id: 32, file_name: 'group-notes.txt' },
    });

    await uploadGroupFile(7, {
      uri: 'file:///tmp/group-notes.txt',
      fileName: 'group-notes.txt',
      mimeType: 'text/plain',
    }, 'group-file-abc123');

    expect(api.upload).toHaveBeenCalledWith(
      '/api/v2/groups/7/files',
      expect.any(FormData),
      { headers: { 'Idempotency-Key': 'group-file-abc123' } },
    );
    const formData = (api.upload as jest.Mock).mock.calls[0][1] as FormData;
    expect(formData.get('idempotency_key')).toBe('group-file-abc123');
  });
});

describe('group media helpers', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads group media with default page size', async () => {
    const response = { data: { items: [], cursor: null, has_more: false } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupMedia(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/media', { per_page: '20' });
    expect(result.data.items).toEqual([]);
  });

  it('loads group media with a type filter', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: { items: [], cursor: null, has_more: false } });

    await getGroupMedia(7, { type: 'video' });

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/media', { per_page: '20', type: 'video' });
  });

  it('deletes a group media item', async () => {
    (api.delete as jest.Mock).mockResolvedValue({ data: { message: 'Deleted' } });

    await deleteGroupMedia(7, 81);

    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7/media/81');
  });

  it('uploads group media as multipart form data', async () => {
    (api.upload as jest.Mock).mockResolvedValue({
      data: { id: 82, url: '/uploads/groups/media.jpg', type: 'image', uploaded_by: 10, created_at: '2026-06-01T00:00:00Z' },
    });

    const result = await uploadGroupMedia(7, {
      uri: 'file:///tmp/group-media.jpg',
      fileName: 'group-media.jpg',
      mimeType: 'image/jpeg',
    });

    expect(api.upload).toHaveBeenCalledWith('/api/v2/groups/7/media', expect.any(FormData), undefined);
    expect(result.data.id).toBe(82);
  });

  it('sends durable operation identity with a group media upload', async () => {
    (api.upload as jest.Mock).mockResolvedValue({
      data: { id: 82, url: '/uploads/groups/media.jpg', type: 'image', uploaded_by: 10, created_at: '2026-06-01T00:00:00Z' },
    });

    await uploadGroupMedia(7, {
      uri: 'file:///tmp/group-media.jpg',
      fileName: 'group-media.jpg',
      mimeType: 'image/jpeg',
    }, 'group-media-abc123');

    expect(api.upload).toHaveBeenCalledWith(
      '/api/v2/groups/7/media',
      expect.any(FormData),
      { headers: { 'Idempotency-Key': 'group-media-abc123' } },
    );
    const formData = (api.upload as jest.Mock).mock.calls[0][1] as FormData;
    expect(formData.get('idempotency_key')).toBe('group-media-abc123');
  });

  // Same field the website sends (react-frontend GroupMediaTab → api/media.ts): the caption
  // is what a screen reader reads for the photo, so the app must be able to send one too.
  it('sends a trimmed caption with a group media upload', async () => {
    (api.upload as jest.Mock).mockResolvedValue({
      data: { id: 83, url: '/uploads/groups/media.jpg', type: 'image', uploaded_by: 10, created_at: '2026-06-01T00:00:00Z' },
    });

    await uploadGroupMedia(7, {
      uri: 'file:///tmp/group-media.jpg',
      fileName: 'group-media.jpg',
      mimeType: 'image/jpeg',
      caption: '  Planting day  ',
    });

    const formData = (api.upload as jest.Mock).mock.calls[0][1] as FormData;
    expect(formData.get('caption')).toBe('Planting day');
  });

  it('sends no caption field when the caption is blank', async () => {
    (api.upload as jest.Mock).mockResolvedValue({
      data: { id: 84, url: '/uploads/groups/media.jpg', type: 'image', uploaded_by: 10, created_at: '2026-06-01T00:00:00Z' },
    });

    await uploadGroupMedia(7, {
      uri: 'file:///tmp/group-media.jpg',
      fileName: 'group-media.jpg',
      mimeType: 'image/jpeg',
      caption: '   ',
    });

    const formData = (api.upload as jest.Mock).mock.calls[0][1] as FormData;
    expect(formData.get('caption')).toBeNull();
  });
});

describe('group analytics helpers', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads the group analytics dashboard with a day window', async () => {
    const response = {
      data: {
        overview: { total_members: 12 },
        member_growth: [],
        engagement: { timeline: [], summary: { active_members: 6 } },
        top_contributors: [],
        content_performance: [],
        activity_breakdown: { total: 0 },
      },
    };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupAnalytics(7, 90);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/analytics', { days: '90' });
    expect(result.data.overview.total_members).toBe(12);
  });

  it('loads group retention analytics with a month window', async () => {
    const response = { data: [{ month: '2026-06', joined: 4, still_active: 3, retention_rate: 75 }] };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupAnalyticsRetention(7, 12);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/analytics/retention', { months: '12' });
    expect(result.data[0].retention_rate).toBe(75);
  });

  it('loads group comparative analytics', async () => {
    const response = { data: { group_members: 12, avg_members: 8, percentile: 80, total_groups: 5, rank: 2 } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupAnalyticsComparative(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/analytics/comparative');
    expect(result.data.rank).toBe(2);
  });
});

describe('group Q&A helpers', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads group questions with default sort', async () => {
    const response = { data: { items: [], cursor: null, has_more: false } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupQuestions(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/questions', { per_page: '20', sort: 'newest' });
    expect(result.data.items).toEqual([]);
  });

  it('loads one group question with answers', async () => {
    const response = { data: { id: 4, title: 'How do we compost?', answers: [] } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupQuestion(7, 4);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/questions/4');
    expect(result.data.answers).toEqual([]);
  });

  it('creates a group question', async () => {
    const payload = { title: 'How do we compost safely?', body: 'What is the best bin setup?' };
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 4, title: payload.title } });

    await createGroupQuestion(7, payload);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/questions', payload);
  });

  it('votes on a group question or answer', async () => {
    const payload = { type: 'question' as const, target_id: 4, vote: 'up' as const };
    (api.post as jest.Mock).mockResolvedValue({ data: { message: 'Vote recorded' } });

    await voteGroupQA(7, payload);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/qa/vote', payload);
  });

  it('accepts a group answer', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { message: 'Accepted' } });

    await acceptGroupAnswer(7, 50);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/answers/50/accept', {});
  });

  it('answers a group question', async () => {
    const payload = { body: 'Use a lidded outdoor bin.' };
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 5, question_id: 4 } });

    await answerGroupQuestion(7, 4, payload);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/questions/4/answers', payload);
  });
});

describe('group wiki helpers', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads group wiki pages', async () => {
    const response = { data: [{ id: 12, title: 'Compost guide', slug: 'compost-guide' }] };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupWikiPages(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/wiki');
    expect(result.data[0].slug).toBe('compost-guide');
  });

  it('loads one group wiki page by slug', async () => {
    const response = { data: { id: 12, title: 'Compost guide', slug: 'compost-guide', content: 'Use a lidded bin.' } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupWikiPage(7, 'compost-guide');

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/wiki/compost-guide');
    expect(result.data.content).toBe('Use a lidded bin.');
  });

  it('creates a group wiki page', async () => {
    const payload = { title: 'Tool care', content: 'Clean tools after use.' };
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 13, ...payload } });

    await createGroupWikiPage(7, payload);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/wiki', payload);
  });

  it('updates a group wiki page', async () => {
    const payload = { title: 'Tool care', content: 'Keep tools dry.', change_summary: 'Clarified storage.' };
    (api.put as jest.Mock).mockResolvedValue({ data: { id: 13, ...payload } });

    await updateGroupWikiPage(7, 13, payload);

    expect(api.put).toHaveBeenCalledWith('/api/v2/groups/7/wiki/13', payload);
  });

  it('loads group wiki revisions', async () => {
    const response = { data: [{ id: 99, content: 'Old copy', change_summary: 'Initial', editor: { id: 10, name: 'Alice' } }] };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupWikiRevisions(7, 13);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/wiki/13/revisions');
    expect(result.data[0].content).toBe('Old copy');
  });

  it('deletes a group wiki page', async () => {
    (api.delete as jest.Mock).mockResolvedValue({ data: { message: 'Deleted' } });

    await deleteGroupWikiPage(7, 13);

    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7/wiki/13');
  });
});

describe('group member helpers', () => {
  it('passes a scoped search, cursor and page size to the member endpoint', async () => {
    jest.mocked(api.get).mockResolvedValueOnce({ data: [], meta: { has_more: false, cursor: null } });

    await getGroupMembers(7, 'member-cursor', { query: '  Riley  ', perPage: 12 });

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/members', {
      per_page: '12',
      cursor: 'member-cursor',
      q: 'Riley',
    });
  });
});

describe('group task helpers', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads group tasks with default page size', async () => {
    const response = { data: [], meta: { cursor: null, has_more: false } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupTasks(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/tasks', { per_page: '50' });
    expect(result.data).toEqual([]);
  });

  it('loads group tasks with a status filter', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [], meta: { cursor: null, has_more: false } });

    await getGroupTasks(7, { status: 'in_progress' });

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/tasks', { per_page: '50', status: 'in_progress' });
  });

  it('loads group task stats', async () => {
    const response = { data: { total: 2, todo: 1, in_progress: 1, done: 0, overdue: 0 } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupTaskStats(7);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/task-stats');
    expect(result.data.total).toBe(2);
  });

  it('loads one group task for exact mutation readback', async () => {
    const response = { data: { id: 18, group_id: 7, title: 'Water seedlings', status: 'done' } };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getGroupTask(18);

    expect(api.get).toHaveBeenCalledWith('/api/v2/team-tasks/18');
    expect(result.data.id).toBe(18);
  });

  it('creates a group task', async () => {
    const payload = { title: 'Water seedlings', description: 'Use the small greenhouse cans.', priority: 'high' as const };
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 70, ...payload } });

    await createGroupTask(7, payload);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/tasks', payload);
  });

  it('updates a group task', async () => {
    (api.put as jest.Mock).mockResolvedValue({ data: { id: 70, status: 'done' } });

    await updateGroupTask(70, { status: 'done' });

    expect(api.put).toHaveBeenCalledWith('/api/v2/team-tasks/70', { status: 'done' });
  });

  it('deletes a group task', async () => {
    (api.delete as jest.Mock).mockResolvedValue(undefined);

    await deleteGroupTask(70);

    expect(api.delete).toHaveBeenCalledWith('/api/v2/team-tasks/70');
  });
});

describe('joinGroup', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends POST to the correct join endpoint with empty body', async () => {
    (api.post as jest.Mock).mockResolvedValue({ message: 'Joined successfully' });
    const result = await joinGroup(7);
    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/join', {});
    expect(result.message).toBe('Joined successfully');
  });
});

describe('leaveGroup', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends DELETE to the correct leave endpoint', async () => {
    (api.delete as jest.Mock).mockResolvedValue(undefined);
    await leaveGroup(7);
    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7/membership');
  });
});

describe('deleteGroup', () => {
  it('sends DELETE for the group itself, not for a membership', async () => {
    jest.clearAllMocks();
    (api.delete as jest.Mock).mockResolvedValue(undefined);
    await deleteGroup(7);
    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7');
  });
});

describe('group notification preferences', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  const preferences = {
    frequency: 'digest' as const,
    email_enabled: false,
    push_enabled: true,
    updated_at: '2026-09-26T12:00:00Z',
  };

  it('reads and writes the exact group-scoped preference contract', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: preferences });
    (api.put as jest.Mock).mockResolvedValue({ data: { message: 'Saved', preferences } });

    await expect(getGroupNotificationPreferences(7)).resolves.toEqual(preferences);
    await expect(updateGroupNotificationPreferences(7, {
      frequency: 'digest',
      email_enabled: false,
      push_enabled: true,
    })).resolves.toEqual(preferences);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/notification-prefs');
    expect(api.put).toHaveBeenCalledWith('/api/v2/groups/7/notification-prefs', {
      frequency: 'digest',
      email_enabled: false,
      push_enabled: true,
    });
  });

  it('rejects malformed preference responses and invalid group ids', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: { ...preferences, push_enabled: 'yes' } });
    await expect(getGroupNotificationPreferences(7)).rejects.toThrow('Invalid group notification preferences response');
    await expect(getGroupNotificationPreferences(0)).rejects.toThrow('Invalid group');
    await expect(updateGroupNotificationPreferences(0, preferences)).rejects.toThrow('Invalid group');
  });
});

describe('group manager invitations', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  const invite = {
    id: 41,
    type: 'link' as const,
    email: null,
    status: 'pending' as const,
    invite_url: 'https://example.test/groups/invite/token',
    expires_at: '2026-10-10T00:00:00Z',
    created_at: '2026-09-26T00:00:00Z',
    invited_by: 8,
    inviter_name: 'Group Manager',
    capabilities: { can_revoke: true },
  };

  it('lists pending invitations and creates an expiry-bounded link', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [invite] });
    (api.post as jest.Mock).mockResolvedValue({ data: invite });

    await expect(getGroupInvites(7)).resolves.toEqual([invite]);
    await expect(createGroupInviteLink(7, 14)).resolves.toEqual(invite);

    expect(api.get).toHaveBeenCalledWith('/api/v2/groups/7/invites');
    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/invites/link', { expiry_days: 14 });
  });

  it('sends the normalized email draft and revokes the selected invitation', async () => {
    const results = [{ email: 'member@example.test', status: 'sent' as const, email_delivered: true }];
    (api.post as jest.Mock).mockResolvedValue({ data: results });
    (api.delete as jest.Mock).mockResolvedValue(undefined);

    await expect(sendGroupEmailInvites(7, ['member@example.test'], '  Welcome  ')).resolves.toEqual(results);
    await revokeGroupInvite(7, 41);

    expect(api.post).toHaveBeenCalledWith('/api/v2/groups/7/invites/email', {
      emails: ['member@example.test'], message: 'Welcome',
    });
    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7/invites/41');
  });

  it('rejects invalid identifiers and expiry before transport', async () => {
    await expect(getGroupInvites(0)).rejects.toThrow('Invalid group');
    await expect(createGroupInviteLink(7, 91)).rejects.toThrow('Invalid invitation expiry');
    await expect(sendGroupEmailInvites(7, [], '')).rejects.toThrow('Invalid invitation recipients');
    await expect(revokeGroupInvite(7, 0)).rejects.toThrow('Invalid invitation');
    expect(api.get).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    expect(api.delete).not.toHaveBeenCalled();
  });

  it('fails closed on malformed invitation responses', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [{ ...invite, id: 0 }] });
    await expect(getGroupInvites(7)).rejects.toThrow('Invalid group invitation response');
    (api.get as jest.Mock).mockResolvedValue({ data: [{ ...invite, capabilities: { can_revoke: 'yes' } }] });
    await expect(getGroupInvites(7)).rejects.toThrow('Invalid group invitation response');
    (api.post as jest.Mock).mockResolvedValueOnce({ data: { ...invite, expires_at: 'not-a-date' } });
    await expect(createGroupInviteLink(7, 14)).rejects.toThrow('Invalid group invitation response');
    (api.post as jest.Mock).mockResolvedValueOnce({ data: [{ email: 'member@example.test', status: 'mystery' }] });
    await expect(sendGroupEmailInvites(7, ['member@example.test'], '')).rejects.toThrow('Invalid group invitation response');
    (api.post as jest.Mock).mockResolvedValueOnce({ data: [{ email: 'member@example.test', status: 'sent' }] });
    await expect(sendGroupEmailInvites(7, ['member@example.test'], '')).rejects.toThrow('Invalid group invitation response');
  });
});

describe('group join request decisions', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends the stable decision key in both the body and header', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { user_id: 21, action: 'accept', result: 'approved' } });

    await handleGroupJoinRequest(7, 21, 'accept', 'mobile-group-join-decision-1');

    expect(api.post).toHaveBeenCalledWith(
      '/api/v2/groups/7/requests/21',
      { action: 'accept', idempotency_key: 'mobile-group-join-decision-1' },
      { headers: { 'Idempotency-Key': 'mobile-group-join-decision-1' } },
    );
  });
});

describe('group manager automation', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('uses the durable key in both scheduled-post transports', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 31 } });
    const payload = {
      post_type: 'discussion' as const, title: 'Next meeting', content: 'Agenda and updates',
      scheduled_at: '2026-11-01T10:30:00.000Z', is_recurring: true, recurrence_pattern: 'weekly' as const,
    };
    await createGroupScheduledPost(7, payload, 'mobile-scheduled-key');
    expect(api.post).toHaveBeenCalledWith(
      '/api/v2/groups/7/scheduled-posts',
      { ...payload, idempotency_key: 'mobile-scheduled-key' },
      { headers: { 'Idempotency-Key': 'mobile-scheduled-key' } },
    );
  });

  it('uses the manager readback and cancellation endpoints', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [] });
    (api.delete as jest.Mock).mockResolvedValue({ data: { message: 'ok' } });
    (api.put as jest.Mock).mockResolvedValue({ data: { enabled: true, message: 'Welcome' } });
    await getGroupScheduledPosts(7);
    await cancelGroupScheduledPost(7, 31);
    await getGroupWelcomeConfig(7);
    await updateGroupWelcomeConfig(7, { enabled: true, message: 'Welcome' });
    expect(api.get).toHaveBeenNthCalledWith(1, '/api/v2/groups/7/scheduled-posts');
    expect(api.get).toHaveBeenNthCalledWith(2, '/api/v2/groups/7/welcome');
    expect(api.delete).toHaveBeenCalledWith('/api/v2/groups/7/scheduled-posts/31');
    expect(api.put).toHaveBeenCalledWith('/api/v2/groups/7/welcome', { enabled: true, message: 'Welcome' });
  });
});
