// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/api/client', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() },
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
  getUserEndorsements,
  getMySkills,
  endorseSkill,
  removeSkillEndorsement,
  addSkill,
  removeSkill,
  findSkills,
  updateSkill,
  getMembersWithSkill,
  getSkillCategory,
  getSkillCategories,
} from './endorsements';
import type { EndorsementsResponse, SkillDetails, Endorsement } from './endorsements';

const mockSkill = { id: 10, name: 'Gardening', category: 'Outdoors' };

const mockEndorsement: Endorsement = {
  id: 1,
  skill: mockSkill,
  endorsed_by: { id: 99, name: 'Alice', avatar: null },
  message: 'Great work!',
  created_at: '2026-01-01T00:00:00Z',
};

const mockEndorsementsResponse: EndorsementsResponse = {
  data: [mockEndorsement],
  meta: { total: 1, has_more: false, cursor: null },
};

const mockRawSkillsResponse = {
  data: [
    {
      id: 10,
      skill_name: 'Gardening',
      category_name: 'Outdoors',
      endorsement_count: '2',
      proficiency_level: 'expert',
      is_offering: 1,
      is_requesting: 0,
    },
  ],
};

describe('getUserEndorsements', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('still reads the legacy grouped response before the API upgrade', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: { endorsements: [{
      skill_name: 'Gardening', count: 1, endorsed_by_names: 'Sam Jones',
      endorsed_by_ids: '10', endorsed_by_avatars: '/sam.png', latest_endorsement: '2026-01-02',
    }] } });
    const result = await getUserEndorsements(42);
    expect(result.data).toHaveLength(1);
    expect(result.data[0].endorsed_by).toEqual({ id: 10, name: 'Sam Jones', avatar: '/sam.png' });
    expect(result.data[0].skill.name).toBe('Gardening');
  });

  it('uses structured records without splitting names or shifting missing avatars', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: { endorsements: [
      { skill_name: 'Gardening', count: 2, endorsed_by_names: 'incorrect legacy names', endorsements: [
        { id: 701, endorser_id: 9, endorser_name: 'Alex, Jr. Smith', endorser_avatar: null, comment: 'Thank you', created_at: '2026-01-01' },
        { id: 702, endorser_id: 10, endorser_name: 'Sam Jones', endorser_avatar: '/sam.png', comment: null, created_at: '2026-01-02' },
      ] },
      { skill_name: 'Cooking', count: 1, endorsements: [
        { id: 703, endorser_id: 9, endorser_name: 'Alex, Jr. Smith', endorser_avatar: null, comment: null, created_at: '2026-01-03' },
      ] },
    ] } });
    const result = await getUserEndorsements(42);
    expect(result.data.map(row => row.id)).toEqual([701, 702, 703]);
    expect(result.data[0].endorsed_by).toEqual({ id: 9, name: 'Alex, Jr. Smith', avatar: null });
    expect(result.data[1].endorsed_by.avatar).toBe('/sam.png');
    expect(result.data[0].message).toBe('Thank you');
    expect(result.data[0].created_at).toBe('2026-01-01');
    expect(result.data[2].skill.name).toBe('Cooking');
  });

  it('calls the correct endpoint with no cursor on first page', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockEndorsementsResponse);
    const result = await getUserEndorsements(42);
    expect(api.get).toHaveBeenCalledWith('/api/v2/members/42/endorsements', {});
    expect(result.data).toHaveLength(1);
    expect(result.meta.has_more).toBe(false);
  });

  it('includes cursor param when provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockEndorsementsResponse);
    await getUserEndorsements(42, 'cursor-xyz');
    expect(api.get).toHaveBeenCalledWith('/api/v2/members/42/endorsements', { cursor: 'cursor-xyz' });
  });

  it('omits cursor when null is passed', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockEndorsementsResponse);
    await getUserEndorsements(7, null);
    const params = (api.get as jest.Mock).mock.calls[0][1] as Record<string, string>;
    expect(params).not.toHaveProperty('cursor');
  });

  it('rejects with the underlying error on API failure', async () => {
    (api.get as jest.Mock).mockRejectedValue(new Error('Network error'));
    await expect(getUserEndorsements(1)).rejects.toThrow('Network error');
  });
});

describe('getMySkills', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('reads each skill with its level, direction and category', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockRawSkillsResponse);
    const result = await getMySkills();
    expect(api.get).toHaveBeenCalledWith('/api/v2/users/me/skills');
    expect(result.data).toEqual([{
      id: 10, name: 'Gardening', category: 'Outdoors', category_id: null, level: 'expert',
      offering: true, requesting: false, endorsement_count: 2,
    }]);
  });

  it('gives no level for one this app does not know', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [{ id: 1, skill_name: 'Chess', proficiency_level: 'guru' }] });
    expect((await getMySkills()).data[0].level).toBeNull();
  });
});

