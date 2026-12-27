// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';

const mockWindow = { width: 400, height: 800, scale: 1, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#6366f1' }));

import JobActionBar from './JobActionBar';

const action = (label: string, testID: string) => ({ label, testID, icon: 'create-outline' as const, onPress: jest.fn() });
const sideBySide = (label: string, fontScale: number, width = 400) => {
  Object.assign(mockWindow, { fontScale, width });
  const screen = render(<JobActionBar main={action(label, 'main')} second={action('Edit', 'second')} />);
  return StyleSheet.flatten(screen.getByTestId('main').props.style)?.flex === 1;
};

describe('JobActionBar', () => {
  it('puts two short buttons side by side, and one under the other where their words would break', () => {
    expect(sideBySide('Applicants (3)', 1)).toBe(true);
    expect(sideBySide('Applicants (3)', 2)).toBe(false);
    expect(sideBySide('Applicants (3)', 1, 340)).toBe(false);
    expect(sideBySide('Bewerbungen ansehen (3)', 1)).toBe(false);
  });
});
