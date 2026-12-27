// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { useAppToast } from '@/components/ui/AppToast';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { endorseSkill, removeSkillEndorsement, type Endorsement } from '@/lib/api/endorsements';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { endorsementsBySkill, skillKey, type SkillEndorsements } from '@/lib/profile/memberProfile';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { withAlpha } from '@/lib/utils/color';

const SHOWN_AT_FIRST = 8;
const NONE: SkillEndorsements = { count: 0, mine: false };

/**
 * What a member can do, and who has vouched for it. `canEndorse` is false where the server
 * would refuse: on your own profile, and for a member of another community.
 */
export default function ProfileSkills({ memberId, name, skills, endorsements, viewerId, canEndorse, isOwn = false }: {
  memberId: number;
  name: string;
  skills: string[];
  endorsements: Endorsement[];
  viewerId: unknown;
  canEndorse: boolean;
  isOwn?: boolean;
}) {
  const { t } = useTranslation(['members', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const [showAll, setShowAll] = useState(false);
  const [busySkill, setBusySkill] = useState<string | null>(null);
  const loaded = useMemo(() => endorsementsBySkill(endorsements, viewerId), [endorsements, viewerId]);
  /**
   * What the member has done on this page, laid over what the server sent until it says the
   * same. A load that set out before the press cannot undo it on screen, and one that already
   * counts it is not counted twice.
   */
  const [mineNow, setMineNow] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setMineNow((current) => Object.fromEntries(Object.entries(current).filter(([key, mine]) => (loaded.get(key) ?? NONE).mine !== mine)));
  }, [loaded]);

  function standing(skill: string): SkillEndorsements {
    const key = skillKey(skill);
    const base = loaded.get(key) ?? NONE;
    const mine = mineNow[key] ?? base.mine;
    return { mine, count: base.count + (mine === base.mine ? 0 : mine ? 1 : -1) };
  }

  async function toggle(skill: string) {
    if (busySkill !== null) return;
    const remove = standing(skill).mine;
    const remember = (mine: boolean) => setMineNow((current) => ({ ...current, [skillKey(skill)]: mine }));
    setBusySkill(skill);
    try {
      if (remove) await removeSkillEndorsement(memberId, skill);
      else await endorseSkill(memberId, skill);
      remember(!remove);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(remove
        ? { title: t('profile.endorsementRemoved'), variant: 'success' }
        : { title: t('profile.endorsedTitle'), description: t('profile.endorsedMessage', { skill, name }), variant: 'success' });
    } catch (error) {
      if (!remove && error instanceof ApiResponseError && error.code === 'ALREADY_ENDORSED') remember(true);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(error, t(remove ? 'profile.endorseRemoveError' : 'profile.endorseError')),
        variant: 'danger',
      });
    } finally {
      setBusySkill(null);
    }
  }

  const visible = showAll ? skills : skills.slice(0, SHOWN_AT_FIRST);

  return (
    <EventSection title={t('profile.skills')} icon="sparkles-outline" testID="member-profile-skills">
      <View className="flex-row flex-wrap gap-2">
        {visible.map((skill) => {
          const { count, mine } = standing(skill);
          const spoken = [
            canEndorse ? t(mine ? 'profile.endorsedByYou' : 'profile.endorseLabel', { skill, name }) : skill,
            count > 0 ? t('profile.endorsementsCount', { count }) : null,
          ].filter(Boolean).join('. ');
          const pill = <SkillPill skill={skill} count={count} mine={mine} canEndorse={canEndorse} />;
          return canEndorse ? (
            <NativePressable
              key={skill}
              accessibilityRole="button"
              accessibilityLabel={spoken}
              accessibilityState={{ selected: mine, disabled: busySkill !== null, busy: busySkill === skill }}
              disabled={busySkill !== null}
              testID={`profile-endorse-${skill}`}
              onPress={() => void toggle(skill)}
            >
              {pill}
            </NativePressable>
          ) : <View key={skill} accessible accessibilityLabel={spoken}>{pill}</View>;
        })}
      </View>
      {skills.length > visible.length ? (
        <Button size="sm" variant="ghost" className="self-start" onPress={() => setShowAll(true)} testID="profile-all-skills">
          <Button.Label>{t('profile.showAllSkills', { total: skills.length })}</Button.Label>
        </Button>
      ) : null}
      {canEndorse ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('profile.endorseHint')}</Text> : null}
      {isOwn ? <EventLinkRow icon="create-outline" title={t('profile.manageSkills')} onPress={() => router.push('/(modals)/skills')} testID="profile-manage-skills" /> : null}
    </EventSection>
  );
}

function SkillPill({ skill, count, mine, canEndorse }: { skill: string; count: number; mine: boolean; canEndorse: boolean }) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  const readable = useReadableColour();
  const colour = readable(primary);
  return (
    <View
      className="max-w-full flex-row items-center gap-1.5 rounded-full px-3.5"
      style={{
        minHeight: canEndorse ? 44 : 36, paddingVertical: 6, borderWidth: 1,
        borderColor: mine ? colour : theme.border,
        backgroundColor: mine ? withAlpha(primary, 0.14) : theme.surface,
      }}
    >
      {canEndorse ? <Ionicons name={mine ? 'checkmark-circle' : 'add-circle-outline'} size={18} color={colour} /> : null}
      <Text className="shrink text-sm font-medium" style={{ color: theme.text }}>{skill}</Text>
      {count > 0 ? <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{count}</Text> : null}
    </View>
  );
}
