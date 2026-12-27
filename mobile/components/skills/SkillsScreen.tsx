// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import MemberListSkeleton from '@/components/MemberListSkeleton';
import EndorsementRow from '@/components/skills/EndorsementRow';
import FindSkills from '@/components/skills/FindSkills';
import MySkillRow from '@/components/skills/MySkillRow';
import SkillList, { SkillsHeading } from '@/components/skills/SkillList';
import SkillSheet from '@/components/skills/SkillSheet';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import Door from '@/components/ui/Door';
import ListMessage from '@/components/ui/ListMessage';
import { Button } from '@/components/ui/NativeButton';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { getMySkills, getSkillCategories, getUserEndorsements, removeSkill, type Skill } from '@/lib/api/endorsements';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { useParamTab } from '@/lib/hooks/useParamTab';
import { useTenant } from '@/lib/hooks/useTenant';
import { endorsementsBySkill, skillKey } from '@/lib/profile/memberProfile';
import { categoryChoices, newestFirst, resolveSkillsTab, type SkillsTab } from '@/lib/skills/skills';
import { useSkillData } from '@/lib/skills/useSkillData';
import { formatDecimal } from '@/lib/utils/decimal';

type MineItem = { heading: string } | { skill: Skill };

/** The member's own skills, who endorsed them, and the skills others list. */
export default function SkillsScreen({ firstTab }: { firstTab: SkillsTab }) {
  const { t } = useTranslation(['endorsements', 'members', 'common']);
  const { tab: requestedTab } = useLocalSearchParams<{ tab?: string }>();
  const { user } = useAuth();
  const { hasModule } = useTenant();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [tab, setTab] = useParamTab<SkillsTab>(requestedTab, resolveSkillsTab, firstTab);
  const userId = Number(user?.id ?? 0);

  const mine = useSkillData(getMySkills, [userId], userId > 0);
  const received = useSkillData(() => getUserEndorsements(userId), [userId], userId > 0);
  // The form offers the same categories as Find skills, so they are asked for once.
  const categories = useSkillData(getSkillCategories, []);

  // An answer to a save is newer than the list it changes, until that list is read again.
  const [saved, setSaved] = useState<{ over: unknown; skills: Skill[] } | null>(null);
  const skills = saved && saved.over === mine.data ? saved.skills : mine.data?.data ?? null;
  const latest = useRef({ read: mine.data, skills });
  latest.current = { read: mine.data, skills };
  const keep = (next: Skill[]) => {
    setSaved({ over: latest.current.read, skills: next });
    // A list asked for before the change could still arrive after it: asking again drops it.
    mine.refresh();
    categories.refresh();
  };

  const endorsements = useMemo(() => (received.data ? newestFirst(received.data.data) : null), [received.data]);
  const bySkill = useMemo(() => (endorsements ? endorsementsBySkill(endorsements, null) : null), [endorsements]);
  const countFor = (skill: Skill) => bySkill?.get(skillKey(skill.name))?.count ?? (bySkill ? 0 : skill.endorsement_count);

  const mineItems = useMemo<MineItem[] | null>(() => {
    if (!skills) return null;
    const offered = skills.filter((skill) => skill.offering || !skill.requesting);
    const wanted = skills.filter((skill) => skill.requesting && !skill.offering);
    return [
      ...(offered.length > 0 ? [{ heading: t('headings.canHelp') }, ...offered.map((skill) => ({ skill }))] : []),
      ...(wanted.length > 0 ? [{ heading: t('headings.wantHelp') }, ...wanted.map((skill) => ({ skill }))] : []),
    ];
  }, [skills, t]);

  // ---- Which skill's endorsements ----------------------------------------------------
  const [onlySkill, setOnlySkill] = useState<string | null>(null);
  const endorsedSkills = useMemo(() => {
    const names = new Map<string, string>();
    for (const row of endorsements ?? []) if (!names.has(skillKey(row.skill.name))) names.set(skillKey(row.skill.name), row.skill.name);
    return [...names];
  }, [endorsements]);
  const chosenSkill = onlySkill !== null && endorsedSkills.some(([key]) => key === onlySkill) ? onlySkill : null;
  const shownEndorsements = chosenSkill && endorsements ? endorsements.filter((row) => skillKey(row.skill.name) === chosenSkill) : endorsements;

  // ---- Add, change, remove -----------------------------------------------------------
  const [sheet, setSheet] = useState<{ open: boolean; skill: Skill | null }>({ open: false, skill: null });
  const [removing, setRemoving] = useState(false);
  const openAdd = () => setSheet({ open: true, skill: null });
  const closeSheet = () => setSheet((current) => ({ ...current, open: false }));

  async function remove(skill: Skill) {
    if (removing) return;
    setRemoving(true);
    try {
      await removeSkill(skill.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      keep((latest.current.skills ?? []).filter((item) => item.id !== skill.id));
      showToast({ title: t('saved.removed', { skill: skill.name }), variant: 'success' });
    } catch (failed) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(failed, t('removeError')), variant: 'danger' });
    } finally {
      setRemoving(false);
    }
  }

  function askRemove(skill: Skill) {
    closeSheet();
    confirm({
      title: t('remove.title', { skill: skill.name }),
      // One the member only wants help with was never on the profile.
      message: skill.offering ? t(countFor(skill) > 0 ? 'remove.messageEndorsed' : 'remove.message') : undefined,
      confirmLabel: t('remove.confirm'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => remove(skill),
    });
  }

  const seeProfile = hasModule('profile') ? () => router.push('/(modals)/member-profile' as Href) : null;
  const tabs: { value: SkillsTab; count: number }[] = [
    { value: 'mine', count: skills?.length ?? 0 },
    { value: 'endorsements', count: endorsements?.length ?? 0 },
    { value: 'find', count: 0 },
  ];

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('title')} backLabel={t('common:back')} fallbackHref="/(tabs)/profile" />
      <View className="pb-2">
        <ChoiceStrip label={t('title')}>
          {tabs.map(({ value, count }) => (
            <Choice
              key={value}
              testID={`skills-tab-${value}`}
              label={count > 0 ? `${t(`tabs.${value}`)} (${formatDecimal(count)})` : t(`tabs.${value}`)}
              selected={tab === value}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setOnlySkill(null);
                setTab(value);
              }}
            />
          ))}
        </ChoiceStrip>
      </View>

      {tab === 'mine' ? (
        <SkillList<MineItem>
          testID="my-skills"
          items={mineItems}
          keyOf={(item) => ('skill' in item ? `skill-${item.skill.id}` : `heading-${item.heading}`)}
          renderItem={(item) => ('skill' in item ? (
            <MySkillRow
              skill={item.skill}
              endorsements={countFor(item.skill)}
              onEdit={() => setSheet({ open: true, skill: item.skill })}
              onShowEndorsements={() => {
                setOnlySkill(skillKey(item.skill.name));
                setTab('endorsements');
              }}
            />
          ) : <SkillsHeading>{item.heading}</SkillsHeading>)}
          isLoading={mine.isLoading}
          error={mine.error}
          onRetry={mine.refresh}
          pulling={mine.pulling}
          onPull={() => { mine.pull(); received.refresh(); }}
          header={mineItems?.length ? (
            <View className="flex-row flex-wrap gap-2 px-4 pt-1">
              <Door testID="skills-add" icon="add-outline" label={t('add')} onPress={openAdd} />
              {seeProfile ? <Door testID="skills-see-profile" icon="person-outline" label={t('seeProfile')} onPress={seeProfile} /> : null}
            </View>
          ) : null}
          empty={(
            <ListMessage icon="sparkles-outline" title={t('empty.mineTitle')} subtitle={t('empty.mineHint')}>
              <Button size="sm" variant="primary" onPress={openAdd} testID="skills-add">
                <Button.Label>{t('add')}</Button.Label>
              </Button>
            </ListMessage>
          )}
        />
      ) : tab === 'endorsements' ? (
        <SkillList
          testID="my-endorsements"
          items={shownEndorsements}
          keyOf={(row) => String(row.id)}
          renderItem={(row) => <EndorsementRow endorsement={row} />}
          isLoading={received.isLoading}
          error={received.error}
          onRetry={received.refresh}
          pulling={received.pulling}
          onPull={received.pull}
          skeleton={<MemberListSkeleton />}
          header={endorsedSkills.length > 1 ? (
            <View className="pb-2">
              <ChoiceStrip label={t('bySkill')}>
                <Choice testID="endorsed-skill-all" label={t('all')} selected={chosenSkill === null} onPress={() => setOnlySkill(null)} />
                {endorsedSkills.map(([key, name]) => (
                  <Choice
                    key={key}
                    testID={`endorsed-skill-${key}`}
                    label={`${name} (${formatDecimal(bySkill?.get(key)?.count ?? 0)})`}
                    selected={chosenSkill === key}
                    onPress={() => setOnlySkill(key)}
                  />
                ))}
              </ChoiceStrip>
            </View>
          ) : null}
          empty={(
            <ListMessage icon="ribbon-outline" title={t('empty.endorsementsTitle')} subtitle={t('empty.endorsementsHint')}>
              {seeProfile ? (
                <Button size="sm" variant="primary" onPress={seeProfile} testID="skills-see-profile">
                  <Button.Label>{t('seeProfile')}</Button.Label>
                </Button>
              ) : null}
            </ListMessage>
          )}
        />
      ) : <FindSkills categories={categories} />}

      <SkillSheet
        visible={sheet.open}
        skill={sheet.skill}
        mine={skills ?? []}
        categories={useMemo(() => categoryChoices(categories.data?.data ?? []), [categories.data])}
        onClose={closeSheet}
        onSaved={keep}
        onRemove={askRemove}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}
