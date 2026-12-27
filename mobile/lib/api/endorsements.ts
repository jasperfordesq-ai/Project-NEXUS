// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';

export const SKILL_LEVELS = ['beginner', 'intermediate', 'advanced', 'expert'] as const;
export type SkillLevel = (typeof SKILL_LEVELS)[number];

/** One of the member's own skills. */
export interface Skill {
  id: number;
  name: string;
  category: string | null;
  category_id: number | null;
  /** Null for a level this app does not know. */
  level: SkillLevel | null;
  offering: boolean;
  requesting: boolean;
  endorsement_count: number;
}

/** What a member says about a skill. Its name is fixed once it is saved: endorsements go by it. */
export interface SkillDetails {
  category_id: number | null;
  level: SkillLevel;
  offering: boolean;
  requesting: boolean;
}

/** A skill somebody in the community lists. */
export interface ListedSkill {
  name: string;
  category_id: number | null;
  members: number;
}

export interface Endorsement {
  id: number;
  skill: { id: number; name: string; category: string | null };
  endorsed_by: {
    id: number;
    name: string;
    avatar: string | null;
  };
  message: string | null;
  created_at: string;
}

export interface EndorsementsResponse {
  data: Endorsement[];
  meta: {
    total: number;
    has_more: boolean;
    cursor: string | null;
  };
}

export interface SkillCategory {
  id: number;
  name: string;
  slug?: string | null;
  description?: string | null;
  icon?: string | null;
  skills_count?: number | string | null;
  children?: SkillCategory[];
}

export interface CategorySkill {
  skill_name: string;
  user_count: number | string;
  offering_count?: number | string | null;
  requesting_count?: number | string | null;
}

export interface SkillCategoryDetail extends SkillCategory {
  skills: CategorySkill[];
}

export interface SkillMember {
  id: number;
  first_name?: string | null;
  last_name?: string | null;
  name?: string | null;
  avatar?: string | null;
  profile_type?: string | null;
  organization_name?: string | null;
  proficiency_level?: string | null;
  is_offering?: boolean | number | null;
  is_requesting?: boolean | number | null;
}

interface RawUserSkill {
  id: number;
  skill_name: string;
  category_id?: number | null;
  category_name?: string | null;
  proficiency_level?: string | null;
  is_offering?: boolean | number | null;
  is_requesting?: boolean | number | null;
  endorsement_count?: number | string | null;
}

interface RawEndorsementGroup {
  endorsements?: {
    id: number;
    endorser_id: number;
    endorser_name: string | null;
    endorser_avatar: string | null;
    comment: string | null;
    created_at: string;
  }[];
  skill_name?: string | null;
  count?: number | string | null;
  endorsed_by_names?: string | null;
  endorsed_by_ids?: string | null;
  endorsed_by_avatars?: string | null;
  latest_endorsement?: string | null;
}

interface RawEndorsementsResponse {
  data?: {
    endorsements?: RawEndorsementGroup[];
    stats?: Record<string, unknown>;
  } | RawEndorsementGroup[];
  meta?: EndorsementsResponse['meta'];
}

export function skillLevel(value: string | null | undefined): SkillLevel | null {
  return SKILL_LEVELS.find((level) => level === value) ?? null;
}

function normalizeSkills(response: { data?: RawUserSkill[] | null }): { data: Skill[] } {
  return {
    data: (response.data ?? []).map((raw) => ({
      id: raw.id,
      name: raw.skill_name,
      category: raw.category_name ?? null,
      category_id: raw.category_id ?? null,
      level: skillLevel(raw.proficiency_level),
      offering: Boolean(raw.is_offering),
      requesting: Boolean(raw.is_requesting),
      endorsement_count: Number(raw.endorsement_count ?? 0),
    })),
  };
}

function splitCsv(value?: string | null): string[] {
  if (!value) return [];
  return value.split(',').map((part) => part.trim());
}

function normalizeEndorsementGroups(groups: RawEndorsementGroup[]): Endorsement[] {
  return groups.flatMap((group, groupIndex) => {
    const skillName = group.skill_name ?? '';
    if (Array.isArray(group.endorsements)) {
      return group.endorsements.map((row) => ({
        id: row.id,
        skill: { id: groupIndex + 1, name: skillName, category: null },
        endorsed_by: { id: row.endorser_id, name: row.endorser_name ?? '', avatar: row.endorser_avatar },
        message: row.comment,
        created_at: row.created_at,
      }));
    }
    const names = splitCsv(group.endorsed_by_names);
    const ids = splitCsv(group.endorsed_by_ids);
    const avatars = splitCsv(group.endorsed_by_avatars);
    const fallbackCount = Math.max(Number(group.count ?? 0), 1);
    const rows = names.length > 0 ? names : Array.from({ length: fallbackCount }, () => '');

    return rows.map((name, index) => ({
      id: Number(ids[index] ?? 0) || Number(`${groupIndex + 1}${index + 1}`),
      skill: {
        id: groupIndex + 1,
        name: skillName,
        category: null,
      },
      endorsed_by: {
        id: Number(ids[index] ?? 0),
        name: name || skillName,
        avatar: avatars[index] || null,
      },
      message: null,
      created_at: group.latest_endorsement ?? '',
    }));
  });
}

/**
 * GET /api/v2/members/{userId}/endorsements — endorsements for a user.
 */
