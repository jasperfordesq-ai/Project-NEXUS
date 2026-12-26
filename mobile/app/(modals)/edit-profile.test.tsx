// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

// --- Mocks ---

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useNavigation: () => ({
    setOptions: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    dispatch: jest.fn(),
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const map: Record<string, string> = {
        'edit.title': 'Edit Profile',
        'edit.firstName': 'First Name',
        'edit.lastName': 'Last Name',
        'edit.aboutYou': 'About You',
        'edit.aboutPlaceholder': 'Tell us about yourself...',
        'edit.location': 'Location',
        'edit.locationPlaceholder': 'e.g. New York, USA',
        'edit.phoneOptional': 'Phone (Optional)',
        'edit.phonePlaceholder': '+1 555 123 4567',
        'edit.saveChanges': 'Save Changes',
        'edit.saved': 'Saved',
        'edit.savedMessage': 'Your profile has been updated.',
        'edit.saveError': 'Failed to save profile.',
        'edit.firstNameRequired': 'First name is required.',
        'edit.phoneInvalid': 'Enter a valid phone number.',
        'edit.photoBusy': 'Updating photo…',
        'edit.addPhoto': 'Add a profile photo',
        'edit.lastNameRequired': 'Enter your last name.',
        'edit.nameLocked': 'Your name is locked.',
        'edit.nameNotChanged': 'Your name was not changed',
        'edit.organisationName': 'Organisation name',
        'edit.choosePhoto': 'Choose a new photo',
        'edit.removePhoto': 'Remove photo',
        'edit.loadFailed': 'Could not load',
        'edit.unsavedTitle': 'Unsaved Changes',
        'edit.unsavedMessage': 'You have unsaved changes. Discard them?',
        'edit.discard': 'Discard',
        'changePhoto': 'Change profile photo',
        'permissionNeeded': 'Permission needed',
        'permissionMessage': 'Please allow access to your photo library to change your avatar.',
        'uploadFailed': 'Upload failed',
        'uploadFailedMessage': 'Could not update your avatar. Please try again.',
        'common:buttons.cancel': 'Cancel',
        'common:buttons.done': 'Done',
        'common:errors.generic': 'Error',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    borderSubtle: '#eeeeee',
    error: '#e53e3e',
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

const mockRefreshUser = jest.fn();
const mockFullUser = {
  id: 1,
  first_name: 'Jane',
  last_name: 'Doe',
  bio: 'Community builder',
  location: 'New York',
  phone: '+1 555 123 4567',
  avatar_url: null,
};
let mockUser: Record<string, unknown> = mockFullUser;
const mockIsSameSession = jest.fn(() => true);
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({
    user: mockUser,
    refreshUser: mockRefreshUser,
    captureSessionGuard: () => mockIsSameSession,
  }),
}));

jest.mock('@/lib/hooks/useUnsavedChangesGuard', () => {
  const actual = jest.requireActual('@/lib/hooks/useUnsavedChangesGuard');
  return { ...actual, useUnsavedChangesGuard: jest.fn(actual.useUnsavedChangesGuard) };
});

jest.mock('@/lib/api/verification', () => ({
  clearVerificationBadgeCache: jest.fn(),
  getUserVerificationBadges: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/storage', () => ({
  storage: { setJson: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('@/lib/constants', () => ({
  STORAGE_KEYS: { USER_DATA: 'user_data' },
}));

jest.mock('@/lib/api/profile', () => ({
  updateProfile: jest.fn().mockResolvedValue({ data: {} }),
  updateAvatar: jest.fn().mockResolvedValue({ data: { avatar_url: '/uploads/avatars/jane.jpg' } }),
}));

jest.mock('@/lib/api/auth', () => ({
  getMe: jest.fn().mockResolvedValue({
    data: {
      id: 1,
      first_name: 'Jane',
      last_name: 'Doe',
      bio: 'Community builder',
      location: 'New York',
      phone: '+1 555 123 4567',
      avatar_url: null,
    },
  }),
}));

jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Error: 'error', Warning: 'warning' },
}));

jest.mock('expo-image-picker', () => ({
  PermissionStatus: { GRANTED: 'granted' },
  MediaTypeOptions: { Images: 'Images' },
  requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ granted: true }),
  launchImageLibraryAsync: jest.fn().mockResolvedValue({
    canceled: false,
    assets: [{ uri: 'file:///tmp/jane.jpg' }],
  }),
}));

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: invoking confirm() runs the action immediately, mirroring the
// old Alert.alert button-press simulation.
const mockConfirm = jest.fn((opts: { title?: string; onConfirm: () => void | Promise<void> }) => { void opts.onConfirm(); });
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }),
}));

