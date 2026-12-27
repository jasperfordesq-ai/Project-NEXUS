// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { Surface, Text } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { RowButton } from '@/components/marketplace/tools/shared';
import { Ionicons } from '@/components/ui/Icon';
import { Chip } from '@/components/ui/StatusChip';
import type { MerchantCoupon, MerchantCouponRedemption } from '@/lib/api/marketplace';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { couponDiscountLabel } from '@/lib/marketplace/coupons';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatMarketplaceMinorAmount } from '@/lib/utils/marketplaceCurrency';

export function RedemptionRow({
  redemption,
  currency,
}: {
  redemption: MerchantCouponRedemption;
  currency?: string;
}) {
  const { t } = useTranslation(['marketplace', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const redeemedAt = redemption.redeemed_at ? new Date(redemption.redeemed_at).toLocaleString(dateLocale()) : t('tools.coupons.dateUnknown');

  return (
    <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3">
      <View className="flex-row items-start gap-3">
        <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
          <Ionicons name="receipt-outline" size={18} color={primary} />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-sm font-bold" style={{ color: theme.text }}>
            {redemption.order_id ? t('tools.coupons.redemptionOrder', { order: redemption.order_id }) : t('tools.coupons.redemptionInShop')}
          </Text>
          <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>
            {t('tools.coupons.redemptionValue', {
              value: formatMarketplaceMinorAmount(redemption.discount_applied_cents, currency),
              date: redeemedAt,
            })}
          </Text>
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {redemption.redemption_method ? (
          <Chip size="sm" variant="secondary">
            <Chip.Label>{t(`tools.coupons.methods.${redemption.redemption_method === 'online' ? 'online' : 'inShop'}`)}</Chip.Label>
          </Chip>
        ) : null}
      </View>
    </Surface>
  );
}

export function CouponToolCard({
  item,
  currency,
  isBusy,
  onEdit,
  onRedemptions,
  onDelete,
}: {
  item: MerchantCoupon;
  currency?: string;
  isBusy: boolean;
  onEdit: () => void;
  onRedemptions: () => void;
  onDelete: () => void;
}) {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const usageCount = item.usage_count ?? item.used_count ?? 0;
  const statusLabel = t(`tools.coupons.statuses.${item.status}`, { defaultValue: item.status });
  const appliesLabel = t(`tools.coupons.applies.${item.applies_to ?? 'all_listings'}`, { defaultValue: item.applies_to ?? '' });

  return (
    <Surface variant="secondary" className="gap-3 rounded-panel-inner p-3">
      <View className="flex-row items-start gap-3">
        <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
          <Ionicons name="ticket-outline" size={18} color={primary} />
        </View>
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="min-w-0 flex-1 text-sm font-bold" style={{ color: theme.text }}>{item.title}</Text>
            <Chip size="sm" variant="secondary" style={{ backgroundColor: withAlpha(theme.success, 0.15) }}>
              <Chip.Label style={{ color: theme.success }}>{couponDiscountLabel(item, currency, t)}</Chip.Label>
            </Chip>
          </View>
          <Text className="font-mono text-xs font-semibold" style={{ color: readable(primary) }}>{item.code}</Text>
          {item.description ? <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{item.description}</Text> : null}
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Chip size="sm" variant="secondary">
          <Chip.Label>{statusLabel}</Chip.Label>
        </Chip>
        <Chip size="sm" variant="secondary">
          <Chip.Label>{t('tools.coupons.usageCount', { count: usageCount })}</Chip.Label>
        </Chip>
        <Chip size="sm" variant="secondary">
          <Chip.Label>{item.valid_until ? t('tools.coupons.validUntilShort', { date: new Date(item.valid_until).toLocaleDateString(dateLocale()) }) : t('tools.coupons.noExpiry')}</Chip.Label>
        </Chip>
        <Chip size="sm" variant="secondary">
          <Chip.Label>{t('tools.coupons.appliesLabel', { scope: appliesLabel })}</Chip.Label>
        </Chip>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <RowButton label={t('tools.coupons.edit')} rowName={item.title} isDisabled={isBusy} onPress={onEdit} />
        <RowButton label={t('tools.coupons.redemptions')} rowName={item.title} onPress={onRedemptions} />
        <RowButton
          label={t('common:buttons.delete')}
          rowName={item.title}
          icon={<Ionicons name="trash-outline" size={16} color={theme.error} />}
          variant="danger-soft"
          isDisabled={isBusy}
          onPress={onDelete}
        />
      </View>
    </Surface>
  );
}
