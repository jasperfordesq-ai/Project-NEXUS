// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React, { useContext } from 'react';
import { Keyboard, Text } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';

import { TenantContextBridge, usePrimaryColor } from '@/lib/context/TenantContext';
import BottomSheet from './BottomSheet';
import { InsideSheetContext } from './sheetText';

const contentProps: Record<string, unknown>[] = [];
const rootProps: Record<string, unknown>[] = [];

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 }),
}));

// The sheet closes itself when the screen underneath loses focus (a sheet renders through a
// portal, so navigating away used to leave it sitting over unrelated content). The mock runs
// the effect and lets its cleanup fire on unmount, which is exactly what blur does.
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: (cb: () => void | (() => void)) => {
    const React = require('react');
    React.useEffect(() => cb(), [cb]);
  },
}));

jest.mock('heroui-native', () => {
  const React = require('react');
  const { Text, View } = require('react-native');

  const MockBottomSheet = (props: { children: React.ReactNode; isOpen: boolean }) => {
    rootProps.push(props);
    return <View testID="bottom-sheet-root">{props.children}</View>;
  };

  // The real PortalHost sits above TenantProvider, so the contents lose the community.
  const { TenantContextBridge: Reset } = jest.requireActual('@/lib/context/TenantContext');
  MockBottomSheet.Portal = ({ children }: { children: React.ReactNode }) => (
    <Reset value={null}><View testID="bottom-sheet-portal">{children}</View></Reset>
  );
  MockBottomSheet.Overlay = (props: Record<string, unknown>) => <View testID="bottom-sheet-overlay" {...props} />;
  MockBottomSheet.Content = (props: Record<string, unknown> & { children: React.ReactNode }) => {
    contentProps.push(props);
    return <View testID="bottom-sheet-content">{props.children}</View>;
  };
  MockBottomSheet.Title = ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>;

  return { BottomSheet: MockBottomSheet };
});

jest.mock('@gorhom/bottom-sheet', () => {
  const { View } = require('react-native');
  return {
    BottomSheetFooter: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    BottomSheetScrollView: ({ children, ...props }: { children: React.ReactNode }) => (
      <View {...props}>{children}</View>
    ),
  };
});

function BrandProbe({ testID }: { testID: string }) {
  return <Text testID={testID}>{usePrimaryColor()}</Text>;
}

