// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import Avatar from '@/components/ui/Avatar';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import { getMembers, type Member } from '@/lib/api/members';
import { useTheme } from '@/lib/hooks/useTheme';

export type PersonRole = 'provider' | 'receiver';
/** The signed-in member, as `useAuth()` gives them. */
export type Viewer = { id: number; name?: string | null; first_name?: string | null; last_name?: string | null; avatar_url?: string | null };
export type PickedPerson = { user_id: number; name: string; avatar: string | null };

const SEARCH_DELAY_MS = 350;
const MIN_QUERY = 2;
/** Shown first: a longer list pushed the rest of the form off the screen. A button shows the others. */
const FIRST_RESULTS = 8;

function memberName(member: Member) {
  return member.name || [member.first_name, member.last_name].filter(Boolean).join(' ') || String(member.id);
}

/**
 * Find people and add them as giving or receiving time. It searches as the member types, says so
 * when nobody is found, and offers the organiser themselves: the directory never lists the viewer.
 *
 * The viewer is passed in. This is also shown in a sheet, which is drawn outside AuthProvider, so
 * asking `useAuth()` here crashed the app.
 */
export default function PersonPicker({ viewer, excludeIds, onAdd, onFound, disabled = false }: {
  viewer: Viewer | null;
  excludeIds: ReadonlySet<number>;
  onAdd: (person: PickedPerson, role: PersonRole) => void;
  /** A search has been answered: the form can bring the people into view above the keyboard. */
  onFound?: () => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation(['exchanges', 'common']);
  const theme = useTheme();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; members: Member[] } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const request = useRef(0);
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;
  const asked = useRef('');
  useEffect(() => () => { request.current += 1; }, []);

  // After the answer has been drawn, so there is something to bring into view.
  useEffect(() => { if (found) onFoundRef.current?.(); }, [found]);

  const search = useCallback(async (text: string) => {
    const term = text.trim();
    if (term.length < MIN_QUERY || asked.current === term) return;
    asked.current = term;
    const id = ++request.current;
    setIsSearching(true);
    setFailure(null);
    try {
      const response = await getMembers(0, term);
      if (id === request.current) setFound({ query: term, members: response.data ?? [] });
    } catch (err) {
      if (id !== request.current) return;
      asked.current = '';
      setFailure(describeApiError(err, t('groupExchanges.create.searchError')));
    } finally {
      if (id === request.current) setIsSearching(false);
    }
  }, [t]);

  useEffect(() => {
    const timer = setTimeout(() => { void search(query); }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, search]);

  function changeQuery(value: string) {
    // An answer to what was typed before must not appear under what is typed now.
    request.current += 1;
    asked.current = '';
    setQuery(value);
    setFound(null);
    setShowAll(false);
    setFailure(null);
    setIsSearching(false);
  }

  const self = viewer?.id && !excludeIds.has(viewer.id)
    ? {
        user_id: viewer.id,
        // First name only: members' surnames are not shown, and the list on the page says the same.
        name: viewer.first_name || viewer.name || String(viewer.id),
        avatar: viewer.avatar_url ?? null,
      }
    : null;
  const results = (found?.members ?? []).filter((member) => !excludeIds.has(member.id));
  const shown = showAll ? results : results.slice(0, FIRST_RESULTS);

  // Each button says who it is about: a screen reader met a row of identical "Add to giving time".
  const addButtons = (person: PickedPerson, labels: [string, string], spoken: (label: string) => string) => (
    <View className="flex-row flex-wrap gap-2">
      {(['provider', 'receiver'] as const).map((role, index) => (
        <HeroButton
          key={role}
          className="grow"
          size="sm"
          variant="secondary"
          style={{ minHeight: 48 }}
          isDisabled={disabled}
          accessibilityLabel={spoken(labels[index]!)}
          onPress={() => onAdd(person, role)}
        >
          <HeroButton.Label>{labels[index]}</HeroButton.Label>
        </HeroButton>
      ))}
    </View>
  );

  return (
    <View className="gap-3">
      <Input
        label={t('groupExchanges.create.fields.memberSearch')}
        value={query}
        onChangeText={changeQuery}
        placeholder={t('groupExchanges.create.placeholders.memberSearch')}
        returnKeyType="search"
        autoCorrect={false}
        onSubmitEditing={() => { void search(query); }}
      />
      {isSearching ? <View className="items-center py-2"><Spinner size="sm" /></View> : null}
      {failure ? (
        <View className="gap-2">
          <Text className="text-sm leading-5" style={{ color: theme.error }} accessibilityRole="alert">{failure}</Text>
          <HeroButton size="sm" variant="secondary" onPress={() => { void search(query); }}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}
      {/* Not when everyone found has just been added: that is not "nobody". */}
      {found && found.members.length === 0 ? (
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} accessibilityLiveRegion="polite">
          {t('groupExchanges.create.noMembers')}
        </Text>
      ) : null}
      {shown.map((member) => {
        const name = memberName(member);
        const avatar = member.avatar_url ?? member.avatar ?? null;
        return (
          <View key={member.id} className="gap-2 rounded-panel-inner border p-3" style={{ borderColor: theme.borderSubtle }}>
            <View className="flex-row items-center gap-3">
              <Avatar uri={avatar} name={name} size={36} decorative />
              <View className="min-w-0 flex-1">
                <Text className="font-semibold" style={{ color: theme.text }}>{name}</Text>
                {member.location ? (
                  <Text className="text-xs" style={{ color: theme.textSecondary }}>{member.location}</Text>
                ) : null}
              </View>
            </View>
            {addButtons(
              { user_id: member.id, name, avatar },
              [t('groupExchanges.create.addProvider'), t('groupExchanges.create.addReceiver')],
              (label) => `${label}: ${name}`,
            )}
          </View>
        );
      })}
      {shown.length < results.length ? (
        <HeroButton size="sm" variant="secondary" onPress={() => setShowAll(true)}>
          <HeroButton.Label>{t('groupExchanges.create.showMore')}</HeroButton.Label>
        </HeroButton>
      ) : null}
      {self ? (
        <View className="gap-2">
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('groupExchanges.create.addYourself')}</Text>
          {addButtons(
            self,
            [t('groupExchanges.detail.roles.provider'), t('groupExchanges.detail.roles.receiver')],
            (label) => `${t('groupExchanges.create.addYourself')}: ${label}`,
          )}
        </View>
      ) : null}
    </View>
  );
}
