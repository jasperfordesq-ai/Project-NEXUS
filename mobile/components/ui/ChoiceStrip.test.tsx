// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, render } from '@testing-library/react-native';
import { ScrollView } from 'react-native';

import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';

const NAMES = ['Browse', 'My applications', 'My jobs', 'Saved', 'Alerts'];

function strip(chosen: string) {
  return (
    <ChoiceStrip label="Jobs">
      {NAMES.map((name) => <Choice key={name} label={name} selected={name === chosen} onPress={() => undefined} testID={name} />)}
    </ChoiceStrip>
  );
}

const layout = (x: number, width: number) => ({ nativeEvent: { layout: { x, y: 0, width, height: 48 } } });

describe('ChoiceStrip', () => {
  let scrollTo: jest.Mock;
  beforeEach(() => {
    scrollTo = jest.fn();
    (ScrollView.prototype as unknown as { scrollTo: jest.Mock }).scrollTo = scrollTo;
  });

  function laidOut(chosen: string) {
    const screen = render(strip(chosen));
    const row = screen.UNSAFE_getByType(ScrollView);
    row.instance.scrollTo = scrollTo;
    NAMES.forEach((name, index) => fireEvent(screen.getByTestId(name), 'layout', layout(index * 110, 100)));
    fireEvent(row, 'layout', layout(0, 360));
    return screen;
  }

  it('brings the chosen one into sight when it opens past the edge', () => {
    laidOut('Alerts');
    // 440 + 100 wide, with the 16 on both sides of the row.
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 212, animated: false });
  });

  it('stays where it is when the chosen one can be seen', () => {
    laidOut('My applications');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('goes back when one before the edge is chosen', () => {
    const screen = laidOut('Alerts');
    fireEvent.scroll(screen.UNSAFE_getByType(ScrollView), { nativeEvent: { contentOffset: { x: 212, y: 0 } } });
    screen.rerender(strip('Browse'));
    expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  });
});
