// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { createMockContexts } from '@/test/mock-contexts';

const mockHasFeature = vi.hoisted(() => vi.fn((_feature: string) => true));

vi.mock('@/contexts', () =>
  createMockContexts({
    useTenant: () => ({
      tenant: { id: 2, name: 'Test', slug: 'test' },
      tenantPath: (p: string) => p,
      hasFeature: mockHasFeature,
      hasModule: vi.fn(() => true),
    }),
  }),
);
vi.mock('./pages/BrokerDashboardPage', () => ({ default: () => <p>dashboard page</p> }));
vi.mock('./pages/GroupExchangesPage', () => ({ default: () => <p>group exchanges list</p> }));
vi.mock('./pages/GroupExchangeDetailPage', () => ({ default: () => <p>one group exchange</p> }));

import { BrokerRoutes } from './routes';

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/broker">{BrokerRoutes()}</Route>
      </Routes>
    </MemoryRouter>,
  );

describe('broker group exchange routes', () => {
  beforeEach(() => {
    mockHasFeature.mockImplementation(() => true);
  });

  it.each([
    ['/broker/group-exchanges', 'group exchanges list'],
    ['/broker/group-exchanges/9', 'one group exchange'],
  ])('opens %s with one-to-one exchanges switched off', async (path, text) => {
    mockHasFeature.mockImplementation((f) => f !== 'exchange_workflow');
    open(path);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it.each(['/broker/group-exchanges', '/broker/group-exchanges/9'])(
    'goes back to the dashboard from %s where group exchanges are switched off',
    async (path) => {
      mockHasFeature.mockImplementation((f) => f !== 'group_exchanges');
      open(path);
      expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    },
  );
});
