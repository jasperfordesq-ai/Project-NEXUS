// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';

import type { Ionicons } from '@/components/ui/Icon';

/**
 * How a group's privacy is shown, in one place. A secret group was labelled "Public" with a
 * globe on the list and on its own page, because each screen only asked "is it private?".
 * Anything unknown is shown as private: saying "Public" is the mistake that does harm.
 */
export function groupVisibilityDisplay(visibility: string | null | undefined): {
  icon: ComponentProps<typeof Ionicons>['name'];
  /** A key in the `groups` wording file. */
  labelKey: 'public' | 'private' | 'secret';
} {
  if (visibility === 'public') return { icon: 'globe-outline', labelKey: 'public' };
  if (visibility === 'secret') return { icon: 'eye-off-outline', labelKey: 'secret' };
  return { icon: 'lock-closed-outline', labelKey: 'private' };
}
