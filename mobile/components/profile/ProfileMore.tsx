// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, useWindowDimensions, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Accordion, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import BadgeIcon from '@/components/gamification/BadgeIcon';
import { useBadgeCopy } from '@/lib/gamification/useBadgeCopy';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import type { LoadedProfile, MemberBadge, MemberProfile } from '@/lib/profile/memberProfile';
import { formatDecimal } from '@/lib/utils/decimal';

const BADGES_SHOWN = 6;

interface Tile {
  key: string;
  value: string;
  label: string;
  /** The number and its noun together, in the right plural: "1 group", not "1, Groups". */
  spoken: string;
  link?: { open: () => void; hint: string };
}

/**
 * What this member has done here. On your own profile each number opens the records behind
 * it, as on the website; someone else's are plain numbers.
 */
export function ProfileActivity({ member, isOwn, shows }: {
  member: MemberProfile;
  isOwn: boolean;
  shows: { wallet: boolean; groups: boolean; events: boolean };
}) {
  const { t } = useTranslation('members');
  const { fontScale } = useWindowDimensions();
  const given = Number(member.total_hours_given ?? 0);
  const received = Number(member.total_hours_received ?? 0);
  const groups = Number(member.groups_count ?? 0);
  const events = Number(member.events_attended ?? 0);
  const written = (count: number) => ({ count, replace: { count: formatDecimal(count) } });
  const wallet = shows.wallet ? { open: () => router.push('/(modals)/wallet'), hint: t('profile.statOpensWallet') } : undefined;

  const tiles: Tile[] = [
    { key: 'hours-given', value: formatDecimal(given), label: t('profile.hoursGiven'), spoken: t('memberCard.hoursGiven', written(given)), link: wallet },
    { key: 'hours-received', value: formatDecimal(received), label: t('profile.hoursReceived'), spoken: t('memberCard.hoursReceived', written(received)), link: wallet },
  ];
  if (shows.groups) {
    tiles.push({
      key: 'groups', value: String(groups), label: t('profile.groups'), spoken: t('profile.groupsCount', { count: groups }),
      link: { open: () => router.push({ pathname: '/(modals)/groups', params: { scope: 'joined' } } as unknown as Href), hint: t('profile.statOpensGroups') },
    });
  }
  if (shows.events) {
    tiles.push({
      // Events is a tab: reached the way every link reaches a tab, with My Events selected.
      key: 'events', value: String(events), label: t('profile.events'), spoken: t('profile.eventsCount', { count: events }),
      link: { open: () => router.replace({ pathname: '/(tabs)/events', params: { scope: 'mine' } } as unknown as Href), hint: t('profile.statOpensEvents') },
    });
  }

  // Four noughts say nothing about a new member that helps anyone.
  if (!isOwn && given + received + (shows.groups ? groups : 0) + (shows.events ? events : 0) === 0) return null;

  return (
    <EventSection title={t('profile.activity')} icon="pulse-outline" testID="member-profile-activity">
      <View className="flex-row flex-wrap gap-3">
        {tiles.map((tile) => <StatTile key={tile.key} tile={isOwn ? tile : { ...tile, link: undefined }} wide={fontScale > 1.3} />)}
      </View>
    </EventSection>
  );
}

function StatTile({ tile, wide }: { tile: Tile; wide: boolean }) {
  const theme = useTheme();
  const box = { flexGrow: 1, flexBasis: wide ? '100%' : '45%' } as const;
  const face = (
    <Surface variant="secondary" className="rounded-panel-inner px-3 py-2.5">
      <View className="flex-row items-center gap-1">
        <Text className="min-w-0 flex-1 text-xl font-bold" style={{ color: theme.text }}>{tile.value}</Text>
        {/* A phone has no hover, so a tile that opens something shows the arrow list rows use. */}
        {tile.link ? <Ionicons name="chevron-forward" size={16} color={theme.textMuted} /> : null}
      </View>
      <Text className="text-sm" style={{ color: theme.textSecondary }}>{tile.label}</Text>
    </Surface>
  );
  if (!tile.link) return <View accessible accessibilityLabel={tile.spoken} style={box}>{face}</View>;
  return (
    <View style={box}>
      <NativePressable onPress={tile.link.open} accessibilityRole="button" accessibilityLabel={tile.spoken} accessibilityHint={tile.link.hint} testID={`profile-stat-${tile.key}`}>
        {face}
      </NativePressable>
    </View>
  );
}

