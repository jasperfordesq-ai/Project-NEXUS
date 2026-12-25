// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import { contrastRatio } from '@/lib/utils/color';

let mockScheme = 'dark';
const mockBrand = '#be123c';
jest.mock('@/lib/theme/themeStore', () => ({
  themeStore: { subscribe: () => () => {}, getSnapshot: () => mockScheme },
}));
jest.mock('@/lib/context/TenantContext', () => ({ useOptionalPrimaryColor: () => mockBrand }));
jest.mock('@expo/vector-icons/Ionicons', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return Object.assign(
    ({ name, color }: { name: string; color?: string }) => <MockText testID={`icon-${name}`} style={{ color }} />,
    { glyphMap: {} },
  );
});

import { Ionicons } from './Icon';
import { Button } from './NativeButton';

/** HeroUI's `bg-default` in dark mode. */
const DARK_GREY = '#27272A';
const colourOf = (element: { props: { style?: unknown } }) =>
  (StyleSheet.flatten(element.props.style as never) as { color?: string } | undefined)?.color;

function show(variant: 'primary' | 'secondary' | 'tertiary' | 'ghost') {
  render(
    <Button variant={variant}>
      <Ionicons name="share" color={mockBrand} />
      <Button.Label>Share</Button.Label>
    </Button>,
  );
  return { label: colourOf(screen.getByText('Share')), icon: colourOf(screen.getByTestId('icon-share')) };
}

describe('a grey button', () => {
  beforeEach(() => { mockScheme = 'dark'; });

  it('🔴 has a label and an icon that can be read in dark mode, in one colour', () => {
    const { label, icon } = show('secondary');
    expect(contrastRatio(label!, DARK_GREY)).toBeGreaterThanOrEqual(4.5);
    expect(icon).toBe(label);
  });

  it('does the same for a button whose words are plain text', () => {
    render(<Button variant="secondary">Share</Button>);
    expect(contrastRatio(colourOf(screen.getByText('Share'))!, DARK_GREY)).toBeGreaterThanOrEqual(4.5);
  });

  it('lifts a label that a screen painted in the brand colour, and leaves any other colour alone', () => {
    render(
      <Button variant="secondary">
        <Button.Label style={{ color: mockBrand.toUpperCase() }}>Chosen</Button.Label>
        <Button.Label style={{ color: '#ffffff' }}>White</Button.Label>
        <Ionicons name="flag" color="#ff0000" />
      </Button>,
    );
    expect(contrastRatio(colourOf(screen.getByText('Chosen'))!, DARK_GREY)).toBeGreaterThanOrEqual(4.5);
    expect(colourOf(screen.getByText('White'))).toBe('#ffffff');
    expect(colourOf(screen.getByTestId('icon-flag'))).toBe('#ff0000');
  });

  it('leaves the white label of the other grey button, and lifts the icon beside it', () => {
    const { label, icon } = show('tertiary');
    expect(label).toBeUndefined();
    expect(contrastRatio(icon!, DARK_GREY)).toBeGreaterThanOrEqual(4.5);
  });

  it('is untouched in light mode', () => {
    mockScheme = 'light';
    expect(show('secondary')).toEqual({ label: undefined, icon: mockBrand });
  });

  it('sets no label colour on the other buttons, and still lifts a brand-coloured icon on them', () => {
    for (const variant of ['ghost', 'primary'] as const) {
      const { label, icon } = show(variant);
      expect(label).toBeUndefined();
      expect(contrastRatio(icon!, DARK_GREY)).toBeGreaterThanOrEqual(4.5);
      screen.unmount();
    }
  });

  it('lifts the words of a chosen tab that a screen painted in the brand colour', () => {
    render(<Button variant="primary"><Button.Label style={{ color: mockBrand }}>Overview</Button.Label></Button>);
    expect(contrastRatio(colourOf(screen.getByText('Overview'))!, DARK_GREY)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('a brand-coloured icon anywhere else', () => {
  it('can be read in dark mode', () => {
    mockScheme = 'dark';
    render(<Text><Ionicons name="star" color={mockBrand} /></Text>);
    expect(contrastRatio(colourOf(screen.getByTestId('icon-star'))!, DARK_GREY)).toBeGreaterThanOrEqual(4.5);
  });

  it('is the brand colour in light mode, and any other colour is left alone in both', () => {
    mockScheme = 'light';
    render(<Text><Ionicons name="star" color={mockBrand} /></Text>);
    expect(colourOf(screen.getByTestId('icon-star'))).toBe(mockBrand);
    screen.unmount();
    mockScheme = 'dark';
    render(<Text><Ionicons name="star" color="#22c55e" /></Text>);
    expect(colourOf(screen.getByTestId('icon-star'))).toBe('#22c55e');
  });
});
