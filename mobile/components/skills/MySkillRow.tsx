// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import type { Skill } from '@/lib/api/endorsements';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';

/** One of the member's own skills: press it to change it, or its number to see who endorsed it. */
export default function MySkillRow({ skill, endorsements, onEdit, onShowEndorsements }: {
  skill: Skill;
  endorsements: number;
  onEdit: () => void;
  onShowEndorsements: () => void;
}) {
  const { t } = useTranslation('endorsements');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const detail = [
    skill.offering && skill.level ? t(`levels.${skill.level}`) : null,
    skill.category,
  ].filter(Boolean).join(' · ');
  const both = skill.offering && skill.requesting ? t('alsoWant') : null;
  return (
    <View className="mx-4 my-1 flex-row items-center overflow-hidden rounded-panel bg-surface" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <NativePressable
        testID={`my-skill-${skill.id}`}
        onPress={onEdit}
        feedback="highlight"
        accessibilityLabel={[t('edit', { skill: skill.name }), detail, both].filter(Boolean).join('. ')}
        className="min-w-0 flex-1"
      >
        <View className="flex-row items-center gap-3 py-3 pl-4 pr-3" style={{ minHeight: 56 }}>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-base font-semibold" style={{ color: theme.text }}>{skill.name}</Text>
            {detail ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{detail}</Text> : null}
            {both ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{both}</Text> : null}
          </View>
          <Ionicons name="create-outline" size={18} color={theme.textMuted} />
        </View>
      </NativePressable>
      {endorsements > 0 ? (
        <NativePressable
          testID={`my-skill-endorsements-${skill.id}`}
          onPress={onShowEndorsements}
          feedback="highlight"
          accessibilityLabel={`${skill.name}: ${t('endorsedBy', { count: endorsements })}`}
        >
          <View className="flex-row items-center justify-center gap-1 px-3" style={{ minHeight: 56, minWidth: 56, borderLeftWidth: 1, borderLeftColor: theme.borderSubtle }}>
            <Ionicons name="ribbon-outline" size={18} color={primary} />
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{formatDecimal(endorsements)}</Text>
          </View>
        </NativePressable>
      ) : null}
    </View>
  );
}
