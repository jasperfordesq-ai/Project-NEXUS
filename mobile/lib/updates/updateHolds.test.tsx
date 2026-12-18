// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { render } from '@testing-library/react-native';

import {
  __resetUpdateHoldsForTests,
  holdUpdates,
  installNetworkWriteTracking,
  updateBlockers,
  useUpdateHold,
} from './updateHolds';

beforeEach(() => __resetUpdateHoldsForTests());

describe('holds', () => {
  it('reports each hold until it is released, and releasing twice is harmless', () => {
    const first = holdUpdates('unsaved-changes');
    const second = holdUpdates('recording');
    expect(updateBlockers()).toEqual(['unsaved-changes', 'recording']);

    first();
    first();
    expect(updateBlockers()).toEqual(['recording']);
    second();
    expect(updateBlockers()).toEqual([]);
  });

  it('holds for as long as a component asks, and releases when it unmounts', () => {
    function Screen({ active }: { active: boolean }) {
      useUpdateHold(active, 'unsaved-changes');
      return null;
    }
    const view = render(<Screen active={false} />);
    expect(updateBlockers()).toEqual([]);

    view.rerender(<Screen active />);
    expect(updateBlockers()).toEqual(['unsaved-changes']);

    view.unmount();
    expect(updateBlockers()).toEqual([]);
  });
});

describe('installNetworkWriteTracking', () => {
  it('counts a request that sends data until it settles, and ignores reads', async () => {
    let finishWrite: (value: Response) => void = () => undefined;
    const original = jest.fn((_input: unknown, init?: { method?: string }) =>
      init?.method === 'POST'
        ? new Promise<Response>((resolve) => { finishWrite = resolve; })
        : Promise.resolve({ ok: true } as Response));
    const saved = globalThis.fetch;
    globalThis.fetch = original as unknown as typeof fetch;
    try {
      installNetworkWriteTracking();

      await fetch('https://example.test/read');
      expect(updateBlockers()).toEqual([]);

      const write = fetch('https://example.test/write', { method: 'POST' });
      expect(updateBlockers()).toEqual(['network-write']);

      finishWrite({ ok: true } as Response);
      await write;
      expect(updateBlockers()).toEqual([]);
      expect(original).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.fetch = saved;
    }
  });
});
