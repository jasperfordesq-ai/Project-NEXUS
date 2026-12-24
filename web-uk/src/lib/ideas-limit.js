// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Ideas per person: empty (no limit), or a whole number of 1 or more that the database can hold. */
function isIdeasLimit(value) {
  return /^(?:[1-9]\d{0,8})?$/.test(String(value ?? '').trim());
}

module.exports = { isIdeasLimit };
