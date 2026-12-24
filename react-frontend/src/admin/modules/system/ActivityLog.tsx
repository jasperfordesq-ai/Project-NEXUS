// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Admin Activity Log
 * Read-only audit trail of admin actions. The server makes the pages and does
 * the searching, so the search box covers the whole log.
 * Parity: PHP AdminController::activityLogs()
 */

import { getFormattingLocale } from '@/lib/helpers';
import { useState, useCallback, useEffect, useRef } from 'react';

import Activity from 'lucide-react/icons/activity';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import SearchX from 'lucide-react/icons/search-x';
import { usePageTitle } from '@/hooks';
import { adminSystem } from '../../api/adminApi';
import { DataTable, type Column } from '../../components/DataTable';
import { PageHeader } from '../../components/PageHeader';
import type { ActivityLogEntry } from '../../api/types';
import { actionWords, useActivityDescription, type Translate } from './activityDescription';
import { activitySearch } from './activitySearch';

import { useTranslation } from 'react-i18next';
import { LoadError } from '@/components/feedback/LoadError';
import { Button, Chip, Avatar } from '@/components/ui';

const PAGE_SIZE = 20;
/** Wait this long after the last keystroke before searching. */
const SEARCH_DELAY_MS = 300;

// ─────────────────────────────────────────────────────────────────────────────
// Action colour mapping
// ─────────────────────────────────────────────────────────────────────────────

const actionColorMap: Record<string, 'success' | 'warning' | 'danger' | 'primary' | 'default' | 'secondary'> = {
  login: 'success',
  logout: 'default',
  create: 'primary',
  update: 'secondary',
  delete: 'danger',
  approve: 'success',
  reject: 'danger',
  suspend: 'warning',
  ban: 'danger',
  reactivate: 'success',
  import: 'primary',
  export: 'primary',
  reset: 'warning',
  transfer: 'secondary',
};


function getActionColor(action: string): 'success' | 'warning' | 'danger' | 'primary' | 'default' | 'secondary' {
  const lower = action.toLowerCase();
  for (const [key, color] of Object.entries(actionColorMap)) {
    if (lower.includes(key)) return color;
  }
  return 'default';
}

// ─────────────────────────────────────────────────────────────────────────────
// Date formatter
// ─────────────────────────────────────────────────────────────────────────────

function formatDate(dateStr: string): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return d.toLocaleDateString(getFormattingLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function ActivityLog() {
  const { t } = useTranslation('admin_system');
  const { t: tNav } = useTranslation('admin_nav');
  usePageTitle(t('system.page_title'));

  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [page, setPage] = useState(1);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  // The actions this community's log holds, as the server last named them.
  const [actionsInLog, setActionsInLog] = useState<string[]>([]);

  const getDescription = useActivityDescription();

  // Typing searches after a short pause rather than on every keystroke.
  useEffect(() => {
    const next = searchText.trim();
    if (next === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(next);
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText, search]);

  const { search: text, actions, except_actions, codes } = activitySearch(search, actionsInLog, t as Translate);

  // Only the newest request may fill the table: a slow answer to an earlier
  // search must not replace the results of the one typed after it.
  const latestRequest = useRef(0);

  const loadData = useCallback(async () => {
    const request = ++latestRequest.current;
    setLoading(true);
    let ok = false;
    try {
      const res = await adminSystem.getActivityLog({ page, limit: PAGE_SIZE, search: text, actions, except_actions, codes });
      if (request !== latestRequest.current) return;
      // The shared api client unwraps the `{ data, meta }` envelope: `res.data`
      // is the bare row array and everything else arrives on `res.meta`.
      const rows = res.data as unknown;
      if (res.success && Array.isArray(rows)) {
        const meta = res.meta as { total?: unknown; actions?: unknown } | undefined;
        setEntries(rows as ActivityLogEntry[]);
        setTotal(typeof meta?.total === 'number' ? meta.total : rows.length);
        // When this changes what the typed words stand for, the page asks again.
        if (Array.isArray(meta?.actions)) setActionsInLog(meta.actions as string[]);
        ok = true;
      }
    } catch {
      // Falls through to the "couldn't load" message below.
    }
    if (request !== latestRequest.current) return;
    if (!ok) {
      setEntries([]);
      setTotal(0);
    }
    setLoadFailed(!ok);
    setLoading(false);
  }, [page, text, actions, except_actions, codes]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const columns: Column<ActivityLogEntry>[] = [
    {
      key: 'user_name',
      label: t('system.col_user'),
      sortable: true,
      render: (entry) => (
        <div className="flex items-center gap-3">
          <Avatar
            src={entry.user_avatar || undefined}
            name={entry.user_name}
            size="sm"
          />
          <div>
            <p className="font-medium text-foreground">{entry.user_name}</p>
            {entry.user_email && (
              <p className="text-xs text-muted">{entry.user_email}</p>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'action',
      label: t('system.col_action'),
      sortable: true,
      render: (entry) => (
        <Chip size="sm" variant="soft" color={getActionColor(entry.action)} className="whitespace-normal break-normal">
          {actionWords(entry.action, t as Translate)}
        </Chip>
      ),
    },
    {
      key: 'description',
      label: t('system.col_description'),
      render: (entry) => (
        <span className="text-sm text-muted line-clamp-6">
          {getDescription(entry)}
        </span>
      ),
    },
    {
      key: 'ip_address',
      label: t('system.col_ip_address'),
      render: (entry) => (
        <code className="text-xs text-muted bg-surface-secondary px-1.5 py-0.5 rounded">
          {entry.ip_address || '—'}
        </code>
      ),
    },
    {
      key: 'created_at',
      label: t('system.col_date'),
      sortable: true,
      render: (entry) => (
        <span className="text-sm text-muted">
          {formatDate(entry.created_at)}
        </span>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('system.activity_log_title')}
        description={t('system.activity_log_desc')}
        actions={
          <Button
            variant="tertiary"
            startContent={<RefreshCw aria-hidden="true" size={16} />}
            onPress={loadData}
            isLoading={loading}
          >
            {t('system.btn_refresh')}
          </Button>
        }
      />

      {/* Empty state icon hint */}
      <DataTable
        columns={columns}
        data={entries}
        isLoading={loading}
        searchPlaceholder={t('system.filter_activity_placeholder')}
        searchValue={searchText}
        onSearch={setSearchText}
        onRefresh={loadData}
        totalItems={total}
        page={page}
        pageSize={PAGE_SIZE}
        onPageChange={setPage}
        mobileCards
        cardsBelow="lg"
        fitToWidth
        emptyContent={
          loadFailed ? (
            <LoadError onRetry={() => void loadData()} />
          ) : (
            <div className="flex flex-col items-center gap-2 py-8 text-muted">
              {search ? <SearchX aria-hidden="true" size={40} /> : <Activity aria-hidden="true" size={40} />}
              <p>{search ? tNav('no_results') : t('system.no_activity_log_entries')}</p>
            </div>
          )
        }
      />
    </div>
  );
}

export default ActivityLog;
