// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';
import { downloadAuthenticatedFile } from '@/lib/volunteering/authenticatedFileDownload';

/**
 * Fetch an applicant's CV as the signed-in employer and hand it to the phone's "open with" sheet.
 * A browser could not open it: the address answers only to a signed-in request.
 */
export async function openApplicationCv(
  applicationId: number,
  filename: string | null | undefined,
  isActive?: () => boolean,
): Promise<void> {
  // Renews an expired session through the ordinary client; the download itself cannot.
  await api.get(`${API_V2}/users/me`);
  await downloadAuthenticatedFile(`${API_V2}/jobs/applications/${applicationId}/cv`, filename?.trim() || 'cv.pdf', {}, { isActive });
}
