// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { back: jest.fn(), canGoBack: jest.fn(() => false), replace: jest.fn(), push: jest.fn() },
}));

const mockT = (key: string, options?: Record<string, unknown>) => (options?.frequency ? `${key}:${String(options.frequency)}` : key);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'en' } }) }));

let mockFeatures: string[] = [];
let mockModules: string[] = [];
let mockProfileType = 'individual';
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({
    tenant: { slug: 'hour-timebank', modules: {}, features: {} },
    hasFeature: (name: string) => mockFeatures.includes(name),
    hasModule: (name: string) => mockModules.includes(name),
  }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 1, profile_type: mockProfileType } }) }));
jest.mock('@/lib/navigation/routeRequirements', () => ({ isRouteAllowed: () => true }));

const mockToastShow = jest.fn();
jest.mock('@/components/ui/AppToast', () => {
  const show = (...args: unknown[]) => mockToastShow(...args);
  return { useAppToast: () => ({ show, hide: jest.fn(), isToastVisible: false }) };
});

const mockPushGranted = jest.fn();
const mockRegister = jest.fn();
const mockUnregister = jest.fn();
jest.mock('@/lib/notifications', () => ({
  isPushPermissionGranted: () => mockPushGranted(),
  registerForPushNotifications: (...args: unknown[]) => mockRegister(...args),
  unregisterPushNotifications: () => mockUnregister(),
}));

jest.mock('@/lib/api/client', () => ({ ApiResponseError: class extends Error {}, api: { get: jest.fn(), put: jest.fn(), post: jest.fn() } }));

import { router } from 'expo-router';
import { api } from '@/lib/api/client';
import NotificationSettings, { SAVE_DELAY_MS } from './settings-notifications';

const get = api.get as jest.Mock;
const put = api.put as jest.Mock;
const post = api.post as jest.Mock;
const PREFS = '/api/v2/users/me/notifications';

let preferences: Record<string, boolean>;
let activity: string;

beforeEach(() => {
  jest.clearAllMocks();
  mockFeatures = ['connections', 'events', 'reviews', 'gamification', 'groups', 'federation', 'volunteering', 'organisations'];
  mockModules = ['messages', 'listings', 'wallet'];
  mockProfileType = 'individual';
  mockPushGranted.mockResolvedValue(true);
  mockRegister.mockResolvedValue('registered');
  mockUnregister.mockResolvedValue(undefined);
  preferences = { push_enabled: true, email_messages: true, email_events: true, email_reviews: false };
  activity = 'off';
  put.mockReset().mockResolvedValue(undefined);
  post.mockReset().mockResolvedValue(undefined);
  get.mockReset().mockImplementation(async (url: string) => {
    if (url === PREFS) return { data: preferences };
    if (url === '/api/v2/notifications/settings') return { data: { global_frequency: activity } };
    if (url === '/api/v2/users/me/listings-digest') return { data: { frequency: 'default', community_default: 'monthly' } };
    throw new Error(`unexpected ${url}`);
  });
});

async function open() {
  const screen = render(<NotificationSettings />);
  await screen.findByText('emailNotifications');
  return screen;
}
const flip = (screen: ReturnType<typeof render>, label: string, value: boolean) => fireEvent(screen.getByLabelText(label), 'valueChange', value);

