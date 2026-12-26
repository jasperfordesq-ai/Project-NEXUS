// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { Keyboard, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

const mockPush = jest.fn();
let mockCapabilities: { features: Record<string, boolean>; modules: Record<string, boolean> } | null = null;

jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      key === 'members:memberCard.accessibilityLabel' ? `View ${String(values?.name)}'s profile` : key,
  }),
}));
jest.mock('@/lib/context/TenantContext', () => ({ useOptionalTenantCapabilities: () => mockCapabilities }));

import MemberLink from './MemberLink';

const link = (props: Partial<React.ComponentProps<typeof MemberLink>> = {}) => (
  <MemberLink memberId={12} name="Niamh" testID="link" {...props}><Text>Niamh</Text></MemberLink>
);

describe('MemberLink', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCapabilities = null;
  });
  afterEach(() => jest.restoreAllMocks());

  it('opens the profile and reads out everything written inside it', () => {
    const { getByLabelText } = render(link({ details: ['2 hours ago', null, false, 'Event'] }));
    fireEvent.press(getByLabelText("View Niamh's profile. 2 hours ago. Event"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '12' } });
  });

  it.each([null, undefined, 0, -3, '', 'abc', 1.5])('is plain text when there is no member number (%s)', (memberId) => {
    const { getByText, queryByTestId, queryByRole } = render(link({ memberId }));
    fireEvent.press(getByText('Niamh'));
    expect(queryByTestId('link')).toBeNull();
    expect(queryByRole('button')).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('is plain text where the community has switched profiles off', () => {
    mockCapabilities = { features: {}, modules: { profile: false } };
    const { getByText } = render(link());
    fireEvent.press(getByText('Niamh'));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('never announces a blank name', () => {
    const { getByLabelText } = render(link({ name: ' ' }));
    expect(getByLabelText("View common:labels.member's profile")).toBeTruthy();
  });

  it('keeps the tap and the hold that were there before, when there is no profile', () => {
    const onPressWithoutProfile = jest.fn();
    const onLongPress = jest.fn();
    const { getByText, queryByRole } = render(link({ memberId: null, onPressWithoutProfile, onLongPress }));
    fireEvent.press(getByText('Niamh'));
    fireEvent(getByText('Niamh'), 'longPress');
    expect(onPressWithoutProfile).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(queryByRole('button')).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('opens one page for a double tap, and opens it again later', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(5_000);
    const { getByTestId } = render(link());
    fireEvent.press(getByTestId('link'));
    fireEvent.press(getByTestId('link'));
    expect(mockPush).toHaveBeenCalledTimes(1);
    now.mockReturnValue(7_000);
    fireEvent.press(getByTestId('link'));
    expect(mockPush).toHaveBeenCalledTimes(2);
  });

  it('puts the keyboard away, so it does not cover the profile', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
    fireEvent.press(render(link()).getByTestId('link'));
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('closes the sheet first, then opens the page', () => {
    const order: string[] = [];
    mockPush.mockImplementation(() => order.push('open'));
    const { getByTestId } = render(link({ onBeforeOpen: () => order.push('close') }));
    fireEvent.press(getByTestId('link'));
    expect(order).toEqual(['close', 'open']);
  });
});
