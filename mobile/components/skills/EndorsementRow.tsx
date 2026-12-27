// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import MemberLink from '@/components/MemberLink';
import Avatar from '@/components/ui/Avatar';
import type { Endorsement } from '@/lib/api/endorsements';
import { useTheme } from '@/lib/hooks/useTheme';
import { endorsementDate } from '@/lib/skills/skills';

/** Somebody who endorsed one of the member's skills, as a way to their profile. */
export default function EndorsementRow({ endorsement }: { endorsement: Endorsement }) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  const name = endorsement.endorsed_by.name.trim() || t('labels.member');
  const date = endorsementDate(endorsement.created_at);
  const message = endorsement.message?.trim();
  return (
    <MemberLink
      memberId={endorsement.endorsed_by.id}
      name={name}
      details={[endorsement.skill.name, date, message]}
      testID={`endorsement-${endorsement.id}`}
      className="mx-4 my-1 overflow-hidden rounded-panel bg-surface"
      contentClassName="flex-row items-start gap-3 rounded-panel border border-border p-3"
    >
      <Avatar uri={endorsement.endorsed_by.avatar} name={name} size={44} decorative />
      <View className="min-h-11 min-w-0 flex-1 justify-center gap-0.5">
        <Text className="text-base font-semibold" style={{ color: theme.text }}>{name}</Text>
        <Text className="text-sm" style={{ color: theme.textSecondary }}>{[endorsement.skill.name, date].filter(Boolean).join(' · ')}</Text>
        {message ? <Text className="pt-1 text-base leading-6" style={{ color: theme.text }}>{message}</Text> : null}
      </View>
    </MemberLink>
  );
}
