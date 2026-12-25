// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};

const VALID_TOKEN = 'a'.repeat(40);

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { replace: (...args: unknown[]) => mockReplace(...args), push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => ({
      'groups:invite_accept.title': 'Group invitation',
      'groups:invite_accept.description': 'You have been invited to join this group.',
      'groups:invite_accept.success_title': "You're in",
      'groups:invite_accept.success_description': 'You are now a member of this group.',
      'groups:invite_accept.accept': 'Accept invitation',
      'groups:invite_accept.accepting': 'Accepting…',
      'groups:invite_accept.go_to_group': 'Go to group',
      'groups:invite_accept.error_invalid': 'This invitation link is not valid.',
      'groups:invite_accept.error_email_mismatch': 'This email invitation belongs to a different account.',
      'groups:invite_accept.error_expired': 'This invitation has expired.',
      'groups:invite_accept.error_revoked': 'This invitation has been revoked.',
      'groups:invite_accept.error_capacity': 'This group has reached its member limit.',
      'groups:browseGroups': 'Browse groups',
      'common:buttons.retry': 'Try again',
      'groups:members': `${String(values?.count ?? 0)} members`,
      'common:back': 'Back',
    } as Record<string, string>)[key] ?? key,
  }),
}));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ bg: '#fff', text: '#111', textSecondary: '#555', textMuted: '#777' }),
}));
jest.mock('@/components/ui/AppTopBar', () => 'View');
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/lib/api/groups', () => ({
  getGroupInvitePreview: jest.fn(),
  acceptGroupInvite: jest.fn(),
}));

import GroupInviteScreen from './group-invite';
import { acceptGroupInvite, getGroupInvitePreview } from '@/lib/api/groups';
import { ApiResponseError } from '@/lib/api/client';

const preview = (status: string) => ({
  group: { id: 9, name: 'Gardening Group', visibility: 'private', member_count: 12 },
  membership: { status },
  invite: { id: 1, type: 'link', status: 'pending' },
});

describe('GroupInviteScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { token: VALID_TOKEN };
    jest.mocked(getGroupInvitePreview).mockResolvedValue(preview('none') as never);
    jest.mocked(acceptGroupInvite).mockResolvedValue({
      action: 'joined', group: { id: 9, name: 'Gardening Group' }, membership: { status: 'active', role: 'member' },
    } as never);
  });

  it('previews the group and accepts the invitation', async () => {
    const { getByText } = render(<GroupInviteScreen />);
    await waitFor(() => expect(getByText('Gardening Group')).toBeTruthy());
    expect(getGroupInvitePreview).toHaveBeenCalledWith(VALID_TOKEN);
    expect(getByText('12 members')).toBeTruthy();

    fireEvent.press(getByText('Accept invitation'));
    await waitFor(() => expect(getByText("You're in")).toBeTruthy());
    expect(acceptGroupInvite).toHaveBeenCalledWith(VALID_TOKEN);

    fireEvent.press(getByText('Go to group'));
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/group-detail', params: { id: '9' } });
  });

  it('sends an existing member straight to the group instead of re-accepting', async () => {
    jest.mocked(getGroupInvitePreview).mockResolvedValue(preview('active') as never);
    const { getByText } = render(<GroupInviteScreen />);
    await waitFor(() => expect(getByText('Go to group')).toBeTruthy());
    fireEvent.press(getByText('Go to group'));
    expect(acceptGroupInvite).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/group-detail', params: { id: '9' } });
  });

  it('shows the reason when accepting is refused', async () => {
    jest.mocked(acceptGroupInvite).mockRejectedValue(new ApiResponseError(409, 'Capacity', undefined, 'CAPACITY_FULL'));
    const { getByText } = render(<GroupInviteScreen />);
    await waitFor(() => expect(getByText('Accept invitation')).toBeTruthy());
    fireEvent.press(getByText('Accept invitation'));
    await waitFor(() => expect(getByText('This group has reached its member limit.')).toBeTruthy());
  });

  it('rejects a malformed token without calling the API', () => {
    mockParams = { token: 'too-short' };
    const { getByText } = render(<GroupInviteScreen />);
    expect(getByText('This invitation link is not valid.')).toBeTruthy();
    expect(getGroupInvitePreview).not.toHaveBeenCalled();
  });

  /*
    🔴 This case USED to assert that a 404 offers a Try again, and passed — pinning
    the defect. An invite link that the server does not recognise is spent, revoked
    or mistyped; none of those change on a retry. Corrected 2026-09-08.
  */
  it('says an unrecognised invitation is not valid, with no dead Try again', async () => {
    jest.mocked(getGroupInvitePreview).mockRejectedValue(new ApiResponseError(404, 'Invitation not found'));
    const { getByTestId, queryByText } = render(<GroupInviteScreen />);
    await waitFor(() => expect(getByTestId('group-invite-refused')).toBeTruthy());
    expect(queryByText('Try again')).toBeNull();
    expect(getGroupInvitePreview).toHaveBeenCalledTimes(1);
  });

  it.each([
    [403, 'EMAIL_MISMATCH', 'This email invitation belongs to a different account.'],
    [410, 'EXPIRED', 'This invitation has expired.'],
    [410, 'REVOKED', 'This invitation has been revoked.'],
  ])('gives the real reason for a %s %s, and a way on instead of a retry', async (status, code, message) => {
    jest.mocked(getGroupInvitePreview).mockRejectedValue(new ApiResponseError(status, 'Server words', undefined, code));
    const { getByText, queryByText } = render(<GroupInviteScreen />);
    await waitFor(() => expect(getByText(message)).toBeTruthy());
    expect(queryByText('Try again')).toBeNull();
    fireEvent.press(getByText('Browse groups'));
    expect(mockReplace).toHaveBeenCalledWith('/(modals)/groups');
  });

  it('shows the group picture and reads out its description', async () => {
    const withPicture = preview('none');
    jest.mocked(getGroupInvitePreview).mockResolvedValue({
      ...withPicture, group: { ...withPicture.group, image_url: 'https://example.test/g.jpg', image_alt: 'Raised beds in spring' },
    } as never);
    const { getByTestId } = render(<GroupInviteScreen />);
    await waitFor(() => expect(getByTestId('group-invite-picture')).toBeTruthy());
    expect(getByTestId('group-invite-picture').props.accessibilityLabel).toBe('Raised beds in spring');
  });

  it('still offers a retry for a server failure, which retrying can fix', async () => {
    jest.mocked(getGroupInvitePreview).mockRejectedValue(new ApiResponseError(500, 'Server error'));
    const { getByText, queryByTestId } = render(<GroupInviteScreen />);
    await waitFor(() => expect(getByText('Try again')).toBeTruthy(), { timeout: 8000 });
    expect(queryByTestId('group-invite-refused')).toBeNull();
  }, 15000);
});
