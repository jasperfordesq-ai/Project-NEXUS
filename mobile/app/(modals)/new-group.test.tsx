// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockCreateGroup = jest.fn().mockResolvedValue({ data: { id: 484 } });
const mockGetGroup = jest.fn();
const mockGetGroupFormCapabilities = jest.fn();
const mockUpdateGroup = jest.fn();
const mockUploadGroupImage = jest.fn();
const mockDeleteGroupImage = jest.fn();
const mockUpdateGroupImageDescription = jest.fn();
let mockCanGoBack = true;
let mockFederationOn = true;
const mockReserveGroupCreationOperation = jest.fn();
const mockCompleteGroupCreationOperation = jest.fn();
const mockLaunchImageLibraryAsync = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockConfirm = jest.fn();
const mockNavListeners: Record<string, (e: unknown) => void> = {};
const mockNavDispatch = jest.fn();
let mockSearchParams: Record<string, string | undefined> = {};

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: {
    replace: (...args: unknown[]) => mockReplace(...args),
    back: (...args: unknown[]) => mockBack(...args),
    canGoBack: () => mockCanGoBack,
  },
  useLocalSearchParams: () => mockSearchParams,
  useNavigation: () => ({
    addListener: (event: string, handler: (e: unknown) => void) => {
      mockNavListeners[event] = handler;
      return () => { delete mockNavListeners[event]; };
    },
    dispatch: (...args: unknown[]) => mockNavDispatch(...args),
  }),
}));
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({ confirm: (...args: unknown[]) => mockConfirm(...args), confirmDialog: null }),
}));
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'create.loadFailedTitle': "Couldn't open this group",
        'create.loadFailed': 'Could not load group.',
        'create.unsavedTitle': 'Discard this group?',
        'create.unsavedMessage': 'You have unsaved details.',
        'create.discard': 'Discard',
        'create.failedTitle': 'Group not created',
        'common:buttons.retry': 'Retry',
        'common:buttons.cancel': 'Cancel',
        'create.title': 'Create Group',
        'create.editTitle': 'Edit Group',
        'create.nameLabel': 'Group name',
        'create.namePlaceholder': 'Name your group',
        'create.descriptionLabel': 'Description',
        'create.descriptionPlaceholder': 'What is this group for?',
        'create.imageLabel': 'Group image',
        'create.addImage': 'Add image',
        'create.replaceImage': 'Replace image',
        'create.removeImage': 'Remove',
        'create.imageTypeError': 'Choose a JPEG, PNG, WebP, or GIF image.',
        'create.imageSizeError': 'Choose an image under 5 MB.',
        'create.imagePickFailedTitle': 'Image not selected',
        'create.imagePickFailedDescription': 'We could not open your photo library.',
        'create.imageUploadFailedTitle': 'Group saved',
        'create.imageUploadFailedDescription': 'The group was saved, but the image could not be uploaded.',
        'create.locationLabel': 'Location',
        'create.locationPlaceholder': 'Optional place or area',
        'create.templateLabel': 'Group template',
        'create.parentLabel': 'Parent group',
        'create.parentHint': 'Place this group inside another group you manage.',
        'create.parentSelected': `Selected: ${String(options?.name ?? '')}`,
        'create.parentSearchLabel': 'Search parent groups',
        'create.parentSearchPlaceholder': 'Search groups you manage',
        'create.noParent': 'No parent group',
        'create.parentEmpty': 'No matching parent groups.',
        'create.visibilityLabel': 'Visibility',
        'create.federated': 'List in federation',
        'create.reviewTitle': 'Ready to publish?',
        'create.editReviewTitle': 'Ready to save?',
        'create.reviewSubtitle': 'Check first.',
        'create.submit': 'Create group',
        'create.updateSubmit': 'Update group',
        'create.validationTitle': 'Check group details',
        public: 'Public',
        private: 'Private',
        secret: 'Secret',
        'create.visibilityHelp.public': 'Everyone can join.',
        'create.visibilityHelp.private': 'You approve who joins.',
        'create.visibilityHelp.secret': 'Only members can see it.',
        'create.nameRequired': 'Enter a name for the group.',
        'create.descriptionRequired': 'Say what the group is for.',
        'create.nameLengthMin': `Use at least ${String(options?.min)} characters for the name.`,
        'create.descriptionLengthMin': `Use at least ${String(options?.min)} characters for the description.`,
        'create.descriptionLengthMax': `Use no more than ${String(options?.max)} characters for the description.`,
        'create.notAllowedTitle': 'You cannot create a group here',
        'create.sentForApprovalTitle': 'Sent for approval',
        'create.sentForApproval': 'The admins check new groups.',
        'create.editReviewSubtitle': 'Your changes show as soon as you save them.',
        'common:back': 'Back',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: (key: string) => key !== 'federation' || mockFederationOn, hasModule: () => true }), usePrimaryColor: () => '#6366f1' }));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    error: '#dc2626',
    surface: '#f8fafc',
  }),
}));
jest.mock('@/lib/api/groups', () => ({
  createGroup: (...args: unknown[]) => mockCreateGroup(...args),
  getGroup: (...args: unknown[]) => mockGetGroup(...args),
  getGroupFormCapabilities: (...args: unknown[]) => mockGetGroupFormCapabilities(...args),
  updateGroup: (...args: unknown[]) => mockUpdateGroup(...args),
  uploadGroupImage: (...args: unknown[]) => mockUploadGroupImage(...args),
  deleteGroupImage: (...args: unknown[]) => mockDeleteGroupImage(...args),
  updateGroupImageDescription: (...args: unknown[]) => mockUpdateGroupImageDescription(...args),
}));
jest.mock('@/lib/groupCreationOperation', () => ({
  reserveGroupCreationOperation: (...args: unknown[]) => mockReserveGroupCreationOperation(...args),
  completeGroupCreationOperation: (...args: unknown[]) => mockCompleteGroupCreationOperation(...args),
}));
jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('expo-image', () => ({ Image: 'View' }));
jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchImageLibraryAsync(...args),
}));
jest.mock('@/components/ui/AppTopBar', () => 'View');
jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});
jest.mock('@/components/ui/FormActionFooter', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return function MockFormActionFooter({ subtitle, submitLabel, isDisabled, onSubmit }: { subtitle: string; submitLabel: string; isDisabled?: boolean; onSubmit: () => void }) {
    return (
      <View>
        <Text>{subtitle}</Text>
        <Pressable accessibilityRole="button" testID="footer-submit" accessibilityState={{ disabled: !!isDisabled }} onPress={onSubmit}>
          <Text>{submitLabel}</Text>
        </Pressable>
      </View>
    );
  };
});
jest.mock('heroui-native', () => {
  const React = require('react');
  const { Pressable, Text, TextInput, View } = require('react-native');
  const Button = ({ children, onPress, accessibilityLabel, accessibilityState }: { children: React.ReactNode; onPress?: () => void; accessibilityLabel?: string; accessibilityState?: Record<string, unknown> }) => (
    <Pressable onPress={onPress} accessibilityLabel={accessibilityLabel} accessibilityState={accessibilityState}>
      <View>{children}</View>
    </Pressable>
  );
  Button.Label = ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>;
  const Card = ({ children }: { children: React.ReactNode }) => <View>{children}</View>;
  Card.Body = ({ children }: { children: React.ReactNode }) => <View>{children}</View>;
  return {
    Button,
    Card,
    Text,
    TextField: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    Label: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
    Input: React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => <TextInput ref={ref} {...props} />),
    FieldError: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
    TextArea: React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => <TextInput ref={ref} {...props} />),
    PressableFeedback: ({ children, ...props }: { children: React.ReactNode }) => <Pressable {...props}>{children}</Pressable>,
    Switch: ({ isSelected, onSelectedChange, accessibilityLabel }: { isSelected: boolean; onSelectedChange: (value: boolean) => void; accessibilityLabel?: string }) => (
      <Pressable accessibilityRole="switch" accessibilityLabel={accessibilityLabel} accessibilityState={{ checked: isSelected }} onPress={() => onSelectedChange(!isSelected)} />
    ),
  };
});

