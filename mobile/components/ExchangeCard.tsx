// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';

import { formatDecimal } from '@/lib/utils/decimal';
import { Text, View } from 'react-native';
import RemoteImage from '@/components/ui/RemoteImage';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import CategoryLabel from '@/components/ui/CategoryLabel';
import ItemCover from '@/components/ui/ItemCover';

import { type Exchange } from '@/lib/api/exchanges';
import { readListingDescription } from '@/lib/exchanges/serviceDetails';
import { listingHoursLabel } from '@/lib/listings/listingHours';
import { useTheme } from '@/lib/hooks/useTheme';
import { useReadableAccent } from '@/lib/theme/accentForeground';
import { listingColour, useItemPalette, useListingThemeColours } from '@/lib/theme/useItemColours';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { labelWithImageDescription } from '@/lib/utils/imageDescription';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import Avatar from '@/components/ui/Avatar';
import NativePressable from '@/components/ui/NativePressable';

const TILE = { width: 76, height: 76, borderRadius: 12 } as const;
const SAVE_SIZE = 48;

interface ExchangeCardProps {
  exchange: Exchange;
  onToggleSave?: (listingId: number, currentlySaved: boolean) => void;
}

function ExchangeCardRow({ exchange, onToggleSave }: ExchangeCardProps) {
  const { t } = useTranslation(['exchanges', 'members']);
  const accent = useReadableAccent();
  const theme = useTheme();
  const palette = useItemPalette();
  const themeColours = useListingThemeColours();

  function openDetail() {
    router.push({ pathname: '/(modals)/exchange-detail', params: { id: String(exchange.id) } });
  }

  /**
   * 🔴 The server sends `author_name` and `author_avatar` alongside the nested `user`, and
   * this card threw both away: when `user` was null it rendered a literal '?', twice — once
   * as the name and once as the avatar initial derived from it.
   *
   * Seen in production on 2026-08-25 while capturing store screenshots: a listing whose
   * `user_id` no longer resolves came back as `user: null, author_name: "Unknown"`, and the
   * card showed "?" over a bare date. A question mark tells a member nothing; it reads like
   * the app is broken rather than like the person is gone.
   */
  const user = exchange.user ?? {
    id: 0,
    name: exchange.author_name?.trim() || t('unknownMember'),
    avatar_url: exchange.author_avatar ?? null,
  };
  const imageUrl = resolveImageUrl(exchange.image_url);
  // Without the service details at its end: they have their own place on the listing's page.
  // Two lines only, so its paragraphs run on: a break left the second line as a lone "…".
  const description = readListingDescription(exchange.description, t).description.replace(/\s+/g, ' ').trim();
  const isOffer = exchange.type === 'offer';
  const typeLabel = isOffer ? t('offering') : t('requesting');
  const typeColour = isOffer ? theme.success : theme.warning;
  const isFavorited = exchange.is_favorited === true;
  const title = exchange.title ?? '';
  const hours = listingHoursLabel(exchange.hours_estimate, t);
  const serviceType = exchange.service_type ? t(`serviceType.${exchange.service_type}`) : null;
  // Whole kilometres: the server rounds a listing's position to about 1 km, so metres or
  // decimals would claim more than anyone knows (as on Members).
  const distance = typeof exchange.distance_km !== 'number' ? null
    : exchange.distance_km < 1 ? t('members:nearby.underOneKm')
      : t('members:nearby.kmAway', { distance: formatDecimal(Math.round(exchange.distance_km)) });
  const place = exchange.location?.trim() || null;
  const posted = formatRelativeTime(exchange.created_at);
  const facts = [hours, serviceType, distance, place].filter(Boolean).join(' · ');
  // Its theme's colour, as on the website's offers page (AWID: "clear categories").
  const colour = listingColour(exchange, themeColours, palette);
  // No photo: a cover in the offer's own colour, never an empty space or a grey box.
  const cover = (
    <ItemCover
      colour={colour}
      icon={isOffer ? 'gift-outline' : 'hand-left-outline'}
      size="sm"
      style={TILE}
      testID="exchange-card-cover"
    />
  );

  // The card is one button, so a screen reader reads this label and nothing inside it. The
  // photo's written description joins the title, and only when the photo is shown.
  const spoken = [
    imageUrl ? labelWithImageDescription(title, exchange.image_alt) : title,
    typeLabel, exchange.category_name, hours, serviceType, distance, place, user.name, posted,
  ].filter(Boolean).join('. ');

  return (
    <HeroCard
      variant="default"
      // 🔴 p-0 is load-bearing: the Card has its own padding, which this card had twice.
      className="mx-4 my-1 overflow-hidden rounded-panel p-0"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <NativePressable className="w-full" onPress={openDetail} accessibilityLabel={spoken} feedback="highlight">
        <View className="flex-row gap-3 p-3">
          {imageUrl ? (
            <RemoteImage uri={imageUrl} style={TILE} fallback={cover} testID="exchange-card-image" />
          ) : cover}
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row flex-wrap items-center gap-1.5">
              <Chip size="sm" variant="soft" color={isOffer ? 'success' : 'warning'}>
                <Ionicons name={isOffer ? 'gift-outline' : 'hand-left-outline'} size={12} color={typeColour} />
                <Chip.Label style={{ color: typeColour }}>{typeLabel}</Chip.Label>
              </Chip>
              {exchange.category_name ? (
                <CategoryLabel label={exchange.category_name} colour={colour} testID="exchange-card-category" />
              ) : null}
            </View>
            <Text className="text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={2}>
              {title}
            </Text>
            {/* Stored as HTML when written on the website: shown as plain text, as on the
                offer's own page (a member read "<p>Garden help…" here until 10 Nov 2026). */}
            {description ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={2} testID="exchange-card-description">
                {description}
              </Text>
            ) : null}
            {facts ? (
              <Text className="text-xs font-semibold leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>
                {facts}
              </Text>
            ) : null}
            <View className="min-h-6 flex-row items-center gap-2" style={onToggleSave ? { paddingRight: SAVE_SIZE - 8 } : undefined}>
              {/* Decorative: the name is written beside it. */}
              <Avatar uri={user.avatar_url} name={user.name} compact decorative />
              <Text className="min-w-0 flex-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
                {[user.name, posted].filter(Boolean).join(' · ')}
              </Text>
            </View>
          </View>
        </View>
      </NativePressable>
      {/*
        🔴 Beside the card's button, not inside it: VoiceOver reads a button within a button as
        part of the outer one, so saving could not be reached. A bookmark, as on the listing's
        own page, where a heart means Like.
      */}
      {onToggleSave ? (
        <HeroButton
          isIconOnly
          size="sm"
          variant="ghost"
          onPress={() => onToggleSave(exchange.id, isFavorited)}
          testID={`exchange-save-${exchange.id}`}
          accessibilityLabel={[isFavorited ? t('unsaveListing') : t('saveListing'), title].filter(Boolean).join('. ')}
          style={{ position: 'absolute', right: 0, bottom: 0, width: SAVE_SIZE, height: SAVE_SIZE }}
        >
          <Ionicons name={isFavorited ? 'bookmark' : 'bookmark-outline'} size={20} color={isFavorited ? accent : theme.textSecondary} />
        </HeroButton>
      ) : null}
    </HeroCard>
  );
}

/*
  🔴 Memoised because this renders once per row in a long list, and the screens holding
  those lists re-render on every filter change, refresh and pagination. Only `FeedItem` was
  memoised; the cards below it were not, so scrolling re-rendered every visible row on each
  parent update. Audit 2026-09-09, item 13.

  A shallow comparison is not enough on its own: the list screens pass inline callbacks,
  which are a new function identity every render, so the comparator ignores them and
  compares the fields the card actually draws. That is safe here only because those
  callbacks close over the row's own id and cannot go stale in a way the member can see.
*/
const ExchangeCard = memo(ExchangeCardRow, (prev, next) => (
  prev.exchange === next.exchange && Boolean(prev.onToggleSave) === Boolean(next.onToggleSave)
));

export default ExchangeCard;
