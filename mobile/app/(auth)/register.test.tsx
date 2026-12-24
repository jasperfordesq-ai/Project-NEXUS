// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { AccessibilityInfo, DeviceEventEmitter, ScrollView } from 'react-native';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';

// --- Mocks ---

const mockApiRegister = jest.fn();
const mockExtractToken: jest.Mock<any, any> = jest.fn((r: { access_token?: string }) => r.access_token ?? '');
const mockStorageSet = jest.fn().mockResolvedValue(undefined);
const mockStorageSetJson = jest.fn().mockResolvedValue(undefined);
const mockStorageRemove = jest.fn().mockResolvedValue(undefined);
const mockSetSession = jest.fn();
const mockCompleteSession = jest.fn().mockResolvedValue(undefined);
let mockUseRealAuth = false;

jest.mock('expo-router', () => {
  const React = require('react');
  const { Text } = require('react-native');
  // Define router inside the factory so it is always initialized when the factory runs
  const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
  return {
    useRouter: () => router,
    useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
    Link: ({ children, style }: { children: React.ReactNode; style?: any }) =>
      React.createElement(Text, { style }, children),
    router,
  };
});

// Access the mock router via requireMock so the same object instance is used in assertions
const mockRouter = jest.requireMock('expo-router').router as {
  push: jest.Mock; replace: jest.Mock; back: jest.Mock;
};

const mockResendVerification = jest.fn();
const mockGetRegistrationInfo = jest.fn();
const mockValidateInviteCode = jest.fn();
jest.mock('@/lib/api/auth', () => ({
  register: (...args: any[]) => mockApiRegister(...args),
  getRegistrationInfo: (...args: any[]) => mockGetRegistrationInfo(...args),
  validateInviteCode: (...args: any[]) => mockValidateInviteCode(...args),
  extractToken: (...args: any[]) => mockExtractToken(...args),
  getRegistrationResult: (response: any) => ('data' in response ? response.data : response),
  resendVerificationByEmail: (...args: any[]) => mockResendVerification(...args),
  buildDisplayName: (user: { first_name?: string }) => user.first_name ?? '',
  logout: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/lib/api/client', () => ({
  registerUnauthorizedCallback: jest.fn(),
  installApiSession: jest.fn(),
  clearApiSession: jest.fn(),
  ApiResponseError: class ApiResponseError extends Error {
    status!: number;
    field?: string;
    constructor(status: number, message: string, _errors?: unknown, _code?: string, field?: string) {
      super(message);
      this.status = status;
      this.field = field;
      this.name = 'ApiResponseError';
    }
  },
}));

jest.mock('@/lib/constants', () => ({
  STORAGE_KEYS: {
    AUTH_TOKEN: 'auth_token',
    REFRESH_TOKEN: 'refresh_token',
    USER_DATA: 'user_data',
  },
}));

jest.mock('@/lib/storage', () => ({
  storage: {
    set: (...args: unknown[]) => mockStorageSet(...args),
    setJson: (...args: unknown[]) => mockStorageSetJson(...args),
    get: jest.fn().mockResolvedValue(null),
    remove: (...args: unknown[]) => mockStorageRemove(...args),
    getJson: jest.fn().mockResolvedValue(null),
  },
}));

jest.mock('@/lib/notifications', () => ({
  registerForPushNotifications: jest.fn().mockResolvedValue(undefined),
  unregisterPushNotifications: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => mockUseRealAuth ? jest.requireActual('@/lib/context/AuthContext').useAuthContext() : ({
    user: null, token: null, isLoading: false, isAuthenticated: false,
    login: jest.fn(), logout: jest.fn(), displayName: '',
    setSession: mockSetSession, completeMfa: mockCompleteSession, captureSessionGuard: () => () => true, refreshUser: jest.fn(),
  }),
}));

/** What the phone already knows, from when it last loaded the community. An old copy says nothing. */
let mockKnownJoining: 'open' | 'invite_only' | 'closed' | undefined;
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({
    tenant: { slug: 'hour-timebank', joining: mockKnownJoining }, hasFeature: () => true, hasModule: () => true,
  }),
  usePrimaryColor: () => '#6366f1',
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

// --- Tests ---

import RegisterScreen from './register';
import { ApiResponseError } from '@/lib/api/client';
import { AuthProvider, useAuthContext } from '@/lib/context/AuthContext';

jest.mock('@/lib/eventOfflineCheckinStore', () => ({ purgeAllMobileOfflineCheckinData: jest.fn().mockResolvedValue(undefined) }));

const mockUser = {
  id: 1, first_name: 'Jane', last_name: 'Smith',
  email: 'jane@example.com', avatar_url: null,
  tenant_id: 1, role: 'member', is_admin: false, onboarding_completed: false,
};

const validAuthResponse = {
  success: true,
  access_token: 'tok_abc',
  refresh_token: 'ref_xyz',
  token_type: 'Bearer' as const,
  expires_in: 3600,
  user: mockUser,
};

// "Create account" appears as both the screen title and the submit button label.
// The button is always the last match — pick it with .at(-1).
function pressSubmit(getAllByText: ReturnType<typeof render>['getAllByText']) {
  fireEvent.press(getAllByText('Create account').at(-1)!);
}

