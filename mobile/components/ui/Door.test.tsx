// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import Door from './Door';

it('is a button named by its words, tall enough to touch', () => {
  const onPress = jest.fn();
  const ui = render(<Door testID="door" icon="cube-outline" label="My items" onPress={onPress} />);
  const door = ui.getByRole('button', { name: 'My items' });
  expect(StyleSheet.flatten(door.props.style).minHeight).toBeGreaterThanOrEqual(44);
  fireEvent.press(door);
  expect(onPress).toHaveBeenCalledTimes(1);
});

it('keeps its name for a screen reader when only the icon shows', () => {
  const ui = render(<Door testID="door" icon="ellipsis-horizontal" label="More" iconOnly onPress={jest.fn()} />);
  expect(ui.getByRole('button', { name: 'More' })).toBeTruthy();
  expect(ui.queryByText('More')).toBeNull();
});