describe('BottomSheet', () => {
  /*
    🔴 Regression, 26 Dec 2026: pressing "Send credits" in the wallet closed the app. A sheet is drawn
    above TenantProvider, and a component inside it asked for the community's colour. Comments had
    crashed the same way on 14 Nov, so the sheet itself now hands the community on.
  */
  it('lets everything inside it see the community, in the body and beside the title', () => {
    const community = { tenant: { id: 2, branding: { primary_color: '#123456' } } } as unknown as Parameters<typeof TenantContextBridge>[0]['value'];
    const { getByTestId } = render(
      <TenantContextBridge value={community}>
        <BottomSheet visible onClose={jest.fn()} headerActions={<BrandProbe testID="header-brand" />}>
          <BrandProbe testID="body-brand" />
        </BottomSheet>
      </TenantContextBridge>,
    );
    expect(getByTestId('body-brand').props.children).toBe('#123456');
    expect(getByTestId('header-brand').props.children).toBe('#123456');
  });

  it('dismisses the form keyboard on close but not when initially hidden', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    const { rerender, unmount } = render(<BottomSheet visible={false} onClose={jest.fn()}><Text>Form</Text></BottomSheet>);
    expect(dismiss).not.toHaveBeenCalled();
    rerender(<BottomSheet visible onClose={jest.fn()}><Text>Form</Text></BottomSheet>);
    expect(dismiss).not.toHaveBeenCalled();
    rerender(<BottomSheet visible={false} onClose={jest.fn()}><Text>Form</Text></BottomSheet>);
    expect(dismiss).toHaveBeenCalledTimes(1);
    unmount();
    dismiss.mockRestore();
  });
  beforeEach(() => {
    contentProps.length = 0;
    rootProps.length = 0;
    jest.useRealTimers();
  });

  it('applies native mobile sheet defaults for dark, fixed, keyboard-aware content', async () => {
    const { getByText } = render(
      <BottomSheet visible title="Sheet title" onClose={jest.fn()} snapPoints={['72%', 420]}>
        <Text>Sheet body</Text>
      </BottomSheet>,
    );

    await waitFor(() => {
      expect(getByText('Sheet title')).toBeTruthy();
      expect(getByText('Sheet body')).toBeTruthy();
    });
    expect(contentProps[0]?.enableDynamicSizing).toBe(false);
    expect(contentProps[0]?.enableOverDrag).toBe(false);
    expect(contentProps[0]?.keyboardBehavior).toBe('extend');
    expect(contentProps[0]?.keyboardBlurBehavior).toBe('restore');
    expect(contentProps[0]?.android_keyboardInputMode).toBe('adjustResize');
    expect(contentProps[0]?.enableBlurKeyboardOnGesture).toBe(true);
    expect(contentProps[0]?.snapPoints).toEqual(['72%', 444]);
    expect(contentProps[0]?.backgroundClassName).toEqual(expect.stringContaining('bg-background'));
    expect(contentProps[0]?.contentContainerProps).toEqual({ style: { flex: 1, minHeight: 0 } });
    expect(contentProps[0]?.className).toBeUndefined();
    expect(contentProps[0]?.containerClassName).toBeUndefined();
  });

  it('tells everything drawn in it that it is in a sheet, for the text fields', () => {
    const Where = ({ name }: { name: string }) => <Text>{`${name}:${String(useContext(InsideSheetContext))}`}</Text>;
    const { getByText, rerender } = render(
      <><Where name="page" /><BottomSheet visible onClose={jest.fn()} headerActions={<Where name="header" />}><Where name="body" /></BottomSheet></>,
    );
    expect(getByText('page:false')).toBeTruthy();
    expect(getByText('header:true')).toBeTruthy();
    expect(getByText('body:true')).toBeTruthy();
    rerender(<BottomSheet visible scrollable onClose={jest.fn()}><Where name="scrolling" /></BottomSheet>);
    expect(getByText('scrolling:true')).toBeTruthy();
  });

  it('disables overlay and swipe dismissal while a form must confirm before closing', async () => {
    const { getByTestId } = render(
      <BottomSheet visible dismissible={false} onClose={jest.fn()}>
        <Text>Protected draft</Text>
      </BottomSheet>,
    );

    await waitFor(() => expect(getByTestId('bottom-sheet-overlay')).toBeTruthy());
    expect(getByTestId('bottom-sheet-overlay').props.isCloseOnPress).toBe(false);
    expect(contentProps[0]?.enablePanDownToClose).toBe(false);
  });

  it('keeps priority form actions outside the scrollable body', async () => {
    const { getByTestId, getByText } = render(
      <BottomSheet
        visible
        scrollable
        testID="priority-form"
        title="Short form"
        headerActions={<Text>Cancel and submit</Text>}
        onClose={jest.fn()}
      >
        <Text>Scrollable fields</Text>
      </BottomSheet>,
    );

    await waitFor(() => expect(getByText('Scrollable fields')).toBeTruthy());
    expect(getByTestId('priority-form-header-actions')).toBeTruthy();
    expect(contentProps.at(-1)?.enableContentPanningGesture).toBe(false);
    expect(contentProps.at(-1)?.snapPoints).toEqual(['60%', '90%']);
    expect(contentProps.at(-1)?.enableDynamicSizing).toBe(false);
    expect(getByText('Cancel and submit')).toBeTruthy();
  });

  it('does not render content while closed', () => {
    const { queryByText } = render(
      <BottomSheet visible={false} title="Hidden sheet" onClose={jest.fn()}>
        <Text>Hidden body</Text>
      </BottomSheet>,
    );

    expect(queryByText('Hidden sheet')).toBeNull();
    expect(queryByText('Hidden body')).toBeNull();
  });

  it('mounts closed before opening so HeroUI Native can snap the sheet into view', () => {
    jest.useFakeTimers();
    const { rerender } = render(
      <BottomSheet visible={false} title="Deferred sheet" onClose={jest.fn()}>
        <Text>Deferred body</Text>
      </BottomSheet>,
    );

    rerender(
      <BottomSheet visible title="Deferred sheet" onClose={jest.fn()}>
        <Text>Deferred body</Text>
      </BottomSheet>,
    );

    expect(rootProps.at(-1)?.isOpen).toBe(false);

    act(() => {
      jest.runOnlyPendingTimers();
    });

    expect(rootProps.at(-1)?.isOpen).toBe(true);
  });

  it('stays mounted while animating closed, then unmounts', () => {
    jest.useFakeTimers();
    const { rerender, queryByText } = render(
      <BottomSheet visible title="Closing sheet" onClose={jest.fn()}>
        <Text>Closing body</Text>
      </BottomSheet>,
    );

    // Open (flush the open-defer timer).
    act(() => {
      jest.runOnlyPendingTimers();
    });
    expect(rootProps.at(-1)?.isOpen).toBe(true);
    expect(queryByText('Closing body')).toBeTruthy();

    // Close: isOpen must flip false so the library animates the sheet closed,
    // but the sheet must stay mounted so that exit animation can play (the old
    // behavior unmounted synchronously and destroyed it).
    rerender(
      <BottomSheet visible={false} title="Closing sheet" onClose={jest.fn()}>
        <Text>Closing body</Text>
      </BottomSheet>,
    );
    expect(rootProps.at(-1)?.isOpen).toBe(false);
    expect(queryByText('Closing body')).toBeTruthy();

    // Once the close animation window elapses, it unmounts.
    act(() => {
      jest.advanceTimersByTime(400);
    });
    expect(queryByText('Closing body')).toBeNull();
  });

  /**
   * 🔴 A sheet renders through a portal at the app root, so it does not vanish when the
   * screen that opened it goes away. Measured on 2026-08-22: the group "start a discussion"
   * sheet was still sitting on top of an EVENT detail screen after a deep link, over
   * completely unrelated content. It was invisible as a defect until 2026-08-21, because
   * before then no sheet opened at all.
   */
  it('tells its owner to close when the screen loses focus', () => {
    const onClose = jest.fn();
    const { unmount } = render(
      <BottomSheet visible title="Focus sheet" onClose={onClose}>
        <Text>Focus body</Text>
      </BottomSheet>,
    );

    expect(onClose).not.toHaveBeenCalled();

    // Blur/unmount runs the focus effect's cleanup.
    unmount();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not fire a close for a sheet that was already shut', () => {
    const onClose = jest.fn();
    const { unmount } = render(
      <BottomSheet visible={false} title="Shut sheet" onClose={onClose}>
        <Text>Shut body</Text>
      </BottomSheet>,
    );

    unmount();
    // Calling onClose here would push a spurious state update into a screen that is
    // already going away — and on a parent that treats onClose as "the member dismissed
    // it", that is a phantom interaction.
    expect(onClose).not.toHaveBeenCalled();
  });
});
