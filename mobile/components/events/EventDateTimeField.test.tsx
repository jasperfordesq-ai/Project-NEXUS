// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return (props: object) => <View {...props} />;
});
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE' }));

import EventDateTimeField from './EventDateTimeField';

const onChange = jest.fn();
const field = (over: object = {}) => render(<EventDateTimeField dateLabel="Start date" timeLabel="Start time" value="2099-01-02T12:30" onChange={onChange} testID="start" {...over} />);
const pick = (screen: ReturnType<typeof render>, type: string, iso?: string) => act(() => {
  screen.getByTestId('start-picker').props.onChange({ type }, iso ? new Date(iso) : undefined);
});

beforeEach(() => onChange.mockReset());

describe('EventDateTimeField', () => {
  it('changes only the part that was asked for', () => {
    const screen = field();
    fireEvent.press(screen.getByTestId('start-date'));
    expect(screen.getByTestId('start-picker').props.mode).toBe('date');
    pick(screen, 'set', '2099-03-05T08:00:00Z');
    expect(onChange).toHaveBeenLastCalledWith('2099-03-05T12:30');

    const other = field();
    fireEvent.press(other.getByTestId('start-time'));
    pick(other, 'set', '1999-03-05T18:45:00Z');
    expect(onChange).toHaveBeenLastCalledWith('2099-01-02T18:45');
  });

  it('keeps the value when the picker is dismissed', () => {
    const screen = field();
    fireEvent.press(screen.getByTestId('start-date'));
    pick(screen, 'dismissed');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('gives a whole day with no time', () => {
    const screen = field({ dateOnly: true, value: '2099-01-02' });
    expect(screen.queryByTestId('start-time')).toBeNull();
    fireEvent.press(screen.getByTestId('start-date'));
    pick(screen, 'set', '2099-03-05T08:00:00Z');
    expect(onChange).toHaveBeenLastCalledWith('2099-03-05');
  });

  it('says what is chosen to a screen reader, and says when nothing is', () => {
    expect(field().getByTestId('start-time').props.accessibilityLabel).toMatch(/^Start time: 12:30/);
    expect(field({ value: '' }).getByTestId('start-date').props.accessibilityLabel).toBe('Start date: Choose');
  });

  it('opens where it is told while nothing is chosen, and not before the first day', () => {
    const screen = field({ value: '', startFrom: '2099-05-06T10:00', firstDay: '2099-05-06' });
    fireEvent.press(screen.getByTestId('start-date'));
    const picker = screen.getByTestId('start-picker').props;
    expect(picker.value.toISOString()).toBe('2099-05-06T10:00:00.000Z');
    expect(picker.minimumDate.toISOString()).toBe('2099-05-06T00:00:00.000Z');
    expect(picker.timeZoneName).toBe('UTC');
  });
});
