// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.
import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';

// --- Mocks ---

const mockLogin = jest.fn();
const mockRouterPush = jest.fn();

// Override expo-router mock so Link renders children as a Text node (queryable by text)
jest.mock('expo-router', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    useRouter: () => ({ push: mockRouterPush, replace: jest.fn(), back: jest.fn() }),
    useSegments: () => ['(auth)'],
    Link: ({ children, style }: { children: React.ReactNode; style?: any }) =>
      React.createElement(Text, { style }, children),
    router: { push: mockRouterPush, replace: jest.fn(), back: jest.fn() },
  };
});

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ login: mockLogin }),
}));

let mockTenantSlug = 'hour-timebank';
let mockTenant: { joining: string } | null = null;
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ hasFeature: () => true, tenant: mockTenant, tenantSlug: mockTenantSlug }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    surface: '#ffffff',
    text: '#000000',
    textSecondary: '#666666',
    border: '#dddddd',
    error: '#e53e3e',
    errorBg: '#fff5f5',
  }),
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

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));

jest.mock('@/components/ui/Icon', () => ({ Ionicons: () => null }));

const mockGetRegistrationInfo = jest.fn();
jest.mock('@/lib/api/auth', () => ({
  getRegistrationInfo: (...args: unknown[]) => mockGetRegistrationInfo(...args),
}));

// --- Tests ---

import LoginScreen from './login';
import { ApiResponseError } from '@/lib/api/client';

async function renderLoginScreen() {
  const screen = render(<LoginScreen />);
  await act(async () => {
    await mockGetRegistrationInfo.mock.results.at(-1)?.value.catch(() => undefined);
  });
  return screen;
}

