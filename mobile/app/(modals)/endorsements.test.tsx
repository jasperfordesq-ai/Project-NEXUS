// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { render } from '@testing-library/react-native';

const mockRoute = jest.fn((_props: { firstTab: string }) => null);
jest.mock('./skills', () => ({ SkillsRoute: (props: { firstTab: string }) => mockRoute(props) }));

import EndorsementsPage from './endorsements';

// What the page then shows is tested in skills.test.tsx.
it('opens the skills page on who endorsed the member', () => {
  render(<EndorsementsPage />);
  expect(mockRoute).toHaveBeenCalledWith({ firstTab: 'endorsements' });
});
