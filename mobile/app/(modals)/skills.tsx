// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useLocalSearchParams } from 'expo-router';

import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import SkillCategoryScreen from '@/components/skills/SkillCategoryScreen';
import SkillMembersScreen from '@/components/skills/SkillMembersScreen';
import SkillsScreen from '@/components/skills/SkillsScreen';
import { useAuth } from '@/lib/hooks/useAuth';
import { firstParam } from '@/lib/hooks/useParamTab';
import { useTenant } from '@/lib/hooks/useTenant';
import type { SkillsTab } from '@/lib/skills/skills';

/**
 * Skills & Endorsements. `?skill=` opens the members with one skill and `?category=` one category,
 * the addresses the accessible website uses; each is a page of its own, so Back leads out of it.
 */
export function SkillsRoute({ firstTab }: { firstTab: SkillsTab }) {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const params = useLocalSearchParams<{ skill?: string; category?: string }>();
  const skill = firstParam(params.skill)?.trim();
  const categoryId = Number(firstParam(params.category));
  return (
    // Another member or community starts afresh: nobody sees what somebody else's page held.
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`}>
      {skill ? <SkillMembersScreen key={skill} skill={skill} />
        : Number.isSafeInteger(categoryId) && categoryId > 0 ? <SkillCategoryScreen key={categoryId} categoryId={categoryId} />
          : <SkillsScreen firstTab={firstTab} />}
    </ModalErrorBoundary>
  );
}

export default function SkillsPage() {
  return <SkillsRoute firstTab="mine" />;
}