describe('LoginScreen', () => {
  it('starts only one sign-in for simultaneous submit actions', async () => {
    let finish!: (value: null) => void;
    mockLogin.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const screen = await renderLoginScreen();
    fireEvent.changeText(screen.getByTestId('email-input'), 'member@example.com');
    fireEvent.changeText(screen.getByTestId('password-input'), 'TestPassword123!');
    await act(async () => {
      fireEvent.press(screen.getByTestId('login-submit'));
      fireEvent.press(screen.getByTestId('login-submit'));
    });
    const calls = mockLogin.mock.calls.length;
    expect(screen.getByTestId('login-submit').props.accessibilityLabel).toBe('Sign in');
    expect(screen.getByTestId('login-submit').props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    await act(async () => { finish(null); });
    expect(screen.getByTestId('login-submit').props.accessibilityState).toMatchObject({ busy: false, disabled: false });
    expect(calls).toBe(1);
  });

  it('allows sign-in retry after refusal without clearing the email', async () => {
    mockLogin.mockRejectedValueOnce(new ApiResponseError(401, 'Credentials refused')).mockResolvedValueOnce(null);
    const screen = await renderLoginScreen();
    fireEvent.changeText(screen.getByTestId('email-input'), 'member@example.com');
    fireEvent.changeText(screen.getByTestId('password-input'), 'TestPassword123!');
    await act(async () => { fireEvent.press(screen.getByTestId('login-submit')); });
    expect(screen.getByTestId('email-input').props.value).toBe('member@example.com');
    await act(async () => { fireEvent.press(screen.getByTestId('login-submit')); });
    expect(mockLogin).toHaveBeenCalledTimes(2);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockLogin.mockReset();
    mockGetRegistrationInfo.mockReset();
    mockGetRegistrationInfo.mockResolvedValue({ data: { can_register: true } });
    mockTenantSlug = 'hour-timebank';
    mockTenant = null;
  });

  it('renders key UI elements', async () => {
    const { getByText, getByPlaceholderText, getByTestId } = await renderLoginScreen();
    expect(getByText('Sign in')).toBeTruthy();
    expect(getByPlaceholderText('you@example.com')).toBeTruthy();
    expect(getByTestId('email-input')).toBeTruthy();
    expect(getByTestId('password-input')).toBeTruthy();
    expect(getByTestId('login-submit')).toBeTruthy();
    expect(getByText('Create account')).toBeTruthy();
  });

  it('keeps the sign-in form readable on landscape tablets', async () => {
    const { getByTestId } = await renderLoginScreen();

    expect(getByTestId('login-content')).toHaveStyle({
      width: '100%',
      maxWidth: 720,
      alignSelf: 'center',
    });
  });

  it('shows field error when email is invalid on submit', async () => {
    const { getByText, getByPlaceholderText } = await renderLoginScreen();

    // type an invalid email
    fireEvent.changeText(getByPlaceholderText('you@example.com'), 'not-an-email');
    fireEvent.press(getByText('Sign in'));

    await waitFor(() => {
      expect(getByText('Please enter a valid email address')).toBeTruthy();
    });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('shows field error when password is empty on submit', async () => {
    const { getByText, getByPlaceholderText } = await renderLoginScreen();

    fireEvent.changeText(getByPlaceholderText('you@example.com'), 'user@example.com');
    // leave password empty
    fireEvent.press(getByText('Sign in'));

    await waitFor(() => {
      expect(getByText('Password is required')).toBeTruthy();
    });
    expect(mockLogin).not.toHaveBeenCalled();
  });

  it('calls login with trimmed, lowercased email on valid submit', async () => {
    mockLogin.mockResolvedValue(undefined);
    const { getByText, getByPlaceholderText } = await renderLoginScreen();

    // Note: Zod validates before onSubmit trims; use a valid email, verify lowercase normalisation
    fireEvent.changeText(getByPlaceholderText('you@example.com'), 'User@Example.COM');
    fireEvent.changeText(getByPlaceholderText('Your password'), 'mypassword');
    fireEvent.press(getByText('Sign in'));

    await waitFor(() => expect(mockLogin).toHaveBeenCalledTimes(1));
    expect(mockLogin).toHaveBeenCalledWith({
      email: 'user@example.com',
      password: 'mypassword',
    });
  });

  it('shows API error message in banner when login fails', async () => {
    mockLogin.mockRejectedValue(new ApiResponseError(401, 'Invalid credentials'));
    const { getByText, getByPlaceholderText, findByText } = await renderLoginScreen();

    fireEvent.changeText(getByPlaceholderText('you@example.com'), 'user@example.com');
    fireEvent.changeText(getByPlaceholderText('Your password'), 'wrongpassword');
    fireEvent.press(getByText('Sign in'));

    expect(await findByText('Invalid credentials')).toBeTruthy();
  });

  it('shows generic error when login fails with non-API error', async () => {
    mockLogin.mockRejectedValue(new Error('Network failure'));
    const { getByText, getByPlaceholderText, findByText } = await renderLoginScreen();

    fireEvent.changeText(getByPlaceholderText('you@example.com'), 'user@example.com');
    fireEvent.changeText(getByPlaceholderText('Your password'), 'somepassword');
    fireEvent.press(getByText('Sign in'));

    expect(await findByText('Unable to sign in. Please try again.')).toBeTruthy();
  });

  it('opens the registration route from the create account action', async () => {
    const { getByLabelText } = await renderLoginScreen();

    fireEvent.press(getByLabelText('Create account'));

    expect(mockRouterPush).toHaveBeenCalledWith('/register');
  });

  it('opens the native forgot-password route', async () => {
    const { getByLabelText } = await renderLoginScreen();

    fireEvent.press(getByLabelText('Forgot password?'));

    expect(mockRouterPush).toHaveBeenCalledWith('/forgot-password');
  });

  it('opens the community switcher from the switch community action', async () => {
    const { getByLabelText } = await renderLoginScreen();

    fireEvent.press(getByLabelText('Switch community'));

    expect(mockRouterPush).toHaveBeenCalledWith('/select-tenant');
  });

  /*
    🔴 A community with registration closed still offered "Create account", and the
    member could fill in the whole form before the server turned them away.
    `/v2/auth/registration-info` has always answered this; nothing asked.
    Audit 2026-09-07, fixed 2026-09-08.
  */
  describe('when the community is not taking new members', () => {
    it('does not offer to create an account', async () => {
      mockGetRegistrationInfo.mockResolvedValue({
        data: { registration_mode: 'closed', can_register: false, is_closed: true, message: null,
          requires_invite_code: false, requires_verification: false, is_waitlist: false },
      });

      const screen = await renderLoginScreen();

      expect(await screen.findByTestId('login-registration-closed')).toBeTruthy();
      expect(screen.queryByText('Create account')).toBeNull();
    });

    // Only `joining` says it. `can_register` stays true, for app versions already in the stores.
    it('does not offer it when there is no room left either', async () => {
      mockGetRegistrationInfo.mockResolvedValue({
        data: { registration_mode: 'open', can_register: true, is_closed: false, message: null, joining: 'closed',
          requires_invite_code: false, requires_verification: false, is_waitlist: false },
      });

      const screen = await renderLoginScreen();

      expect(await screen.findByTestId('login-registration-closed')).toBeTruthy();
      expect(screen.queryByText('Create account')).toBeNull();
    });

    it('prefers the community\'s own wording when it set one', async () => {
      mockGetRegistrationInfo.mockResolvedValue({
        data: { registration_mode: 'closed', can_register: false, is_closed: true,
          message: 'We reopen in September.', requires_invite_code: false,
          requires_verification: false, is_waitlist: false },
      });

      const screen = await renderLoginScreen();

      expect(await screen.findByText('We reopen in September.')).toBeTruthy();
    });
  });

  /*
    Joining audit, November 2026. Two customers reported that people could not join an
    "Invite only" community. The server says `can_register: true` there, because someone
    with a code can, and this screen read nothing else: it offered an account to everybody.
    It also said nothing to a member an administrator had added, who has an account but has
    never chosen a password.
  */
  describe('someone who has just been invited', () => {
    const communityIs = (mode: 'open' | 'invite_only' | 'closed') => {
      mockGetRegistrationInfo.mockResolvedValue({
        data: {
          registration_mode: mode, requires_invite_code: mode === 'invite_only',
          can_register: mode !== 'closed', is_closed: mode === 'closed',
          requires_verification: false, is_waitlist: false, message: null,
        },
      });
    };

    it.each(['open', 'invite_only', 'closed'] as const)('%s community: leads a first sign-in to choosing a password', async (mode) => {
      communityIs(mode);
      const screen = await renderLoginScreen();

      expect(screen.getByText('First time signing in?')).toBeTruthy();
      fireEvent.press(screen.getByRole('button', { name: 'Choose your password' }));

      expect(mockRouterPush).toHaveBeenCalledWith('/forgot-password?first=1');
    });

    it('invite only: offers an account to someone with a code, not to everyone', async () => {
      communityIs('invite_only');
      const screen = await renderLoginScreen();

      expect(screen.getByText('Do you have an invite code?')).toBeTruthy();
      expect(screen.queryByText("Don't have an account?")).toBeNull();
      fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
      expect(mockRouterPush).toHaveBeenCalledWith('/register');
    });

    it('invite only: asks about a code from the first moment when the phone already knows', () => {
      mockTenant = { joining: 'invite_only' };
      mockGetRegistrationInfo.mockReturnValue(new Promise(() => {}));
      const screen = render(<LoginScreen />);

      expect(screen.getByText('Do you have an invite code?')).toBeTruthy();
    });

    it('open: offers an account to everyone, and does not mention codes', async () => {
      communityIs('open');
      const screen = await renderLoginScreen();

      expect(screen.getByText("Don't have an account?")).toBeTruthy();
      expect(screen.queryByText('Do you have an invite code?')).toBeNull();
    });

    it('asks again when the phone is switched to another community', async () => {
      communityIs('invite_only');
      const screen = await renderLoginScreen();
      expect(screen.getByText('Do you have an invite code?')).toBeTruthy();

      communityIs('open');
      mockTenantSlug = 'another-timebank';
      screen.rerender(<LoginScreen />);

      expect(await screen.findByText("Don't have an account?")).toBeTruthy();
      expect(screen.queryByText('Do you have an invite code?')).toBeNull();
    });
  });

  it('still offers to create an account when the policy cannot be read', async () => {
    // 🔴 Failing closed here would be the worse mistake: one unanswered request
    // must not remove the only route into a community that IS open.
    mockGetRegistrationInfo.mockRejectedValue(new Error('offline'));

    const screen = await renderLoginScreen();

    await waitFor(() => expect(screen.getByText('Create account')).toBeTruthy());
    expect(screen.queryByTestId('login-registration-closed')).toBeNull();
  });
});
