// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, render } from '@testing-library/react-native';

type Reaction = { prepare: () => unknown; react: (value: unknown, previous: unknown) => void; previous?: unknown };

const mockReactions = new Map<number, Reaction>();
let mockHook = 0;
const mockShared = <T,>(value: T) => ({ value, get() { return this.value; }, set(next: T) { this.value = next; } });

jest.mock('react-native-reanimated', () => {
  const { useRef } = require('react');
  return {
    useSharedValue: (value: unknown) => {
      const ref = useRef(null);
      ref.current ??= mockShared(value);
      return ref.current;
    },
    useAnimatedReaction: (prepare: Reaction['prepare'], react: Reaction['react']) => {
      const id = useRef(0);
      id.current ||= (mockHook += 1);
      mockReactions.set(id.current, { ...mockReactions.get(id.current), prepare, react });
    },
  };
});
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (run: (...args: unknown[]) => void, ...args: unknown[]) => run(...args) }));

const mockLayout = mockShared({ handleHeight: -999 });
const mockDetents = mockShared<{ detents?: number[] }>({});
const mockShown = jest.fn();
jest.mock('@gorhom/bottom-sheet', () => ({
  BottomSheetView: 'View',
  // As the library does it: asked before it is measured, it does nothing and says nothing.
  useBottomSheet: () => ({ close: jest.fn(), snapToIndex: (index: number) => { if (mockDetents.get().detents && mockLayout.get().handleHeight >= 0) mockShown(index); } }),
  useBottomSheetInternal: () => ({ animatedLayoutState: mockLayout, animatedDetentsState: mockDetents }),
}));

const { BottomSheetContentContainer } = jest.requireActual(
  '../../node_modules/heroui-native/lib/module/helpers/internal/components/bottom-sheet-content-container.js',
) as { BottomSheetContentContainer: React.ComponentType<Record<string, unknown>> };

const runReactions = () => act(() => {
  mockReactions.forEach((reaction) => {
    const value = reaction.prepare();
    reaction.react(value, reaction.previous);
    reaction.previous = value;
  });
});
const measure = () => {
  mockLayout.set({ handleHeight: 24 });
  mockDetents.set({ detents: [365, 91] });
  runReactions();
};
const shared = { progress: mockShared(0), isDragging: mockShared(false), isPanActivated: mockShared(false), isClosingOnSwipe: mockShared(false) };
const sheet = (isOpen: boolean) => <BottomSheetContentContainer {...shared} isOpen={isOpen} initialIndex={0} onOpenChange={jest.fn()} />;

beforeEach(() => {
  mockReactions.clear();
  mockShown.mockClear();
  mockLayout.set({ handleHeight: -999 });
  mockDetents.set({});
});

/**
 * 🔴 Guards our patch to `heroui-native` (patches/heroui-native+1.0.4.patch).
 *
 * A sheet asked to open before it had been measured never appeared, while the page believed it was
 * open: "Send credits" did nothing on a busy phone (measured on Android, 2026-12-26). Our own 90 ms
 * wait in `useDeferredBottomSheetState` is only a guess at how long measuring takes.
 */
it('opens a sheet that was asked to open before it was measured, once it is', () => {
  const view = render(sheet(false));
  view.rerender(sheet(true));
  runReactions();
  expect(mockShown).not.toHaveBeenCalled();
  measure();
  expect(mockShown).toHaveBeenCalledWith(0);
  mockShown.mockClear();
  runReactions();
  expect(mockShown).not.toHaveBeenCalled();
});

it('opens a measured sheet straight away', () => {
  const view = render(sheet(false));
  measure();
  expect(mockShown).not.toHaveBeenCalled();
  view.rerender(sheet(true));
  expect(mockShown).toHaveBeenCalledWith(0);
});

it('stays closed when it was closed again before it was measured', () => {
  const view = render(sheet(false));
  view.rerender(sheet(true));
  view.rerender(sheet(false));
  measure();
  expect(mockShown).not.toHaveBeenCalled();
});
