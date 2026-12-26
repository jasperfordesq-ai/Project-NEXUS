// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Group exchanges waiting for a coordinator, and the ones already decided.
 *
 * A group exchange lands here when its organiser, or someone taking part,
 * asked for a coordinator to look over their exchanges. The list never offers
 * Approve: a row opens the exchange, because it has to be read first.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import AlertCircle from 'lucide-react/icons/circle-alert';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import Clock from 'lucide-react/icons/clock';
import Inbox from 'lucide-react/icons/inbox';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import Sparkles from 'lucide-react/icons/sparkles';
import UsersRound from 'lucide-react/icons/users-round';
import XCircle from 'lucide-react/icons/circle-x';
import { usePageTitle } from '@/hooks';
import { useTenant } from '@/contexts';
import { formatServerDateTime, parseServerTimestamp } from '@/lib/serverTime';
import { adminBroker } from '@/admin/api/adminApi';
import { DataTable, type Column } from '@/admin/components';
import type { BrokerGroupExchange, BrokerGroupExchangeView } from '@/admin/api/types';
import { Button, Tab, Tabs } from '@/components/ui';
import { BrokerEmptyState, BrokerPageShell, BrokerSkeleton, BrokerTabCount } from '../components';
import { useBrokerAutoRefresh } from '../useBrokerAutoRefresh';

const PAGE_SIZE = 20;

const VIEWS = ['waiting', 'approved', 'refused'] as const satisfies readonly BrokerGroupExchangeView[];

const VIEW_ICON = { waiting: Clock, approved: CheckCircle, refused: XCircle } as const;

/** The list tab named in the URL; anything else is the waiting list. */
export function readGroupExchangeView(value: string | null): BrokerGroupExchangeView {
  return VIEWS.find((view) => view === value) ?? 'waiting';
}

