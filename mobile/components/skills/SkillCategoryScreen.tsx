// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import SkillList, { SkillDoorRow, SkillsHeading } from '@/components/skills/SkillList';
import AppTopBar from '@/components/ui/AppTopBar';
import ListMessage from '@/components/ui/ListMessage';
import { getSkillCategories, getSkillCategory, type CategorySkill, type SkillCategory } from '@/lib/api/endorsements';
import { findCategory, skillCategoryHref, skillHref, skillsUnder } from '@/lib/skills/skills';
import { useSkillData } from '@/lib/skills/useSkillData';

type Item = { heading: string } | { category: SkillCategory } | { skill: CategorySkill };

/** The skills members file under one category, after the subcategories it has. */
export default function SkillCategoryScreen({ categoryId }: { categoryId: number }) {
  const { t } = useTranslation(['endorsements', 'common']);
  const { data, isLoading, error, refresh, pulling, pull } = useSkillData(async () => {
    const [detail, tree] = await Promise.all([
      getSkillCategory(categoryId),
      // The subcategories come with the whole tree only. Without them the skills still show.
      getSkillCategories().catch(() => ({ data: [] as SkillCategory[] })),
    ]);
    return { category: detail.data, children: findCategory(tree.data, categoryId)?.children ?? [] };
  }, [categoryId]);

  const children = data?.children.filter((child) => skillsUnder(child) > 0) ?? [];
  const items: Item[] | null = data ? [
    ...(children.length > 0 ? [{ heading: t('find.subcategories') }, ...children.map((category) => ({ category }))] : []),
    ...(children.length > 0 && data.category.skills.length > 0 ? [{ heading: t('find.skills') }] : []),
    ...data.category.skills.map((skill) => ({ skill })),
  ] : null;

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={data?.category.name ?? t('tabs.find')} backLabel={t('common:back')} fallbackHref="/(modals)/skills?tab=find" />
      <SkillList<Item>
        testID="category-skills"
        items={items}
        keyOf={(item) => ('skill' in item ? `skill-${item.skill.skill_name}` : 'category' in item ? `category-${item.category.id}` : `heading-${item.heading}`)}
        renderItem={(item) => {
          if ('heading' in item) return <SkillsHeading>{item.heading}</SkillsHeading>;
          if ('category' in item) {
            const { category } = item;
            return <SkillDoorRow testID={`skill-category-${category.id}`} title={category.name} detail={t('find.skillsCount', { count: skillsUnder(category) })} onPress={() => router.push(skillCategoryHref(category))} />;
          }
          const { skill } = item;
          const members = Number(skill.user_count);
          return <SkillDoorRow testID={`category-skill-${skill.skill_name}`} title={skill.skill_name} detail={members > 0 ? t('find.membersCount', { count: members }) : undefined} onPress={() => router.push(skillHref(skill.skill_name))} />;
        }}
        isLoading={isLoading}
        error={error}
        onRetry={refresh}
        pulling={pulling}
        onPull={pull}
        empty={<ListMessage icon="file-tray-outline" title={t('empty.categoryTitle')} subtitle={t('empty.categoryHint')} />}
      />
    </SafeAreaView>
  );
}