describe('endorseSkill', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  /*
    🔴 These two used to pin the WRONG payload.

    The function sent `skill_id` alone, and `EndorsementService::endorse` requires
    `skill_name` and refuses without it — `skill_id` is optional and only stored. So the
    test proved the app sent something the server would reject. It never showed up
    because the function had no callers anywhere in the app: a member could not endorse
    anyone at all, and endorsements could only ever arrive from the website. Found by the
    2026-09-07 audit (F/F-3).
  */
  it('🔴 sends the skill NAME, which is the field the server requires', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { endorsement_id: 1, message: 'Endorsement added' } });

    const result = await endorseSkill(5, 'Gardening', 'Great help!');

    expect(api.post).toHaveBeenCalledWith('/api/v2/members/5/endorse', {
      skill_name: 'Gardening',
      comment: 'Great help!',
    });
    expect(result.data.endorsement_id).toBe(1);
  });

  it('omits the comment entirely when none was written', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { endorsement_id: 2, message: 'Endorsement added' } });

    await endorseSkill(5, 'Gardening');

    const body = (api.post as jest.Mock).mock.calls[0][1] as Record<string, unknown>;
    expect(body.skill_name).toBe('Gardening');
    expect('comment' in body).toBe(false);
  });
});

describe('removeSkillEndorsement', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends the skill name as a query parameter, because DELETE carries no body', async () => {
    (api.delete as jest.Mock).mockResolvedValue({ data: { message: 'Removed' } });

    await removeSkillEndorsement(5, 'Gardening');

    expect(api.delete).toHaveBeenCalledWith('/api/v2/members/5/endorse', {
      params: { skill_name: 'Gardening' },
    });
  });
});

const details: SkillDetails = { category_id: null, level: 'beginner', offering: true, requesting: true };

describe('addSkill', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends everything the member said, and reads back all their skills', async () => {
    (api.post as jest.Mock).mockResolvedValue(mockRawSkillsResponse);
    const result = await addSkill('Cooking', details);
    expect(api.post).toHaveBeenCalledWith('/api/v2/users/me/skills', {
      skill_name: 'Cooking', category_id: null, proficiency_level: 'beginner', is_offering: true, is_requesting: true,
    });
    expect(result.data[0].name).toBe('Gardening');
  });
});

describe('updateSkill', () => {
  it('sends the change, and zero to take a skill out of its category', async () => {
    (api.put as jest.Mock).mockResolvedValue(mockRawSkillsResponse);
    const result = await updateSkill(10, details);
    expect(api.put).toHaveBeenCalledWith('/api/v2/users/me/skills/10', {
      category_id: 0, proficiency_level: 'beginner', is_offering: true, is_requesting: true,
    });
    expect(result.data).toHaveLength(1);
  });
});

describe('removeSkill', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('sends DELETE to the correct skill endpoint', async () => {
    (api.delete as jest.Mock).mockResolvedValue(undefined);
    await removeSkill(10);
    expect(api.delete).toHaveBeenCalledWith('/api/v2/users/me/skills/10');
  });

  it('propagates errors from the API', async () => {
    (api.delete as jest.Mock).mockRejectedValue(new Error('Forbidden'));
    await expect(removeSkill(10)).rejects.toThrow('Forbidden');
  });
});

describe('findSkills', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('puts together a skill an older server sends once for each category', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [
      { skill_name: 'Gardening', category_id: null, user_count: '2' },
      { skill_name: 'gardening', category_id: 4, user_count: 1 },
      { skill_name: 'Garden design', category_id: 4, user_count: 1 },
    ] });
    const result = await findSkills(' garden ');
    expect(api.get).toHaveBeenCalledWith('/api/v2/skills/search', { q: 'garden', limit: '50' });
    expect(result.data).toEqual([
      { name: 'Gardening', category_id: 4, members: 3 },
      { name: 'Garden design', category_id: 4, members: 1 },
    ]);
  });

  it('says when the answer was cut short, counting the rows as they were sent', async () => {
    const row = { skill_name: 'Gardening', category_id: null, user_count: 1 };
    (api.get as jest.Mock).mockResolvedValue({ data: [row, row] });
    expect(await findSkills('ga', 2)).toMatchObject({ data: [{ members: 2 }], more: true });
    expect((await findSkills('ga', 3)).more).toBe(false);
  });

  it('does not ask for nothing', async () => {
    expect((await findSkills('  ')).data).toEqual([]);
    expect(api.get).not.toHaveBeenCalled();
  });
});

describe('getSkillCategories', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads the public skill category tree', async () => {
    const response = {
      data: [{ id: 1, name: 'Home & Garden', skills_count: 5, children: [] }],
    };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getSkillCategories();

    expect(api.get).toHaveBeenCalledWith('/api/v2/skills/categories');
    expect(result.data[0].name).toBe('Home & Garden');
  });
});

describe('getSkillCategory', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads category detail with skill breakdown', async () => {
    const response = {
      data: {
        id: 1,
        name: 'Home & Garden',
        skills: [{ skill_name: 'Gardening', user_count: 4, offering_count: 3, requesting_count: 1 }],
      },
    };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getSkillCategory(1);

    expect(api.get).toHaveBeenCalledWith('/api/v2/skills/categories/1');
    expect(result.data.skills[0].skill_name).toBe('Gardening');
  });
});

describe('getMembersWithSkill', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads members who have a selected skill', async () => {
    const response = {
      data: [{ id: 2, first_name: 'Alice', last_name: 'Member', proficiency_level: 'advanced' }],
    };
    (api.get as jest.Mock).mockResolvedValue(response);

    const result = await getMembersWithSkill('Gardening', 12);

    expect(api.get).toHaveBeenCalledWith('/api/v2/skills/members', { skill: 'Gardening', limit: '12' });
    expect(result.data[0].first_name).toBe('Alice');
  });
});
