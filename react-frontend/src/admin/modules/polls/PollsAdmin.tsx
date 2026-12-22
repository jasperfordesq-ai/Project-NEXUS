// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Admin Polls — every poll in the community, group polls and hidden ones
 * included. Staff can open a poll, close it early or delete it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import BarChart3 from 'lucide-react/icons/chart-column';
import Eye from 'lucide-react/icons/eye';
import Lock from 'lucide-react/icons/lock';
import Trash2 from 'lucide-react/icons/trash-2';
import { useTranslation } from 'react-i18next';
import { Button, Chip, Select, SelectItem } from '@/components/ui';
import { useTenant, useToast } from '@/contexts';
import { usePageTitle } from '@/hooks';
import { api } from '@/lib/api';
import { formatDateValue } from '@/lib/helpers';
import { logError } from '@/lib/logger';
import { ConfirmModal } from '../../components/ConfirmModal';
import { DataTable, type Column } from '../../components/DataTable';
import { PageHeader } from '../../components/PageHeader';

const PAGE_SIZE = 50;
/** Long enough to finish a word before the list is asked for again. */
const SEARCH_DELAY = 300;
const FILTERS = ['all', 'open', 'closed', 'hidden'] as const;
type Filter = (typeof FILTERS)[number];

/** A row of `GET /v2/admin/polls`. */
interface StaffPoll {
  id: number;
  question: string;
  status: 'open' | 'closed';
  options_count: number;
  votes_count: number;
  group_name: string | null;
  is_hidden: boolean;
  is_anonymous: boolean;
  poll_type: 'standard' | 'ranked';
  created_at: string;
  creator: { id: number; name: string } | null;
}

const ACTION_BUTTON = 'h-11 w-11 min-w-11 md:h-9 md:w-9 md:min-w-9';

