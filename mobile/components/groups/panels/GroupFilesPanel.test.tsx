// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, render } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ') }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn(), NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
jest.mock('@/lib/media/pickGroupFile', () => ({ pickGroupFile: jest.fn() }));
jest.mock('@/lib/volunteering/authenticatedFileDownload', () => ({ downloadAuthenticatedFile: jest.fn(), SHARING_UNAVAILABLE: 'x' }));

import { GroupFilesPanel } from './GroupFilesPanel';

const props = {
  groupId: 7, files: [], isLoading: false, hasMore: false, isLoadingMore: false, onLoadMore: jest.fn(),
  canView: true, canManage: false, currentUserId: 4, onRefresh: jest.fn(),
};
const file = { id: 5, file_name: 'Rota.pdf', file_size: 10, file_type: 'application/pdf', uploaded_by: 4, created_at: '2026-06-01T00:00:00Z' } as never;

it('does not call a failed list empty, and tries again', () => {
  const screen = render(<GroupFilesPanel {...props} error="No connection" />);
  expect(screen.queryByText('detail.files.empty')).toBeNull();
  expect(screen.getByText('No connection')).toBeTruthy();
  fireEvent.press(screen.getByText('common:buttons.retry'));
  expect(props.onRefresh).toHaveBeenCalled();
});

it('keeps the files on screen while the list is read again', () => {
  const screen = render(<GroupFilesPanel {...props} files={[file]} isLoading />);
  expect(screen.getByText('Rota.pdf')).toBeTruthy();
});
