// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import BadgeIcon from '@/components/gamification/BadgeIcon';
import ListMessage from '@/components/ui/ListMessage';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { ShopItem } from '@/lib/api/gamification';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';

export function shopItemCost(item: ShopItem): number {
  return item.cost_xp ?? item.xp_cost ?? 0;
}

export default function ShopTab({ items, balance, isBusy, onPurchase }: {
  items: ShopItem[];
  balance: number;
  isBusy: boolean;
  onPurchase: (item: ShopItem) => void;
}) {
  const { t } = useTranslation(['gamification', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();

  /** Why it cannot be bought, or null when it can. Out of XP comes last: the others no amount of XP will change. */
  function reason(item: ShopItem): string | null {
    const missing = shopItemCost(item) - balance;
    // An older server sends no limit: having one then means it is the only one.
    const limit = item.per_user_limit === undefined ? (item.can_purchase ? null : 1) : item.per_user_limit;
    if (limit && item.user_purchases >= limit) return t('shop.owned');
    if (item.stock_remaining === 0) return t('shop.soldOut');
    if (missing > 0) return t('shop.notEnough', { xp: formatDecimal(missing) });
    return item.can_purchase && item.is_active !== false ? null : t('shop.unavailable');
  }

  return (
    <View className="gap-3">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('shop.yourBalance', { xp: formatDecimal(balance) })}</Text>
      {items.length === 0 ? <ListMessage icon="bag-handle-outline" title={t('shop.empty')} /> : (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="px-4 py-1">
            {items.map((item, index) => {
              const refused = reason(item);
              const facts = [
                t('shop.xpCost', { xp: formatDecimal(shopItemCost(item)) }),
                item.stock_remaining ? t('shop.stockLeft', { count: item.stock_remaining }) : null,
                refused,
              ].filter(Boolean).join(' · ');
              return (
                <View key={item.id} className={`flex-row items-center gap-3 py-3${index > 0 ? ' border-t border-border' : ''}`} testID={`shop-item-${item.id}`}>
                  <View className="w-8 items-center"><BadgeIcon icon={item.icon || 'gift'} size={24} color={primary} /></View>
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="text-base font-semibold" style={{ color: theme.text }}>{item.name}</Text>
                    {item.description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{item.description}</Text> : null}
                    <Text className="text-sm" style={{ color: theme.textSecondary }}>{facts}</Text>
                  </View>
                  {refused ? null : (
                    <HeroButton size="sm" style={{ minHeight: 48 }} isDisabled={isBusy} onPress={() => onPurchase(item)} accessibilityLabel={t('shop.purchaseItem', { name: item.name })} testID={`shop-buy-${item.id}`}>
                      <HeroButton.Label>{t('shop.purchase')}</HeroButton.Label>
                    </HeroButton>
                  )}
                </View>
              );
            })}
          </HeroCard.Body>
        </HeroCard>
      )}
    </View>
  );
}
