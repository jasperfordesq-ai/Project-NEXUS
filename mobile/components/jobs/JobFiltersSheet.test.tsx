// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React, { useState } from 'react';
import { Text } from 'react-native';
import i18n from 'i18next';
import { fireEvent, render } from '@testing-library/react-native';

import enJobs from '@/locales/en/jobs.json';
import type { JobConfig } from '@/lib/api/tenant';
import { NO_JOB_FILTERS } from '@/lib/jobs/filters';

let mockConfig: JobConfig = {};
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank', job_config: mockConfig }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));

jest.mock('@/components/ui/BottomSheet', () => {
  const { View } = require('react-native');
  return ({ children, visible, footer }: { children: React.ReactNode; visible: boolean; footer: React.ReactNode }) => (
    visible ? <View>{children}{footer}</View> : null
  );
});

import JobFiltersSheet from './JobFiltersSheet';

function Screen({ onClose = () => undefined }: { onClose?: () => void }) {
  const [filters, setFilters] = useState(NO_JOB_FILTERS);
  return (
    <>
      <Text testID="chosen">{JSON.stringify(filters)}</Text>
      <JobFiltersSheet visible onClose={onClose} filters={filters} onChange={setFilters} onClear={() => setFilters(NO_JOB_FILTERS)} />
    </>
  );
}
const chosen = (ui: ReturnType<typeof render>) => JSON.parse(ui.getByTestId('chosen').props.children as string);
const isSelected = (ui: ReturnType<typeof render>, id: string) => ui.getByTestId(id).props.accessibilityState.selected;

beforeAll(() => { i18n.addResourceBundle('en', 'jobs', enJobs, true, true); });
beforeEach(() => { mockConfig = {}; });

it('takes each choice at once, shows it as chosen, and clears them all', () => {
  const onClose = jest.fn();
  const ui = render(<Screen onClose={onClose} />);
  expect(ui.queryByTestId('job-filters-clear')).toBeNull();
  expect(isSelected(ui, 'job-place-any')).toBe(true);

  for (const id of ['job-type-paid', 'job-commitment-part_time', 'job-place-remote', 'job-sort-salary_desc']) {
    fireEvent.press(ui.getByTestId(id));
    expect(isSelected(ui, id)).toBe(true);
  }
  expect(chosen(ui)).toEqual({ type: 'paid', commitment: 'part_time', remoteOnly: true, sort: 'salary_desc' });
  expect(onClose).not.toHaveBeenCalled();

  fireEvent.press(ui.getByTestId('job-filters-clear'));
  expect(chosen(ui)).toEqual(NO_JOB_FILTERS);
  expect(isSelected(ui, 'job-sort-newest')).toBe(true);
  fireEvent.press(ui.getByTestId('job-filters-done'));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('lets go of the order by pay when a kind of job without pay is chosen', () => {
  const ui = render(<Screen />);
  fireEvent.press(ui.getByTestId('job-sort-salary_desc'));
  fireEvent.press(ui.getByTestId('job-type-volunteer'));
  expect(chosen(ui)).toMatchObject({ type: 'volunteer', sort: '' });
  expect(ui.queryByTestId('job-sort-salary_desc')).toBeNull();
});

it('offers only the kinds of job this community posts', () => {
  mockConfig = { 'jobs.allow_paid': false };
  const ui = render(<Screen />);
  expect(ui.queryByTestId('job-type-paid')).toBeNull();
  expect(ui.getByTestId('job-type-timebank')).toBeTruthy();
  expect(ui.queryByTestId('job-sort-salary_desc')).toBeNull();
});

it('does not ask for a kind when there is only one', () => {
  mockConfig = { 'jobs.allow_paid': false, 'jobs.allow_volunteer': false };
  expect(render(<Screen />).queryByTestId('job-type')).toBeNull();
});
