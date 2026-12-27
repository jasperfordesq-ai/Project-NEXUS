// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useTranslation } from 'react-i18next';

import { dayOfInstant, type SendAnswer } from '@/components/jobs/hub/applicationAnswer';
import { AnswerButtons, ApplicationPart, PartText } from '@/components/jobs/hub/ApplicationParts';
import type { useConfirm } from '@/components/ui/useConfirm';
import { acceptOffer, getMyOffers, rejectOffer, type JobApplication, type JobOffer } from '@/lib/api/jobs';
import { parseServerInstant } from '@/lib/feed/feedCard';
import { useTenant } from '@/lib/hooks/useTenant';
import { jobDay } from '@/lib/jobs/dates';
import { offerPayLabel, timeCreditsLabel } from '@/lib/jobs/pay';
import { isActiveApplication } from '@/lib/jobs/state';

interface ApplicationOfferProps {
  application: JobApplication;
  offer: JobOffer;
  title: string;
  busy: string | null;
  send: SendAnswer;
  confirm: ReturnType<typeof useConfirm>['confirm'];
}

/** What is offered, shown before the answer is asked for and kept after it. */
export default function ApplicationOffer({ application, offer, title, busy, send, confirm }: ApplicationOfferProps) {
  const { t } = useTranslation(['jobs', 'common']);
  const { tenant } = useTenant();

  // The server marks an offer as expired only now and then: the date decides.
  const expiresAt = parseServerInstant(offer.expires_at);
  const status = offer.status === 'pending' && expiresAt && expiresAt <= new Date() ? 'expired' : offer.status;
  const waits = status === 'pending' && isActiveApplication(application.status);

  const credits = application.vacancy?.type === 'timebank' ? timeCreditsLabel(application.vacancy.time_credits, t) : null;
  const pay = offerPayLabel(offer, t, tenant?.currency);
  const startDate = jobDay(offer.start_date);
  const answerBy = waits && offer.expires_at ? dayOfInstant(offer.expires_at) : null;

  const accept = () => send({
    name: 'offer-accepted',
    send: () => acceptOffer(offer.id),
    arrived: async () => (await getMyOffers()).some((current) => current.id === offer.id && current.status === 'accepted'),
    change: (current) => ({
      ...current,
      status: 'accepted',
      offer: { ...offer, status: 'accepted' },
      vacancy: { ...current.vacancy, status: 'filled' },
      interview: current.interview && ['proposed', 'accepted'].includes(current.interview.status)
        ? { ...current.interview, status: 'cancelled' } : current.interview,
    }),
    done: t('applications.done.acceptOffer'),
  });
  const decline = () => send({
    name: 'offer-rejected',
    send: () => rejectOffer(offer.id),
    arrived: async () => (await getMyOffers()).some((current) => current.id === offer.id && current.status === 'rejected'),
    change: (current) => ({ ...current, offer: { ...offer, status: 'rejected' } }),
    done: t('applications.done.declineOffer'),
  });

  return (
    <ApplicationPart
      testID={`application-offer-${application.id}`}
      heading={t('applications.offerTitle')}
      status={status}
      label={waits ? t('applications.yourAnswer') : t(`owner.offerStatus.${status}`)}
    >
      {pay ? <PartText strong>{pay}</PartText> : null}
      {credits && waits ? <PartText strong>{t('applications.offerCredits', { credits })}</PartText> : null}
      {credits && status === 'accepted' ? <PartText strong>{t('applications.offerCreditsPaid', { credits })}</PartText> : null}
      {startDate ? <PartText>{t('applicants.startsOn', { date: startDate })}</PartText> : null}
      {answerBy ? <PartText>{t('applicants.answerBy', { date: answerBy })}</PartText> : null}
      {offer.message?.trim() ? <PartText>{offer.message.trim()}</PartText> : null}
      {waits ? (
        <AnswerButtons
          testID={`application-offer-${application.id}`}
          accept={t('applications.accept_offer')}
          decline={t('applications.decline_offer')}
          title={`${t('applications.offerTitle')}, ${title}`}
          busy={busy}
          // Somebody else has the job by now, so the server would refuse.
          onAccept={application.vacancy?.status === 'filled' ? undefined : () => confirm({
            title: t('applications.acceptOfferTitle'),
            message: credits
              ? t('applications.acceptOfferCreditsMessage', { title, credits })
              : t('applications.acceptOfferMessage', { title }),
            confirmLabel: t('applications.accept_offer'),
            cancelLabel: t('common:buttons.cancel'),
            confirmTestID: `application-confirm-accept-offer-${application.id}`,
            onConfirm: accept,
          })}
          onDecline={() => confirm({
            title: t('applications.declineOfferTitle'),
            message: t('applications.declineOfferMessage', { title }),
            confirmLabel: t('applications.decline_offer'),
            cancelLabel: t('common:buttons.cancel'),
            variant: 'danger',
            confirmTestID: `application-confirm-decline-offer-${application.id}`,
            onConfirm: decline,
          })}
        />
      ) : null}
    </ApplicationPart>
  );
}
