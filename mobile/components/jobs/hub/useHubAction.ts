// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';

/**
 * One request at a time. `busy` names the one on its way; what comes after the member has left
 * the page, or changed community, is not acted on.
 */
export function useHubAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function run(name: string, work: () => Promise<unknown>, done: () => void, failed: (error: unknown) => void): Promise<void> {
    if (pending.current) return;
    pending.current = true;
    setBusy(name);
    try {
      await work();
      if (mounted.current) done();
    } catch (error) {
      if (mounted.current) failed(error);
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(null);
    }
  }

  return { busy, run };
}