type RegisterFixture = {
  firstName: string;
  lastName: string;
  phone: string;
  location: string;
  email: string;
  password: string;
  passwordConfirm: string;
  termsAccepted: boolean;
};

const defaultRegisterFixture: RegisterFixture = {
  firstName: 'Jane',
  lastName: 'Smith',
  phone: '+1 555 123 4567',
  location: 'Toronto, Canada',
  email: 'jane@example.com',
  password: 'TestPassword123!',
  passwordConfirm: 'TestPassword123!',
  termsAccepted: true,
};

function fillRequiredRegistrationFields(
  getByTestId: ReturnType<typeof render>['getByTestId'],
  getByText: ReturnType<typeof render>['getByText'],
  overrides: Partial<RegisterFixture> = {},
) {
  const values = { ...defaultRegisterFixture, ...overrides };

  fireEvent.changeText(getByTestId('register-first-name'), values.firstName);
  fireEvent.changeText(getByTestId('register-last-name'), values.lastName);
  fireEvent.changeText(getByTestId('register-phone'), values.phone);
  fireEvent.changeText(getByTestId('register-location'), values.location);
  fireEvent.changeText(getByTestId('register-email'), values.email);
  fireEvent.changeText(getByTestId('register-password'), values.password);
  fireEvent.changeText(getByTestId('register-confirm-password'), values.passwordConfirm);

  if (values.termsAccepted) {
    // 🔴 By testID, not by label text. This looked up the checkbox by its English
    // sentence, so adding the 18+ declaration to the sign-up wording on 2026-08-25 broke
    // ten tests in this file for a reason that had nothing to do with what they assert.
    // The label text is asserted deliberately, once, by scripts/check-age-declaration.mjs.
    fireEvent.press(getByTestId('register-terms'));
  }
}

