// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { SkillsRoute } from './skills';

/** Links about endorsements open the same page on who endorsed the member. */
export default function EndorsementsPage() {
  return <SkillsRoute firstTab="endorsements" />;
}
