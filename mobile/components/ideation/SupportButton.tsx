// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { IdeationIdea } from '@/lib/api/ideation';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { formatDecimal } from '@/lib/utils/decimal';

/**
 * How many support an idea, and the button to join them. Where the server would refuse (the
 * member's own idea, or voting is over) there is only the number.
 */
export default function SupportButton({ idea, isBusy, isLocked = false, size = 'sm', onPress }: {
  idea: IdeationIdea;
  isBusy: boolean;
  isLocked?: boolean;
  size?: 'sm' | 'lg';
  onPress: () => void;
}) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const count = idea.votes_count ?? 0;
  const counted = `${formatDecimal(count)} ${t('support.supporters_label', { count })}`;
  const voted = Boolean(idea.has_voted);

  // An older server does not say `can_vote`; then the button stays and the server decides.
  if (idea.can_vote === false) {
    return (
      <View className="min-h-10 flex-row items-center gap-1.5" accessible accessibilityLabel={voted ? `${t('support.supported')}. ${counted}` : counted}>
        <Ionicons name={voted ? 'heart' : 'heart-outline'} size={16} color={voted ? primary : theme.textMuted} />
        <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>{counted}</Text>
      </View>
    );
  }

  return (
    <HeroButton
      size={size}
      variant={voted ? 'primary' : 'secondary'}
      isDisabled={isBusy || isLocked}
      onPress={onPress}
      testID={`ideation-vote-${idea.id}`}
      accessibilityLabel={`${t(voted ? 'support.spoken_remove' : 'support.spoken_add', { title: idea.title })}. ${counted}`}
      accessibilityState={{ selected: voted, busy: isBusy, disabled: isBusy || isLocked }}
      style={{ minHeight: 48 }}
    >
      {isBusy ? <Spinner size="sm" /> : voted ? <AccentIcon name="heart" size={16} /> : <Ionicons name="heart-outline" size={16} color={theme.text} />}
      <HeroButton.Label>{`${t(voted ? 'support.supported' : 'support.short')} · ${formatDecimal(count)}`}</HeroButton.Label>
    </HeroButton>
  );
}
