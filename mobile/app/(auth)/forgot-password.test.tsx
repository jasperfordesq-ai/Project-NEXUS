// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockForgotPassword = jest.fn();
const mockGetRegistrationInfo = jest.fn();
const mockReplace = jest.fn();
let mockParams: { first?: string } = {};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn() }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/api/auth', () => ({
  forgotPassword: (...args: unknown[]) => mockForgotPassword(...args),
  getRegistrationInfo: (...args: unknown[]) => mockGetRegistrationInfo(...args),
}));

jest.mock('@/lib/api/client', () => ({
  ApiResponseError: class ApiResponseError extends Error {
    status!: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = 'ApiResponseError';
    }
  },
  registerUnauthorizedCallback: jest.fn(),
}));

import ForgotPasswordScreen from './forgot-password';

describe('ForgotPasswordScreen', () => {
  beforeEach(() => {
    mockForgotPassword.mockReset();
    mockReplace.mockReset();
    mockGetRegistrationInfo.mockReset();
    mockParams = {};
  });

  it('requests a reset link with a normalized email', async () => {
    mockForgotPassword.mockResolvedValue({ success: true });

    const { getByPlaceholderText, getByText, findByText } = render(<ForgotPasswordScreen />);

    fireEvent.changeText(getByPlaceholderText('you@example.com'), 'USER@Example.COM');
    fireEvent.press(getByText('Send reset link'));

    await waitFor(() => expect(mockForgotPassword).toHaveBeenCalledWith('user@example.com'));
    expect(await findByText('Check your email')).toBeTruthy();
  });

  it('shows validation when the email is invalid', async () => {
    const { getByPlaceholderText, getByText, findByText } = render(<ForgotPasswordScreen />);

    fireEvent.changeText(getByPlaceholderText('you@example.com'), 'not-an-email');
    fireEvent.press(getByText('Send reset link'));

    expect(await findByText('Please enter a valid email address')).toBeTruthy();
    expect(mockForgotPassword).not.toHaveBeenCalled();
  });

  it('routes back to login', () => {
    const { getByText } = render(<ForgotPasswordScreen />);

    fireEvent.press(getByText('Back to sign in'));

    expect(mockReplace).toHaveBeenCalledWith('/login');
  });

  it('requests only one email for simultaneous submit actions', async () => {
    let finish!: (value: { success: true }) => void;
    mockForgotPassword.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const screen = render(<ForgotPasswordScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('you@example.com'), 'user@example.com');
    await act(async () => {
      fireEvent.press(screen.getByText('Send reset link'));
      fireEvent.press(screen.getByText('Send reset link'));
    });
    const calls = mockForgotPassword.mock.calls.length;
    await act(async () => { finish({ success: true }); });
    expect(calls).toBe(1);
  });

  it('keeps the email and allows retry after a failed request', async () => {
    mockForgotPassword.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ success: true });
    const screen = render(<ForgotPasswordScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('you@example.com'), 'user@example.com');
    await act(async () => { fireEvent.press(screen.getByText('Send reset link')); });
    expect(screen.getByPlaceholderText('you@example.com').props.value).toBe('user@example.com');
    expect(screen.getByRole('button', { name: 'Send reset link' }).props.accessibilityState)
      .toMatchObject({ busy: false, disabled: false });
    fireEvent.press(screen.getByText('Send reset link'));
    expect(await screen.findByText('Check your email')).toBeTruthy();
    expect(mockForgotPassword).toHaveBeenCalledTimes(2);
  });

  it('does not ask who may join, which only matters to someone new', () => {
    render(<ForgotPasswordScreen />);

    expect(mockGetRegistrationInfo).not.toHaveBeenCalled();
  });

  /*
    The same screen for someone who has never chosen a password: an administrator added
    them, and their invitation ran out or got lost. "Reset your password" means nothing to
    a person who never had one (joining audit, November 2026).
  */
  describe('choosing a password for the first time', () => {
    const communityIs = (mode: 'open' | 'invite_only' | 'closed') => {
      mockGetRegistrationInfo.mockResolvedValue({
        data: {
          registration_mode: mode, requires_invite_code: mode === 'invite_only',
          can_register: mode !== 'closed', is_closed: mode === 'closed',
          requires_verification: false, is_waitlist: false, message: null,
        },
      });
    };
    async function renderFirstTime() {
      const screen = render(<ForgotPasswordScreen />);
      await act(async () => { await mockGetRegistrationInfo.mock.results.at(-1)?.value; });
      return screen;
    }

    beforeEach(() => {
      mockParams = { first: '1' };
      communityIs('open');
    });

    it('speaks to someone who was invited, not to someone who forgot', async () => {
      const screen = await renderFirstTime();

      expect(screen.getByText('Choose your password')).toBeTruthy();
      expect(screen.getByText(/^If you were invited, or someone added you as a member/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Send me a link' })).toBeTruthy();
      expect(screen.queryByText('Forgot your password?')).toBeNull();
      expect(screen.queryByText(/reset/i)).toBeNull();
    });

    it('sends the same request, and never says whether the address has an account', async () => {
      mockForgotPassword.mockResolvedValue({ success: true });
      const screen = await renderFirstTime();

      fireEvent.changeText(screen.getByPlaceholderText('you@example.com'), 'Nora@Example.org');
      await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Send me a link' })); });

      // The server decides whether to send an invitation or a reset email.
      expect(mockForgotPassword).toHaveBeenCalledWith('nora@example.org');
      expect(screen.getByText(/^If that email address has an account here/)).toBeTruthy();
      expect(screen.queryByText(/reset/i)).toBeNull();
    });

    it('invite only: sends someone with a code to sign up', async () => {
      communityIs('invite_only');
      const screen = await renderFirstTime();

      expect(screen.getByText('Do you have an invite code?')).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
      expect(mockReplace).toHaveBeenCalledWith('/register');
    });

    it('open: sends someone without an account to sign up', async () => {
      const screen = await renderFirstTime();

      expect(screen.getByText("Don't have an account?")).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
      expect(mockReplace).toHaveBeenCalledWith('/register');
    });

    it('closed: sends nobody to a form they cannot use', async () => {
      communityIs('closed');
      const screen = await renderFirstTime();

      expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
    });
  });
});
