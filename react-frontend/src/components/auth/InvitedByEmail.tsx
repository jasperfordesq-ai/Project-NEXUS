// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Mail from 'lucide-react/icons/mail';
import { Alert } from '@/components/ui/Alert';
import { useTenant } from '@/contexts/TenantContext';

/**
 * On the sign-up page, for someone an administrator has already added.
 *
 * Their invitation email has a "Set your password" button, so they have an
 * account, and this form can only turn them away: their address is taken, and
 * an invite only community also asks for a code they were never given (joining
 * audit, November 2026).
 *
 * Everyone who opens the page sees the same words, whoever they are, so they
 * give nothing away about which addresses have an account.
 */
export function InvitedByEmail({ needsCode = false }: {
  /** The form below asks for an invite code: say this first, and say it plainly. */
  needsCode?: boolean;
}) {
  const { t } = useTranslation('auth');
  const { tenantPath } = useTenant();
  const chooseYourPassword = (
    <Link
      to={tenantPath('/password/forgot?first=1')}
      className="font-medium text-accent underline underline-offset-4"
    >
      {t('forgot_password.first_title')}
    </Link>
  );

  if (needsCode) {
    return (
      <Alert
        color="primary"
        className="text-left"
        icon={<Mail className="h-5 w-5" aria-hidden="true" />}
        title={t('register.invited_title')}
        description={(
          <span className="flex flex-col items-start gap-2">
            <span>{t('register.invited_body_code')}</span>
            {chooseYourPassword}
          </span>
        )}
      />
    );
  }

  return (
    <p className="mt-3 text-center text-sm text-theme-muted">
      <span className="font-medium">{t('register.invited_title')}</span>{' '}
      <span>{t('register.invited_body')}</span>{' '}
      {chooseYourPassword}
    </p>
  );
}

export default InvitedByEmail;
