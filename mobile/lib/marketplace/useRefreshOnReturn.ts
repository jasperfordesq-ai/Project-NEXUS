// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef } from 'react';
import { useFocusEffect } from 'expo-router';

/** Asks again when the member comes back to a page. The first visit is already loading. */
export function useRefreshOnReturn(refresh: () => void): void {
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const visited = useRef(false);
  useFocusEffect(useCallback(() => {
    if (visited.current) refreshRef.current();
    visited.current = true;
  }, []));
}
