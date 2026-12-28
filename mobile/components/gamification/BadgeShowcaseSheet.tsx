// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import BadgeIcon from '@/components/gamification/BadgeIcon';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import { updateBadgeShowcase, type Badge } from '@/lib/api/gamification';
import { badgeKey, SHOWCASE_MAX } from '@/lib/gamification/badges';
import { useBadgeCopy } from '@/lib/gamification/useBadgeCopy';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/** Up to five of the member's badges to show beside their name. */
export default function BadgeShowcaseSheet({ badges, visible, onClose, onSaved }: {
  badges: Badge[];
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(['gamification', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const { badgeName } = useBadgeCopy();
  const [chosen, setChosen] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible) setChosen(badges.filter((badge) => Boolean(badge.is_showcased)).map(badgeKey));
    // Only on opening: a reload behind the sheet must not undo a choice being made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  async function save() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await updateBadgeShowcase(chosen);
      showToast({ title: t('showcase.updated'), variant: 'success' });
      onSaved();
      onClose();
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('showcase.saveError')), variant: 'danger' });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      snapPoints={['75%', '92%']}
      title={t('showcase.choose')}
      scrollable
      dismissible={!saving}
      testID="badge-showcase"
      footer={(
        <HeroButton onPress={() => void save()} isDisabled={saving} testID="badge-showcase-save">
          {saving ? <Spinner size="sm" /> : null}
          <HeroButton.Label>{t('common:buttons.save')}</HeroButton.Label>
        </HeroButton>
      )}
    >
      <View className="gap-2 py-3">
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('showcase.help')}</Text>
        <Text accessibilityLiveRegion="polite" className="text-sm font-semibold" style={{ color: theme.text }}>{t('showcase.selectedCount', { count: chosen.length })}</Text>
        {badges.map((badge) => {
          const key = badgeKey(badge);
          const selected = chosen.includes(key);
          const disabled = saving || (!selected && chosen.length >= SHOWCASE_MAX);
          return (
            <Pressable
              key={key}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected, disabled }}
              accessibilityLabel={badgeName(badge)}
              disabled={disabled}
              onPress={() => setChosen((current) => (selected ? current.filter((value) => value !== key) : [...current, key]))}
              className="min-h-[48px] flex-row items-center gap-3 border-t border-border py-2 active:opacity-60"
              style={{ opacity: disabled ? 0.5 : 1 }}
              testID={`badge-showcase-${key}`}
            >
              <View className="w-8 items-center"><BadgeIcon icon={badge.icon} size={22} color={primary} /></View>
              <Text className="min-w-0 flex-1 text-base" style={{ color: theme.text }}>{badgeName(badge)}</Text>
              <Ionicons name={selected ? 'checkbox' : 'square-outline'} size={22} color={selected ? primary : theme.textMuted} />
            </Pressable>
          );
        })}
      </View>
    </BottomSheet>
  );
}
