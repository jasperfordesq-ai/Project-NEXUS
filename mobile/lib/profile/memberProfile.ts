// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { getUserEndorsements, type Endorsement } from '@/lib/api/endorsements';
import type { Exchange } from '@/lib/api/exchanges';
import {
  getFederationMember,
  getFederationMemberReviews,
  type FederatedConnectionStatus,
} from '@/lib/api/federation';
import { getBadges, getGamificationProfile, type Badge, type GamificationProfile } from '@/lib/api/gamification';
import { getMember, getMemberListings, getMemberReviews, type MemberReview, type PageMeta } from '@/lib/api/members';
import { isRefusal } from '@/lib/api/refusal';
import { dateLocale } from '@/lib/utils/dateLocale';

export type TFunction = (key: string, options?: Record<string, unknown>) => string;

export type MemberBadge = Badge & { badge_key?: string; earned?: boolean };

export interface ProfileListing extends Partial<Omit<Exchange, 'id' | 'title' | 'type' | 'hours_estimate' | 'estimated_hours'>> {
  id: number | string;
  title: string;
  type?: string | null;
  /** Text such as "1.00" from the server. */
  hours_estimate?: number | string | null;
  estimated_hours?: number | string | null;
}

/** One list on the page. `failed` is a fault worth a "Try again", never a refusal. */
export interface ProfilePart<T> {
  items: T[];
  cursor: string | null;
  hasMore: boolean;
  failed: boolean;
}

export interface MemberProfile {
  id: number | string;
  name?: string;
  first_name?: string;
  bio?: string | null;
  tagline?: string | null;
  avatar?: string | null;
  avatar_url?: string | null;
  avatar_alt?: string | null;
  location?: string | null;
  skills?: string[];
  created_at?: string | null;
  joined_at?: string | null;
  is_online?: boolean;
  total_hours_given?: number;
  total_hours_received?: number;
  groups_count?: number;
  events_attended?: number;
  stats?: { listings_count?: number; reviews_count?: number; average_rating?: number | null };
  rating?: number | null;
  tenant_id?: number | string;
  tenant_name?: string;
  timebank?: { id: number | string; name: string };
  service_reach?: string | null;
  messaging_enabled?: boolean;
  transactions_enabled?: boolean;
  reputation_score?: number | null;
  reputation_count?: number;
  safeguarding?: { contact_allowed?: boolean; detail?: string | null; message?: string | null } | null;
  /** A federated profile sends an object; one of your own community's sends a bare word. */
  connection_status?: FederatedConnectionStatus | string | null;
  listings?: ProfileListing[];
}

export interface LoadedProfile {
  member: MemberProfile;
  listings: ProfilePart<ProfileListing>;
  reviews: ProfilePart<MemberReview>;
  endorsements: Endorsement[];
  achievements: { profile: GamificationProfile | null; badges: MemberBadge[] } | null;
}

/** Which member an address names. `me`, or no id at all, is the signed-in member. */
export type ProfileTarget =
  | { kind: 'member'; id: number }
  | { kind: 'external'; id: string }
  | { kind: 'signedOut' }
  | { kind: 'invalid' };

export function profileTarget(rawId: string | string[] | undefined, authId: unknown): ProfileTarget {
  const raw = (Array.isArray(rawId) ? rawId[0] : rawId)?.trim() ?? '';
  if (raw.startsWith('ext-')) return { kind: 'external', id: raw };
  if (raw === '' || raw === 'me') {
    const own = Number(authId);
    return Number.isSafeInteger(own) && own > 0 ? { kind: 'member', id: own } : { kind: 'signedOut' };
  }
  // Another id that cannot be a member must not fall back to showing the reader their own page.
  const id = /^\d+$/.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(id) && id > 0 ? { kind: 'member', id } : { kind: 'invalid' };
}

export function externalTenantId(memberId: string): string | null {
  const parts = memberId.split('-', 3);
  return parts[0] === 'ext' && parts[1] ? `ext-${parts[1]}` : null;
}

export const PROFILE_PAGE_SIZE = 6;

const NOTHING: ProfilePart<never> = { items: [], cursor: null, hasMore: false, failed: false };