export function PollsAdmin() {
  const { t } = useTranslation('admin_polls');
  usePageTitle(t('polls.page_title'));
  const toast = useToast();
  const { tenantPath } = useTenant();
  const latest = useRef({ t, toast });
  latest.current = { t, toast };

  const [items, setItems] = useState<StaffPoll[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [confirming, setConfirming] = useState<{ action: 'close' | 'delete'; poll: StaffPoll } | null>(null);
  const [isActing, setIsActing] = useState(false);
  const requestNumber = useRef(0);

  useEffect(() => {
    if (searchText.trim() === search) return;
    const timer = setTimeout(() => {
      setSearch(searchText.trim());
      setPage(1);
    }, SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [searchText, search]);

  const load = useCallback(async () => {
    // Only the newest request may fill the list: a slow answer to an earlier
    // search must not replace the one on screen.
    const request = ++requestNumber.current;
    const isCurrent = () => request === requestNumber.current;
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (search) params.set('search', search);
    if (filter !== 'all') params.set('status', filter);
    try {
      const response = await api.get<StaffPoll[]>(`/v2/admin/polls?${params.toString()}`);
      if (!isCurrent()) return;
      if (response.success && Array.isArray(response.data)) {
        const count = response.meta?.total ?? response.data.length;
        setItems(response.data);
        setTotal(count);
        setLoadError(null);
        // The last row of the last page was deleted.
        if (response.data.length === 0 && page > 1) setPage(Math.max(1, Math.ceil(count / PAGE_SIZE)));
      } else {
        setItems([]);
        setTotal(0);
        // admin-i18n-ignore: localized server message — AdminPollsController refusals (lang/*/api.php)
        setLoadError(response.error || latest.current.t('polls.failed_to_load_polls'));
      }
    } catch (err) {
      if (!isCurrent()) return;
      logError('Failed to load polls', err);
      setItems([]);
      setTotal(0);
      setLoadError(latest.current.t('polls.failed_to_load_polls'));
    }
    setLoading(false);
  }, [page, search, filter]);

  useEffect(() => {
    void load();
    return () => { requestNumber.current += 1; };
  }, [load]);

  const act = async () => {
    if (!confirming) return;
    const { action, poll } = confirming;
    const failed = t(action === 'close' ? 'polls.failed_to_close_poll' : 'polls.failed_to_delete_poll');
    setIsActing(true);
    try {
      const response = action === 'close'
        ? await api.post(`/v2/admin/polls/${poll.id}/close`, {})
        : await api.delete(`/v2/admin/polls/${poll.id}`);
      if (response.success) {
        toast.success(t(action === 'close' ? 'polls.poll_closed_successfully' : 'polls.poll_deleted_successfully'));
      } else {
        // admin-i18n-ignore: localized server message — AdminPollsController refusals (lang/*/api.php)
        toast.error(response.error || failed);
      }
      void load();
    } catch (err) {
      logError(`Failed to ${action} poll`, err);
      toast.error(failed);
    }
    setIsActing(false);
    setConfirming(null);
  };

  const columns: Column<StaffPoll>[] = [
    {
      key: 'question',
      label: t('polls.col_question'),
      isRowHeader: true,
      render: (poll) => (
        <div className="min-w-0 max-w-xs whitespace-normal xl:max-w-md">
          <Link to={tenantPath(`/polls/${poll.id}`)} className="break-words font-medium text-foreground hover:underline">
            {poll.question}
          </Link>
          {(poll.poll_type === 'ranked' || poll.is_anonymous) && (
            <p className="text-xs text-muted">
              {[poll.poll_type === 'ranked' && t('polls.ranked'), poll.is_anonymous && t('polls.anonymous')].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      label: t('polls.col_status'),
      render: (poll) => (
        <div className="flex max-w-40 flex-wrap gap-1">
          <Chip size="sm" variant="soft" color={poll.status === 'open' ? 'success' : 'default'}>
            {t(poll.status === 'open' ? 'polls.status_open' : 'polls.status_closed')}
          </Chip>
          {poll.is_hidden && <Chip size="sm" variant="soft" color="warning">{t('polls.status_hidden')}</Chip>}
        </div>
      ),
    },
    { key: 'votes_count', label: t('polls.col_votes') },
    { key: 'options_count', label: t('polls.col_options'), hideBelow: '2xl', hideInCard: true },
    {
      key: 'creator',
      label: t('polls.col_creator'),
      hideBelow: 'lg',
      render: (poll) => (
        <div className="max-w-40 whitespace-normal break-words">{poll.creator?.name || t('polls.unknown')}</div>
      ),
    },
    {
      key: 'group_name',
      label: t('polls.col_group'),
      hideBelow: 'xl',
      render: (poll) => <div className="max-w-40 whitespace-normal break-words">{poll.group_name ?? '—'}</div>,
    },
    {
      key: 'created_at',
      label: t('polls.col_created'),
      hideBelow: 'xl',
      render: (poll) => formatDateValue(poll.created_at, { dateStyle: 'medium' }),
    },
    {
      key: 'actions',
      label: t('polls.col_actions'),
      isActions: true,
      render: (poll) => (
        <div className="flex gap-1">
          <Button
            as={Link}
            to={tenantPath(`/polls/${poll.id}`)}
            isIconOnly
            variant="tertiary"
            className={ACTION_BUTTON}
            aria-label={t('polls.label_view_poll', { question: poll.question })}
          >
            <Eye size={16} aria-hidden="true" />
          </Button>
          {poll.status === 'open' && (
            <Button
              isIconOnly
              variant="tertiary"
              className={ACTION_BUTTON}
              onPress={() => setConfirming({ action: 'close', poll })}
              aria-label={t('polls.label_close_poll', { question: poll.question })}
            >
              <Lock size={16} aria-hidden="true" />
            </Button>
          )}
          <Button
            isIconOnly
            variant="danger"
            className={ACTION_BUTTON}
            onPress={() => setConfirming({ action: 'delete', poll })}
            aria-label={t('polls.label_delete_poll', { question: poll.question })}
          >
            <Trash2 size={16} aria-hidden="true" />
          </Button>
        </div>
      ),
    },
  ];

  const isClosing = confirming?.action === 'close';

  return (
    <div>
      <PageHeader
        title={t('polls.polls_admin_title')}
        description={t('polls.polls_admin_desc')}
        actions={
          <Chip variant="soft" startContent={<BarChart3 aria-hidden="true" size={14} />}>
            {t('polls.total_count', { count: total })}
          </Chip>
        }
      />

      <DataTable
        columns={columns}
        data={items}
        isLoading={loading}
        mobileCards
        searchPlaceholder={t('polls.search_polls_placeholder')}
        searchValue={searchText}
        onSearch={setSearchText}
        onRefresh={load}
        topContent={
          <Select
            aria-label={t('polls.filter_status')}
            size="sm"
            className="w-full sm:w-52"
            selectedKeys={[filter]}
            onSelectionChange={(keys) => {
              const next = FILTERS.find((key) => key === Array.from(keys)[0]);
              if (!next) return;
              setFilter(next);
              setPage(1);
            }}
          >
            {FILTERS.map((key) => (
              <SelectItem key={key} id={key}>
                {t(key === 'all' ? 'polls.filter_all' : `polls.status_${key}`)}
              </SelectItem>
            ))}
          </Select>
        }
        emptyContent={
          loadError ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-4">
              <p className="text-foreground">{loadError}</p>
              <Button variant="secondary" onPress={() => void load()}>{t('common.retry')}</Button>
            </div>
          ) : t(search || filter !== 'all' ? 'polls.no_matching_polls' : 'polls.no_polls_found')
        }
        totalItems={total}
        page={page}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
      />

      {confirming && (
        <ConfirmModal
          isOpen
          onClose={() => setConfirming(null)}
          onConfirm={act}
          title={t(isClosing ? 'polls.close_poll' : 'polls.delete_poll')}
          message={t(isClosing ? 'polls.confirm_close_poll' : 'polls.confirm_delete_poll')}
          confirmLabel={isClosing ? t('polls.close_poll') : t('common.delete')}
          cancelLabel={t('common.cancel')}
          confirmColor={isClosing ? 'primary' : 'danger'}
          isLoading={isActing}
        >
          <p className="mt-2 break-words font-medium text-foreground">{confirming.poll.question}</p>
        </ConfirmModal>
      )}
    </div>
  );
}

export default PollsAdmin;
