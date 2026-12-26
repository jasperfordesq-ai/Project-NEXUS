// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { PartFailed, ShowMore } from '@/components/profile/ProfileListParts';
import { getMemberListings } from '@/lib/api/members';
import { useTheme } from '@/lib/hooks/useTheme';
import { listingHoursLabel } from '@/lib/listings/listingHours';
import { PROFILE_PAGE_SIZE, type ProfileListing, type ProfilePart } from '@/lib/profile/memberProfile';
import { usePagedItems } from '@/lib/profile/usePagedItems';
import { listingColour, useItemPalette, useListingThemeColours } from '@/lib/theme/useItemColours';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const SHOWN_AT_FIRST = 3;
const TILE = { width: 56, height: 56, borderRadius: 12 } as const;

/** What this member offers and asks for. Left out when there is nothing to show. */
export default function ProfileListings({ memberId, listings, isOwn, federated, onRetry, isRetrying }: {
  memberId: number;
  listings: ProfilePart<ProfileListing>;
  isOwn: boolean;
  federated: boolean;
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useTranslation('members');
  const paged = usePagedItems(listings, SHOWN_AT_FIRST, federated ? null : async (cursor) => {
    const page = await getMemberListings(memberId, PROFILE_PAGE_SIZE, cursor);
    return { data: page.data as ProfileListing[], meta: page.meta };
  });
  if (listings.items.length === 0 && !listings.failed && !isOwn) return null;

  return (
    <EventSection title={t(federated ? 'profile.sharedListings' : 'profile.memberListings')} icon="swap-horizontal-outline" testID="member-profile-listings">
      {listings.failed ? <PartFailed onRetry={onRetry} isRetrying={isRetrying} /> : null}
      {paged.items.length > 0 ? (
        <View className="gap-1">
          {paged.items.map((listing) => <ListingRow key={String(listing.id)} listing={listing} federated={federated} />)}
        </View>
      ) : null}
      {isOwn && !listings.failed ? (
        listings.items.length === 0 ? (
          <EventLinkRow icon="add-circle-outline" title={t('profile.postListing')} detail={t('profile.postListingHint')} onPress={() => router.push('/(modals)/new-exchange')} testID="profile-add-listing" />
        ) : (
          <EventLinkRow icon="list-outline" title={t('profile.seeMyListings')} onPress={() => router.push('/(modals)/my-listings')} testID="profile-my-listings" />
        )
      ) : <ShowMore paged={paged} testID="profile-more-listings" />}
    </EventSection>
  );
}

function ListingRow({ listing, federated }: { listing: ProfileListing; federated: boolean }) {
  const { t } = useTranslation(['members', 'exchanges']);
  const theme = useTheme();
  const themeColours = useListingThemeColours();
  const palette = useItemPalette();
  const isOffer = listing.type === 'offer';
  const type = listing.type ? t(isOffer ? 'profile.offer' : 'profile.request') : null;
  const hours = listingHoursLabel(listing.hours_estimate ?? listing.estimated_hours, t);
  const facts = [listing.category_name, hours].filter(Boolean).join(' · ');
  // A community's own listing opens, and says the rest there. A shared one cannot, so it says it here.
  const description = federated ? toPlainText(listing.description ?? '').replace(/\s+/g, ' ').trim() : '';
  const spoken = [type, listing.title, listing.category_name, hours, description].filter(Boolean).join('. ');
  const photo = resolveImageUrl(listing.image_url);
  const cover = (
    <ItemCover colour={listingColour(listing, themeColours, palette)} icon={isOffer ? 'gift-outline' : 'hand-left-outline'} size="sm" style={TILE} />
  );

  const row = (
    <View className="flex-row items-center gap-3 py-2">
      {photo ? <RemoteImage uri={photo} style={TILE} fallback={cover} /> : cover}
      <View className="min-w-0 flex-1 gap-0.5">
        {type ? <Text className="text-sm font-semibold" style={{ color: isOffer ? theme.success : theme.warning }}>{type}</Text> : null}
        <Text className="text-base font-semibold leading-6" numberOfLines={2} style={{ color: theme.text }}>{listing.title}</Text>
        {facts ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{facts}</Text> : null}
        {description ? <Text className="text-sm leading-5" numberOfLines={3} style={{ color: theme.textSecondary }}>{description}</Text> : null}
      </View>
      {federated ? null : <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />}
    </View>
  );

  if (federated) return <View accessible accessibilityLabel={spoken}>{row}</View>;
  return (
    <NativePressable
      className="w-full"
      feedback="highlight"
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={() => router.push({ pathname: '/(modals)/exchange-detail', params: { id: String(listing.id) } })}
      testID={`profile-listing-${listing.id}`}
    >
      {row}
    </NativePressable>
  );
}
