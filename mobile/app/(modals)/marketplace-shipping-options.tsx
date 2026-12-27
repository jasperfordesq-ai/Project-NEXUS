// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import AccentIcon from '@/components/ui/AccentIcon';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { useRef, useState } from 'react';
import { AccessibilityInfo, FlatList, RefreshControl, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Text } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import { RowButton, useOneRequest, useOpenInForm } from '@/components/marketplace/tools/shared';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import Toggle from '@/components/ui/Toggle';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import {
  createMarketplaceShippingOption,
  deleteMarketplaceShippingOption,
  getMarketplaceShippingOptions,
  updateMarketplaceShippingOption,
  type MarketplaceShippingOption,
} from '@/lib/api/marketplace';
import { useMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { withRouteGate } from '@/components/withRouteGate';

interface ShippingFormState {
  courierName: string;
  price: string;
  estimatedDays: string;
  isDefault: boolean;
}

const EMPTY_FORM: ShippingFormState = { courierName: '', price: '', estimatedDays: '', isDefault: false };

function formatCurrencyAmount(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(dateLocale(), { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

function MarketplaceShippingOptionsRoute() {
  return (
    <ModalErrorBoundary>
      <MarketplaceShippingOptionsScreen />
    </ModalErrorBoundary>
  );
}

function MarketplaceShippingOptionsScreen() {
  const { t } = useTranslation(['marketplace', 'common', 'auth']);
  const { hasFeature, tenant } = useTenant();
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const marketplaceEnabled = hasFeature('marketplace');
  const { settings } = useMarketplaceSettings();
  const canLoadOptions = marketplaceEnabled && settings.shipping && !isAuthLoading && isAuthenticated;
  const options = useApi(() => getMarketplaceShippingOptions(), [], { enabled: canLoadOptions });
  // Items are priced in the community's currency, and the checkout refuses any other.
  const currency = tenant?.currency?.trim().toUpperCase() ?? '';
  const [form, setForm] = useState<ShippingFormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const { isBusy, send } = useOneRequest();
  const openInForm = useOpenInForm(isFormOpen, confirm);
  const listRef = useRef<FlatList<MarketplaceShippingOption>>(null);

  if (!marketplaceEnabled) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('shipping.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-tools' as Href} />
        <EmptyState icon="car-outline" title={t('featureGate.title')} subtitle={t('featureGate.description')} />
      </SafeAreaView>
    );
  }

  if (!settings.shipping) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('shipping.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-tools' as Href} />
        <EmptyState icon="car-outline" title={t('shipping.offTitle')} subtitle={t('shipping.offHint')} />
      </SafeAreaView>
    );
  }

  if (isAuthLoading) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('shipping.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-tools' as Href} />
        <View className="flex-1 items-center justify-center">
          <LoadingSpinner />
        </View>
      </SafeAreaView>
    );
  }

  if (!isAuthenticated) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('shipping.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-tools' as Href} />
        <View className="flex-1 justify-center px-4">
          <EmptyState
            icon="car-outline"
            title={t('shipping.signInTitle')}
            subtitle={t('shipping.signInHint')}
            actionLabel={t('auth:login.submit')}
            onAction={() => router.push('/(auth)/login' as Href)}
          />
        </View>
      </SafeAreaView>
    );
  }

  function update<K extends keyof ShippingFormState>(key: K, value: ShippingFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function edit(option: MarketplaceShippingOption) {
    setEditingId(option.id);
    setForm({
      courierName: option.courier_name,
      price: String(option.price),
      estimatedDays: option.estimated_days != null ? String(option.estimated_days) : '',
      isDefault: option.is_default,
    });
    setIsFormOpen(true);
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    AccessibilityInfo.announceForAccessibility(`${t('owner.edit')}: ${option.courier_name}`);
  }

  function closeForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setIsFormOpen(false);
  }

  async function save() {
    const price = parseDecimalInput(form.price) ?? Number.NaN;
    const estimatedDays = form.estimatedDays.trim() ? parseDecimalInput(form.estimatedDays) : null;
    if (!form.courierName.trim() || !Number.isFinite(price) || price < 0) {
      showToast({ title: t('common:errors.alertTitle'), description: t('shipping.validation'), variant: 'warning' });
      return;
    }
    if (form.estimatedDays.trim() && (!Number.isInteger(estimatedDays) || Number(estimatedDays) < 1)) {
      showToast({ title: t('common:errors.alertTitle'), description: t('shipping.wholeDays'), variant: 'warning' });
      return;
    }

    await send(async () => {
      const payload = {
        courier_name: form.courierName.trim(),
        price,
        ...(currency ? { currency } : {}),
        estimated_days: estimatedDays ?? null,
        is_default: form.isDefault,
      };
      if (editingId) {
        await updateMarketplaceShippingOption(editingId, payload);
      } else {
        await createMarketplaceShippingOption(payload);
      }
      closeForm();
      options.refresh();
    }, t('shipping.saveFailed'));
  }

  function confirmRemove(option: MarketplaceShippingOption) {
    confirm({
      title: t('shipping.deleteTitle'),
      message: t('shipping.deleteMessage', { name: option.courier_name }),
      confirmLabel: t('common:buttons.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => remove(option),
    });
  }

  function remove(option: MarketplaceShippingOption) {
    return send(async () => {
      await deleteMarketplaceShippingOption(option.id);
      if (editingId === option.id) closeForm();
      options.refresh();
    }, t('shipping.deleteFailed'));
  }

  function makeDefault(option: MarketplaceShippingOption) {
    return send(async () => {
      await updateMarketplaceShippingOption(option.id, { is_default: true });
      options.refresh();
    }, t('shipping.saveFailed'));
  }

  const data = options.data?.data ?? [];

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('shipping.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/marketplace-tools' as Href} />
      <FlatList
        ref={listRef}
        data={data}
        keyExtractor={(item) => String(item.id)}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 132 }}
        refreshControl={<RefreshControl refreshing={options.isLoading && Boolean(options.data)} onRefresh={options.refresh} tintColor={primary} colors={[primary]} />}
        ListHeaderComponent={
          <View>
            <RefreshFailedNotice error={options.data ? options.error : null} onRetry={options.refresh} isRetrying={options.isLoading} />
            <HeroCard className="mb-3 rounded-panel p-0">
              <HeroCard.Body className="gap-3 p-4">
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('shipping.subtitle')}</Text>
                {isFormOpen ? <View className="gap-3">
                  <FormInput label={t('shipping.courierName')} value={form.courierName} onChangeText={(value) => update('courierName', value)} placeholder={t('shipping.courierNamePlaceholder')} />
                  <View className="flex-row gap-2">
                    <FormInput label={currency ? t('shipping.priceIn', { currency }) : t('shipping.price')} value={form.price} onChangeText={(value) => update('price', value)} placeholder={t('shipping.pricePlaceholder')} keyboardType="decimal-pad" />
                    <FormInput label={t('shipping.estimatedDays')} value={form.estimatedDays} onChangeText={(value) => update('estimatedDays', value)} placeholder={t('shipping.estimatedDaysPlaceholder')} keyboardType="number-pad" />
                  </View>
                  <Toggle label={t('shipping.defaultToggle')} value={form.isDefault} onValueChange={(value) => update('isDefault', value)} />
                  <HeroButton variant="primary" onPress={() => void save()} isDisabled={isBusy}>
                    <HeroButton.Label>{editingId ? t('shipping.update') : t('shipping.create')}</HeroButton.Label>
                  </HeroButton>
                  <HeroButton variant="secondary" onPress={closeForm} isDisabled={isBusy} testID="shipping-cancel">
                    <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
                  </HeroButton>
                </View> : (
                  <HeroButton variant="primary" onPress={() => setIsFormOpen(true)} testID="shipping-add">
                    <AccentIcon name="add-outline" size={18} />
                    <HeroButton.Label>{t('shipping.create')}</HeroButton.Label>
                  </HeroButton>
                )}
              </HeroCard.Body>
            </HeroCard>
          </View>
        }
        renderItem={({ item }) => (
          <ShippingOptionRow
            option={item}
            isBusy={isBusy}
            onEdit={() => openInForm(() => edit(item))}
            onDelete={() => confirmRemove(item)}
            onDefault={() => void makeDefault(item)}
          />
        )}
        ListEmptyComponent={
          options.isLoading ? (
            <View className="py-16"><LoadingSpinner /></View>
          ) : options.error ? (
            <ErrorState subtitle={options.error} onRetry={options.refresh} testID="marketplace-shipping-error" />
          ) : (
            <EmptyState icon="car-outline" title={t('shipping.empty')} subtitle={t('shipping.emptyHint')} />
          )
        }
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function ShippingOptionRow({
  option,
  isBusy,
  onEdit,
  onDelete,
  onDefault,
}: {
  option: MarketplaceShippingOption;
  isBusy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onDefault: () => void;
}) {
  const readable = useReadableColour();
  const { t } = useTranslation(['marketplace', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const price = formatCurrencyAmount(Number(option.price), option.currency);

  return (
    <HeroCard className="mb-3 rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-3">
        <View className="flex-row items-start gap-3">
          <View className="size-12 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="car-outline" size={22} color={primary} />
          </View>
          <View className="min-w-0 flex-1 gap-2">
            <View className="flex-row items-start justify-between gap-2">
              <View className="min-w-0 flex-1">
                <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={1}>{option.courier_name}</Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                  {option.estimated_days ? t('shipping.estimatedDaysValue', { days: option.estimated_days }) : t('shipping.noEstimate')}
                </Text>
              </View>
              {option.is_default ? <Chip size="sm" variant="secondary"><Chip.Label>{t('shipping.default')}</Chip.Label></Chip> : null}
            </View>
            <Text className="text-lg font-bold" style={{ color: readable(primary) }}>{price}</Text>
          </View>
        </View>
        <View className="flex-row flex-wrap gap-2">
          <RowButton label={t('owner.edit')} rowName={option.courier_name} isDisabled={isBusy} onPress={onEdit} />
          {option.is_default ? null : (
            <RowButton label={t('shipping.makeDefault')} rowName={option.courier_name} isDisabled={isBusy} onPress={onDefault} />
          )}
          <RowButton
            label={t('common:buttons.delete')}
            rowName={option.courier_name}
            icon={<Ionicons name="trash-outline" size={16} color={theme.error} />}
            variant="danger-soft"
            isDisabled={isBusy}
            onPress={onDelete}
          />
        </View>
      </HeroCard.Body>
    </HeroCard>
  );
}

function FormInput({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'decimal-pad' | 'number-pad';
}) {
  return (
    <View className="min-w-0 flex-1">
      <Input
        label={label}
        placeholder={placeholder}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
      />
    </View>
  );
}

export default withRouteGate(MarketplaceShippingOptionsRoute, 'marketplace-shipping-options');
