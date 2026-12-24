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
 * 🔴 "open" while the answer is unknown, and if the request fails: hiding the only route to
 * joining because one call did not come back would be the worse mistake. Only the server
 * saying so asks for a code or takes sign-up away.
 *
 * `can_register` alone is not the answer. It is true for an "Invite only" community,
 * because someone with a code can register, and app versions already in the stores read it.
 */
export function useJoining(enabled = true): {
  joining: 'open' | 'invite_only' | 'closed';
  /** Why nobody can join, in the community's own words when it has some. */
  closedMessage: string;
} {
  const { t } = useTranslation('auth');
  // The answer belongs to one community, so ask again when the phone is switched to another.
  const { tenantSlug } = useTenant();
  const policy = useApi(() => getRegistrationInfo(), [tenantSlug], { enabled }).data?.data;

  return {
    joining: policy?.can_register === false ? 'closed' : policy?.requires_invite_code ? 'invite_only' : 'open',
    closedMessage: policy?.message?.trim() || t('login.registrationClosed'),
  };
}