export function getUserEndorsements(
  userId: number,
  cursor?: string | null,
): Promise<EndorsementsResponse> {
  const params: Record<string, string> = {};
  if (cursor) params['cursor'] = cursor;
  return api.get<RawEndorsementsResponse>(`${API_V2}/members/${userId}/endorsements`, params)
    .then((response) => {
      const groups = Array.isArray(response.data) ? response.data : response.data?.endorsements ?? [];
      const endorsements = normalizeEndorsementGroups(groups);
      return {
        data: endorsements,
        meta: response.meta ?? {
          total: endorsements.length,
          has_more: false,
          cursor: null,
        },
      };
    });
}

/** GET /api/v2/users/me/skills — the member's own skills. */
export function getMySkills(): Promise<{ data: Skill[] }> {
  return api.get<{ data?: RawUserSkill[] }>(`${API_V2}/users/me/skills`).then(normalizeSkills);
}

/**
 * POST /api/v2/members/{userId}/endorse — endorse a skill on another member's profile.
 *
 * 🔴 This function had ZERO callers app-wide, so no member could endorse anyone from the
 * app: endorsements could only ever arrive from the website. Worse, it would not have
 * worked if it had been called — it sent `skill_id` alone, and `EndorsementService::endorse`
 * requires `skill_name` and refuses without it (`skill_id` is optional and only stored).
 * A profile's skills come back as plain strings, so the name is what the caller has.
 * Found by the 2026-09-07 audit (F/F-3).
 *
 * Refusals worth passing on: 409 `ALREADY_ENDORSED`, and 422 `SELF_ENDORSEMENT`.
 */
export function endorseSkill(
  userId: number,
  skillName: string,
  comment?: string,
): Promise<{ data: { endorsement_id: number; message: string } }> {
  return api.post<{ data: { endorsement_id: number; message: string } }>(
    `${API_V2}/members/${userId}/endorse`,
    {
      skill_name: skillName,
      ...(comment ? { comment } : {}),
    },
  );
}

/**
 * DELETE /api/v2/members/{userId}/endorse — take back an endorsement you gave.
 */
export function removeSkillEndorsement(
  userId: number,
  skillName: string,
): Promise<{ data: { message: string } }> {
  // Sent as a query parameter: `api.delete` carries no body, and the controller reads
  // `input('skill_name') ?? query('skill_name')` for exactly this reason.
  return api.delete<{ data: { message: string } }>(
    `${API_V2}/members/${userId}/endorse`,
    { params: { skill_name: skillName } },
  );
}

/** POST /api/v2/users/me/skills — add a skill. Answers with all of the member's skills. */
export function addSkill(name: string, details: SkillDetails): Promise<{ data: Skill[] }> {
  return api.post<{ data?: RawUserSkill[] }>(`${API_V2}/users/me/skills`, {
    skill_name: name,
    category_id: details.category_id,
    proficiency_level: details.level,
    is_offering: details.offering,
    is_requesting: details.requesting,
  }).then(normalizeSkills);
}

/** PUT /api/v2/users/me/skills/{skillId} — answers with all of the member's skills. */
export function updateSkill(skillId: number, details: SkillDetails): Promise<{ data: Skill[] }> {
  return api.put<{ data?: RawUserSkill[] }>(`${API_V2}/users/me/skills/${skillId}`, {
    // Zero takes it out of its category; an older server passes over a null.
    category_id: details.category_id ?? 0,
    proficiency_level: details.level,
    is_offering: details.offering,
    is_requesting: details.requesting,
  }).then(normalizeSkills);
}

/**
 * DELETE /api/v2/users/me/skills/{skillId} — remove a skill from the current user's profile.
 */
export function removeSkill(skillId: number): Promise<void> {
  return api.delete<void>(`${API_V2}/users/me/skills/${skillId}`);
}

/**
 * GET /api/v2/skills/search — skills members list whose name has these letters in it.
 *
 * An older server sends a skill once for each category it is filed under, so rows with the
 * same name are put together here. `more` says the answer was cut short; 50 is the most it gives.
 */
export async function findSkills(query: string, limit = 50): Promise<{ data: ListedSkill[]; more: boolean }> {
  const q = query.trim();
  if (!q) return { data: [], more: false };
  const response = await api.get<{ data?: { skill_name: string; category_id?: number | null; user_count?: number | string }[] }>(
    `${API_V2}/skills/search`, { q, limit: String(limit) },
  );
  const byName = new Map<string, ListedSkill>();
  for (const row of response.data ?? []) {
    const key = row.skill_name.trim().toLowerCase();
    const known = byName.get(key);
    byName.set(key, {
      name: known?.name ?? row.skill_name,
      category_id: known?.category_id ?? row.category_id ?? null,
      members: (known?.members ?? 0) + Number(row.user_count ?? 0),
    });
  }
  return { data: [...byName.values()], more: (response.data ?? []).length >= limit };
}

export function getSkillCategories(): Promise<{ data: SkillCategory[] }> {
  return api.get<{ data: SkillCategory[] }>(`${API_V2}/skills/categories`);
}

export function getSkillCategory(id: number): Promise<{ data: SkillCategoryDetail }> {
  return api.get<{ data: SkillCategoryDetail }>(`${API_V2}/skills/categories/${id}`);
}

/** The most the server answers with; it has no second page. */
export const SKILL_MEMBERS_MAX = 50;

export function getMembersWithSkill(skillName: string, limit = SKILL_MEMBERS_MAX): Promise<{ data: SkillMember[] }> {
  return api.get<{ data: SkillMember[] }>(`${API_V2}/skills/members`, {
    skill: skillName,
    limit: String(limit),
  });
}
