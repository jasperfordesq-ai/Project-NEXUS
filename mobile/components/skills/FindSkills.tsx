// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useMemo, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import SkillList, { SkillDoorRow, SkillsHeading } from '@/components/skills/SkillList';
import Door from '@/components/ui/Door';
import ListMessage from '@/components/ui/ListMessage';
import SearchInput from '@/components/ui/SearchInput';
import { findSkills, type ListedSkill, type SkillCategory } from '@/lib/api/endorsements';
import { useOptionalTenantCapabilities } from '@/lib/context/TenantContext';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { useTheme } from '@/lib/hooks/useTheme';
import { isRouteAllowed } from '@/lib/navigation/routeRequirements';
import { skillCategoryHref, skillHref, skillsUnder } from '@/lib/skills/skills';
import { useSkillData } from '@/lib/skills/useSkillData';

const SEARCH_FROM = 2;

/** On to the list of all members, where the community has one. */
export function BrowseMembersDoor() {
  const { t } = useTranslation('members');
  if (!isRouteAllowed(useOptionalTenantCapabilities(), 'members')) return null;
  return (
    <View className="flex-row px-4 pt-3">
      <Door testID="skills-browse-members" icon="people-outline" label={t('connections.browseMembers')} onPress={() => router.push('/(modals)/members' as Href)} />
    </View>
  );
}

type FindItem = { skill: ListedSkill } | { category: SkillCategory };

/** Who can do what: type a skill, or look through the categories. */
export default function FindSkills({ categories }: { categories: ReturnType<typeof useSkillData<{ data: SkillCategory[] }>> }) {
  const { t } = useTranslation(['endorsements', 'members', 'common']);
  const theme = useTheme();
  const [search, setSearch] = useState('');
  const typed = search.trim();
  const query = useDebounce(typed, 350);
  const searching = typed.length >= SEARCH_FROM;
  const found = useSkillData(async () => ({ query, ...await findSkills(query) }), [query], query.length >= SEARCH_FROM);

  // An answer to words since changed is not an answer to these.
  const answer = found.data?.query === typed ? found.data : null;
  const results = answer?.data ?? null;
  const filled = useMemo(() => categories.data?.data.filter((category) => skillsUnder(category) > 0) ?? null, [categories.data]);

  const source = searching ? found : categories;
  const items: FindItem[] | null = searching
    ? results?.map((skill) => ({ skill })) ?? null
    : filled?.map((category) => ({ category })) ?? null;

  return (
    <View className="flex-1">
      <View className="px-4 pb-1">
        <SearchInput
          testID="skills-search"
          value={search}
          onChangeText={setSearch}
          placeholder={t('find.placeholder')}
          clearLabel={t('members:clearSearch')}
          returnKeyType="search"
          maxLength={100}
          containerClassName="mb-0"
        />
      </View>
      <SkillList<FindItem>
        // A list of its own for each: a new one starts at the top.
        key={searching ? 'search' : 'categories'}
        testID={searching ? 'skills-found' : 'skill-categories'}
        items={items}
        keyOf={(item) => ('skill' in item ? `skill-${item.skill.name}` : `category-${item.category.id}`)}
        renderItem={(item) => ('skill' in item ? (
          <SkillDoorRow
            testID={`found-skill-${item.skill.name}`}
            title={item.skill.name}
            detail={item.skill.members > 0 ? t('find.membersCount', { count: item.skill.members }) : undefined}
            onPress={() => { Keyboard.dismiss(); router.push(skillHref(item.skill.name)); }}
          />
        ) : (
          <SkillDoorRow
            testID={`skill-category-${item.category.id}`}
            title={item.category.name}
            detail={t('find.skillsCount', { count: skillsUnder(item.category) })}
            onPress={() => router.push(skillCategoryHref(item.category))}
          />
        ))}
        isLoading={source.isLoading}
        // A failed search belongs to the words it was for, too.
        error={searching && query !== typed ? null : source.error}
        onRetry={source.refresh}
        pulling={source.pulling}
        onPull={source.pull}
        header={searching ? (
          results && results.length > 0 ? (
            <Text accessibilityLiveRegion="polite" className="px-4 py-2 text-sm" style={{ color: theme.textSecondary }}>
              {answer?.more ? t('find.more') : t('find.skillsCount', { count: results.length })}
            </Text>
          ) : null
        ) : filled?.length ? <SkillsHeading>{t('find.categories')}</SkillsHeading> : null}
        empty={searching ? (
          <ListMessage icon="search-outline" title={t('find.noMatch', { query: typed })} subtitle={t('find.noMatchHint')} />
        ) : (
          <ListMessage icon="file-tray-outline" title={t('empty.findTitle')} subtitle={t('empty.findHint')} />
        )}
        footer={items ? <BrowseMembersDoor /> : null}
      />
    </View>
  );
}