jest.mock('@/components/OfflineBanner', () => () => null);
jest.mock('@/lib/media/prepareImageForUpload', () => ({
  prepareImageForUpload: jest.fn(async (asset: { uri: string }) => ({ uri: asset.uri })),
}));

function mockField(props: { label?: string; helper?: string; error?: string; value?: string; placeholder?: string; maxLength?: number; editable?: boolean; onChangeText?: (t: string) => void }) {
  const { View, Text, TextInput: RNTextInput } = require('react-native');
  return (
    <View>
      <Text>{props.label}</Text>
      <RNTextInput
        value={props.value}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        onChangeText={props.onChangeText}
        editable={props.editable}
        accessibilityLabel={props.label}
      />
      {props.helper ? <Text>{props.helper}</Text> : null}
      {props.error ? <Text testID={`error:${props.label}`}>{props.error}</Text> : null}
    </View>
  );
}
jest.mock('@/components/ui/Input', () => (props: object) => mockField(props));
jest.mock('@/components/ui/TextArea', () => (props: object) => mockField(props));
jest.mock('@/components/ui/ActionSheet', () => {
  const { Text } = require('react-native');
  return (props: { visible: boolean; actions: { label: string; onPress: () => void }[] }) => (props.visible
    ? props.actions.map((action) => <Text key={action.label} onPress={action.onPress}>{action.label}</Text>)
    : null);
});
jest.mock('@/components/ui/Button', () => {
  const { TouchableOpacity, Text } = require('react-native');
  return function MockButton(props: { children?: React.ReactNode; onPress?: () => void; disabled?: boolean; accessibilityLabel?: string }) {
    return (
      <TouchableOpacity onPress={props.onPress} disabled={props.disabled} accessibilityLabel={props.accessibilityLabel}>
        <Text>{props.children}</Text>
      </TouchableOpacity>
    );
  };
});

// --- Tests ---

import EditProfileScreen from './edit-profile';
import { updateAvatar, updateProfile } from '@/lib/api/profile';
import { getMe } from '@/lib/api/auth';
import { clearVerificationBadgeCache, getUserVerificationBadges } from '@/lib/api/verification';
import { ApiResponseError } from '@/lib/api/client';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { useAppToast } from '@/components/ui/AppToast';
import { storage } from '@/lib/storage';
import * as ImagePicker from 'expo-image-picker';
import * as Haptics from '@/lib/haptics';

const defaultProfileResponse = {
  data: {
    id: 1,
    first_name: 'Jane',
    last_name: 'Doe',
    bio: 'Community builder',
    location: 'New York',
    phone: '+1 555 123 4567',
    avatar_url: null,
  },
};

