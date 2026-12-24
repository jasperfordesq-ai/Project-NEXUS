// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';
import { getRegistrationInfo } from '@/lib/api/auth';
import { useApi } from '@/lib/hooks/useApi';
import { useTenant } from '@/lib/hooks/useTenant';

/**
 * Who may join the community on this phone.
 *
 * 🔴 Sign-up stays while the answer is unknown, and if the request fails: hiding the only
 * route to joining because one call did not come back would be the worse mistake. Only this
 * answer takes it away.
 *
 * Until then the community's own details, loaded when the app opened, say whether to ask for
 * a code. Without them the code box appeared a moment after the form and pushed it down under
 * someone already typing. Their `closed` is not used: they can be hours old.
 *
 * `can_register` alone is not the answer. It is true for an "Invite only" community, because
 * someone with a code can register, and it stays true when there is no room left, because app
 * versions already in the stores read it. Only the answer's `joining` says there is no room.
 */
export function useJoining(enabled = true): {
  joining: 'open' | 'invite_only' | 'closed';
  /** Why nobody can join, in the community's own words when it has some. */
  closedMessage: string;
} {
  const { t } = useTranslation('auth');
  // The answer belongs to one community, so ask again when the phone is switched to another.
  const { tenant, tenantSlug } = useTenant();
  const policy = useApi(() => getRegistrationInfo(), [tenantSlug], { enabled }).data?.data;
  const closed = policy?.can_register === false || policy?.joining === 'closed';
  const needsCode = policy ? policy.requires_invite_code : tenant?.joining === 'invite_only';

  return {
    joining: closed ? 'closed' : needsCode ? 'invite_only' : 'open',
    closedMessage: policy?.message?.trim() || t('login.registrationClosed'),
  };
}
