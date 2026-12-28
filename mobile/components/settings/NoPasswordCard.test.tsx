// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/lib/hooks/useTheme', () => ({ useTheme: () => ({ text: '#111', textSecondary: '#555' }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#6366f1', useTenant: () => ({ tenant: null }) }));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 1, email: 'alex@example.org' } }) }));

const mockForgotPassword = jest.fn();
jest.mock('@/lib/api/auth', () => ({ forgotPassword: (email: string) => mockForgotPassword(email) }));
const mockGet = jest.fn();
jest.mock('@/lib/api/client', () => ({ ApiResponseError: class extends Error {}, api: { get: (url: string) => mockGet(url) } }));

import NoPasswordCard from './NoPasswordCard';
import { useHasPassword } from '@/lib/hooks/useHasPassword';

beforeEach(() => jest.clearAllMocks());

describe('NoPasswordCard', () => {
  it('emails the member a link and says what using it does', async () => {
    mockForgotPassword.mockResolvedValue(undefined);
    const screen = render(<NoPasswordCard />);
    fireEvent.press(screen.getByText('noPassword.action'));
    await screen.findByTestId('no-password-sent');
    expect(mockForgotPassword).toHaveBeenCalledWith('alex@example.org');
    expect(screen.queryByText('noPassword.action')).toBeNull();
  });

  it('says so and lets them try again when the email could not be sent', async () => {
    mockForgotPassword.mockRejectedValueOnce(new Error('offline'));
    const screen = render(<NoPasswordCard />);
    fireEvent.press(screen.getByText('noPassword.action'));
    await screen.findByText('noPassword.failed');
    expect(screen.getByText('noPassword.action')).toBeTruthy();
  });
});

describe('useHasPassword', () => {
  it.each([[true], [false]])('passes on what the server says (%s)', async (password) => {
    mockGet.mockResolvedValue({ data: { confirmation_methods: { password } } });
    const { result } = renderHook(() => useHasPassword());
    await waitFor(() => expect(result.current).toBe(password));
    expect(mockGet).toHaveBeenCalledWith('/api/webauthn/status');
  });

  it('claims nothing when the server cannot be asked or does not say', async () => {
    mockGet.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: {} });
    for (let i = 0; i < 2; i += 1) {
      const { result, unmount } = renderHook(() => useHasPassword());
      await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(i + 1));
      expect(result.current).toBeNull();
      unmount();
    }
  });
});
