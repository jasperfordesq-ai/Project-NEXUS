// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useRef } from 'react';

import { marketplaceVersion } from '@/lib/marketplace/marketplaceChanges';
import { useRefreshOnReturn } from '@/lib/marketplace/useRefreshOnReturn';

/**
 * Coming back to a list asks for it again. That starts at the first page, so a member who had
 * loaded more would lose their place: then it happens only when something was changed elsewhere,
 * and otherwise `keepPlace` may bring one row up to date.
 *
 * Answers the refresh to use on the page itself, which already shows what the page changed.
 */
export function useReturnToList(hasLoadedMore: boolean, load: () => void, keepPlace?: () => void): () => void {
  const seen = useRef(marketplaceVersion());
  const refresh = () => {
    seen.current = marketplaceVersion();
    load();
  };
  useRefreshOnReturn(() => {
    if (hasLoadedMore && seen.current === marketplaceVersion()) keepPlace?.();
    else refresh();
  });
  return refresh;
}