/** The level and badges of a member. The full achievements screen only ever shows your own. */
export function ProfileAchievements({ achievements, isOwn }: { achievements: NonNullable<LoadedProfile['achievements']>; isOwn: boolean }) {
  const { t } = useTranslation('members');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { badgeName, badgeDescription } = useBadgeCopy();
  const { profile, badges } = achievements;
  const showcased = (profile?.showcased_badges ?? []) as MemberBadge[];
  const visible = (showcased.length > 0 ? showcased : badges).slice(0, BADGES_SHOWN);
  const count = profile?.badges_count ?? badges.length;
  const summary = profile
    ? t('profile.achievementsSummary', { level: profile.level, count })
    : `${t('profile.badges')}: ${count}`;

  return (
    <Accordion selectionMode="single" variant="surface" hideSeparator className="overflow-hidden rounded-panel" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <Accordion.Item value="achievements">
        <Accordion.Trigger className="px-4 py-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-2" style={{ minHeight: 48 }}>
            <Ionicons name="trophy-outline" size={18} color={primary} />
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>{t('profile.achievements')}</Text>
              <Text className="text-sm" style={{ color: theme.textSecondary }}>{summary}</Text>
            </View>
          </View>
          <Accordion.Indicator iconProps={{ color: theme.textSecondary }} />
        </Accordion.Trigger>
        <Accordion.Content className="px-4 pb-4">
          <View className="gap-3">
            {visible.length > 0 ? visible.map((badge) => (
              <View key={String(badge.id ?? badge.badge_key ?? badge.name)} accessible accessibilityLabel={[badgeName(badge), badgeDescription(badge)].filter(Boolean).join('. ')} className="flex-row items-center gap-3">
                <View className="w-8 items-center"><BadgeIcon icon={badge.icon ?? badge.badge_key} size={24} color={primary} /></View>
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-medium" style={{ color: theme.text }}>{badgeName(badge)}</Text>
                  {badgeDescription(badge) ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{badgeDescription(badge)}</Text> : null}
                </View>
              </View>
            )) : <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('profile.noBadges')}</Text>}
            {isOwn ? <EventLinkRow icon="trophy-outline" title={t('profile.viewAllAchievements')} onPress={() => router.push('/(modals)/gamification')} testID="profile-all-achievements" /> : null}
          </View>
        </Accordion.Content>
      </Accordion.Item>
    </Accordion>
  );
}

/** The pages that hang off a profile. */
export function ProfileLinks({ memberId, name, isOwn, showAppreciations }: { memberId: number; name: string; isOwn: boolean; showAppreciations: boolean }) {
  const { t } = useTranslation('members');
  return (
    <EventSection testID="member-profile-links">
      <View>
        {showAppreciations ? (
          <EventLinkRow
            icon="heart-outline"
            title={t('profile.appreciations')}
            detail={t('profile.appreciationsHint', { name })}
            accessibilityLabel={t('profile.viewAppreciationsFor', { name })}
            onPress={() => router.push({ pathname: '/(modals)/appreciations', params: { userId: String(memberId), name } } as unknown as Href)}
            testID="profile-appreciations"
          />
        ) : null}
        <EventLinkRow
          icon="folder-open-outline"
          title={t('profile.collections')}
          detail={isOwn ? t('profile.collectionsOwnHint') : t('profile.collectionsPublicHint', { name })}
          accessibilityLabel={isOwn ? t('profile.viewMyCollections') : t('profile.viewCollectionsFor', { name })}
          onPress={() => router.push({
            pathname: '/(modals)/profile-collections',
            params: isOwn ? {} : { userId: String(memberId), name, scope: 'public' },
          } as unknown as Href)}
          testID="profile-collections"
        />
      </View>
    </EventSection>
  );
}
