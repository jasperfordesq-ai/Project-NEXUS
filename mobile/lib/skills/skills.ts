// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** What the skills pages say about a skill or a member, kept apart from how it is drawn. */

import type { Href } from 'expo-router';

import type { Endorsement, SkillCategory, SkillMember } from '@/lib/api/endorsements';
import { parseServerInstant } from '@/lib/feed/feedCard';
import { dateLocale } from '@/lib/utils/dateLocale';

export type SkillsTab = 'mine' | 'endorsements' | 'find';

/** `skills` is the name the website's settings use for the member's own list. */
export function resolveSkillsTab(raw: string | undefined): SkillsTab | null {
  if (raw === 'mine' || raw === 'skills') return 'mine';
  if (raw === 'endorsements' || raw === 'find') return raw;
  return null;
}

export function skillHref(name: string): Href {
  return { pathname: '/(modals)/skills', params: { skill: name } } as unknown as Href;
}

export function skillCategoryHref(category: Pick<SkillCategory, 'id'>): Href {
  return { pathname: '/(modals)/skills', params: { category: String(category.id) } } as unknown as Href;
}

/** Newest first: the server sends the most endorsed skill first, so a new one could be at the end. */
export function newestFirst(endorsements: readonly Endorsement[]): Endorsement[] {
  const at = (row: Endorsement) => parseServerInstant(row.created_at)?.getTime() ?? 0;
  return [...endorsements].sort((a, b) => at(b) - at(a) || b.id - a.id);
}

export function endorsementDate(value: string | null | undefined): string | null {
  return parseServerInstant(value)?.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) ?? null;
}

/** An organisation goes by its own name, never by that of the person who looks after the account. */
export function skillMemberName(member: SkillMember, fallback: string): string {
  const own = member.profile_type === 'organisation' ? member.organization_name?.trim() : '';
  return own || member.name?.trim() || [member.first_name, member.last_name].filter(Boolean).join(' ').trim() || fallback;
}

/** How many skills a category opens on, the ones in its subcategories included. */
export function skillsUnder(category: SkillCategory): number {
  return Number(category.skills_count ?? 0) + (category.children ?? []).reduce((sum, child) => sum + skillsUnder(child), 0);
}

export function findCategory(tree: readonly SkillCategory[], id: number): SkillCategory | null {
  for (const category of tree) {
    const found = category.id === id ? category : findCategory(category.children ?? [], id);
    if (found) return found;
  }
  return null;
}

/** Every category as one choice each, a subcategory with its parent's name before it. */
export function categoryChoices(tree: readonly SkillCategory[], parent = ''): { id: number; label: string }[] {
  return tree.flatMap((category) => {
    const label = parent ? `${parent} › ${category.name}` : category.name;
    return [{ id: category.id, label }, ...categoryChoices(category.children ?? [], label)];
  });
}
