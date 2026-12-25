// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useMemo } from 'react';
import { Text } from 'react-native';

import { linkify } from '@/lib/messages/linkify';

/** A message's words, with its web addresses underlined and tappable. */
export default function LinkedText({
  text,
  textColor,
  linkColor,
  onOpenLink,
  onLongPress,
}: {
  text: string;
  textColor: string;
  linkColor: string;
  onOpenLink: (url: string) => void;
  /** A link takes the touch from the bubble, so holding it has to open the options as well. */
  onLongPress?: () => void;
}) {
  const segments = useMemo(() => linkify(text), [text]);
  const hasLink = segments.some((segment) => segment.type === 'link');
  return (
    <Text className="text-[15px] leading-6" style={{ color: textColor }}>
      {hasLink ? segments.map((segment, index) => (
        segment.type === 'link' ? (
          <Text
            key={index}
            accessibilityRole="link"
            onPress={() => onOpenLink(segment.url)}
            onLongPress={onLongPress}
            style={{ color: linkColor, textDecorationLine: 'underline' }}
          >
            {segment.text}
          </Text>
        ) : segment.text
      )) : text}
    </Text>
  );
}
