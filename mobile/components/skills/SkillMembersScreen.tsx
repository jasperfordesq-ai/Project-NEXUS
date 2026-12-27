// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import MemberLink from '@/components/MemberLink';
import MemberListSkeleton from '@/components/MemberListSkeleton';
import { BrowseMembersDoor } from '@/components/skills/FindSkills';
import SkillList, { SkillsHeading } from '@/components/skills/SkillList';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import ListMessage from '@/components/ui/ListMessage';
import { getMembersWithSkill, skillLevel, SKILL_MEMBERS_MAX, type SkillMember } from '@/lib/api/endorsements';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import { skillMemberName } from '@/lib/skills/skills';
import { useSkillData } from '@/lib/skills/useSkillData';
import { formatDecimal } from '@/lib/utils/decimal';

type Item = { heading: string } | { member: SkillMember };

/** Who can help with a skill, then who is looking for help with it. */
export default function SkillMembersScreen({ skill }: { skill: string }) {
  const { t } = useTranslation(['endorsements', 'common']);
  const theme = useTheme();
  const { data, isLoading, error, refresh, pulling, pull } = useSkillData(() => getMembersWithSkill(skill), [skill]);

  const members = data?.data ?? [];
  const helpers = members.filter((member) => member.is_offering || !member.is_requesting);
  const seekers = members.filter((member) => member.is_requesting && !member.is_offering);
  const items: Item[] | null = data ? [
    ...(helpers.length > 0 ? [{ heading: t('members.canHelp') }, ...helpers.map((member) => ({ member }))] : []),
    ...(seekers.length > 0 ? [{ heading: t('members.wantHelp') }, ...seekers.map((member) => ({ member }))] : []),
  ] : null;

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={skill} backLabel={t('common:back')} fallbackHref="/(modals)/skills?tab=find" />
      <SkillList<Item>
        testID="skill-members"
        items={items}
        keyOf={(item) => ('member' in item ? `member-${item.member.id}` : `heading-${item.heading}`)}
        renderItem={(item) => ('member' in item ? <MemberRow member={item.member} /> : <SkillsHeading>{item.heading}</SkillsHeading>)}
        isLoading={isLoading}
        error={error}
        onRetry={refresh}
        pulling={pulling}
        onPull={pull}
        skeleton={<MemberListSkeleton />}
        empty={<ListMessage icon="people-outline" title={t('empty.membersTitle')} subtitle={t('empty.membersHint')} />}
        footer={items ? (
          <>
            {members.length >= SKILL_MEMBERS_MAX ? (
              <Text className="px-4 pt-3 text-center text-sm" style={{ color: theme.textSecondary }}>{t('members.first', { total: formatDecimal(members.length) })}</Text>
            ) : null}
            <BrowseMembersDoor />
          </>
        ) : null}
      />
    </SafeAreaView>
  );
}

function MemberRow({ member }: { member: SkillMember }) {
  const { t } = useTranslation(['endorsements', 'common']);
  const theme = useTheme();
  const { user } = useAuth();
  const name = skillMemberName(member, t('common:labels.member'));
  const level = skillLevel(member.proficiency_level);
  const details = [
    Number(user?.id) === member.id ? t('members.you') : null,
    member.is_offering && level ? t(`levels.${level}`) : null,
    member.is_offering && member.is_requesting ? t('members.alsoWants') : null,
  ].filter(Boolean).join(' · ');
  return (
    <MemberLink
      memberId={member.id}
      name={name}
      details={[details]}
      testID={`skill-member-${member.id}`}
      className="mx-4 my-1 overflow-hidden rounded-panel bg-surface"
      contentClassName="flex-row items-center gap-3 rounded-panel border border-border p-3"
    >
      <Avatar uri={member.avatar ?? null} name={name} size={44} decorative />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-semibold" style={{ color: theme.text }}>{name}</Text>
        {details ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{details}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
    </MemberLink>
  );
}
