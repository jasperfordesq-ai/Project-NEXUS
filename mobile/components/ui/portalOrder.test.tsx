// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React, { useEffect } from 'react';
import { Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';

const { Portal, PortalHost } = jest.requireActual('../../node_modules/heroui-native/lib/module/primitives/portal/portal.js') as {
  Portal: React.ComponentType<{ name: string; children: React.ReactNode }>;
  PortalHost: React.ComponentType;
};

/**
 * 🔴 Guards our patch to `heroui-native` (patches/heroui-native+1.0.4.patch).
 *
 * The library drew its open sheets as a list without keys. When a menu closed while the sheet it
 * had opened was on its way in, React took the new sheet for the menu and built it again, already
 * open. A sheet only shows itself on going from closed to open, so nothing appeared: "Report" on a
 * member's profile did nothing at all (measured on Android, 2026-12-26).
 */
it('leaves an open sheet alone when the one opened before it goes away', () => {
  const built = jest.fn();
  const Sheet = ({ name }: { name: string }) => {
    useEffect(() => { built(name); }, [name]);
    return <Text>{name}</Text>;
  };
  const Menu = () => <Text>menu</Text>;
  const page = (menu: boolean) => (
    <>
      {menu ? <Portal name="menu"><Menu /></Portal> : null}
      <Portal name="report"><Sheet name="report" /></Portal>
      <PortalHost />
    </>
  );
  const { rerender } = render(page(true));
  expect(screen.getByText('menu')).toBeTruthy();
  rerender(page(false));
  expect(screen.queryByText('menu')).toBeNull();
  expect(screen.getByText('report')).toBeTruthy();
  expect(built).toHaveBeenCalledTimes(1);
});
