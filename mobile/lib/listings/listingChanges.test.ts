// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { announceListingSaved, listingsVersion, markListingsStale, onListingSaved } from './listingChanges';

it('tells an open list which listing was saved, until it stops listening', () => {
  const heard: unknown[] = [];
  const stop = onListingSaved((id, saved) => heard.push([id, saved]));
  announceListingSaved(4, true);
  stop();
  announceListingSaved(4, false);
  expect(heard).toEqual([[4, true]]);
});

it('moves the marker when a listing is made, changed or removed', () => {
  const before = listingsVersion();
  markListingsStale();
  expect(listingsVersion()).not.toBe(before);
});
