// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * PollDetailPage — one poll at /polls/:id. Shared links and every poll
 * notification land here.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import ArrowLeft from 'lucide-react/icons/arrow-left';
import BarChart3 from 'lucide-react/icons/chart-column';
import { useTranslation } from 'react-i18next';
import { EmptyState } from '@/components/feedback';
import { LoadError } from '@/components/feedback/LoadError';
import { PageMeta } from '@/components/seo';
import { CardRowsSkeleton } from '@/components/ui/Skeletons';
import { useAuth, useTenant } from '@/contexts';
import { usePageTitle } from '@/hooks';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { isNotFoundResponse } from '@/lib/not-found';
import { PollCard } from './PollCard';
import { isPoll, type Poll } from './types';
import { usePollActions } from './usePollActions';

type LoadState = 'loading' | 'ready' | 'missing' | 'failed';

export function PollDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { t } = useTranslation('polls');
  const { tenantPath } = useTenant();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [poll, setPoll] = useState<Poll | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const requestRef = useRef<AbortController | null>(null);

  usePageTitle(poll?.question ?? t('page_title'));

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setPoll(null);
    if (!/^[1-9]\d*$/.test(id)) {
      setState('missing');
      return;
    }
    setState('loading');
    try {
      const response = await api.get<Poll>(`/v2/polls/${id}`, { signal: request.signal });
      if (request.signal.aborted) return;
      if (response.success && isPoll(response.data)) {
        setPoll(response.data);
        setState('ready');
      } else {
        setState(isNotFoundResponse(response) ? 'missing' : 'failed');
      }
    } catch (err) {
      if (request.signal.aborted) return;
      logError('Failed to load poll', err);
      setState('failed');
    }
  }, [id]);

  useEffect(() => {
    void load();
    return () => requestRef.current?.abort();
  }, [load]);

  // A slow answer about the poll that was here before must not replace this one.
  const onChange = useCallback((changed: Poll) => {
    if (String(changed.id) === id) setPoll(changed);
  }, [id]);
  const actions = usePollActions({
    onChange,
    onRemove: (pollId) => {
      if (String(pollId) === id) navigate(tenantPath('/polls'), { replace: true });
    },
  });

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageMeta title={poll?.question ?? t('page_meta.title')} noIndex />
      <Link
        to={tenantPath('/polls')}
        className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--color-primary)]"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
        {t('detail.back')}
      </Link>

      {state === 'loading' && (
        <div role="status" aria-label={t('detail.loading')} aria-busy="true">
          <CardRowsSkeleton />
        </div>
      )}
      {state === 'missing' && (
        <EmptyState
          icon={<BarChart3 className="h-12 w-12" aria-hidden="true" />}
          title={t('detail.not_found_title')}
          description={t('detail.not_found_description')}
        />
      )}
      {state === 'failed' && <LoadError title={t('detail.load_failed')} onRetry={load} />}
      {state === 'ready' && poll && (
        <PollCard key={poll.id} poll={poll} currentUserId={user?.id} actions={actions} onChange={onChange} isDetail />
      )}
    </div>
  );
}

export default PollDetailPage;