describe('RegisterScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseRealAuth = false;
    mockKnownJoining = undefined;
    // Not answered yet. The form must work like this too: see "who may join" below.
    mockGetRegistrationInfo.mockReset().mockReturnValue(new Promise(() => {}));
    mockValidateInviteCode.mockReset();
    mockExtractToken.mockImplementation((response: { access_token?: string }) => response.access_token ?? '');
    mockCompleteSession.mockResolvedValue(undefined);
    mockStorageSet.mockResolvedValue(undefined);
    mockStorageSetJson.mockResolvedValue(undefined);
    mockStorageRemove.mockResolvedValue(undefined);
  });

  it.each(['sign-out', 'replacement sign-in'])('does not reinstate registration after %s during credential storage', async (change) => {
    mockUseRealAuth = true;
    mockApiRegister.mockResolvedValue(validAuthResponse);
    let finishWrite!: () => void;
    mockStorageSet.mockImplementationOnce(() => new Promise<void>(resolve => { finishWrite = resolve; }));
    let auth!: ReturnType<typeof useAuthContext>;
    function ObserveAuth() { auth = useAuthContext(); return null; }
    const screen = render(<AuthProvider><RegisterScreen /><ObserveAuth /></AuthProvider>);
    await waitFor(() => expect(auth.isLoading).toBe(false));
    fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
    pressSubmit(screen.getAllByText);
    await waitFor(() => expect(mockStorageSet).toHaveBeenCalledWith('refresh_token', 'ref_xyz', { required: true }));
    await act(async () => {
      if (change === 'sign-out') await auth.logout();
      else await auth.completeMfa({
        ...validAuthResponse,
        access_token: 'replacement-token',
        refresh_token: 'replacement-refresh',
        user: { ...mockUser, id: 2, onboarding_completed: true },
      });
    });
    mockRouter.replace.mockClear();
    await act(async () => { finishWrite(); });

    expect(auth.isAuthenticated).toBe(change === 'replacement sign-in');
    expect(auth.user?.id ?? null).toBe(change === 'replacement sign-in' ? 2 : null);
    expect(auth.token).toBe(change === 'replacement sign-in' ? 'replacement-token' : null);
    expect(mockStorageSet).not.toHaveBeenCalledWith('auth_token', 'tok_abc', { required: true });
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(jest.requireMock('@/lib/notifications').registerForPushNotifications).toHaveBeenCalledTimes(change === 'replacement sign-in' ? 1 : 0);
  });

  it.each(['sign-out', 'replacement sign-in'])('ignores registration arriving after %s while the form remains mounted', async (change) => {
    mockUseRealAuth = true;
    let finishRegistration!: (value: unknown) => void;
    mockApiRegister.mockReturnValueOnce(new Promise(resolve => { finishRegistration = resolve; }));
    let auth!: ReturnType<typeof useAuthContext>;
    function ObserveAuth() { auth = useAuthContext(); return null; }
    const screen = render(<AuthProvider><RegisterScreen /><ObserveAuth /></AuthProvider>);
    await waitFor(() => expect(auth.isLoading).toBe(false));
    fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
    pressSubmit(screen.getAllByText);
    await waitFor(() => expect(mockApiRegister).toHaveBeenCalledTimes(1));
    await act(async () => {
      if (change === 'sign-out') await auth.logout();
      else await auth.completeMfa({
        ...validAuthResponse,
        access_token: 'replacement-token',
        refresh_token: 'replacement-refresh',
        user: { ...mockUser, id: 2, onboarding_completed: true },
      });
    });
    mockRouter.replace.mockClear();
    mockStorageSet.mockClear();
    await act(async () => { finishRegistration(validAuthResponse); });
    expect(auth.token).toBe(change === 'replacement sign-in' ? 'replacement-token' : null);
    expect(auth.user?.id ?? null).toBe(change === 'replacement sign-in' ? 2 : null);
    expect(mockStorageSet).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
  });

  it('sends only one registration for same-frame submit taps', async () => {
    let finish!: (value: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    mockApiRegister.mockReturnValue(pending);
    const screen = render(<RegisterScreen />);
    fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
    await act(async () => { pressSubmit(screen.getAllByText); pressSubmit(screen.getAllByText); });
    const calls = mockApiRegister.mock.calls.length;
    expect(screen.getByRole('button', { name: 'Create account' }).props.accessibilityState)
      .toMatchObject({ busy: true, disabled: true });
    await act(async () => { finish({ success: true, message: 'Check your email' }); });
    expect(calls).toBe(1);
  });

  it('does not persist or adopt a registration response after departure', async () => {
    let finish!: (value: unknown) => void;
    mockApiRegister.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const screen = render(<RegisterScreen />);
    fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
    pressSubmit(screen.getAllByText);
    await waitFor(() => expect(mockApiRegister).toHaveBeenCalledTimes(1));
    screen.unmount();
    await act(async () => { finish(validAuthResponse); });
    expect(mockStorageSet).not.toHaveBeenCalled();
    expect(mockStorageSetJson).not.toHaveBeenCalled();
    expect(mockSetSession).not.toHaveBeenCalled();
    expect(mockCompleteSession).not.toHaveBeenCalled();
  });

  it('allows retry after a refused registration and preserves the entered email', async () => {
    mockApiRegister
      .mockRejectedValueOnce(new ApiResponseError(422, 'Please check your details'))
      .mockResolvedValueOnce({ success: true, message: 'Check your email' });
    const screen = render(<RegisterScreen />);
    fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
    pressSubmit(screen.getAllByText);
    await waitFor(() => expect(screen.getByText('Please check your details')).toBeTruthy());
    expect(screen.getByTestId('register-email').props.value).toBe('jane@example.com');
    pressSubmit(screen.getAllByText);
    await waitFor(() => expect(screen.getAllByText('Check your email').length).toBeGreaterThan(0));
    expect(mockApiRegister).toHaveBeenCalledTimes(2);
  });

  it('renders key form elements', () => {
    const { getAllByText, getByPlaceholderText, getByTestId } = render(<RegisterScreen />);
    // Both the heading and the button have this text; at least one must exist
    expect(getAllByText('Create account').length).toBeGreaterThanOrEqual(1);
    expect(getByPlaceholderText('Jane')).toBeTruthy();       // first name
    expect(getByPlaceholderText('+1 555 123 4567')).toBeTruthy(); // phone
    expect(getByPlaceholderText('City, country')).toBeTruthy(); // location
    expect(getByPlaceholderText('you@example.com')).toBeTruthy(); // email
    expect(getByTestId('register-first-name')).toBeTruthy();
    expect(getByTestId('register-last-name')).toBeTruthy();
    expect(getByTestId('register-phone')).toBeTruthy();
    expect(getByTestId('register-location')).toBeTruthy();
    expect(getByTestId('register-email')).toBeTruthy();
    expect(getByTestId('register-password')).toBeTruthy();
    expect(getByTestId('register-confirm-password')).toBeTruthy();
    expect(getByTestId('register-terms')).toBeTruthy();
  });

  it('shows first name validation error when first name is empty', async () => {
    const { getAllByText, getByTestId, getByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, { firstName: '' });
    pressSubmit(getAllByText);

    await waitFor(() => expect(getByText('First name is required')).toBeTruthy());
    expect(mockApiRegister).not.toHaveBeenCalled();
  });

  it('shows last name validation error when last name is empty (it was the only field without one)', async () => {
    const { getAllByText, getByTestId, getByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, { lastName: '' });
    pressSubmit(getAllByText);

    await waitFor(() => expect(getByText('Last name is required')).toBeTruthy());
    expect(mockApiRegister).not.toHaveBeenCalled();
  });

  it('shows email validation error for invalid email', async () => {
    const { getAllByText, getByTestId, getByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, { email: 'not-an-email' });
    pressSubmit(getAllByText);

    await waitFor(() => expect(getByText('Please enter a valid email address')).toBeTruthy());
    expect(mockApiRegister).not.toHaveBeenCalled();
  });

  it('shows password-too-short error', async () => {
    const { getAllByText, getByTestId, getByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, {
      password: 'short',
      passwordConfirm: 'short',
    });
    pressSubmit(getAllByText);

    await waitFor(() => expect(getByText('Password must be at least 12 characters.')).toBeTruthy());
    expect(mockApiRegister).not.toHaveBeenCalled();
  });

  it('shows passwords-do-not-match error', async () => {
    const { getAllByText, getByTestId, getByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, {
      passwordConfirm: 'Different123!',
    });
    pressSubmit(getAllByText);

    await waitFor(() => expect(getByText('Passwords do not match.')).toBeTruthy());
    expect(mockApiRegister).not.toHaveBeenCalled();
  });

  it('completes registration through the real provider and navigates to onboarding', async () => {
    mockUseRealAuth = true;
    mockApiRegister.mockResolvedValue(validAuthResponse);
    mockExtractToken.mockReturnValue('tok_abc');

    const { getAllByText, getByTestId, getByText } = render(<AuthProvider><RegisterScreen /></AuthProvider>);

    fillRequiredRegistrationFields(getByTestId, getByText);
    pressSubmit(getAllByText);

    await waitFor(() => expect(mockApiRegister).toHaveBeenCalledTimes(1));
    expect(mockApiRegister).toHaveBeenCalledWith(expect.objectContaining({
      first_name: 'Jane',
      last_name: 'Smith',
      phone: '+1 555 123 4567',
      location: 'Toronto, Canada',
      email: 'jane@example.com',
      password: 'TestPassword123!',
      password_confirmation: 'TestPassword123!',
      terms_accepted: true,
      form_started_at: expect.any(Number),
    }));
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith('/(modals)/onboarding'));
    expect(mockStorageSet.mock.calls).toEqual([
      ['refresh_token', 'ref_xyz', { required: true }],
      ['auth_token', 'tok_abc', { required: true }],
    ]);
    expect(jest.requireMock('@/lib/api/client').installApiSession).toHaveBeenCalledWith('tok_abc');
  });

  it('does not display a session when encrypted credential persistence fails', async () => {
    mockUseRealAuth = true;
    mockApiRegister.mockResolvedValue(validAuthResponse);
    mockExtractToken.mockReturnValue('tok_abc');
    mockStorageSet.mockRejectedValueOnce(new Error('Keychain unavailable'));
    const screen = render(<AuthProvider><RegisterScreen /></AuthProvider>);

    fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
    pressSubmit(screen.getAllByText);

    expect(await screen.findByText(/account was created, but the sign-in could not be saved securely/i)).toBeTruthy();
    expect(mockSetSession).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockStorageRemove).toHaveBeenCalledWith('auth_token');
    expect(mockStorageRemove).toHaveBeenCalledWith('refresh_token');
    expect(mockStorageSetJson).not.toHaveBeenCalled();
  });

  it('submits backend-required registration fields and shows pending verification when no token is issued', async () => {
    mockApiRegister.mockResolvedValue({
      data: {
        user: { id: 2, email: 'mobile.pending@example.com', first_name: 'Mobile', last_name: 'Member' },
        requires_verification: true,
        message: 'Check your email before signing in.',
      },
    });

    const { findByText, getAllByText, getByTestId } = render(<RegisterScreen />);

    fireEvent.changeText(getByTestId('register-first-name'), 'Mobile');
    fireEvent.changeText(getByTestId('register-last-name'), 'Member');
    fireEvent.changeText(getByTestId('register-phone'), '+1 555 123 4567');
    fireEvent.changeText(getByTestId('register-location'), 'Toronto, Canada');
    fireEvent.changeText(getByTestId('register-email'), 'Mobile.Pending@Example.com');
    fireEvent.changeText(getByTestId('register-password'), 'TestPassword123!');
    fireEvent.changeText(getByTestId('register-confirm-password'), 'TestPassword123!');
    fireEvent.press(getByTestId('register-terms'));
    pressSubmit(getAllByText);

    await waitFor(() => expect(mockApiRegister).toHaveBeenCalledTimes(1));
    expect(mockApiRegister).toHaveBeenCalledWith(expect.objectContaining({
      first_name: 'Mobile',
      last_name: 'Member',
      phone: '+1 555 123 4567',
      location: 'Toronto, Canada',
      email: 'mobile.pending@example.com',
      password: 'TestPassword123!',
      password_confirmation: 'TestPassword123!',
      terms_accepted: true,
      form_started_at: expect.any(Number),
    }));
    expect(mockStorageSet).not.toHaveBeenCalled();
    expect(mockStorageSetJson).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(await findByText('Check your email before signing in.')).toBeTruthy();
  });

  /**
   * 🔴 A validation failure the server blamed on one input was shown only as a banner at
   * the top of a form taller than the screen — the member had to work out which of eight
   * fields it meant.
   *
   * 🔴 THE SERVER RARELY NAMES ONE TODAY. `RegistrationController::register` passes `null`
   * as the field and `RegistrationService` ends with `$validator->errors()->first()`, so
   * this path fires only for the refusals that do name an input. The banner case below is
   * the one that runs in production, and it must keep working.
   */
  it('puts a server error on the input the API blamed, as well as in the banner', async () => {
    mockApiRegister.mockRejectedValue(new ApiResponseError(422, 'Email already in use', undefined, 'VALIDATION_ERROR', 'email'));
    const { getAllByText, getByTestId, getByText, findAllByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, { email: 'taken@example.com' });
    pressSubmit(getAllByText);

    // Twice: once under the email field, once in the banner the screen scrolls to.
    await waitFor(() => expect(findAllByText('Email already in use')).resolves.toHaveLength(2));
  });

  it('keeps the banner alone when the API names no input, which is the common case', async () => {
    mockApiRegister.mockRejectedValue(new ApiResponseError(422, 'Email already in use'));
    const { getAllByText, getByTestId, getByText, findAllByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, { email: 'taken@example.com' });
    pressSubmit(getAllByText);

    await waitFor(() => expect(findAllByText('Email already in use')).resolves.toHaveLength(1));
  });

  it('shows API error message in the error banner', async () => {
    mockApiRegister.mockRejectedValue(new ApiResponseError(422, 'Email already in use'));
    const { getAllByText, getByTestId, getByText, findByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, {
      email: 'taken@example.com',
    });
    pressSubmit(getAllByText);

    expect(await findByText('Email already in use')).toBeTruthy();
  });

  it('shows the server sentence when the community is not taking new members', async () => {
    const message = 'This community is not taking new members at the moment.';
    mockApiRegister.mockRejectedValue(new ApiResponseError(403, message, undefined, 'COMMUNITY_NOT_TAKING_MEMBERS'));
    const { getAllByText, getByTestId, getByText, findByText, queryByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText);
    pressSubmit(getAllByText);

    expect(await findByText(message)).toBeTruthy();
    expect(getAllByText(message)).toHaveLength(1);
    expect(queryByText('errors.unableToRegister')).toBeNull();
    expect(mockApiRegister).toHaveBeenCalledTimes(1);
  });

  /**
   * 🔴 The banner renders at the top of a form taller than the screen, so a member who has
   * just pressed "Create account" at the bottom sees nothing happen. Measured on a device
   * 2026-08-22: the message was two screens above where they were looking. Registration is
   * the first thing anyone does, so a silent failure loses them entirely.
   */
  it('scrolls the error banner into view so the member actually sees it', async () => {
    const scrollTo = jest.fn();
    const scrollSpy = jest
      .spyOn(ScrollView.prototype, 'scrollTo')
      .mockImplementation(scrollTo as never);

    mockApiRegister.mockRejectedValue(new ApiResponseError(422, 'Email already in use'));
    const { getAllByText, getByTestId, getByText, findByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText, { email: 'taken@example.com' });
    pressSubmit(getAllByText);

    expect(await findByText('Email already in use')).toBeTruthy();
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: 0 })));

    scrollSpy.mockRestore();
  });

  /**
   * 🔴 The account may well exist. Measured on a device 2026-08-22: the server created
   * `users` row 900019 and the app said "Request timed out. Please check your connection."
   * A member who believes that and registers again is told the address is taken — on their
   * first ever interaction. `status === 0` is the client's "never got an answer".
   */
  it('does not claim failure when the server never answered', async () => {
    mockApiRegister.mockRejectedValue(new ApiResponseError(0, 'Request timed out. Please check your connection.'));
    const { getAllByText, getByTestId, getByText, findByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText);
    pressSubmit(getAllByText);

    expect(await findByText(/may already have been created/i)).toBeTruthy();
  });

  it('shows generic error for non-API failures', async () => {
    mockApiRegister.mockRejectedValue(new Error('Network failure'));
    const { getAllByText, getByTestId, getByText, findByText } = render(<RegisterScreen />);

    fillRequiredRegistrationFields(getByTestId, getByText);
    pressSubmit(getAllByText);

    expect(await findByText('Unable to register. Please try again.')).toBeTruthy();
  });

  it('opens the login route from the sign in action', () => {
    const { getByLabelText } = render(<RegisterScreen />);

    fireEvent.press(getByLabelText('Sign in'));

    expect(mockRouter.push).toHaveBeenCalledWith('/login');
  });

  /*
    🔴 "Check your email" used to offer only "Sign in" — which cannot work until the
    address is verified. A member whose email went to spam, bounced, or was typed
    wrongly had no route forward from inside the app at all. The endpoint had existed
    the whole time with no caller. Audit 2026-09-07, fixed 2026-09-08.
  */
  async function reachPendingVerification(screen: ReturnType<typeof render>) {
    mockApiRegister.mockResolvedValue({
      data: {
        user: { id: 2, email: 'mobile.pending@example.com', first_name: 'Mobile', last_name: 'Member' },
        requires_verification: true,
        message: 'Check your email before signing in.',
      },
    });

    fireEvent.changeText(screen.getByTestId('register-first-name'), 'Mobile');
    fireEvent.changeText(screen.getByTestId('register-last-name'), 'Member');
    fireEvent.changeText(screen.getByTestId('register-phone'), '+1 555 123 4567');
    fireEvent.changeText(screen.getByTestId('register-location'), 'Toronto, Canada');
    fireEvent.changeText(screen.getByTestId('register-email'), 'Mobile.Pending@Example.com');
    fireEvent.changeText(screen.getByTestId('register-password'), 'TestPassword123!');
    fireEvent.changeText(screen.getByTestId('register-confirm-password'), 'TestPassword123!');
    fireEvent.press(screen.getByTestId('register-terms'));
    pressSubmit(screen.getAllByText);

    await screen.findByText('Check your email before signing in.');
  }

  it('offers to send the verification email again, using the address just registered', async () => {
    mockResendVerification.mockResolvedValue({});
    const screen = render(<RegisterScreen />);
    await reachPendingVerification(screen);

    fireEvent.press(screen.getByTestId('register-resend-verification'));

    // Lowercased and trimmed, exactly as it was sent to register().
    await waitFor(() => expect(mockResendVerification).toHaveBeenCalledWith('mobile.pending@example.com'));
  });

  it('resends verification once for same-frame taps', async () => {
    let finish!: () => void;
    mockResendVerification.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    const screen = render(<RegisterScreen />);
    await reachPendingVerification(screen);
    act(() => {
      fireEvent.press(screen.getByTestId('register-resend-verification'));
      fireEvent.press(screen.getByTestId('register-resend-verification'));
    });
    const calls = mockResendVerification.mock.calls.length;
    expect(screen.getByTestId('register-resend-verification').props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    await act(async () => { finish(); });
    expect(calls).toBe(1);
  });

  it('confirms without revealing whether the address is registered', async () => {
    mockResendVerification.mockResolvedValue({});
    const screen = render(<RegisterScreen />);
    await reachPendingVerification(screen);

    fireEvent.press(screen.getByTestId('register-resend-verification'));

    /*
      🔴 The endpoint answers identically whether or not the address exists, on
      purpose, so that it cannot be used to discover who is a member. The wording
      here has to keep that promise — "If that address can be verified…", never
      "We have sent it to your account".
    */
    expect(await screen.findByText(/If that address can be verified/)).toBeTruthy();
  });

  it('says so when the email could not be sent, rather than pretending it was', async () => {
    mockResendVerification.mockRejectedValue(new ApiResponseError(429, 'Too many requests'));
    const screen = render(<RegisterScreen />);
    await reachPendingVerification(screen);

    fireEvent.press(screen.getByTestId('register-resend-verification'));

    expect(await screen.findByText('Too many requests')).toBeTruthy();
  });

  /*
    🔴 Joining audit, November 2026. Two customers reported that people could not join an
    "Invite only" community. This form had no box for the code: a person filled in all of it
    and was refused at the very end. Many of them had no need of it either, because an
    administrator had already added them and their email was asking for a password.
  */
  describe('who may join', () => {
    const NEEDED = 'Enter your invite code to carry on.';
    const NOT_WORKING = /^That invite code isn't working/;
    const COULD_NOT_CHECK = "We couldn't check that code just now. Please wait a minute, then try again.";

    const communityIs = (mode: 'open' | 'invite_only' | 'closed', message: string | null = null) => {
      mockGetRegistrationInfo.mockResolvedValue({
        data: {
          registration_mode: mode, requires_invite_code: mode === 'invite_only',
          can_register: mode !== 'closed', is_closed: mode === 'closed',
          requires_verification: false, is_waitlist: false, message,
        },
      });
    };
    const theCode = (answer: { valid: boolean; reason: string | null }) =>
      mockValidateInviteCode.mockResolvedValue({ data: answer });
    const works = { valid: true, reason: null };
    const refused = { valid: false, reason: 'code_exhausted' };

    async function openSignUp() {
      const screen = render(<RegisterScreen />);
      await act(async () => {}); // let the community's answer arrive
      return screen;
    }
    type Screen = Awaited<ReturnType<typeof openSignUp>>;
    const createAccount = (screen: Screen) => screen.getByRole('button', { name: 'Create account' });
    /** Type a code and leave the box, as moving on to the next one does. */
    async function enterCode(screen: Screen, code: string) {
      fireEvent.changeText(screen.getByTestId('register-invite-code'), code);
      await act(async () => { fireEvent(screen.getByTestId('register-invite-code'), 'blur'); });
    }

    beforeEach(() => {
      communityIs('invite_only');
      theCode(works);
      mockApiRegister.mockReset().mockResolvedValue({ success: true, message: 'Check your email' });
    });

    describe('invite only', () => {
      it('asks for the code before anything else, and says what to do without one', async () => {
        const screen = await openSignUp();

        expect(screen.getAllByTestId(/^register-/)[0]).toBe(screen.getByTestId('register-invite-code'));
        expect(screen.getByText(
          "This community is invite only, so you need a code to sign up. If you don't have one, ask a coordinator for this community.",
        )).toBeTruthy();
      });

      it('tells someone who was emailed an invitation that they already have an account', async () => {
        const screen = await openSignUp();

        expect(screen.getByText('Did you get an invitation email?')).toBeTruthy();
        expect(screen.getByText(/you already have an account\. You don't need this form or a code\.$/)).toBeTruthy();
        fireEvent.press(screen.getByRole('button', { name: 'Choose your password' }));
        expect(mockRouter.push).toHaveBeenCalledWith('/forgot-password?first=1');
      });

      it('says why "Create account" is not available until a code works', async () => {
        const screen = await openSignUp();
        expect(createAccount(screen)).toBeDisabled();
        expect(screen.getByText(NEEDED)).toBeTruthy();

        await enterCode(screen, 'GOODCODE');

        expect(mockValidateInviteCode).toHaveBeenCalledWith('GOODCODE');
        expect(screen.getByText('That code works.')).toBeTruthy();
        expect(screen.queryByText(NEEDED)).toBeNull();
        expect(createAccount(screen)).toBeEnabled();
      });

      // Android's back gesture hides the keyboard and leaves the box in use, so nothing says
      // the person has finished with it. Where the whole form fits on one screen they were left
      // with an unavailable button and no answer about their code (seen on a virtual phone).
      it('checks the code when the keyboard is hidden, without waiting for another box', async () => {
        const screen = await openSignUp();
        fireEvent.changeText(screen.getByTestId('register-invite-code'), 'GOODCODE');
        expect(mockValidateInviteCode).not.toHaveBeenCalled();

        await act(async () => {
          DeviceEventEmitter.emit('keyboardDidHide', {
            duration: 0,
            easing: 'keyboard',
            endCoordinates: { screenX: 0, screenY: 800, width: 400, height: 0 },
          });
        });

        expect(mockValidateInviteCode).toHaveBeenCalledWith('GOODCODE');
        expect(screen.getByText('That code works.')).toBeTruthy();
        expect(createAccount(screen)).toBeEnabled();
      });

      it('sends the code with the sign-up, tidied the way the server reads it', async () => {
        const screen = await openSignUp();
        await enterCode(screen, ' goodcode ');
        fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
        await act(async () => { fireEvent.press(createAccount(screen)); });

        expect(mockValidateInviteCode).toHaveBeenCalledWith('GOODCODE');
        expect(mockApiRegister).toHaveBeenCalledWith(expect.objectContaining({ invite_code: 'GOODCODE' }));
      });

      it('says so when the code does not work', async () => {
        theCode(refused);
        const screen = await openSignUp();
        await enterCode(screen, 'OLDCODE1');

        expect(screen.getByText(NOT_WORKING)).toBeTruthy();
        expect(screen.getByText(NEEDED)).toBeTruthy();
        expect(createAccount(screen)).toBeDisabled();
      });

      it.each([
        ['the server says "too many checks"', () => Promise.reject(new ApiResponseError(429, 'Too many requests'))],
        ['the connection drops', () => Promise.reject(new ApiResponseError(0, 'Network error'))],
        ['the answer makes no sense', () => Promise.resolve({})],
      ])('does not call the code wrong when %s, and lets the person try again', async (_why, answer) => {
        mockValidateInviteCode.mockImplementationOnce(answer);
        const screen = await openSignUp();
        await enterCode(screen, 'GOODCODE');

        expect(screen.getByText(COULD_NOT_CHECK)).toBeTruthy();
        expect(screen.queryByText(NOT_WORKING)).toBeNull();
        expect(createAccount(screen)).toBeDisabled();

        await act(async () => { fireEvent.press(screen.getByRole('button', { name: 'Retry' })); });

        expect(mockValidateInviteCode).toHaveBeenCalledTimes(2);
        expect(screen.queryByText(COULD_NOT_CHECK)).toBeNull();
        expect(createAccount(screen)).toBeEnabled();
      });

      // The server allows ten checks a minute from one address, and a coordinator may be
      // signing up a roomful of people on the same Wi-Fi.
      it('checks a code once, until it is changed', async () => {
        const screen = await openSignUp();
        await enterCode(screen, 'GOODCODE');
        await act(async () => { fireEvent(screen.getByTestId('register-invite-code'), 'blur'); });
        expect(mockValidateInviteCode).toHaveBeenCalledTimes(1);

        await enterCode(screen, 'BETTERCODE');
        expect(mockValidateInviteCode).toHaveBeenCalledTimes(2);
      });

      it('does not ask the server about something too short to be a code', async () => {
        const screen = await openSignUp();
        await enterCode(screen, ' AB ');

        expect(mockValidateInviteCode).not.toHaveBeenCalled();
        expect(screen.getByText(NEEDED)).toBeTruthy();
      });

      it('ignores a late answer about a code that has since been changed', async () => {
        let answerTheFirst!: (value: unknown) => void;
        mockValidateInviteCode.mockReturnValueOnce(new Promise(resolve => { answerTheFirst = resolve; }));
        const screen = await openSignUp();
        await enterCode(screen, 'FIRSTONE');
        fireEvent.changeText(screen.getByTestId('register-invite-code'), 'SECONDONE');
        await act(async () => { answerTheFirst({ data: works }); });

        expect(createAccount(screen)).toBeDisabled();
      });

      it('does not send the form from the keyboard while the button is unavailable', async () => {
        const screen = await openSignUp();
        fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
        await act(async () => { fireEvent(screen.getByTestId('register-confirm-password'), 'submitEditing'); });
        expect(mockApiRegister).not.toHaveBeenCalled();

        await enterCode(screen, 'GOODCODE');
        await act(async () => { fireEvent(screen.getByTestId('register-confirm-password'), 'submitEditing'); });
        expect(mockApiRegister).toHaveBeenCalledTimes(1);
      });

      it('asks for another code when the server refuses this one at the end', async () => {
        const sentence = "That invite code isn't valid, has run out, or has already been used.";
        mockApiRegister.mockRejectedValue(new ApiResponseError(422, sentence, undefined, 'INVITE_INVALID', 'invite_code'));
        const screen = await openSignUp();
        await enterCode(screen, 'GOODCODE');
        fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
        await act(async () => { fireEvent.press(createAccount(screen)); });

        // In the banner the screen scrolls to, and on the box itself.
        expect(screen.getAllByText(sentence)).toHaveLength(2);
        expect(screen.queryByText('That code works.')).toBeNull();
        expect(createAccount(screen)).toBeDisabled();

        // Changing the code takes both sentences away: they were about the old one.
        await enterCode(screen, 'BETTERCODE');
        expect(screen.queryByText(sentence)).toBeNull();
        expect(createAccount(screen)).toBeEnabled();
      });

      it('tells a screen reader what became of the code', async () => {
        const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
        const screen = await openSignUp();
        await enterCode(screen, 'GOODCODE');
        expect(announce).toHaveBeenLastCalledWith('That code works.');

        theCode(refused);
        await enterCode(screen, 'OLDCODE1');
        expect(announce).toHaveBeenLastCalledWith(expect.stringMatching(NOT_WORKING));
        announce.mockRestore();
      });
    });

    it('open: asks for no code, sends none, and still speaks to someone who was invited', async () => {
      communityIs('open');
      const screen = await openSignUp();
      expect(screen.queryByTestId('register-invite-code')).toBeNull();
      expect(screen.queryByText(/code/i)).toBeNull();
      expect(screen.getByText(/^Did you get an invitation email\?/)).toBeTruthy();
      expect(screen.getByText(/you already have an account, so there's no need to sign up\.$/)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Choose your password' })).toBeTruthy();

      fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
      await act(async () => { fireEvent.press(createAccount(screen)); });
      expect(mockApiRegister.mock.calls[0][0]).not.toHaveProperty('invite_code');
    });

    it('closed: says so instead of offering a form that cannot succeed', async () => {
      communityIs('closed', 'We reopen in September.');
      const screen = await openSignUp();

      expect(screen.getByText('We reopen in September.')).toBeTruthy();
      expect(screen.queryByTestId('register-first-name')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Create account' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Choose your password' })).toBeTruthy();
    });

    // Only `joining` says it. `can_register` stays true, for app versions already in the stores,
    // and a working code does not get anyone in either.
    it.each(['open', 'invite_only'] as const)('no room left (%s): says so before anyone fills in the form', async (mode) => {
      mockGetRegistrationInfo.mockResolvedValue({
        data: {
          registration_mode: mode, requires_invite_code: mode === 'invite_only', can_register: true, is_closed: false,
          requires_verification: false, is_waitlist: false, message: null, joining: 'closed',
        },
      });
      const screen = await openSignUp();

      expect(screen.getByText('This community is not accepting new members at the moment.')).toBeTruthy();
      expect(screen.queryByTestId('register-first-name')).toBeNull();
      expect(screen.queryByTestId('register-invite-code')).toBeNull();
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    });

    // 🔴 One request that did not come back must never take sign-up away.
    it.each([
      ['while the answer is unknown', () => mockGetRegistrationInfo.mockReturnValue(new Promise(() => {}))],
      ['when the request fails', () => mockGetRegistrationInfo.mockRejectedValue(new ApiResponseError(429, 'Too many requests'))],
    ])('shows the ordinary form %s', async (_when, arrange) => {
      arrange();
      const screen = await openSignUp();

      expect(screen.queryByTestId('register-invite-code')).toBeNull();
      expect(createAccount(screen)).toBeEnabled();
    });

    describe('what the phone already knows about the community', () => {
      // The box used to appear a moment after the form, at the top, and push everything down
      // under someone who had already started typing.
      it.each([
        ['from the first moment', () => mockGetRegistrationInfo.mockReturnValue(new Promise(() => {}))],
        ['when the request fails', () => mockGetRegistrationInfo.mockRejectedValue(new ApiResponseError(429, 'Too many requests'))],
      ])('invite only: has the code box %s', async (_when, arrange) => {
        mockKnownJoining = 'invite_only';
        arrange();
        const screen = await openSignUp();

        expect(screen.getByTestId('register-invite-code')).toBeTruthy();
        expect(createAccount(screen)).toBeDisabled();
      });

      it('gives way to the answer', async () => {
        mockKnownJoining = 'invite_only';
        communityIs('open');
        const screen = await openSignUp();

        expect(screen.queryByTestId('register-invite-code')).toBeNull();
        expect(createAccount(screen)).toBeEnabled();
      });

      // It can be hours old, and "closed" there also means "no room left".
      it('never takes sign-up away', async () => {
        mockKnownJoining = 'closed';
        mockGetRegistrationInfo.mockReturnValue(new Promise(() => {}));
        const screen = await openSignUp();

        expect(createAccount(screen)).toBeEnabled();
      });
    });

    it('asks for the code after all when only the server knew one was needed', async () => {
      const sentence = 'An invite code is required to register on this community.';
      mockGetRegistrationInfo.mockRejectedValue(new ApiResponseError(429, 'Too many requests'));
      mockApiRegister.mockRejectedValueOnce(new ApiResponseError(422, sentence, undefined, 'INVITE_REQUIRED', 'invite_code'));
      const screen = await openSignUp();
      fillRequiredRegistrationFields(screen.getByTestId, screen.getByText);
      await act(async () => { fireEvent.press(createAccount(screen)); });

      expect(screen.getAllByText(sentence)).toHaveLength(2);
      expect(createAccount(screen)).toBeDisabled();

      await enterCode(screen, 'GOODCODE');
      await act(async () => { fireEvent.press(createAccount(screen)); });
      expect(mockApiRegister).toHaveBeenLastCalledWith(expect.objectContaining({
        first_name: 'Jane', invite_code: 'GOODCODE',
      }));
    });
  });
});
