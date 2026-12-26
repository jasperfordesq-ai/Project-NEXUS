// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The server's `percentile` is the share scoring LOWER, so 90 means "top 10%". These pages
 * printed it unchanged as "Top 90%". Both rules match the main website.
 */

/** For the "Top N%" wording: never 0, because nobody is in the "top 0%". */
function topPercent(percentile) {
  return Math.min(100, Math.max(1, Math.round(100 - Number(percentile))));
}

/**
 * For a member's score, which is only worth saying in the top half. The server sends exactly
 * 50 when there are too few members to compare. Returns null when there is nothing to say.
 */
function memberTopPercent(percentile) {
  return Number(percentile) > 50 ? topPercent(percentile) : null;
}

module.exports = { topPercent, memberTopPercent };