import NewGroupRoute from './new-group';
import { useAppToast } from '@/components/ui/AppToast';
import { ApiResponseError } from '@/lib/api/client';
import { groupsListVersion } from '@/lib/groups/listVersion';
import { firePreventedRemoval, isGuardArmed } from '@/lib/test/unsavedGuardHarness';

const showToast = useAppToast().show as jest.Mock;

describe('NewGroupRoute', () => {
  beforeEach(() => {
    mockCreateGroup.mockClear();
    mockGetGroup.mockReset();
    mockGetGroupFormCapabilities.mockReset().mockResolvedValue({ templates: [], parentCandidates: [], canSelectParent: false });
    mockUpdateGroup.mockReset();
    mockUpdateGroup.mockResolvedValue({ data: { id: 484 } });
    mockUploadGroupImage.mockReset().mockResolvedValue({ data: { image_url: '/uploads/groups/group.jpg' } });
    mockDeleteGroupImage.mockReset().mockResolvedValue(undefined);
    mockUpdateGroupImageDescription.mockReset().mockResolvedValue({});
    mockCanGoBack = true;
    mockFederationOn = true;
    mockReserveGroupCreationOperation.mockReset().mockResolvedValue({
      storageKey: 'nexus_group_creation_hash', key: 'mobile-group-create-stable', createdAt: 1,
    });
    mockCompleteGroupCreationOperation.mockReset().mockResolvedValue(undefined);
    mockLaunchImageLibraryAsync.mockReset().mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///tmp/group.jpg', mimeType: 'image/jpeg', fileSize: 1024 }],
    });
    mockReplace.mockClear();
    mockBack.mockClear();
    mockConfirm.mockClear();
    mockNavDispatch.mockClear();
    Object.keys(mockNavListeners).forEach((key) => { delete mockNavListeners[key]; });
    mockSearchParams = {};
    showToast.mockClear();
  });

  it('keeps the native create group frame full height with an explicit background', () => {
    const { getByTestId } = render(<NewGroupRoute />);
    const screen = getByTestId('new-group-screen');
    const scroll = getByTestId('new-group-scroll');

    expect(screen.props.style).toEqual(expect.objectContaining({
      flex: 1,
      backgroundColor: '#ffffff',
    }));
    expect(scroll.props.style).toEqual(expect.objectContaining({
      flex: 1,
      backgroundColor: '#ffffff',
    }));
    expect(scroll.props.contentContainerStyle).toEqual(expect.objectContaining({
      flexGrow: 1,
      backgroundColor: '#ffffff',
      paddingBottom: 120,
    }));
  });

  it('says beside the box what is missing, instead of in a message that disappears', async () => {
    const { getByPlaceholderText, getByText, queryByText } = render(<NewGroupRoute />);

    fireEvent.press(getByText('Create group'));
    expect(getByText('Enter a name for the group.')).toBeTruthy();
    expect(getByText('Say what the group is for.')).toBeTruthy();
    expect(showToast).not.toHaveBeenCalled();
    expect(mockCreateGroup).not.toHaveBeenCalled();

    fireEvent.changeText(getByPlaceholderText('Name your group'), 'Repair club');
    expect(queryByText('Enter a name for the group.')).toBeNull();
    expect(getByText('Say what the group is for.')).toBeTruthy();
  });

  it("checks lengths against the community's own limits", async () => {
    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [], parentCandidates: [], canSelectParent: false,
      limits: { name_min: 4, name_max: 255, description_min: 30, description_max: 60 },
    });
    const { getByPlaceholderText, getByText } = render(<NewGroupRoute />);
    await act(async () => {});

    fireEvent.changeText(getByPlaceholderText('Name your group'), 'Go');
    fireEvent.changeText(getByPlaceholderText('What is this group for?'), 'Too short.');
    fireEvent.press(getByText('Create group'));
    expect(getByText('Use at least 4 characters for the name.')).toBeTruthy();
    expect(getByText('Use at least 30 characters for the description.')).toBeTruthy();

    fireEvent.changeText(getByPlaceholderText('What is this group for?'), 'x'.repeat(61));
    fireEvent.press(getByText('Create group'));
    expect(getByText('Use no more than 60 characters for the description.')).toBeTruthy();
    expect(mockCreateGroup).not.toHaveBeenCalled();
  });

  it('leaves the lengths to the server when it has not said what they are, and shows its answer in the box', async () => {
    mockCreateGroup.mockRejectedValueOnce(new ApiResponseError(422, 'A longer description is needed.', undefined, 'VALIDATION_ERROR', 'description'));
    const { getByPlaceholderText, getByText } = render(<NewGroupRoute />);

    fireEvent.changeText(getByPlaceholderText('Name your group'), 'Repair club');
    fireEvent.changeText(getByPlaceholderText('What is this group for?'), 'Too short.');
    fireEvent.press(getByText('Create group'));

    await waitFor(() => expect(getByText('A longer description is needed.')).toBeTruthy());
    expect(showToast).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('creates a public group shown to partner communities', async () => {
    const listVersion = groupsListVersion();
    const { getByLabelText, getByPlaceholderText, getByText } = render(<NewGroupRoute />);

    fireEvent.changeText(getByPlaceholderText('Name your group'), 'Repair club');
    fireEvent.changeText(getByPlaceholderText('What is this group for?'), 'A group for sharing repair skills and local mending sessions.');
    fireEvent.changeText(getByPlaceholderText('Optional place or area'), 'Community hall');
    fireEvent.press(getByLabelText('List in federation'));
    fireEvent.press(getByText('Create group'));

    await waitFor(() => {
      expect(mockCreateGroup).toHaveBeenCalledWith({
        name: 'Repair club',
        description: 'A group for sharing repair skills and local mending sessions.',
        visibility: 'public',
        location: 'Community hall',
        federated_visibility: 'listed',
      }, 'mobile-group-create-stable');
    });
    expect(mockReserveGroupCreationOperation).toHaveBeenCalledWith(expect.stringContaining('"name":"Repair club"'));
    expect(mockCompleteGroupCreationOperation).toHaveBeenCalledWith(expect.objectContaining({ key: 'mobile-group-create-stable' }));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/group-detail', params: { id: '484' } }));
    expect(groupsListVersion()).toBeGreaterThan(listVersion);
  });

  it('offers partner communities only for a public group, and only where the community works with others', () => {
    const screen = render(<NewGroupRoute />);
    expect(screen.getByLabelText('List in federation')).toBeTruthy();
    fireEvent.press(screen.getByText('Private'));
    expect(screen.queryByLabelText('List in federation')).toBeNull();
    screen.unmount();

    mockFederationOn = false;
    expect(render(<NewGroupRoute />).queryByLabelText('List in federation')).toBeNull();
  });

  it('offers only the privacy the community allows, with what each one means', async () => {
    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [], parentCandidates: [], canSelectParent: false, allowedVisibility: ['public', 'private', 'secret'],
    });
    const all = render(<NewGroupRoute />);
    await waitFor(() => expect(all.getByLabelText('Secret. Only members can see it.')).toBeTruthy());
    fireEvent.press(all.getByText('Secret'));
    fillValidGroup(all);
    fireEvent.press(all.getByText('Create group'));
    await waitFor(() => expect(mockCreateGroup).toHaveBeenCalledWith(expect.objectContaining({ visibility: 'secret' }), 'mobile-group-create-stable'));
    all.unmount();

    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [], parentCandidates: [], canSelectParent: false, allowedVisibility: ['public'],
    });
    const onlyPublic = render(<NewGroupRoute />);
    await waitFor(() => expect(onlyPublic.queryByText('Private')).toBeNull());
    expect(onlyPublic.queryByText('Visibility')).toBeNull();
  });

  it('explains, instead of showing the form, when the member may not create groups', async () => {
    mockGetGroupFormCapabilities.mockResolvedValue({ templates: [], parentCandidates: [], canSelectParent: false, canCreate: false });
    const screen = render(<NewGroupRoute />);
    await waitFor(() => expect(screen.getByText('You cannot create a group here')).toBeTruthy());
    expect(screen.queryByText('Create group')).toBeNull();
    expect(screen.queryByPlaceholderText('Name your group')).toBeNull();
  });

  it('says a new group was sent for approval when the community checks them first', async () => {
    mockCreateGroup.mockResolvedValueOnce({ data: { id: 484, status: 'pending_review' } });
    const screen = render(<NewGroupRoute />);
    fillValidGroup(screen);
    fireEvent.press(screen.getByText('Create group'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sent for approval' })));
  });

  it('sends the chosen template with its privacy and type, and lets go of it again', async () => {
    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [{ id: 12, name: 'Support circle', default_visibility: 'secret', default_type_id: 4 }],
      parentCandidates: [],
      canSelectParent: false,
      allowedVisibility: ['public', 'private', 'secret'],
      groupTypes: [{ id: 3, name: 'Local hubs', color: null }, { id: 4, name: 'Support groups', color: null }],
    });
    const screen = render(<NewGroupRoute />);
    fireEvent.press(await screen.findByText('Support circle'));
    fillValidGroup(screen);
    fireEvent.press(screen.getByText('Create group'));
    await waitFor(() => expect(mockCreateGroup).toHaveBeenCalledWith(
      expect.objectContaining({ template_id: 12, visibility: 'secret', type_id: 4 }), 'mobile-group-create-stable',
    ));
    screen.unmount();
    mockCreateGroup.mockClear();

    const second = render(<NewGroupRoute />);
    fireEvent.press(await second.findByText('Support circle'));
    fireEvent.press(second.getByText('create.noTemplate'));
    fireEvent.press(second.getByText('Local hubs'));
    fillValidGroup(second);
    fireEvent.press(second.getByText('Create group'));
    await waitFor(() => expect(mockCreateGroup).toHaveBeenCalled());
    expect(mockCreateGroup.mock.calls[0][0]).not.toHaveProperty('template_id');
    expect(mockCreateGroup.mock.calls[0][0]).toHaveProperty('type_id', 3);
  });

  it('says so when the member wants the template without its type', async () => {
    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [{ id: 12, name: 'Support circle', default_visibility: 'public', default_type_id: 4 }],
      parentCandidates: [], canSelectParent: false,
      groupTypes: [{ id: 4, name: 'Support groups', color: null }],
    });
    const screen = render(<NewGroupRoute />);
    fireEvent.press(await screen.findByText('Support circle'));
    fireEvent.press(screen.getByText('create.noType'));
    fillValidGroup(screen);
    fireEvent.press(screen.getByText('Create group'));
    await waitFor(() => expect(mockCreateGroup).toHaveBeenCalledWith(expect.objectContaining({ template_id: 12, type_id: null }), expect.anything()));
  });

  it('ignores a template privacy the community does not allow', async () => {
    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [{ id: 12, name: 'Support circle', default_visibility: 'secret' }],
      parentCandidates: [], canSelectParent: false, allowedVisibility: ['public'],
    });
    const screen = render(<NewGroupRoute />);
    fireEvent.press(await screen.findByText('Support circle'));
    fillValidGroup(screen);
    fireEvent.press(screen.getByText('Create group'));
    await waitFor(() => expect(mockCreateGroup).toHaveBeenCalledWith(expect.objectContaining({ visibility: 'public' }), 'mobile-group-create-stable'));
  });

  it('selects a searchable authorised parent and binds it to the durable create intent', async () => {
    mockGetGroupFormCapabilities.mockResolvedValueOnce({
      templates: [],
      parentCandidates: [
        { id: 21, name: 'Repair network', parent_id: null },
        { id: 22, name: 'Garden network', parent_id: null },
      ],
      canSelectParent: true,
    });
    const screen = render(<NewGroupRoute />);
    await waitFor(() => expect(screen.getByText('Repair network')).toBeTruthy());
    fireEvent.changeText(screen.getByPlaceholderText('Search groups you manage'), 'repair');
    expect(screen.queryByText('Garden network')).toBeNull();
    fireEvent.press(screen.getByText('Repair network'));
    fillValidGroup(screen);
    fireEvent.press(screen.getByText('Create group'));

    await waitFor(() => expect(mockCreateGroup).toHaveBeenCalledWith(
      expect.objectContaining({ parent_id: 21 }),
      'mobile-group-create-stable',
    ));
    expect(mockReserveGroupCreationOperation).toHaveBeenCalledWith(expect.stringContaining('"parent_id":21'));
  });

  it('shows a few parent groups until the member searches', async () => {
    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [], canSelectParent: true,
      parentCandidates: Array.from({ length: 12 }, (_, index) => ({ id: index + 100, name: `Hub ${index + 1}`, parent_id: null })),
    });
    const screen = render(<NewGroupRoute />);
    await waitFor(() => expect(screen.getByText('Hub 5')).toBeTruthy());
    expect(screen.queryByText('Hub 6')).toBeNull();
    expect(screen.getByText('create.parentMore')).toBeTruthy();
    fireEvent.changeText(screen.getByPlaceholderText('Search groups you manage'), 'hub 12');
    expect(screen.getByText('Hub 12')).toBeTruthy();
    expect(screen.queryByText('create.parentMore')).toBeNull();
  });


  it('uploads a selected group image after creating the group', async () => {
    const { findByTestId, getByPlaceholderText, getByText } = render(<NewGroupRoute />);

    fireEvent.changeText(getByPlaceholderText('Name your group'), 'Repair club');
    fireEvent.changeText(getByPlaceholderText('What is this group for?'), 'A group for sharing repair skills and local mending sessions.');
    fireEvent.press(getByText('Add image'));
    fireEvent.changeText(await findByTestId('group-picture-description'), 'Two people mending a lamp');
    fireEvent.press(getByText('Create group'));

    await waitFor(() => {
      expect(mockCreateGroup).toHaveBeenCalled();
    });
    expect(mockUploadGroupImage).toHaveBeenCalledWith(484, 'file:///tmp/group.jpg', { kind: 'avatar', description: 'Two people mending a lamp' });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/group-detail', params: { id: '484' } }));
  });

  it.each(['retry', 'replace', 'continue'])('recovers a failed group image with %s without creating another group', async (action) => {
    mockUploadGroupImage.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: {} });
    const ui = render(<NewGroupRoute />);
    fireEvent.changeText(ui.getByPlaceholderText('Name your group'), 'Repair club');
    fireEvent.changeText(ui.getByPlaceholderText('What is this group for?'), 'A group for sharing repair skills and local mending sessions.');
    fireEvent.press(ui.getByText('Add image'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    fireEvent.press(ui.getByText('Create group'));
    await ui.findByText('mediaRecovery.retry');
    expect(mockReplace).not.toHaveBeenCalled();
    if (action === 'replace') {
      mockLaunchImageLibraryAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/replacement.jpg', mimeType: 'image/jpeg', fileSize: 1024 }] });
      fireEvent.press(ui.getByText('mediaRecovery.choose'));
      await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalledTimes(2));
    }
    fireEvent.press(ui.getByText(action === 'continue' ? 'mediaRecovery.continue' : 'mediaRecovery.retry'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockCreateGroup).toHaveBeenCalledTimes(1);
    expect(mockUploadGroupImage).toHaveBeenCalledTimes(action === 'continue' ? 1 : 2);
    expect(mockUploadGroupImage).toHaveBeenLastCalledWith(484, action === 'replace' ? 'file:///tmp/replacement.jpg' : 'file:///tmp/group.jpg', expect.anything());
  });

  it('does not navigate from an image retry after the recovery screen unmounts', async () => {
    let release!: () => void;
    mockUploadGroupImage.mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
    const ui = render(<NewGroupRoute />);
    fireEvent.changeText(ui.getByPlaceholderText('Name your group'), 'Repair club');
    fireEvent.changeText(ui.getByPlaceholderText('What is this group for?'), 'A group for sharing repair skills and local mending sessions.');
    fireEvent.press(ui.getByText('Add image'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    fireEvent.press(ui.getByText('Create group'));
    fireEvent.press(await ui.findByText('mediaRecovery.retry'));
    await waitFor(() => expect(mockUploadGroupImage).toHaveBeenCalledTimes(2));
    ui.unmount();
    await act(async () => { release(); });
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('loads an existing group and submits updates in edit mode', async () => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockResolvedValue({
      data: {
        id: 9,
        name: 'Garden crew',
        description: 'A group for coordinating seasonal planting and shared gardening days.',
        visibility: 'private',
        location: 'Community garden',
        latitude: 52.1,
        longitude: -6.3,
        federated_visibility: 'listed',
        image_url: '/uploads/groups/existing.jpg',
      },
    });
    mockUpdateGroup.mockResolvedValue({ data: { id: 9 } });

    const { getByDisplayValue, getByLabelText, getByPlaceholderText, getByText } = render(<NewGroupRoute />);

    await waitFor(() => {
      expect(getByDisplayValue('Garden crew')).toBeTruthy();
    });

    expect(mockGetGroupFormCapabilities).toHaveBeenCalled();
    expect(getByDisplayValue('A group for coordinating seasonal planting and shared gardening days.')).toBeTruthy();
    expect(getByDisplayValue('Community garden')).toBeTruthy();

    fireEvent.changeText(getByPlaceholderText('Name your group'), 'Garden exchange');
    fireEvent.changeText(getByPlaceholderText('What is this group for?'), 'A group for coordinating tool swaps, planting help, and shared gardening days.');
    fireEvent.press(getByText('Public'));
    fireEvent.press(getByLabelText('List in federation'));
    fireEvent.press(getByText('Update group'));

    await waitFor(() => {
      expect(mockUpdateGroup).toHaveBeenCalledWith(9, {
        name: 'Garden exchange',
        description: 'A group for coordinating tool swaps, planting help, and shared gardening days.',
        visibility: 'public',
        federated_visibility: 'none',
      });
    });
    expect(mockCreateGroup).not.toHaveBeenCalled();
    // Back to the group page that opened the form, not a second copy on top of it.
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockReplace).not.toHaveBeenCalled();
  });

  const secretGroup = {
    id: 9, name: 'Quiet circle', description: 'A place to talk.', visibility: 'secret', location: 'Dublin',
    latitude: 53.3, longitude: -6.2, federated_visibility: 'none', type: { id: 3, name: 'Local hubs', color: null },
  };

  /** 🔴 A typo fixed on the phone used to make a secret group public. */
  it('never changes the privacy of a secret group the member only renamed', async () => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockResolvedValue({ data: secretGroup });
    // Even where the community has since switched private groups off.
    mockGetGroupFormCapabilities.mockResolvedValue({ templates: [], parentCandidates: [], canSelectParent: false, allowedVisibility: ['public'] });
    const screen = render(<NewGroupRoute />);
    await waitFor(() => expect(screen.getByDisplayValue('Quiet circle')).toBeTruthy());

    expect(screen.getByLabelText('Secret. Only members can see it.').props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    fireEvent.changeText(screen.getByPlaceholderText('Name your group'), 'Quiet Circle');
    fireEvent.press(screen.getByText('Update group'));
    await waitFor(() => expect(mockUpdateGroup).toHaveBeenCalledWith(9, { name: 'Quiet Circle' }));
  });

  /** The first save went through, so "private again" is a change even though the form opened on private. */
  it.each([
    ['the picture description then fails', () => mockUpdateGroupImageDescription.mockRejectedValueOnce(new Error('offline'))],
    ['no answer comes back', () => mockUpdateGroup.mockRejectedValueOnce(new Error('offline'))],
  ])('sends the old privacy again after a save where %s', async (_what, fail) => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockResolvedValue({ data: { ...secretGroup, image_url: '/uploads/g.jpg', image_alt: 'A bench' } });
    mockGetGroupFormCapabilities.mockResolvedValue({ templates: [], parentCandidates: [], canSelectParent: false, allowedVisibility: ['public', 'private', 'secret'] });
    fail();
    const screen = render(<NewGroupRoute />);
    fireEvent.changeText(await screen.findByDisplayValue('A bench'), 'A wooden bench');
    fireEvent.press(screen.getByLabelText(/^Public/));
    await act(async () => { fireEvent.press(screen.getByText('Update group')); });
    expect(mockUpdateGroup).toHaveBeenLastCalledWith(9, expect.objectContaining({ visibility: 'public' }));

    fireEvent.press(screen.getByLabelText(/^Secret/));
    await act(async () => { fireEvent.press(screen.getByText('Update group')); });
    expect(mockUpdateGroup).toHaveBeenLastCalledWith(9, expect.objectContaining({ visibility: 'secret' }));
  });

  it('sends a changed location without the old map position', async () => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockResolvedValue({ data: secretGroup });
    const screen = render(<NewGroupRoute />);
    fireEvent.changeText(await screen.findByDisplayValue('Dublin'), 'Cork');
    fireEvent.press(screen.getByText('Update group'));
    await waitFor(() => expect(mockUpdateGroup).toHaveBeenCalledWith(9, { name: 'Quiet circle', location: 'Cork' }));
  });

  it('changes the group type, and talks about an edit', async () => {
    mockSearchParams = { id: '9' };
    mockCanGoBack = false;
    mockGetGroup.mockResolvedValue({ data: secretGroup });
    mockGetGroupFormCapabilities.mockResolvedValue({
      templates: [], parentCandidates: [], canSelectParent: false,
      groupTypes: [{ id: 3, name: 'Local hubs', color: null }, { id: 4, name: 'Support groups', color: null }],
    });
    const screen = render(<NewGroupRoute />);
    fireEvent.press(await screen.findByText('Support groups'));
    expect(screen.getByText('Your changes show as soon as you save them.')).toBeTruthy();
    fireEvent.press(screen.getByText('Update group'));
    await waitFor(() => expect(mockUpdateGroup).toHaveBeenCalledWith(9, { name: 'Quiet circle', type_id: 4 }));
    // Opened from a link, there is nothing to go back to.
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/group-detail', params: { id: '9' } }));
  });

  it('removes a saved picture after asking, and can describe one', async () => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockResolvedValue({ data: { ...secretGroup, image_url: '/uploads/g.jpg', image_alt: 'A bench', cover_image_url: '/uploads/c.jpg', cover_image_alt: 'A garden' } });
    const screen = render(<NewGroupRoute />);
    await waitFor(() => expect(screen.getByDisplayValue('A bench')).toBeTruthy());

    fireEvent.changeText(screen.getByTestId('group-picture-description'), 'A wooden bench');
    fireEvent.press(screen.getByText('Update group'));
    await waitFor(() => expect(mockUpdateGroupImageDescription).toHaveBeenCalledWith(9, 'avatar', 'A wooden bench'));

    fireEvent.press(screen.getByText('Remove'));
    expect(mockDeleteGroupImage).not.toHaveBeenCalled();
    await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(mockDeleteGroupImage).toHaveBeenCalledWith(9, 'avatar');
    // The cover photo is next, with its own description.
    expect(screen.getByDisplayValue('A garden')).toBeTruthy();
    fireEvent.press(screen.getByText('Remove'));
    await act(async () => { await mockConfirm.mock.calls[1][0].onConfirm(); });
    expect(mockDeleteGroupImage).toHaveBeenLastCalledWith(9, 'cover');
    expect(screen.getByText('Add image')).toBeTruthy();
  });

  it('excludes the edited group and its descendants and keeps the parent after a refused edit', async () => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockResolvedValue({
      data: {
        id: 9,
        name: 'Garden crew',
        description: 'A group for coordinating seasonal planting and shared gardening days.',
        visibility: 'public',
        federated_visibility: 'none',
        parent_id: 20,
      },
    });
    mockGetGroupFormCapabilities.mockResolvedValueOnce({
      templates: [],
      parentCandidates: [
        { id: 9, name: 'Garden crew', parent_id: 20 },
        { id: 11, name: 'Child group', parent_id: 9 },
        { id: 12, name: 'Grandchild group', parent_id: 11 },
        { id: 20, name: 'Regional network', parent_id: null },
        { id: 30, name: 'City network', parent_id: null },
      ],
      canSelectParent: true,
    });
    mockUpdateGroup.mockRejectedValueOnce(new Error('Parent changed elsewhere'));
    const screen = render(<NewGroupRoute />);

    await waitFor(() => expect(screen.getByText('Selected: Regional network')).toBeTruthy());
    expect(screen.queryByText('Child group')).toBeNull();
    expect(screen.queryByText('Grandchild group')).toBeNull();
    fireEvent.press(screen.getByText('City network'));
    fireEvent.press(screen.getByText('Update group'));
    await waitFor(() => expect(mockUpdateGroup).toHaveBeenCalledWith(9, expect.objectContaining({ parent_id: 30 })));
    expect(screen.getByText('Selected: City network')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('shows an existing group image and uploads a replacement in edit mode', async () => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockResolvedValue({
      data: {
        id: 9,
        name: 'Garden crew',
        description: 'A group for coordinating seasonal planting and shared gardening days.',
        visibility: 'private',
        location: 'Community garden',
        federated_visibility: 'listed',
        image_url: '/uploads/groups/existing.jpg',
      },
    });
    mockUpdateGroup.mockResolvedValue({ data: { id: 9 } });

    const { getByTestId, getByText } = render(<NewGroupRoute />);

    await waitFor(() => expect(getByText('Replace image')).toBeTruthy());
    fireEvent.press(getByText('Replace image'));
    // Wait for the pick to reach state, not merely for the picker to have been called:
    // the chosen photo is resized before it is stored.
    await waitFor(() => expect(getByTestId('group-picture').props.source.uri).toBe('file:///tmp/group.jpg'));
    fireEvent.press(getByText('Update group'));

    await waitFor(() => expect(mockUpdateGroup).toHaveBeenCalled());
    expect(mockUploadGroupImage).toHaveBeenCalledWith(9, 'file:///tmp/group.jpg', { kind: 'avatar', description: '' });
  });

  function fillValidGroup(screen: ReturnType<typeof render>) {
    fireEvent.changeText(screen.getByPlaceholderText('Name your group'), 'Garden crew');
    fireEvent.changeText(screen.getByPlaceholderText('What is this group for?'), 'A group for coordinating seasonal planting and shared gardening days.');
  }

  /** 🔴 S4-02. A rejected create used to toast for a frame and then leave the form anyway. */
  it('stays on the form with the input intact when the save is rejected', async () => {
    mockCreateGroup.mockRejectedValueOnce(new Error('offline'));
    const screen = render(<NewGroupRoute />);
    fillValidGroup(screen);

    fireEvent.press(screen.getByText('Create group'));
    await waitFor(() => expect(mockCreateGroup).toHaveBeenCalled());
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Garden crew')).toBeTruthy();
  });

  /** 🔴 S4-03. A failed hydration must not leave a live "Update group" over blank fields. */
  it('withholds the form when the group cannot be loaded, offers a retry, and never saves blanks', async () => {
    mockSearchParams = { id: '9' };
    mockGetGroup.mockRejectedValueOnce(new Error('offline'));

    const { getByText, queryByText, getByDisplayValue } = render(<NewGroupRoute />);

    await waitFor(() => expect(getByText("Couldn't open this group")).toBeTruthy());
    expect(queryByText('Update group')).toBeNull();
    expect(mockUpdateGroup).not.toHaveBeenCalled();

    mockGetGroup.mockResolvedValueOnce({ data: { id: 9, name: 'Garden crew', description: 'A group for coordinating seasonal planting and shared gardening days.', visibility: 'public', federated_visibility: 'none' } });
    fireEvent.press(getByText('Retry'));
    await waitFor(() => expect(getByDisplayValue('Garden crew')).toBeTruthy());
    expect(getByText('Update group')).toBeTruthy();
  });

  /** S4-04. Dirty input is guarded on Back / gestures. */
  it('asks before discarding unsaved input', () => {
    const screen = render(<NewGroupRoute />);
    expect(isGuardArmed()).toBe(false);
    fireEvent.changeText(screen.getByPlaceholderText('Name your group'), 'Half-typed');
    expect(isGuardArmed()).toBe(true);

    firePreventedRemoval();
    expect(mockNavDispatch).not.toHaveBeenCalled();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard this group?' }));
  });

  /** S4-22 / S4-26. The selected privacy announces its state. */
  it('marks the selected privacy for assistive technology', () => {
    const { getByLabelText } = render(<NewGroupRoute />);
    const isSelected = (label: string) => getByLabelText(label).props.accessibilityState.selected;
    expect(isSelected('Public. Everyone can join.')).toBe(true);
    expect(isSelected('Private. You approve who joins.')).toBe(false);

    fireEvent.press(getByLabelText('Private. You approve who joins.'));
    expect(isSelected('Private. You approve who joins.')).toBe(true);
    expect(isSelected('Public. Everyone can join.')).toBe(false);
  });
});
