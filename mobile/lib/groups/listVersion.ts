// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

let version = 0;

/**
 * Call after anything that changes what the groups list shows (create, edit, delete, join,
 * leave, request, picture). The list refetches the next time it is opened; without a call it
 * keeps its place.
 */
export function markGroupsChanged(): void {
  version += 1;
}

export function groupsListVersion(): number {
  return version;
}
