// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Ionicons } from '@/components/ui/Icon';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const BADGE_ICON_MAP: Record<string, IoniconName> = {
  achievement: 'trophy-outline',
  achievements: 'trophy-outline',
  badge: 'ribbon-outline',
  badges: 'ribbon-outline',
  calendar: 'calendar-outline',
  chat: 'chatbubble-ellipses-outline',
  connection: 'people-circle-outline',
  connections: 'people-circle-outline',
  community: 'people-outline',
  event: 'calendar-outline',
  events: 'calendar-outline',
  exchange: 'swap-horizontal-outline',
  exchanges: 'swap-horizontal-outline',
  fire: 'flame-outline',
  first_exchange: 'swap-horizontal-outline',
  gift: 'gift-outline',
  heart: 'heart-outline',
  help: 'help-buoy-outline',
  level: 'flash-outline',
  listing: 'list-outline',
  medal: 'medal-outline',
  message: 'chatbubble-ellipses-outline',
  messages: 'chatbubble-ellipses-outline',
  offer: 'gift-outline',
  profile: 'person-circle-outline',
  request: 'hand-left-outline',
  review: 'star-outline',
  reviews: 'star-outline',
  ribbon: 'ribbon-outline',
  shield: 'shield-checkmark-outline',
  star: 'star-outline',
  streak: 'flame-outline',
  time: 'time-outline',
  trophy: 'trophy-outline',
  volunteer: 'heart-outline',
  volunteering: 'heart-outline',
  wallet: 'wallet-outline',
  xp: 'sparkles-outline',
};

function badgeKey(icon: string | null | undefined) {
  return (icon ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function badgeIconName(icon: string | null | undefined): IoniconName {
  const raw = (icon ?? '').trim();
  const key = badgeKey(raw);
  const glyphMap = (Ionicons as unknown as { glyphMap?: Record<string, number> }).glyphMap;

  if (key && BADGE_ICON_MAP[key]) {
    return BADGE_ICON_MAP[key];
  }

  const candidates = [
    raw,
    raw ? `${raw}-outline` : '',
    key.replace(/_/g, '-'),
    key ? `${key.replace(/_/g, '-')}-outline` : '',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (glyphMap?.[candidate]) {
      return candidate as IoniconName;
    }
  }

  const firstToken = key.split('_')[0];
  return BADGE_ICON_MAP[firstToken] ?? 'ribbon-outline';
}

/** The server sends most badge pictures as an emoji, which no icon font can draw. */
export function badgeEmoji(icon: string | null | undefined): string | null {
  const raw = (icon ?? '').trim();
  return /[^\x00-\x7F]/.test(raw) ? raw : null;
}
