// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { createContext, useContext } from 'react';

/**
 * What the brand colour becomes on a grey button (`secondary`, `tertiary`) in dark mode.
 *
 * 🔴 HeroUI mixes the `secondary` label with BLACK in both schemes. That is right on a light
 * button; on a dark one the label measured 2.3 to 3.0:1 in every community (WCAG AA asks for
 * 4.5:1). The icons beside it are painted by 80-odd screens in the community's raw colour,
 * which is under the 3:1 an icon needs for most brand colours. The button provides this once
 * and its label and icons read it, so no screen has to remember. Null everywhere else.
 */
export interface GreyButtonAccent {
  brand: string;
  readable: string;
  /** The label's colour when the screen chose none. A `tertiary` label is white already. */
  label: string | undefined;
}

export const GreyButtonAccentContext = createContext<GreyButtonAccent | null>(null);

/** `color`, or its readable form when it is the brand colour on a grey button in dark mode. */
export function useColourOnButton<T>(color: T): T | string {
  const accent = useContext(GreyButtonAccentContext);
  return accent && typeof color === 'string' && color.toLowerCase() === accent.brand.toLowerCase()
    ? accent.readable
    : color;
}
