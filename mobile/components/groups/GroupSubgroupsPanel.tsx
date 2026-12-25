// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { router } from 'expo-router';
import { Card as HeroCard, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import NativePressable from '@/components/ui/NativePressable';
import { Ionicons } from '@/components/ui/Icon';
import { groupVisibilityDisplay } from '@/lib/groups/visibility';
import { useTheme } from '@/lib/hooks/useTheme';
import { toPlainText } from '@/lib/utils/plainText';
import type { GroupSubgroup } from '@/lib/api/groups';

function validSubgroup(value: unknown, parentId: number): value is GroupSubgroup {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return Number.isInteger(item.id)
    && (item.id as number) > 0
    && item.id !== parentId
    && item.parent_id === parentId
    && typeof item.name === 'string'
    && item.name.trim().length > 0
    && (item.description === null || typeof item.description === 'string')
    && (item.image_url === null || typeof item.image_url === 'string')
    && (item.visibility === 'public' || item.visibility === 'private' || item.visibility === 'secret')
    && Number.isInteger(item.member_count)
    && (item.member_count as number) >= 0
    && (item.type_id === null || Number.isInteger(item.type_id));
}

/** The rows that can be shown. One odd row must not hide the others. */
function validSubgroups(value: unknown, parentId: number): GroupSubgroup[] {
  return Array.isArray(value) ? value.filter((item): item is GroupSubgroup => validSubgroup(item, parentId)) : [];
}

export function hasValidSubgroups(value: unknown, parentId: number): boolean {
  return validSubgroups(value, parentId).length > 0;
}

export default function GroupSubgroupsPanel({ groupId, subgroups }: { groupId: number; subgroups: unknown }) {
  const { t } = useTranslation('groups');
  const theme = useTheme();
  const rows = validSubgroups(subgroups, groupId);

  if (rows.length === 0) return null;

  return (
    <View className="gap-3" testID="group-subgroups-panel">
      <View className="gap-1">
        <Text accessibilityRole="header" className="text-lg font-bold" style={{ color: theme.text }}>{t('detail.subgroups.title')}</Text>
        <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.subgroups.subtitle')}</Text>
      </View>
      {rows.map((subgroup) => {
        const privacy = groupVisibilityDisplay(subgroup.visibility);
        const about = [t(privacy.labelKey), t('members', { count: subgroup.member_count })].join(' · ');
        const description = toPlainText(subgroup.description).replace(/\s+/g, ' ');
        return (
          <NativePressable
            key={subgroup.id}
            feedback="highlight"
            accessibilityLabel={[t('detail.subgroups.open', { name: subgroup.name }), about, description].filter(Boolean).join('. ')}
            onPress={() => router.push({ pathname: '/(modals)/group-detail', params: { id: String(subgroup.id) } })}
          >
            <HeroCard className="w-full rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
              <HeroCard.Body className="flex-row items-start gap-3 p-3">
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-base font-bold" style={{ color: theme.text }}>{subgroup.name}</Text>
                  <View className="flex-row items-center gap-1">
                    <Ionicons name={privacy.icon} size={13} color={theme.textMuted} />
                    <Text className="min-w-0 flex-1 text-xs" style={{ color: theme.textSecondary }}>{about}</Text>
                  </View>
                  {description ? (
                    <Text className="text-sm leading-5" numberOfLines={2} style={{ color: theme.textSecondary }}>{description}</Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
              </HeroCard.Body>
            </HeroCard>
          </NativePressable>
        );
      })}
    </View>
  );
}
