// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import Input from './Input';
import SearchInput from './SearchInput';
import TextArea from './TextArea';
import { InsideSheetContext } from './sheetText';

/**
 * In a sheet, a field gets its new `value` one step after the member typed. These tests hold the
 * value back to stand in for that step: `rerender` is the moment the sheet catches up.
 */
const FIELDS = {
  Input: (props: { value: string; onChangeText: (value: string) => void }) => <Input testID="field" {...props} />,
  TextArea: (props: { value: string; onChangeText: (value: string) => void }) => <TextArea testID="field" {...props} />,
  SearchInput: (props: { value: string; onChangeText: (value: string) => void }) => (
    <SearchInput testID="field" placeholder="Search" clearLabel="Clear" {...props} />
  ),
};
const shown = () => screen.getByTestId('field').props.value as string;
const type = (text: string) => fireEvent.changeText(screen.getByTestId('field'), text);

describe.each(Object.entries(FIELDS))('%s inside a sheet', (_name, Field) => {
  const onChangeText = jest.fn();
  const field = (value: string, inside = true) => (
    <InsideSheetContext.Provider value={inside}>
      <Field value={value} onChangeText={onChangeText} />
    </InsideSheetContext.Provider>
  );

  beforeEach(() => {
    jest.useFakeTimers();
    onChangeText.mockClear();
  });
  afterEach(() => jest.useRealTimers());

  it('is never set back to the old text while the sheet catches up', () => {
    const { rerender } = render(field('abef'));
    type('abcef');
    expect(shown()).toBe('abcef');
    expect(onChangeText).toHaveBeenCalledWith('abcef');
    type('abcdef');
    // The first letter arrives after the second was typed.
    rerender(field('abcef'));
    expect(shown()).toBe('abcdef');
    rerender(field('abcdef'));
    expect(shown()).toBe('abcdef');
    act(() => { jest.advanceTimersByTime(2000); });
    expect(shown()).toBe('abcdef');
  });

  it('takes text the form puts there: opened for editing, cleared after sending', () => {
    const { rerender } = render(field(''));
    rerender(field('Saved words'));
    expect(shown()).toBe('Saved words');
    type('Saved words!');
    rerender(field('Saved words!'));
    rerender(field(''));
    expect(shown()).toBe('');
  });

  it('takes the form\'s own version of what was typed', () => {
    const { rerender } = render(field(''));
    type('eur');
    rerender(field('EUR'));
    expect(shown()).toBe('EUR');
  });

  it('goes back to the form\'s text when the form does not take a letter', () => {
    render(field('full'));
    type('full+');
    act(() => { jest.advanceTimersByTime(2000); });
    expect(shown()).toBe('full');
  });

  it('takes a text it had before, put back by the form', () => {
    const { rerender } = render(field('a'));
    type('ab');
    rerender(field('ab'));
    rerender(field('a'));
    expect(shown()).toBe('a');
  });

  it('outside a sheet, shows exactly what the form gives it', () => {
    render(field('old', false));
    type('new');
    expect(onChangeText).toHaveBeenCalledWith('new');
    expect(shown()).toBe('old');
  });
});