export default function GroupExchangesPage() {
  const { t } = useTranslation('broker');
  // The kinds are named as members see them.
  const { t: tMember } = useTranslation('group_exchanges');
  usePageTitle(t('group_exchanges.title'));
  const { tenantPath } = useTenant();
  const navigate = useNavigate();

  // The tab is mirrored to the URL so Back from an exchange returns to it.
  const [searchParams, setSearchParams] = useSearchParams();
  const view = readGroupExchangeView(searchParams.get('status'));
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<BrokerGroupExchange[]>([]);
  const [total, setTotal] = useState(0);
  const [waitingCount, setWaitingCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [initialLoad, setInitialLoad] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const setView = (next: BrokerGroupExchangeView) => {
    setPage(1);
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        if (next === 'waiting') params.delete('status');
        else params.set('status', next);
        return params;
      },
      { replace: true },
    );
  };

  // Only the newest answer counts: a slow one for the tab just left must not
  // put its rows under the tab now open.
  const requestRef = useRef(0);

  // `quiet` refreshes keep the rows on screen, and keep them if they fail.
  const load = useCallback(async (quiet = false) => {
    const request = ++requestRef.current;
    if (!quiet) {
      setLoading(true);
      setLoadError(false);
    }
    const [res, waitingRes] = await Promise.all([
      adminBroker.getGroupExchanges({ status: view, page, per_page: PAGE_SIZE }).catch(() => null),
      // The number on the Waiting tab while another tab is open.
      view === 'waiting'
        ? Promise.resolve(null)
        : adminBroker.getGroupExchanges({ status: 'waiting', per_page: 1 }).catch(() => null),
    ]);
    if (request !== requestRef.current) return;

    if (res?.success && Array.isArray(res.data)) {
      const count = Number(res.meta?.total ?? res.data.length);
      if (res.data.length === 0 && count > 0 && page > 1) {
        // Someone else decided the last ones on this page.
        setPage(Math.ceil(count / PAGE_SIZE));
        return;
      }
      setItems(res.data);
      setTotal(count);
      setLoadError(false);
      if (view === 'waiting') setWaitingCount(count);
    } else if (!quiet) {
      setItems([]);
      setTotal(0);
      setLoadError(true);
    }
    if (waitingRes?.success && typeof waitingRes.meta?.total === 'number') setWaitingCount(waitingRes.meta.total);
    setLoading(false);
    setInitialLoad(false);
  }, [view, page]);

  useEffect(() => {
    void load();
  }, [load]);
  useBrokerAutoRefresh(() => void load(true));

  const waitingLabel = (since: string | null) => {
    const date = parseServerTimestamp(since);
    if (!date) return '—';
    const days = Math.floor(Math.max(0, Date.now() - date.getTime()) / 86_400_000);
    return days === 0 ? t('group_exchanges.waiting_today') : t('group_exchanges.waiting_days', { count: days });
  };

  const openExchange = (item: BrokerGroupExchange) =>
    navigate(tenantPath(`/broker/group-exchanges/${item.id}${view === 'waiting' ? '' : `?queue=${view}`}`));

  // Plain text in every cell: the whole row is the link.
  const columns: Column<BrokerGroupExchange>[] = [
    {
      key: 'title',
      label: t('group_exchanges.col_exchange'),
      isRowHeader: true,
      render: (item) => <span className="break-words font-medium text-foreground">{item.title}</span>,
    },
    {
      key: 'organizer_name',
      label: t('group_exchanges.col_organiser'),
      render: (item) => <span className="break-words">{item.organizer_name || t('common.unknown_member')}</span>,
    },
    {
      key: 'people_count',
      label: t('group_exchanges.col_people'),
      render: (item) => <span className="tabular-nums">{item.people_count}</span>,
    },
    {
      // Not the hours: for a workshop or a team the stored number is per person.
      key: 'split_type',
      label: t('group_exchanges.kind_label'),
      render: (item) => (
        <span className="break-words">{tMember(`kinds.${item.split_type}.title`, { defaultValue: item.split_type })}</span>
      ),
    },
    view === 'waiting'
      ? {
          key: 'approval_requested_at',
          label: t('group_exchanges.col_waiting'),
          render: (item) => <span className="tabular-nums">{waitingLabel(item.approval_requested_at)}</span>,
        }
      : {
          key: 'decided_at',
          label: t('group_exchanges.col_decision'),
          render: (item) => (
            <div>
              <p className="font-medium text-foreground">
                {item.decision === 'refused'
                  ? t('dashboard.activity.chip_group_exchange_rejected')
                  : t('dashboard.activity.chip_group_exchange_approved')}
              </p>
              {item.decided_by && (
                <p className="text-xs text-muted">{t('exchanges.detail_history_by', { name: item.decided_by })}</p>
              )}
              <p className="text-xs tabular-nums text-muted">{formatServerDateTime(item.decided_at)}</p>
            </div>
          ),
        },
  ];

  return (
    <BrokerPageShell
      help={{ sectionId: 'broker_group_activities', articleId: 'broker_group_exchange_basics' }}
      title={t('group_exchanges.title')}
      description={t('group_exchanges.description')}
      icon={UsersRound}
      color="accent"
      actions={
        <Button
          variant="tertiary"
          size="sm"
          startContent={<RefreshCw size={16} aria-hidden="true" />}
          onPress={() => void load()}
          isLoading={loading}
        >
          {t('common.refresh')}
        </Button>
      }
      toolbar={
        <div className="flex flex-col gap-2">
          <Tabs
            aria-label={t('group_exchanges.tabs_aria')}
            selectedKey={view}
            onSelectionChange={(key) => setView(readGroupExchangeView(String(key)))}
            variant="underlined"
            size="sm"
          >
            {VIEWS.map((key) => {
              const Icon = VIEW_ICON[key];
              return (
                <Tab
                  key={key}
                  title={
                    <div className="flex items-center gap-2">
                      <Icon size={14} aria-hidden="true" />
                      <span>{t(`group_exchanges.tab_${key}`)}</span>
                      {key === 'waiting' && <BrokerTabCount value={waitingCount} tone="warning" />}
                    </div>
                  }
                />
              );
            })}
          </Tabs>
          {view === 'waiting' && total > 0 && (
            <p className="px-2 pb-1 text-sm leading-6 text-muted">{t('group_exchanges.waiting_hint')}</p>
          )}
        </div>
      }
    >
      {initialLoad ? (
        <BrokerSkeleton variant="table" />
      ) : loadError ? (
        // A failed load must never look like an empty list.
        <BrokerEmptyState
          icon={AlertCircle}
          color="danger"
          title={t('group_exchanges.load_error_title')}
          hint={t('group_exchanges.load_error_hint')}
          action={
            <Button size="sm" variant="danger-soft" onPress={() => void load()}>
              {t('exchanges.retry')}
            </Button>
          }
        />
      ) : (
        <DataTable
          fitToWidth
          mobileCards
          cardsBelow="lg"
          columns={columns}
          data={items}
          isLoading={loading}
          searchable={false}
          totalItems={total}
          page={page}
          pageSize={PAGE_SIZE}
          onPageChange={setPage}
          onRowClick={openExchange}
          emptyContent={
            <BrokerEmptyState
              bare
              icon={view === 'waiting' ? Sparkles : Inbox}
              color={view === 'waiting' ? 'success' : 'neutral'}
              title={t(`group_exchanges.empty_${view}_title`)}
              hint={view === 'waiting' ? t('group_exchanges.empty_waiting_hint') : t('group_exchanges.empty_decided_hint')}
            />
          }
        />
      )}
    </BrokerPageShell>
  );
}
