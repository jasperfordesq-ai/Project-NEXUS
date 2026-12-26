// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { EventSection } from '@/components/events/EventSection';
import VerificationBadgeRow from '@/components/verification/VerificationBadgeRow';
import { useTheme } from '@/lib/hooks/useTheme';
import { profileDate, ratingSummary, type MemberProfile } from '@/lib/profile/memberProfile';
import { formatDecimal } from '@/lib/utils/decimal';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

/** Who this is: photo, name, and the few facts that help a member decide to get in touch. */
export default function ProfileIdentity({ member, name, tagline, federated, showRating, badgesKey, children }: {
  member: MemberProfile;
  name: string;
  tagline: string;
  federated: boolean;
  showRating: boolean;
  badgesKey: unknown;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation(['members', 'federation', 'common']);
  const theme = useTheme();
  const photo = resolveImageUrl(member.avatar_url ?? member.avatar ?? null);
  const rating = showRating ? ratingSummary(member, federated) : null;
  const since = profileDate(member.created_at ?? member.joined_at, false);
  const community = member.timebank?.name ?? member.tenant_name;
  const online = !federated && member.is_online === true;
  const reach = member.service_reach;

  // The name is read out right below, and the photo's own button says what it shows.
  // The box is there because the picture pins itself to its left edge.
  const picture = <View><Avatar uri={photo} name={name} large decorative /></View>;

  return (
    <EventSection testID="member-profile-identity">
      <View className="items-center gap-3">
        {photo ? (
          <NativePressable
            accessibilityRole="imagebutton"
            accessibilityLabel={[t('profile.viewPhoto', { name }), member.avatar_alt?.trim()].filter(Boolean).join('. ')}
            onPress={() => router.push({ pathname: '/(modals)/image-viewer', params: { uri: photo, title: name } })}
            testID="member-profile-photo"
          >
            {picture}
          </NativePressable>
        ) : picture}
        <View className="w-full items-center gap-1">
          <Text accessibilityRole="header" className="text-center text-2xl font-bold leading-8" style={{ color: theme.text }}>{name}</Text>
          {tagline ? <Text className="text-center text-base leading-6" style={{ color: theme.textSecondary }}>{tagline}</Text> : null}
        </View>
        <View className="w-full items-center gap-1.5">
          {rating ? (
            <Fact
              icon="star"
              colour={theme.warning}
              text={[formatDecimal(rating.average, 1, 1), rating.count !== null ? t('profile.reviewCount', { count: rating.count }) : null].filter(Boolean).join(' · ')}
              spoken={[t('memberCard.rating', { rating: formatDecimal(rating.average, 1, 1) }), rating.count !== null ? t('profile.reviewCount', { count: rating.count }) : null].filter(Boolean).join('. ')}
              strong
            />
          ) : null}
          {online ? <Fact icon="ellipse" iconSize={10} colour={theme.success} text={t('profile.onlineNow')} /> : null}
          {member.location?.trim() ? <Fact icon="location-outline" text={member.location.trim()} /> : null}
          {federated && community ? <Fact icon="globe-outline" text={t('profile.memberOf', { community })} /> : null}
          {federated && (reach === 'remote_ok' || reach === 'travel_ok' || reach === 'local_only')
            ? <Fact icon="navigate-outline" text={t(`federation:directory.members.reach.${reach}`)} />
            : null}
          {since ? <Fact icon="calendar-outline" text={t('profile.memberSince', { date: since })} /> : null}
        </View>
        <VerificationBadgeRow userId={member.id} showUnverified={false} disabled={federated} refreshKey={badgesKey} />
      </View>
      {children}
    </EventSection>
  );
}

function Fact({ icon, iconSize = 16, colour, text, spoken, strong = false }: {
  icon: IoniconName;
  iconSize?: number;
  colour?: string;
  text: string;
  spoken?: string;
  strong?: boolean;
}) {
  const theme = useTheme();
  return (
    <View accessible accessibilityLabel={spoken ?? text} className="max-w-full flex-row items-center gap-1.5">
      <Ionicons name={icon} size={iconSize} color={colour ?? theme.textMuted} />
      <Text className={strong ? 'shrink text-base font-semibold' : 'shrink text-sm leading-5'} style={{ color: strong ? theme.text : theme.textSecondary }}>{text}</Text>
    </View>
  );
}
