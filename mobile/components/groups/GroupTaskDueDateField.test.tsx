// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, render } from '@testing-library/react-native';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee' }));

import GroupTaskDueDateField, { formatDueDay } from './GroupTaskDueDateField';

it('gives the picked day as the server wants it, and can take it away again', () => {
  const onChange = jest.fn();
  const screen = render(<GroupTaskDueDateField value="2027-03-04" onChange={onChange} />);
  fireEvent.press(screen.getByTestId('group-task-due-date'));
  fireEvent(screen.getByTestId('group-task-due-date-picker'), 'change', {
    nativeEvent: { timestamp: new Date(2027, 2, 9, 0, 30).getTime(), utcOffset: 0 },
  });
  expect(onChange).toHaveBeenLastCalledWith('2027-03-09');
  fireEvent.press(screen.getByText('detail.tasks.clearDueDate'));
  expect(onChange).toHaveBeenLastCalledWith('');
});

it('shows the day that was set, wherever the phone is', () => {
  const expected = new Date(2027, 2, 4).toLocaleDateString('en-GB', { day: 'numeric' });
  expect(formatDueDay('2027-03-04')).toMatch(new RegExp(`\\b${expected}\\b`));
  expect(formatDueDay('2027-03-04T00:00:00Z')).toBe(formatDueDay('2027-03-04'));
});

it('shows a date typed by hand in an older version as it was typed', () => {
  expect(formatDueDay('next week')).toBe('next week');
});
