// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import ModeTabs from './ModeTabs';

it('says which of the two is chosen, and reports the other when pressed', () => {
  const onSelect = jest.fn();
  const ui = render(
    <ModeTabs options={[{ value: 'purchases', label: 'Bought' }, { value: 'sales', label: 'Sold' }]} selected="purchases" onSelect={onSelect} />,
  );
  expect(ui.getByRole('tab', { name: 'Bought' }).props.accessibilityState.selected).toBe(true);
  expect(ui.getByRole('tab', { name: 'Sold' }).props.accessibilityState.selected).toBe(false);
  fireEvent.press(ui.getByText('Sold'));
  expect(onSelect).toHaveBeenCalledWith('sales');
});
