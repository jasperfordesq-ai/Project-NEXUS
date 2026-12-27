// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect } from 'react';
import { Text } from 'react-native';
import { act, render } from '@testing-library/react-native';

import { useMarketplaceSave } from './useMarketplaceSave';
import { saveMarketplaceListing } from '@/lib/api/marketplace';

jest.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  return { useAppToast: () => ({ show }) };
});
jest.mock('@/lib/haptics', () => ({ selectionAsync: jest.fn(), notificationAsync: jest.fn(), NotificationFeedbackType: {} }));
jest.mock('@/lib/api/marketplace', () => ({ getMarketplaceListing: jest.fn(), saveMarketplaceListing: jest.fn(), unsaveMarketplaceListing: jest.fn() }));

function SavesAtOnce() {
  const { toggleSave } = useMarketplaceSave();
  useEffect(() => { void toggleSave({ id: 9, is_saved: false }); }, [toggleSave]);
  return null;
}

function Page() {
  const { isSaving } = useMarketplaceSave();
  return <><SavesAtOnce /><Text>{isSaving(9) ? 'saving' : 'ready'}</Text></>;
}

it('does not miss a save that starts or ends while a page is opening', async () => {
  let finish!: () => void;
  jest.mocked(saveMarketplaceListing).mockImplementation(() => new Promise((resolve) => { finish = () => resolve(undefined as never); }));
  // The child's save starts after Page was drawn and before Page listens.
  const ui = render(<Page />);
  expect(ui.getByText('saving')).toBeTruthy();
  await act(async () => finish());
  expect(ui.getByText('ready')).toBeTruthy();
});
