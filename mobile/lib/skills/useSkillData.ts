// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';

import { useApi } from '@/lib/hooks/useApi';

/**
 * A list on a skills page: loaded once, asked for again without a spinner when the member comes
 * back to the page, and with one only when they pull it down.
 */
export function useSkillData<T>(load: () => Promise<T>, deps: unknown[], enabled = true) {
  const { data, isLoading, error, refresh } = useApi(load, deps, { enabled });
  const [pulling, setPulling] = useState(false);
  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);

  const again = useRef(refresh);
  again.current = enabled ? refresh : () => undefined;
  const visited = useRef(false);
  useFocusEffect(useCallback(() => {
    if (visited.current) again.current();
    visited.current = true;
  }, []));

  const pull = useCallback(() => {
    setPulling(true);
    again.current();
  }, []);
  return { data, isLoading, error, refresh, pulling, pull };
}