/** A list and where its next page starts. A refusal leaves it empty; a fault says so. */
async function part<T>(request: Promise<{ data?: T[] | null; meta?: PageMeta | null }> | null): Promise<ProfilePart<T>> {
  if (!request) return NOTHING;
  try {
    const response = await request;
    const cursor = response.meta?.cursor ?? response.meta?.next_cursor ?? null;
    return {
      items: Array.isArray(response.data) ? response.data : [],
      cursor,
      hasMore: Boolean(response.meta?.has_more && cursor),
      failed: false,
    };
  } catch (error) {
    return { ...NOTHING, failed: !isRefusal(error) };
  }
}

/** A list already on screen is not taken away because fetching it again failed. */
function keepLastGood<T>(next: ProfilePart<T>, previous: ProfilePart<T> | undefined): ProfilePart<T> {
  return next.failed && previous && !previous.failed ? previous : next;
}

export async function loadFederatedProfile(id: number, tenantId: number | null, previous?: LoadedProfile): Promise<LoadedProfile> {
  const [profile, reviews] = await Promise.all([
    getFederationMember(id, tenantId ?? undefined),
    part<MemberReview>(getFederationMemberReviews(id, tenantId ?? undefined)),
  ]);
  const member = profile.data as unknown as MemberProfile;
  return {
    member,
    listings: { ...NOTHING, items: member.listings ?? [] },
    reviews: keepLastGood(reviews, previous?.reviews),
    endorsements: [],
    achievements: null,
  };
}

export async function loadLocalProfile(
  id: number,
  shows: { listings: boolean; reviews: boolean; achievements: boolean },
  previous?: LoadedProfile,
): Promise<LoadedProfile> {
  // Only what the community has switched on is asked for; the server refuses the rest.
  const [profile, listings, reviews, endorsements, level, badges] = await Promise.all([
    getMember(id),
    part<ProfileListing>(shows.listings ? getMemberListings(id, PROFILE_PAGE_SIZE) as Promise<{ data: ProfileListing[]; meta?: PageMeta }> : null),
    part<MemberReview>(shows.reviews ? getMemberReviews(id, PROFILE_PAGE_SIZE) : null),
    getUserEndorsements(id).then((response) => response.data, () => previous?.endorsements ?? []),
    shows.achievements ? getGamificationProfile(id).then((response) => response.data, () => null) : null,
    shows.achievements ? getBadges(id).then((response) => (response.data ?? []) as MemberBadge[], () => []) : [],
  ]);
  return {
    member: profile.data as unknown as MemberProfile,
    listings: keepLastGood(listings, previous?.listings),
    reviews: keepLastGood(reviews, previous?.reviews),
    endorsements,
    achievements: level || badges.length > 0 ? { profile: level, badges } : null,
  };
}

/** First names only: the server decides who may see more, and says so in `name`. */
export function memberDisplayName(member: MemberProfile): string {
  return member.name?.trim() || member.first_name?.trim() || '';
}

export function reviewerName(review: MemberReview, t: TFunction): string {
  return review.reviewer?.name?.trim() || review.reviewer?.first_name?.trim() || t('profile.anonymousReviewer');
}

/** The rating and how many reviews stand behind it, or null when nobody has reviewed them. */
export function ratingSummary(member: MemberProfile, federated: boolean): { average: number; count: number | null } | null {
  const average = Number(federated ? member.reputation_score : member.stats?.average_rating ?? member.rating);
  const count = federated ? member.reputation_count : member.stats?.reviews_count;
  if (!Number.isFinite(average) || average <= 0 || count === 0) return null;
  return { average, count: typeof count === 'number' ? count : null };
}

/** Null when there is no date to write, so no page ever shows "Invalid Date". */
export function profileDate(value: string | null | undefined, withDay: boolean): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(dateLocale(), { year: 'numeric', month: 'long', ...(withDay ? { day: 'numeric' } : {}) });
}

export interface SkillEndorsements {
  count: number;
  mine: boolean;
}

/** Names the server takes for one skill: it tells neither capitals nor accents apart. */
export function skillKey(skill: string): string {
  return skill.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function endorsementsBySkill(endorsements: Endorsement[], viewerId: unknown): Map<string, SkillEndorsements> {
  const bySkill = new Map<string, SkillEndorsements>();
  for (const endorsement of endorsements) {
    const key = skillKey(endorsement.skill?.name ?? '');
    if (!key) continue;
    const current = bySkill.get(key) ?? { count: 0, mine: false };
    bySkill.set(key, {
      count: current.count + 1,
      mine: current.mine || (Number(viewerId) > 0 && Number(endorsement.endorsed_by?.id) === Number(viewerId)),
    });
  }
  return bySkill;
}
