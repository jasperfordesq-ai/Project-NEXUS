// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React, { useRef } from 'react';
import { Keyboard, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';

import NativePressable from '@/components/ui/NativePressable';
import { useOptionalTenantCapabilities } from '@/lib/context/TenantContext';
import { isRouteAllowed } from '@/lib/navigation/routeRequirements';

/** A second tap this soon after the first is the same tap: it must not open the page twice. */
const REPEAT_TAP_MS = 1000;

/**
 * Opens a member's profile, or `null` when there is nothing to open: no number (an anonymous
 * review, someone from another community) or profiles switched off here. A suspended or deleted
 * account still has a number; its page says the profile is not shared.
 */
export function useOpenMemberProfile(
  memberId: number | string | null | undefined,
  onBeforeOpen?: () => void,
): (() => void) | null {
  const capabilities = useOptionalTenantCapabilities();
  const lastOpened = useRef(0);
  const id = Number(memberId);

  if (!Number.isSafeInteger(id) || id <= 0 || !isRouteAllowed(capabilities, 'member-profile')) return null;

  return () => {
    const now = Date.now();
    if (now - lastOpened.current < REPEAT_TAP_MS) return;
    lastOpened.current = now;
    // Somebody writing a comment or a reply would otherwise find the keyboard over the profile.
    Keyboard.dismiss();
    onBeforeOpen?.();
    router.push({ pathname: '/(modals)/member-profile', params: { id: String(id) } });
  };
}

interface MemberLinkProps {
  memberId: number | string | null | undefined;
  name: string;
  /**
   * What else is written inside, in reading order. The link is one stop for a screen reader and
   * reads only its own label, so anything left out here is not read at all.
   */
  details?: (string | null | undefined | false)[];
  /** Close the sheet the name is shown in; a page opened underneath an open sheet is not seen. */
  onBeforeOpen?: () => void;
  /** Keeps an existing press-and-hold working where the name sits in something that has one. */
  onLongPress?: () => void;
  /** What a tap did here before there was a link, for when there is no profile to open. */
  onPressWithoutProfile?: () => void;
  /** How the link sits in its row. */
  className?: string;
  /** How picture and name sit inside the link: the pressable wraps its children, so a row set on `className` never reaches them. */
  contentClassName?: string;
  testID?: string;
  children: React.ReactNode;
}

/** Somebody's picture and name, as a link to their profile. Plain content when there is no profile to open. */
export default function MemberLink({ memberId, name, details = [], onBeforeOpen, onLongPress, onPressWithoutProfile, className, contentClassName, testID, children }: MemberLinkProps) {
  const { t } = useTranslation(['members', 'common']);
  const open = useOpenMemberProfile(memberId, onBeforeOpen);

  const content = <View className={contentClassName}>{children}</View>;

  if (!open) {
    if (!onLongPress && !onPressWithoutProfile) return <View className={className}>{content}</View>;
    // Not a button to a screen reader: what is written inside stays readable as it was.
    return (
      <Pressable accessible={false} className={className} onPress={onPressWithoutProfile} onLongPress={onLongPress}>
        {content}
      </Pressable>
    );
  }

  return (
    <NativePressable
      onPress={open}
      accessibilityLabel={[t('members:memberCard.accessibilityLabel', { name: name.trim() || t('common:labels.member') }), ...details].filter(Boolean).join('. ')}
      onLongPress={onLongPress}
      // A long press on the animated wrapper breaks quick taps (see FeedItem's reaction button).
      feedback={onLongPress ? 'none' : 'highlight'}
      className={className}
      testID={testID}
    >
      {content}
    </NativePressable>
  );
}
