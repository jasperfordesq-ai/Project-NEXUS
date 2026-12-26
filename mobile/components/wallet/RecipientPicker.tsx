// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { describeApiError } from '@/lib/api/describeApiError';
import type { WalletUserSearchResult } from '@/lib/api/wallet';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { photoOf } from '@/lib/wallet/presentation';
import { SHORTEST_SEARCH, type useRecipientSearch } from '@/lib/wallet/useRecipientSearch';

/** Two members can share a first name, so the username is part of who is being paid. */
export function recipientLabel(user: WalletUserSearchResult): string {
  const username = user.username?.trim();
  return username ? `${user.name} (@${username})` : user.name;
}

function detailOf(user: WalletUserSearchResult): string {
  return [user.username?.trim() ? `@${user.username.trim()}` : null, user.location?.trim()].filter(Boolean).join(' · ');
}

function Person({ user }: { user: WalletUserSearchResult }) {
  const theme = useTheme();
  const detail = detailOf(user);
  return (
    <>
      <Avatar uri={photoOf(user)} name={user.name} size={40} decorative />
      <View className="min-w-0 flex-1">
        <Text className="text-base font-semibold" style={{ color: theme.text }}>{user.name}</Text>
        {detail ? <Text className="text-sm" style={{ color: theme.textSecondary }}>{detail}</Text> : null}
      </View>
    </>
  );
}

/**
 * Who the credits go to: a search until someone is chosen, then that one person.
 *
 * What was typed lives in the caller, because a bottom sheet throws its content away on closing.
 */
export default function RecipientPicker({ finder, recipient, isResolving, disabled, error, onChoose, onChange }: {
  finder: ReturnType<typeof useRecipientSearch>;
  recipient: WalletUserSearchResult | null;
  /** The person named by a link is still being checked with the server. */
  isResolving: boolean;
  disabled: boolean;
  error?: string;
  onChoose: (user: WalletUserSearchResult) => void;
  onChange: () => void;
}) {
  const { t } = useTranslation(['wallet', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { query, setQuery, searchNow, search } = finder;

  if (isResolving || recipient) {
    return (
      <View className="gap-1.5">
        <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('actions.recipientSearch')}</Text>
        <Surface variant="secondary" className="flex-row flex-wrap items-center gap-3 rounded-panel-inner p-3" testID="wallet-recipient">
          {recipient ? (
            <View accessible accessibilityLabel={`${t('actions.selectedRecipient')}: ${recipientLabel(recipient)}`} className="min-w-[50%] flex-1 flex-row items-center gap-3">
              <Person user={recipient} />
            </View>
          ) : (
            <View accessibilityLiveRegion="polite" className="min-w-[50%] flex-1 flex-row items-center gap-3">
              <Spinner size="sm" />
              <Text className="min-w-0 flex-1 text-base" style={{ color: theme.text }}>{t('actions.recipientResolving')}</Text>
            </View>
          )}
          <Button size="sm" variant="secondary" style={{ minHeight: 48 }} isDisabled={disabled} onPress={onChange} accessibilityLabel={t('actions.changeRecipient')} testID="wallet-recipient-change">
            <Button.Label>{t('actions.change')}</Button.Label>
          </Button>
        </Surface>
      </View>
    );
  }

  return (
    <View className="gap-2">
      <Input
        label={t('actions.recipientSearch')}
        containerClassName="mb-0"
        placeholder={t('actions.recipientSearchPlaceholder')}
        value={query}
        onChangeText={setQuery}
        editable={!disabled}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        onSubmitEditing={searchNow}
        submitBehavior="submit"
        leftIcon={<Ionicons name="search-outline" size={18} color={theme.textMuted} />}
        error={error}
        testID="wallet-recipient-search"
      />
      <View accessibilityLiveRegion="polite">
        {search.status === 'idle' && query.trim().length > 0 && query.trim().length < SHORTEST_SEARCH ? (
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('actions.searchHint')}</Text>
        ) : null}
        {search.status === 'searching' ? (
          <View className="flex-row items-center gap-2 py-2">
            <Spinner size="sm" />
            <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('actions.searching')}</Text>
          </View>
        ) : null}
        {search.status === 'done' && search.users.length === 0 ? (
          <Text className="py-2 text-sm leading-5" style={{ color: theme.text }} testID="wallet-recipient-nobody">{t('actions.searchNobody', { query: query.trim() })}</Text>
        ) : null}
        {search.status === 'done' && search.users.length > 0 ? (
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('actions.searchFound', { count: search.users.length })}</Text>
        ) : null}
      </View>
      {search.status === 'failed' ? (
        <View accessibilityRole="alert" className="gap-2">
          <Text className="text-sm leading-5" style={{ color: theme.error }}>{describeApiError(search.error, t('actions.searchFailedMessage'))}</Text>
          <Button size="sm" variant="secondary" className="self-start" style={{ minHeight: 48 }} onPress={searchNow} testID="wallet-recipient-retry">
            <Button.Label>{t('common:buttons.retry')}</Button.Label>
          </Button>
        </View>
      ) : null}
      {search.users.map((user) => (
        <NativePressable
          key={String(user.id)}
          accessibilityRole="button"
          accessibilityLabel={[user.name, detailOf(user)].filter(Boolean).join(', ')}
          onPress={() => onChoose(user)}
          disabled={disabled}
          testID={`wallet-recipient-${user.id}`}
        >
          <Surface variant="secondary" className="flex-row items-center gap-3 rounded-panel-inner p-3">
            <Person user={user} />
            <Ionicons name="chevron-forward" size={18} color={primary} />
          </Surface>
        </NativePressable>
      ))}
    </View>
  );
}
