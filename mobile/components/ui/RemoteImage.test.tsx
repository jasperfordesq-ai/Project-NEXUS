// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

// The placeholder is hidden from the accessibility tree on purpose, and RNTL skips hidden
// elements by default — hence `includeHiddenElements` on every fallback query below.

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ surface: '#fff', borderSubtle: '#F1F5F9', textMuted: '#64748B' }),
}));

jest.mock('expo-image', () => {
  const React2 = require('react');
  const { View } = require('react-native');
  return {
    Image: (props: Record<string, unknown>) => React2.createElement(View, props),
  };
});

jest.mock('@/components/ui/Icon', () => ({ Ionicons: 'View' }));

import RemoteImage from './RemoteImage';

describe('RemoteImage', () => {
  it('tries a replacement image after the previous URI failed', () => {
    const screen = render(<RemoteImage uri="https://example.test/gone.jpg" testID="photo" />);
    fireEvent(screen.getByTestId('photo'), 'error');
    screen.rerender(<RemoteImage uri="https://example.test/replacement.jpg" testID="photo" />);
    expect(screen.getByTestId('photo').props.source.uri).toBe('https://example.test/replacement.jpg');
  });
  it('asks for a members-only picture with the sign-in it was given', () => {
    const headers = { Authorization: 'Bearer t' };
    const screen = render(<RemoteImage uri="https://example.test/photo.jpg" headers={headers} testID="photo" />);
    expect(screen.getByTestId('photo').props.source).toEqual({ uri: 'https://example.test/photo.jpg', headers });
  });
  it('renders the picture when there is one', () => {
    const { getByTestId, queryByTestId } = render(
      <RemoteImage uri="https://example.test/photo.jpg" testID="listing-photo" style={{ width: 100, height: 100 }} />,
    );

    expect(getByTestId('listing-photo')).toBeTruthy();
    expect(queryByTestId('listing-photo-fallback', { includeHiddenElements: true })).toBeNull();
  });

  it('shows a placeholder rather than nothing when there is no picture', () => {
    const { getByTestId } = render(<RemoteImage uri={null} testID="listing-photo" style={{ width: 100, height: 100 }} />);

    expect(getByTestId('listing-photo-fallback', { includeHiddenElements: true })).toBeTruthy();
  });

  /**
   * 🔴 The reason this component exists. Every remote image in the app was a bare
   * `<Image>` with no `onError` anywhere in the codebase (audit 2026-09-07, A/F-13), so a
   * photo that 404s left a blank rectangle the size of the picture — which reads as a
   * broken screen rather than a missing photo.
   */
  it('falls back to the placeholder when the picture cannot be loaded', () => {
    const { getByTestId, queryByTestId } = render(
      <RemoteImage uri="https://example.test/gone.jpg" testID="listing-photo" style={{ width: 100, height: 100 }} />,
    );

    fireEvent(getByTestId('listing-photo'), 'error', { error: '404' });

    expect(queryByTestId('listing-photo')).toBeNull();
    expect(getByTestId('listing-photo-fallback', { includeHiddenElements: true })).toBeTruthy();
  });

  /**
   * expo-image's `accessible` defaults to false, so a label on its own was never focusable:
   * a screen reader skipped the photo and the description a member wrote was never heard.
   */
  it('makes a labelled picture a screen-reader image that reads its description', () => {
    const { getByTestId } = render(
      <RemoteImage uri="https://example.test/photo.jpg" testID="photo" accessibilityLabel="Raised vegetable beds" />,
    );

    const image = getByTestId('photo');
    expect(image.props.accessible).toBe(true);
    expect(image.props.accessibilityRole).toBe('image');
    expect(image.props.accessibilityLabel).toBe('Raised vegetable beds');
  });

  it('leaves an unlabelled picture out of the screen-reader order', () => {
    const { getByTestId } = render(<RemoteImage uri="https://example.test/photo.jpg" testID="photo" />);

    expect(getByTestId('photo').props.accessible).toBe(false);
  });

  it('hides the placeholder from a screen reader, because it carries no information', () => {
    const { getByTestId } = render(<RemoteImage uri={null} testID="listing-photo" />);

    expect(getByTestId('listing-photo-fallback', { includeHiddenElements: true }).props.accessibilityElementsHidden).toBe(true);
  });
});

// expo-image is not one of Uniwind's own components: a bare `className` on it is ignored on a
// phone, so the picture had no height and was never requested (group gallery, 2026-12-25).
it('gives a picture sized by className to the wrapper that turns it into a size', () => {
  const source = require('fs').readFileSync(require('path').join(__dirname, 'RemoteImage.tsx'), 'utf8');
  expect(source).toContain('withUniwind(Image)');
  expect(source).toMatch(/className \? StyledImage : Image/);
});
