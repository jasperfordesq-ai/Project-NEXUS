// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { ApiResponseError } from '@/lib/api/client';
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockVerifyEmail = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string | undefined> = { token: 'verify-token' };

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

const mockResendVerification = jest.fn();
jest.mock('@/lib/api/auth', () => ({
  verifyEmail: (...args: unknown[]) => mockVerifyEmail(...args),
  resendVerificationByEmail: (...args: unknown[]) => mockResendVerification(...args),
}));

import VerifyEmailScreen from './verify-email';

describe('VerifyEmailScreen', () => {
  beforeEach(() => {
    mockVerifyEmail.mockReset();
    mockResendVerification.mockReset();
    mockReplace.mockReset();
    mockParams = { token: 'verify-token' };
  });

  it('verifies the route token and shows success', async () => {
    mockVerifyEmail.mockResolvedValue({ success: true, data: { verified: true } });

    const { findByText } = render(<VerifyEmailScreen />);

    await waitFor(() => expect(mockVerifyEmail).toHaveBeenCalledWith('verify-token'));
    expect(await findByText('Email verified')).toBeTruthy();
  });

  it('uses the community named in the link, to verify and to send a new email', async () => {
    mockParams = { token: 'verify-token', community: 'stratford' };
    mockVerifyEmail.mockRejectedValue(new ApiResponseError(400, 'Expired token'));
    mockResendVerification.mockResolvedValue({});

    const { findByText, getByTestId } = render(<VerifyEmailScreen />);

    expect(await findByText('Could not verify email')).toBeTruthy();
    expect(mockVerifyEmail).toHaveBeenCalledWith('verify-token', 'stratford');
    fireEvent.changeText(getByTestId('verify-email-resend-input'), 'member@example.test');
    fireEvent.press(getByTestId('verify-email-resend'));
    await waitFor(() => expect(mockResendVerification).toHaveBeenCalledWith('member@example.test', 'stratford'));
  });

  it('shows an invalid-link state when token is missing', () => {
    mockParams = {};

    const { getByText } = render(<VerifyEmailScreen />);

    expect(getByText('Invalid verification link')).toBeTruthy();
    expect(mockVerifyEmail).not.toHaveBeenCalled();
  });

  it('shows the server wording when verification is refused', async () => {
    mockVerifyEmail.mockRejectedValue(new ApiResponseError(400, 'Expired token'));

    const { findByText } = render(<VerifyEmailScreen />);

    expect(await findByText('Could not verify email')).toBeTruthy();
    expect(await findByText('Expired token')).toBeTruthy();
  });

  it('does not show raw JavaScript error text when verification fails', async () => {
    mockVerifyEmail.mockRejectedValue(new TypeError("Cannot read properties of undefined (reading 'data')"));

    const { findByText, queryByText } = render(<VerifyEmailScreen />);

    expect(await findByText('Could not verify email')).toBeTruthy();
    expect(queryByText(/Cannot read properties/)).toBeNull();
  });

  /*
    🔴 The advice on the failure state used to be "sign in to request another
    verification email from your account settings" — advice the member cannot follow,
    because signing in is exactly what the unverified address blocks. An expired or
    already-used link was a dead end pointing back at itself. Fixed 2026-09-08.
  */
  it('lets a member with an expired link send themselves a new one', async () => {
    mockVerifyEmail.mockRejectedValue(new Error('expired'));
    mockResendVerification.mockResolvedValue({});

    const screen = render(<VerifyEmailScreen />);

    const input = await screen.findByTestId('verify-email-resend-input');
    fireEvent.changeText(input, '  Mobile.Pending@Example.com  ');
    fireEvent.press(screen.getByTestId('verify-email-resend'));

    await waitFor(() => expect(mockResendVerification).toHaveBeenCalledWith('mobile.pending@example.com'));
    expect(await screen.findByText(/If that address can be verified/)).toBeTruthy();
  });

  it('will not send without an address', async () => {
    mockVerifyEmail.mockRejectedValue(new Error('expired'));

    const screen = render(<VerifyEmailScreen />);
    await screen.findByTestId('verify-email-resend-input');

    fireEvent.press(screen.getByTestId('verify-email-resend'));

    expect(mockResendVerification).not.toHaveBeenCalled();
  });

  it('resends only once for same-frame taps', async () => {
    mockParams = {};
    let finish!: () => void;
    mockResendVerification.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const screen = render(<VerifyEmailScreen />);
    fireEvent.changeText(screen.getByTestId('verify-email-resend-input'), 'member@example.com');
    act(() => {
      fireEvent.press(screen.getByTestId('verify-email-resend'));
      fireEvent.press(screen.getByTestId('verify-email-resend'));
    });
    const calls = mockResendVerification.mock.calls.length;
    expect(screen.getByTestId('verify-email-resend').props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    await act(async () => { finish(); });
    expect(calls).toBe(1);
  });

  it('allows resend retry after a network failure without losing the address', async () => {
    mockParams = {};
    mockResendVerification.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({});
    const screen = render(<VerifyEmailScreen />);
    fireEvent.changeText(screen.getByTestId('verify-email-resend-input'), 'member@example.com');
    await act(async () => { fireEvent.press(screen.getByTestId('verify-email-resend')); });
    expect(screen.getByTestId('verify-email-resend-input').props.value).toBe('member@example.com');
    fireEvent.press(screen.getByTestId('verify-email-resend'));
    expect(await screen.findByText(/If that address can be verified/)).toBeTruthy();
    expect(mockResendVerification).toHaveBeenCalledTimes(2);
  });

  it('explains an invalid resend address before making a request', async () => {
    mockVerifyEmail.mockRejectedValue(new Error('expired'));

    const screen = render(<VerifyEmailScreen />);
    const input = await screen.findByTestId('verify-email-resend-input');
    fireEvent.changeText(input, 'not-an-email');
    fireEvent.press(screen.getByTestId('verify-email-resend'));

    expect(await screen.findByText('Please enter a valid email address')).toBeTruthy();
    expect(mockResendVerification).not.toHaveBeenCalled();
  });
});