describe('NotificationSettings', () => {
  it('sends several switches together, because the server takes ten saves a minute', async () => {
    const screen = await open();
    flip(screen, 'email.messages', false);
    flip(screen, 'email.events', false);
    flip(screen, 'email.reviews', true);
    expect(put).not.toHaveBeenCalled();
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1), { timeout: SAVE_DELAY_MS + 1500 });
    expect(put).toHaveBeenCalledWith(PREFS, { email_messages: false, email_events: false, email_reviews: true });
  });

  it('does not lose a switch when the page is left straight away', async () => {
    const screen = await open();
    flip(screen, 'email.messages', false);
    screen.unmount();
    expect(put).toHaveBeenCalledWith(PREFS, { email_messages: false });
  });

  it('puts a switch back and says so when it was not saved', async () => {
    put.mockRejectedValueOnce(new Error('offline'));
    const screen = await open();
    flip(screen, 'email.messages', false);
    await waitFor(() => expect(mockToastShow).toHaveBeenCalled(), { timeout: SAVE_DELAY_MS + 1500 });
    // Back where it was: the next tap turns it off again rather than on.
    flip(screen, 'email.messages', false);
    await waitFor(() => expect(put).toHaveBeenCalledTimes(2), { timeout: SAVE_DELAY_MS + 1500 });
    expect(put).toHaveBeenLastCalledWith(PREFS, { email_messages: false });
  });

  it('shows no switch at all when the choices could not be read', async () => {
    get.mockRejectedValue(new Error('offline'));
    const screen = render(<NotificationSettings />);
    await screen.findByTestId('notification-settings-error', {}, { timeout: 4000 });
    expect(screen.queryByLabelText('email.messages')).toBeNull();
  });

  it('leaves out what the community has switched off', async () => {
    mockFeatures = [];
    mockModules = [];
    const screen = render(<NotificationSettings />);
    await screen.findByText('summaries.title');
    for (const label of ['email.messages', 'email.connections', 'email.events', 'email.listings', 'email.transactions', 'email.reviews', 'email.achievements', 'summaries.achievements', 'notificationSettings.partners']) {
      expect(screen.queryByLabelText(label)).toBeNull();
    }
    expect(screen.queryByText('emailNotifications')).toBeNull();
    expect(screen.queryByText('summaries.groups')).toBeNull();
    expect(screen.queryByText('summaries.listings')).toBeNull();
  });

  it('offers organisation emails only to an organisation', async () => {
    const member = await open();
    expect(member.queryByText('organisationEmails.title')).toBeNull();
    member.unmount();
    mockProfileType = 'organisation';
    const organisation = await open();
    expect(organisation.getByText('organisationEmails.title')).toBeTruthy();
  });

  it('saves how often summaries come, and shows an old weekly choice as the monthly one it now is', async () => {
    activity = 'weekly';
    const screen = await open();
    expect(screen.getByTestId('activity-email-monthly').props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.press(screen.getByTestId('activity-email-daily'));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/api/v2/notifications/settings', { context_type: 'global', context_id: 0, frequency: 'daily' }));
    await waitFor(() => expect(screen.getByTestId('listings-email-off').props.accessibilityState).toMatchObject({ disabled: false }));
    fireEvent.press(screen.getByTestId('listings-email-off'));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/api/v2/users/me/listings-digest', { frequency: 'off' }));
  });

  it('goes back to the saved frequency when the save fails', async () => {
    post.mockRejectedValueOnce(new Error('offline'));
    const screen = await open();
    fireEvent.press(screen.getByTestId('activity-email-daily'));
    await waitFor(() => expect(screen.getByTestId('activity-email-off').props.accessibilityState).toMatchObject({ selected: true }));
    expect(mockToastShow).toHaveBeenCalled();
  });

  it('asks the phone for permission only when device notifications are turned on', async () => {
    mockPushGranted.mockResolvedValue(false);
    const screen = await open();
    expect(mockRegister).not.toHaveBeenCalled();
    flip(screen, 'push.device', true);
    await waitFor(() => expect(mockRegister).toHaveBeenCalledWith(true));
    await waitFor(() => expect(put).toHaveBeenCalledWith(PREFS, { push_enabled: true }));
  });

  it('says why device notifications could not be turned on', async () => {
    mockPushGranted.mockResolvedValue(false);
    mockRegister.mockResolvedValue('failed');
    const screen = await open();
    flip(screen, 'push.device', true);
    await waitFor(() => expect(mockToastShow).toHaveBeenCalledWith(expect.objectContaining({ title: 'push.registerFailed' })));
    expect(put).not.toHaveBeenCalled();
  });

  it('turns device notifications off on the account and the phone', async () => {
    const screen = await open();
    await act(async () => undefined);
    flip(screen, 'push.device', false);
    await waitFor(() => expect(mockUnregister).toHaveBeenCalled());
    expect(put).toHaveBeenCalledWith(PREFS, { push_enabled: false });
  });

  it('leads to the match notifications', async () => {
    const screen = await open();
    fireEvent.press(screen.getByText('notificationSettings.matches'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/match-preferences');
  });
});
