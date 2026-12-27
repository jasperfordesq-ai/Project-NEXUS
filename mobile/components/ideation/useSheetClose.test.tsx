// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { BackHandler, Platform } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';

jest.mock('react-i18next', () => require('@/lib/ideation/testMocks').englishWords());
const mockConfirm = jest.fn();
const mockDismiss = jest.fn();
let mockAsking = false;
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({ confirm: mockConfirm, dismiss: mockDismiss, confirmDialog: { props: { visible: mockAsking } } }),
}));

import { useSheetClose } from './useSheetClose';

describe('the phone’s Back button while a sheet with a form is open', () => {
  const original = Platform.OS;
  let pressed: (() => boolean | null | undefined)[] = [];
  const onClose = jest.fn();
  const back = () => { let handled: unknown; act(() => { handled = pressed.at(-1)?.(); }); return handled; };
  const open = (isDirty: boolean, isSaving = false) => renderHook(() => useSheetClose({ isDirty, isSaving, onClose }));

  beforeEach(() => {
    jest.clearAllMocks();
    mockAsking = false;
    pressed = [];
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      pressed.push(handler);
      return { remove: () => { pressed = pressed.filter((item) => item !== handler); } };
    });
  });
  afterEach(() => { Object.defineProperty(Platform, 'OS', { configurable: true, value: original }); jest.restoreAllMocks(); });

  it('closes an untouched sheet, and never the page behind it', () => {
    const { unmount } = open(false);
    expect(back()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    unmount();
    expect(pressed).toHaveLength(0);
  });

  it('asks first when something was changed', () => {
    open(true);
    expect(back()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    act(() => { mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('takes the question away again when Back is pressed on it', () => {
    mockAsking = true;
    open(true);
    expect(back()).toBe(true);
    expect(mockDismiss).toHaveBeenCalledTimes(1);
    expect(mockConfirm).not.toHaveBeenCalled();
  });

  it('waits while saving', () => {
    open(true, true);
    expect(back()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(mockConfirm).not.toHaveBeenCalled();
  });
});
