// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import ListingForm, { ListingFormPage } from '@/components/listings/ListingForm';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { withRouteGate } from '@/components/withRouteGate';
import { getExchange, type Exchange } from '@/lib/api/exchanges';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTenant } from '@/lib/hooks/useTenant';

/** Loads the listing first, so the form always starts from what is saved. */
function EditExchange({ listingId }: { listingId: number }) {
  const { t } = useTranslation('exchanges');
  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getExchange(listingId),
    [listingId],
    { enabled: listingId > 0 },
  );
  const listing = (data as { data?: Exchange } | null)?.data ?? (data as Exchange | null);
  if (listing) return <ListingForm saved={listing} />;

  return (
    <ListingFormPage title={t('editTitle')}>
      {listingId <= 0 ? (
        <ErrorState title={t('common:errors.notAvailableTitle')} subtitle={t('detail.invalidId')} testID="edit-exchange-invalid" />
      ) : isLoading ? (
        <LoadingSpinner />
      ) : isRefusalStatus(errorStatus) ? (
        // Somebody else's listing, or one that is gone: trying again can never work.
        <ErrorState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="edit-exchange-refused" />
      ) : (
        <ErrorState subtitle={error ?? t('detail.editLoadFailed')} onRetry={refresh} isRetrying={isLoading} />
      )}
    </ListingFormPage>
  );
}

function EditExchangeRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const listingId = typeof id === 'string' && /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) ? Number(id) : 0;
  return (
    <ModalErrorBoundary>
      <EditExchange key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${listingId}`} listingId={listingId} />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(EditExchangeRoute, 'edit-exchange');