describe('EditProfileScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUser = mockFullUser;
    mockIsSameSession.mockReturnValue(true);
    (getMe as jest.Mock).mockReset().mockResolvedValue(defaultProfileResponse);
    jest.mocked(getUserVerificationBadges).mockReset().mockResolvedValue([]);
  });

  it('renders without crashing', async () => {
    const { toJSON } = render(<EditProfileScreen />);
    await act(async () => {});
    expect(toJSON()).toBeTruthy();
  });

  it('renders the field labels', async () => {
    const { getByText } = render(<EditProfileScreen />);
    await act(async () => {});
    expect(getByText('First Name')).toBeTruthy();
    expect(getByText('Last Name')).toBeTruthy();
    expect(getByText('About You')).toBeTruthy();
    expect(getByText('Location')).toBeTruthy();
    expect(getByText('Phone (Optional)')).toBeTruthy();
  });

  it('renders the Save Changes button', async () => {
    const { getByText } = render(<EditProfileScreen />);
    await act(async () => {});
    expect(getByText('Save Changes')).toBeTruthy();
  });

  it('uploads a new avatar from the photo library', async () => {
    const { getByLabelText } = render(<EditProfileScreen />);

    fireEvent.press(getByLabelText('Add a profile photo'));

    await waitFor(() => expect(updateAvatar).toHaveBeenCalledWith('file:///tmp/jane.jpg'));
    await waitFor(() => expect(mockRefreshUser).toHaveBeenCalledWith(expect.objectContaining({
      avatar_url: expect.stringContaining('/uploads/avatars/jane.jpg?v='),
    })));
  });

  it('serializes rapid avatar selection before permission or picker state rerenders', async () => {
    const { getByLabelText } = render(<EditProfileScreen />);

    act(() => {
      fireEvent.press(getByLabelText('Add a profile photo'));
      fireEvent.press(getByLabelText('Add a profile photo'));
    });

    await waitFor(() => expect(updateAvatar).toHaveBeenCalledTimes(1));
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledTimes(1);
  });

  it('does not upload a photo returned after leaving the profile editor', async () => {
    let resolvePicker!: (value: ImagePicker.ImagePickerResult) => void;
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockReturnValueOnce(new Promise((resolve) => { resolvePicker = resolve; }));
    const screen = render(<EditProfileScreen />);
    fireEvent.press(screen.getByLabelText('Add a profile photo'));
    await waitFor(() => expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalled());
    screen.unmount();
    await act(async () => resolvePicker({ canceled: false, assets: [{ uri: 'file:///tmp/departed.jpg', width: 100, height: 100 }] }));
    expect(updateAvatar).not.toHaveBeenCalled();
  });

  it('opens the system photo picker even when photo-library access was refused for good', async () => {
    // The system picker needs no library permission. Asking first turned one
    // refusal on iOS into a photo button that could never work again.
    jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue({ granted: false, canAskAgain: false, expires: 'never', status: ImagePicker.PermissionStatus.DENIED });
    const screen = render(<EditProfileScreen />);
    fireEvent.press(screen.getByLabelText('Add a profile photo'));
    await waitFor(() => expect(updateAvatar).toHaveBeenCalledTimes(1));
    expect(ImagePicker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
  });

  it('keeps an accepted avatar update successful when the local user cache cannot refresh', async () => {
    const { getByLabelText } = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());
    (storage.setJson as jest.Mock).mockClear();
    (storage.setJson as jest.Mock).mockRejectedValueOnce(new Error('cache unavailable'));

    fireEvent.press(getByLabelText('Add a profile photo'));

    await waitFor(() => expect(Haptics.notificationAsync).toHaveBeenCalledWith('success'));
    expect(mockRefreshUser).toHaveBeenCalledWith(expect.objectContaining({
      avatar_url: expect.stringContaining('/uploads/avatars/jane.jpg?v='),
    }));
  });

  it('keeps a freshly uploaded avatar if profile hydration returns stale data', async () => {
    let resolveProfile: (value: unknown) => void = () => undefined;
    (getMe as jest.Mock).mockReturnValueOnce(new Promise((resolve) => {
      resolveProfile = resolve;
    }));

    const { getByLabelText } = render(<EditProfileScreen />);

    fireEvent.press(getByLabelText('Add a profile photo'));

    await waitFor(() => expect(updateAvatar).toHaveBeenCalledWith('file:///tmp/jane.jpg'));

    await act(async () => {
      resolveProfile({
        data: {
          id: 1,
          first_name: 'Jane',
          last_name: 'Doe',
          bio: 'Community builder',
          location: 'New York',
          phone: '+1 555 123 4567',
          avatar_url: null,
        },
      });
    });

    await waitFor(() => {
      expect(mockRefreshUser.mock.calls.length).toBeGreaterThanOrEqual(2);
      const lastRefresh = mockRefreshUser.mock.calls.at(-1)?.[0];
      expect(lastRefresh).toEqual(expect.objectContaining({
        avatar_url: expect.stringContaining('/uploads/avatars/jane.jpg?v='),
      }));
    });
  });

  it('merges a later avatar into the latest hydrated profile', async () => {
    (getMe as jest.Mock).mockResolvedValueOnce({
      data: {
        id: 1,
        first_name: 'Jane',
        last_name: 'Doe',
        bio: 'New biography from the server',
        location: 'New York',
        phone: '+1 555 123 4567',
        avatar_url: null,
      },
    });
    const { getByLabelText } = render(<EditProfileScreen />);
    await waitFor(() => expect(mockRefreshUser).toHaveBeenCalledWith(expect.objectContaining({
      bio: 'New biography from the server',
    })));
    mockRefreshUser.mockClear();

    fireEvent.press(getByLabelText('Add a profile photo'));

    await waitFor(() => expect(mockRefreshUser).toHaveBeenCalledWith(expect.objectContaining({
      bio: 'New biography from the server',
      avatar_url: expect.stringContaining('/uploads/avatars/jane.jpg?v='),
    })));
  });

  it('pre-fills form fields with user data', async () => {
    const { getByDisplayValue } = render(<EditProfileScreen />);
    await act(async () => {});
    expect(getByDisplayValue('Jane')).toBeTruthy();
    expect(getByDisplayValue('Doe')).toBeTruthy();
    expect(getByDisplayValue('Community builder')).toBeTruthy();
    expect(getByDisplayValue('New York')).toBeTruthy();
  });

  it('does not overwrite an edit made while the full profile is loading', async () => {
    let resolveProfile!: (value: unknown) => void;
    (getMe as jest.Mock).mockReturnValueOnce(new Promise((resolve) => { resolveProfile = resolve; }));
    const { getByDisplayValue } = render(<EditProfileScreen />);

    fireEvent.changeText(getByDisplayValue('Jane'), 'Janet');
    await act(async () => resolveProfile({
      data: {
        id: 1,
        first_name: 'Jane',
        last_name: 'Doe',
        bio: 'Community builder',
        location: 'New York',
        phone: '+1 555 123 4567',
        avatar_url: null,
      },
    }));

    expect(getByDisplayValue('Janet')).toBeTruthy();
  });

  it('renders placeholders on inputs', async () => {
    const { getByPlaceholderText } = render(<EditProfileScreen />);
    await act(async () => {});
    expect(getByPlaceholderText('Tell us about yourself...')).toBeTruthy();
    expect(getByPlaceholderText('e.g. New York, USA')).toBeTruthy();
  });

  it('sends an empty phone value when the user clears their phone number', async () => {
    (updateProfile as jest.Mock).mockResolvedValueOnce({
      data: {
        id: 1,
        first_name: 'Jane',
        last_name: 'Doe',
        bio: 'Community builder',
        location: 'New York',
        phone: '',
        avatar_url: null,
      },
    });

    const { getByDisplayValue, getByText } = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());

    fireEvent.changeText(getByDisplayValue('+1 555 123 4567'), '');
    fireEvent.press(getByText('Save Changes'));

    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith(expect.objectContaining({
      phone: '',
    })));
  });

  it('serializes save and locks the submitted fields before React rerenders', async () => {
    let finish!: (value: unknown) => void;
    (updateProfile as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { getByDisplayValue, getByText, getByPlaceholderText } = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());
    fireEvent.changeText(getByDisplayValue('Community builder'), 'Updated profile');

    act(() => {
      fireEvent.press(getByText('Save Changes'));
      fireEvent.press(getByText('Save Changes'));
    });

    expect(updateProfile).toHaveBeenCalledTimes(1);
    expect(getByPlaceholderText('Tell us about yourself...').props.editable).toBe(false);
    await act(async () => finish({ data: {
      id: 1,
      first_name: 'Jane',
      last_name: 'Doe',
      bio: 'Updated profile',
      location: 'New York',
      phone: '+1 555 123 4567',
      avatar_url: null,
    } }));
  });

  it('does not report a committed profile save as failed when local cache refresh fails', async () => {
    (updateProfile as jest.Mock).mockResolvedValueOnce({ data: {
      id: 1,
      first_name: 'Janet',
      last_name: 'Doe',
      bio: 'Community builder',
      location: 'New York',
      phone: '+1 555 123 4567',
      avatar_url: null,
    } });
    const { router } = require('expo-router');
    const { getByDisplayValue, getByText } = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());
    (storage.setJson as jest.Mock).mockClear();
    (storage.setJson as jest.Mock).mockRejectedValueOnce(new Error('cache unavailable'));
    fireEvent.changeText(getByDisplayValue('Jane'), 'Janet');
    fireEvent.press(getByText('Save Changes'));

    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(updateProfile).toHaveBeenCalledTimes(1);
  });

  it('keeps a newer queued edit open when the submitted profile finishes saving', async () => {
    let finish!: (value: unknown) => void;
    (updateProfile as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { router } = require('expo-router');
    const screen = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());
    fireEvent.changeText(screen.getByDisplayValue('Community builder'), 'Submitted bio');
    fireEvent.press(screen.getByText('Save Changes'));
    // A native change already queued before editable=false can still be delivered.
    act(() => screen.getByPlaceholderText('Tell us about yourself...').props.onChangeText('Newer draft'));
    await act(async () => finish({ data: { ...defaultProfileResponse.data, bio: 'Submitted bio' } }));
    expect(screen.getByDisplayValue('Newer draft')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('Tell us about yourself...').props.editable).toBe(true);
    expect(mockRefreshUser).toHaveBeenLastCalledWith(expect.objectContaining({ bio: 'Submitted bio' }));
  });

  it('preserves the profile draft and unlocks retry after a failed save', async () => {
    (updateProfile as jest.Mock).mockRejectedValueOnce(new Error('Unavailable'));
    const { router } = require('expo-router');
    const screen = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());
    fireEvent.changeText(screen.getByDisplayValue('Community builder'), 'Preserved draft');
    fireEvent.press(screen.getByText('Save Changes'));
    await waitFor(() => expect(screen.getByPlaceholderText('Tell us about yourself...').props.editable).toBe(true));
    expect(screen.getByDisplayValue('Preserved draft')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
    (updateProfile as jest.Mock).mockResolvedValueOnce({ data: { ...defaultProfileResponse.data, bio: 'Preserved draft' } });
    fireEvent.press(screen.getByText('Save Changes'));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(updateProfile).toHaveBeenCalledTimes(2);
  });

  it('does not reload stale profile data while a save is pending', async () => {
    (getMe as jest.Mock).mockRejectedValueOnce(new Error('Profile unavailable'));
    let finish!: (value: unknown) => void;
    (updateProfile as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const screen = render(<EditProfileScreen />);
    await screen.findByTestId('profile-load-error');
    let retry = screen.getByText('common:buttons.retry');
    while (!retry.props.onPress && retry.parent) retry = retry.parent;
    const retryLoad = retry.props.onPress;
    fireEvent.changeText(screen.getByDisplayValue('Community builder'), 'Saved draft');
    fireEvent.press(screen.getByText('Save Changes'));
    await act(async () => { retryLoad(); });
    expect(getMe).toHaveBeenCalledTimes(1);
    await act(async () => finish({ data: { ...defaultProfileResponse.data, bio: 'Saved draft' } }));
  });

  it('does not resubmit untouched cached fields when full profile loading fails', async () => {
    (getMe as jest.Mock).mockRejectedValueOnce(new Error('Profile unavailable'));
    const screen = render(<EditProfileScreen />);
    await act(async () => {});
    fireEvent.changeText(screen.getByDisplayValue('Jane'), 'Janet');
    fireEvent.press(screen.getByText('Save Changes'));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ first_name: 'Janet' }));
  });

  it.each([false, true])('retries profile loading while preserving a changed draft: %s', async (editDraft) => {
    (getMe as jest.Mock).mockRejectedValueOnce(new Error('Profile unavailable'));
    const screen = render(<EditProfileScreen />);
    await screen.findByTestId('profile-load-error');
    if (editDraft) fireEvent.changeText(screen.getByDisplayValue('Community builder'), 'Unsaved local bio');
    (getMe as jest.Mock).mockResolvedValueOnce({ data: { ...defaultProfileResponse.data, bio: 'Fresh server bio' } });
    fireEvent.press(screen.getByText('common:buttons.retry'));
    await waitFor(() => expect(getMe).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('profile-load-error')).toBeNull());
    expect(screen.getByDisplayValue(editDraft ? 'Unsaved local bio' : 'Fresh server bio')).toBeTruthy();
  });
  it('saves an edited avatar description without overwriting other profile fields', async () => {
    (getMe as jest.Mock).mockResolvedValueOnce({ data: { ...defaultProfileResponse.data, avatar_url: '/uploads/avatar.jpg' } });
    const screen = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());
    fireEvent.changeText(screen.getByLabelText('edit.photoDescription'), 'Jane beside a tree');
    fireEvent.press(screen.getByText('Save Changes'));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ avatar_alt: 'Jane beside a tree' }));
  });

  async function open(profile: Record<string, unknown> = {}) {
    (getMe as jest.Mock).mockResolvedValue({ data: { ...defaultProfileResponse.data, ...profile } });
    const screen = render(<EditProfileScreen />);
    await waitFor(() => expect(storage.setJson).toHaveBeenCalled());
    return screen;
  }
  const reply = (changes: Record<string, unknown>) => (updateProfile as jest.Mock)
    .mockResolvedValueOnce({ data: { ...defaultProfileResponse.data, ...changes } });
  const lastGuard = () => jest.mocked(useUnsavedChangesGuard).mock.calls.at(-1)?.[0];
  const toast = () => useAppToast().show as jest.Mock;

  describe('nothing the member wrote is lost', () => {
    it('holds all of a long bio and sends all of it back', async () => {
      const bio = 'A long story. '.repeat(100).trim();
      const screen = await open({ bio });
      const box = screen.getByLabelText('About You');
      expect(box.props.value).toBe(bio);
      expect(box.props.maxLength).toBe(5000);
      reply({ bio: `${bio}!` });
      fireEvent.changeText(box, `${bio}!`);
      fireEvent.press(screen.getByText('Save Changes'));
      await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ bio: `${bio}!` }));
    });

    it('never holds less than what is stored, even over the limit', async () => {
      const screen = await open({ tagline: 'x'.repeat(200) });
      expect(screen.getByLabelText('edit.tagline').props.maxLength).toBe(200);
    });

    it('counts down only near the end', async () => {
      const screen = await open({ bio: 'x'.repeat(4000) });
      expect(screen.queryByText('edit.bioHint')).toBeNull();
      fireEvent.changeText(screen.getByLabelText('About You'), 'x'.repeat(4801));
      expect(screen.getByText('edit.bioHint')).toBeTruthy();
    });

    it('sends the last keystroke when Save is pressed before the page has redrawn', async () => {
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText('About You'), 'New bi');
      reply({ bio: 'New bio' });
      const box = screen.getByLabelText('About You');
      let save = screen.getByText('Save Changes');
      while (!save.props.onPress && save.parent) save = save.parent;
      act(() => { box.props.onChangeText('New bio'); save.props.onPress(); });
      await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ bio: 'New bio' }));
    });

    it('says how much to cut from a stored bio that is over the limit', async () => {
      const screen = await open({ bio: 'x'.repeat(5100) });
      expect(screen.getByLabelText('About You').props.value).toHaveLength(5100);
      fireEvent.changeText(screen.getByLabelText('About You'), 'x'.repeat(5050));
      fireEvent.press(screen.getByText('Save Changes'));
      expect(screen.getByTestId('error:About You').props.children).toBe('edit.bioTooLong');
      expect(updateProfile).not.toHaveBeenCalled();
    });

    it('keeps a less-than sign the member typed', async () => {
      const screen = await open({ bio: 'I <3 gardens & tea, 5 > 4' });
      expect(screen.getByLabelText('About You').props.value).toBe('I <3 gardens & tea, 5 > 4');
    });

    it('waits for the full profile when only the sign-in details are held', async () => {
      mockUser = { id: 1, first_name: 'Jane', last_name: 'Doe', avatar_url: null };
      (getMe as jest.Mock).mockRejectedValueOnce(new Error('offline'));
      const screen = render(<EditProfileScreen />);
      expect(screen.queryByLabelText('About You')).toBeNull();
      await screen.findByTestId('profile-load-error');
      expect(screen.queryByLabelText('About You')).toBeNull();
      expect(screen.queryByText('Save Changes')).toBeNull();
      fireEvent.press(screen.getByText('common:buttons.retry'));
      await waitFor(() => expect(screen.getByLabelText('About You').props.value).toBe('Community builder'));
    });

    it('fills the boxes the member has not touched when typing starts early', async () => {
      let finish!: (value: unknown) => void;
      (getMe as jest.Mock).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      const screen = render(<EditProfileScreen />);
      fireEvent.changeText(screen.getByLabelText('First Name'), 'Janet');
      await act(async () => finish({ data: { ...defaultProfileResponse.data, bio: 'Newer bio', tagline: 'Gardener' } }));
      expect(screen.getByLabelText('First Name').props.value).toBe('Janet');
      expect(screen.getByLabelText('About You').props.value).toBe('Newer bio');
      expect(screen.getByLabelText('edit.tagline').props.value).toBe('Gardener');
    });
  });

  describe('it only says Saved when it is saved', () => {
    it('leaves without an unsaved prompt when the member typed a trailing space', async () => {
      const { router } = require('expo-router');
      const screen = await open();
      reply({ first_name: 'Janet' });
      fireEvent.changeText(screen.getByLabelText('First Name'), 'Janet ');
      fireEvent.press(screen.getByText('Save Changes'));
      await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
      expect(updateProfile).toHaveBeenCalledWith({ first_name: 'Janet' });
      expect(lastGuard()).toMatchObject({ isDirty: false, hasSaved: true });
    });

    it('does not call a lone trailing space a change', async () => {
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText('First Name'), 'Jane ');
      expect(lastGuard()?.isDirty).toBe(false);
      expect(screen.getByText('edit.noChanges')).toBeTruthy();
    });

    it('locks the name of a member whose identity is verified', async () => {
      jest.mocked(getUserVerificationBadges).mockResolvedValue([{ type: 'id_verified' }] as never);
      const screen = await open();
      expect(await screen.findByText('Your name is locked.')).toBeTruthy();
      expect(screen.getByLabelText('First Name').props.editable).toBe(false);
      expect(screen.getByLabelText('Last Name').props.editable).toBe(false);
      expect(screen.getByLabelText('About You').props.editable).toBe(true);
    });

    it('puts the name back when the lock arrives while it is being edited, so the rest can be saved', async () => {
      let answer!: (value: unknown) => void;
      jest.mocked(getUserVerificationBadges).mockReturnValue(new Promise((resolve) => { answer = resolve as never; }));
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText('First Name'), '');
      fireEvent.changeText(screen.getByLabelText('About You'), 'New bio');
      await act(async () => answer([{ type: 'id_verified' }]));
      expect(screen.getByLabelText('First Name').props.value).toBe('Jane');
      expect(screen.getByLabelText('About You').props.value).toBe('New bio');
      reply({ bio: 'New bio' });
      fireEvent.press(screen.getByText('Save Changes'));
      await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ bio: 'New bio' }));
      // Not the answer kept since the app started: a team may have lifted the lock.
      expect(clearVerificationBadgeCache).toHaveBeenCalledWith(1);
    });

    it('says so when the server kept the old name', async () => {
      const { router } = require('expo-router');
      jest.mocked(getUserVerificationBadges).mockRejectedValue(new Error('offline'));
      const screen = await open();
      reply({ bio: 'New bio' });
      fireEvent.changeText(screen.getByLabelText('First Name'), 'Janet');
      fireEvent.changeText(screen.getByLabelText('About You'), 'New bio');
      fireEvent.press(screen.getByText('Save Changes'));
      await waitFor(() => expect(toast()).toHaveBeenCalledWith(expect.objectContaining({ title: 'Your name was not changed' })));
      expect(toast()).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Saved' }));
      expect(router.back).not.toHaveBeenCalled();
      expect(screen.getByLabelText('First Name').props.value).toBe('Jane');
      expect(screen.getByLabelText('First Name').props.editable).toBe(false);
    });

    it('asks for a last name rather than pretending to clear it', async () => {
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText('Last Name'), '');
      fireEvent.press(screen.getByText('Save Changes'));
      expect(screen.getByTestId('error:Last Name').props.children).toBe('Enter your last name.');
      expect(updateProfile).not.toHaveBeenCalled();
    });

    it('keeps what the save reply leaves out', async () => {
      const screen = await open({ can_create_events: false });
      reply({ first_name: 'Janet' });
      fireEvent.changeText(screen.getByLabelText('First Name'), 'Janet');
      fireEvent.press(screen.getByText('Save Changes'));
      await waitFor(() => expect(mockRefreshUser).toHaveBeenLastCalledWith(
        expect.objectContaining({ first_name: 'Janet', can_create_events: false }),
      ));
    });
  });

  describe('phone number', () => {
    it('does not let an old phone number block another change', async () => {
      const screen = await open({ phone: 'ask me' });
      reply({ phone: 'ask me', bio: 'New bio' });
      fireEvent.changeText(screen.getByLabelText('About You'), 'New bio');
      fireEvent.press(screen.getByText('Save Changes'));
      await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ bio: 'New bio' }));
    });

    it('refuses a new number the server would refuse', async () => {
      const screen = await open();
      fireEvent.changeText(screen.getByLabelText('Phone (Optional)'), '123 456');
      fireEvent.press(screen.getByText('Save Changes'));
      expect(screen.getByTestId('error:Phone (Optional)').props.children).toBe('Enter a valid phone number.');
      expect(updateProfile).not.toHaveBeenCalled();
    });

    it('puts a refusal from the server on the field, in our own words', async () => {
      const screen = await open();
      (updateProfile as jest.Mock).mockRejectedValueOnce(
        new ApiResponseError(422, 'Phone number is invalid', undefined, 'VALIDATION_ERROR', 'phone'),
      );
      fireEvent.changeText(screen.getByLabelText('Phone (Optional)'), '1234567 x');
      fireEvent.press(screen.getByText('Save Changes'));
      await waitFor(() => expect(screen.getByTestId('error:Phone (Optional)').props.children).toBe('Enter a valid phone number.'));
      expect(screen.queryByText('Phone number is invalid')).toBeNull();
    });
  });

  describe('photo', () => {
    it('offers a square crop and says the photo is saved', async () => {
      const screen = await open();
      fireEvent.press(screen.getByLabelText('Add a profile photo'));
      await waitFor(() => expect(toast()).toHaveBeenCalledWith(expect.objectContaining({ title: 'edit.photoUpdated' })));
      expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({ allowsEditing: true, aspect: [1, 1] }));
      expect(prepareImageForUpload).toHaveBeenCalledWith(expect.anything(), { convertUnsupportedFormats: true });
    });

    it('removes the photo and its description', async () => {
      const screen = await open({ avatar_url: '/uploads/a.jpg', avatar_alt: 'Jane by a tree' });
      reply({ avatar_url: null });
      fireEvent.press(screen.getByLabelText('Change profile photo'));
      mockConfirm.mockImplementationOnce(() => undefined);
      fireEvent.press(screen.getByText('Remove photo'));
      // The server deletes the picture, so the member is asked first.
      expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'edit.removePhotoTitle' }));
      expect(updateProfile).not.toHaveBeenCalled();
      act(() => { void mockConfirm.mock.calls.at(-1)?.[0].onConfirm(); });
      await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ avatar_url: null }));
      await waitFor(() => expect(mockRefreshUser).toHaveBeenLastCalledWith(expect.objectContaining({ avatar_url: null, avatar_alt: null })));
      expect(screen.getByLabelText('Add a profile photo')).toBeTruthy();
      expect(screen.queryByLabelText('edit.photoDescription')).toBeNull();
      expect(lastGuard()?.isDirty).toBe(false);
    });

    it('keeps the photo on screen when removing it fails', async () => {
      const screen = await open({ avatar_url: '/uploads/a.jpg' });
      (updateProfile as jest.Mock).mockRejectedValueOnce(new Error('offline'));
      fireEvent.press(screen.getByLabelText('Change profile photo'));
      fireEvent.press(screen.getByText('Remove photo'));
      await waitFor(() => expect(toast()).toHaveBeenCalledWith(expect.objectContaining({ title: 'edit.removePhotoFailed' })));
      expect(screen.getByLabelText('Change profile photo')).toBeTruthy();
    });

    it.each([[true, 1], [false, 0]])('after leaving mid-upload, the app gets the member as the server now has them, in the same session only: %s', async (isSame, calls) => {
      let finish!: (value: unknown) => void;
      (updateAvatar as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      const screen = await open();
      fireEvent.press(screen.getByLabelText('Add a profile photo'));
      await waitFor(() => expect(updateAvatar).toHaveBeenCalled());
      screen.unmount();
      mockRefreshUser.mockClear();
      mockIsSameSession.mockReturnValue(isSame);
      // Saved elsewhere while the upload ran: this page's older copy must not undo it.
      (getMe as jest.Mock).mockResolvedValue({ data: { ...defaultProfileResponse.data, location: 'Cork', avatar_url: '/uploads/new.jpg' } });
      await act(async () => finish({ data: { avatar_url: '/uploads/new.jpg' } }));
      expect(mockRefreshUser).toHaveBeenCalledTimes(calls);
      if (isSame) expect(mockRefreshUser).toHaveBeenCalledWith(expect.objectContaining({ location: 'Cork', avatar_url: '/uploads/new.jpg' }));
    });
  });

  it('does not start again for nobody when the session ends', async () => {
    const screen = await open();
    jest.mocked(getMe).mockClear();
    mockUser = null as never;
    screen.rerender(<EditProfileScreen />);
    await act(async () => {});
    expect(getMe).not.toHaveBeenCalled();
    expect(screen.queryByText('Save Changes')).toBeNull();
  });

  it('offers the organisation name only to an organisation', async () => {
    const person = await open();
    expect(person.queryByLabelText('Organisation name')).toBeNull();
    person.unmount();
    jest.mocked(storage.setJson).mockClear();
    const organisation = await open({ profile_type: 'organisation', organization_name: 'Larkbridge Library' });
    expect(organisation.getByLabelText('Organisation name').props.value).toBe('Larkbridge Library');
  });

  it('goes to the profile tab when there is no page to go back to', async () => {
    const { router } = require('expo-router');
    router.canGoBack.mockReturnValueOnce(false);
    const screen = await open();
    reply({ first_name: 'Janet' });
    fireEvent.changeText(screen.getByLabelText('First Name'), 'Janet');
    fireEvent.press(screen.getByText('Save Changes'));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/profile'));
  });
});
