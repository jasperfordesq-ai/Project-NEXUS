// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { ownItemState, type OwnItemActions } from '@/components/marketplace/item/useOwnItemActions';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import type { MarketplaceListingItem } from '@/lib/api/marketplace';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDate } from '@/lib/utils/formatRelativeTime';

/** Where the member's own item stands, and what they can do with it now. */
export default function OwnItemTools({ item, actions, inList = false }: {
  item: MarketplaceListingItem;
  actions: OwnItemActions;
  /** Under a card in the member's own list: the tab says it is on show, and it can be deleted. */
  inList?: boolean;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const state = ownItemState(item);
  const isBusy = actions.busyId !== null;
  const isOnShow = state === 'active' || state === 'pending' || state === 'reserved';
  const until = isOnShow && item.expires_at ? t('detail.onShowUntil', { date: formatDate(item.expires_at) }) : null;
  // The tab above the list says the same, except that a reserved item is among those on show.
  const showState = !inList || state === 'reserved';

  const buttons = [
    // A sold item is finished and no longer on show, so there is nothing to change.
    ...(state === 'sold' ? [] : [{
      key: 'edit', icon: 'create-outline' as const, label: t('owner.edit'), color: primary,
      onPress: () => router.push({ pathname: '/(modals)/edit-marketplace-listing', params: { id: String(item.id) } } as unknown as Href),
    }]),
    ...(state === 'active' || state === 'reserved' ? [{
      key: 'gone', icon: 'checkmark-done-outline' as const, label: t('owner.markGone'), color: primary, onPress: () => actions.markGone(item),
    }] : []),
    ...(state === 'active' || state === 'expired' ? [{
      key: 'renew', icon: 'refresh-outline' as const, label: t('owner.renew'), color: primary, onPress: () => actions.renew(item),
    }] : []),
    ...(inList ? [{
      key: 'delete', icon: 'trash-outline' as const, label: t('owner.delete'), color: theme.error, onPress: () => actions.remove(item),
    }] : []),
  ];

  return (
    <View className={inList ? 'gap-2 pt-2' : 'gap-3'} testID={`own-item-tools-${item.id}`}>
      {showState || until ? (
        <View className="flex-row flex-wrap items-center gap-2">
          {showState ? (
            <Chip size="sm" variant="secondary">
              <Chip.Label>{t(`owner.state.${state}`)}</Chip.Label>
            </Chip>
          ) : null}
          {until ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{until}</Text> : null}
        </View>
      ) : null}
      {state === 'pending' ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('owner.pendingHint')}</Text>
      ) : null}
      {state === 'rejected' ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
          {item.moderation_reason?.trim() ? `${t('owner.rejectedReason', { reason: item.moderation_reason.trim() })}\n` : ''}
          {t('owner.rejectedHint')}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-1.5">
        {buttons.map((button) => (
          <HeroButton
            key={button.key}
            size="sm"
            variant="secondary"
            isIconOnly={button.key === 'delete'}
            style={{ minHeight: 48 }}
            isDisabled={isBusy}
            accessibilityState={{ busy: actions.busyId === item.id }}
            // In a list the title says which item the button belongs to.
            accessibilityLabel={`${button.label}: ${item.title}`}
            onPress={button.onPress}
            testID={`own-item-${button.key}-${item.id}`}
          >
            <Ionicons name={button.icon} size={16} color={button.color} />
            {button.key === 'delete' ? null : <HeroButton.Label>{button.label}</HeroButton.Label>}
          </HeroButton>
        ))}
      </View>
    </View>
  );
}
