// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { View } from 'react-native';
import { Surface } from 'heroui-native';

import { SkeletonBox } from '@/components/ui/Skeleton';
import { useTheme } from '@/lib/hooks/useTheme';

function MemberCardSkeleton() {
  const theme = useTheme();
  return (
    <Surface
      variant="default"
      className="mx-4 my-1 overflow-hidden rounded-panel p-3"
      style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
    >
      <View className="flex-row items-center gap-3">
        <SkeletonBox width={48} height={48} borderRadius={24} />
        <View className="flex-1 gap-2">
          <SkeletonBox width="52%" height={16} />
          <SkeletonBox width="78%" height={12} />
        </View>
      </View>
    </Surface>
  );
}

/** A screenful of people on their way, for any list of members. */
export default function MemberListSkeleton() {
  return (
    <>
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
      <MemberCardSkeleton />
    </>
  );
}
