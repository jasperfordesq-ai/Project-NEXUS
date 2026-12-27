// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Connections Page
 *
 * A member's connections, the requests waiting for them, and the ones they sent.
 * `?tab=accepted|pending_received|pending_sent` says which list is open.
 *
 * GET    /api/v2/connections          one list, a page at a time; `search` covers all of it
 * GET    /api/v2/connections/pending  how many are in each list
 * POST   /api/v2/connections/{id}/accept
 * POST   /api/v2/connections/{id}/decline   🔴 not DELETE: only this tells the person who asked
 * DELETE /api/v2/connections/{id}?expected_status=…
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import AlertTriangle from 'lucide-react/icons/triangle-alert';
import Users2 from 'lucide-react/icons/users-round';
import UserCheck from 'lucide-react/icons/user-check';
import UserX from 'lucide-react/icons/user-x';
import UserMinus from 'lucide-react/icons/user-minus';
import MessageSquare from 'lucide-react/icons/message-square';
import UserPlus from 'lucide-react/icons/user-plus';
import Clock from 'lucide-react/icons/clock';
import Send from 'lucide-react/icons/send';
import { EmptyState } from '@/components/feedback';
import { PublicPageHero } from '@/components/public/PublicPageHero';
import { PageMeta } from '@/components/seo';
import { Avatar, Button, Card, CardBody, Chip, SearchField, Skeleton, Tab, Tabs, useConfirm } from '@/components/ui';
import { useTenant, useToast } from '@/contexts';
import { usePageTitle } from '@/hooks';
import { api } from '@/lib/api';
import { resolveAvatarUrl, getFormattingLocale } from '@/lib/helpers';
import { motion } from '@/lib/motion';
import { stripHtmlToText } from '@/lib/sanitize';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface ConnectionUser {
  id: number;
  name: string;
  avatar_url: string | null;
  location: string | null;
  bio: string | null;
}

interface Connection {
  connection_id: number;
  user: ConnectionUser;
  status: string;
  created_at: string;
  updated_at?: string | null;
}

interface ConnectionCounts {
  received: number;
  sent: number;
  total_friends: number;
}

type TabKey = 'accepted' | 'pending_received' | 'pending_sent';
type ConnectionAction = 'accept' | 'decline' | 'cancel' | 'disconnect';

/** What is loaded of one list, and the search it answers. */
interface ConnectionList {
  query: string;
  status: 'loading' | 'ready' | 'failed';
  items: Connection[];
  cursor: string | null;
  hasMore: boolean;
}

const NOT_LOADED: ConnectionList = { query: '', status: 'loading', items: [], cursor: null, hasMore: false };

const TABS: {
  key: TabKey;
  label: string;
  icon: typeof Users2;
  count: keyof ConnectionCounts;
  empty: { icon: typeof Users2; title: string; search: string; description: string };
}[] = [
  {
    key: 'accepted', label: 'tab_my_connections', icon: UserCheck, count: 'total_friends',
    empty: { icon: Users2, title: 'empty_no_connections_title', search: 'empty_no_connections_search', description: 'empty_no_connections_description' },
  },
  {
    key: 'pending_received', label: 'tab_pending', icon: UserPlus, count: 'received',
    empty: { icon: UserPlus, title: 'empty_no_pending_title', search: 'empty_no_pending_search', description: 'empty_no_pending_description' },
  },
  {
    key: 'pending_sent', label: 'tab_sent', icon: Send, count: 'sent',
    empty: { icon: Send, title: 'empty_no_sent_title', search: 'empty_no_sent_search', description: 'empty_no_sent_description' },
  },
];

const DONE: Record<ConnectionAction, string> = {
  accept: 'toast_accepted', decline: 'toast_declined', cancel: 'toast_cancelled', disconnect: 'toast_disconnected',
};
const FAILED: Record<ConnectionAction, string> = {
  accept: 'toast_accept_failed', decline: 'toast_decline_failed', cancel: 'toast_cancel_failed', disconnect: 'toast_disconnect_failed',
};

function send(action: ConnectionAction, connectionId: number) {
  const url = `/v2/connections/${connectionId}`;
  if (action === 'accept') return api.post(`${url}/accept`, {});
  if (action === 'decline') return api.post(`${url}/decline`, {});
  // The server refuses if the other person has changed it since: a request accepted a
  // moment ago must not be ended as a connection by somebody pressing "Cancel Request".
  return api.delete(`${url}?expected_status=${action === 'cancel' ? 'pending' : 'accepted'}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Skeleton card
// ─────────────────────────────────────────────────────────────────────────────

function ConnectionSkeleton() {
  return (
    <Card className="bg-theme-elevated border border-theme-default">
      <CardBody className="p-4">
        <div className="flex items-start gap-3">
          <Skeleton className="w-12 h-12 rounded-full flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <Skeleton className="h-4 w-28 rounded mb-2" />
            <Skeleton className="h-3 w-20 rounded mb-2" />
            <Skeleton className="h-3 w-40 rounded" />
          </div>
        </div>
        <div className="flex gap-2 mt-4">
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
      </CardBody>
    </Card>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// One person
// ─────────────────────────────────────────────────────────────────────────────

interface PersonCardProps {
  connectionId: number;
  user: ConnectionUser;
  note: ReactNode;
  profileHref: string;
  /** The buttons. */
  children: ReactNode;
}

function PersonCard({ connectionId, user, note, profileHref, children }: PersonCardProps) {
  return (
    <motion.div
      className="h-full"
      data-connection={connectionId}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
    >
      <Card className="h-full bg-theme-elevated border border-theme-default hover:border-accent dark:hover:border-accent transition-colors">
        <CardBody className="flex h-full flex-col p-4">
          <div className="flex items-start gap-3">
            {/* The name beside it is the same link, so this one is not read out or tabbed to. */}
            <Link to={profileHref} tabIndex={-1} aria-hidden="true">
              <Avatar
                name={user.name}
                src={resolveAvatarUrl(user.avatar_url ?? undefined)}
                size="md"
                showFallback
                classNames={{ base: 'flex-shrink-0 cursor-pointer' }}
              />
            </Link>
            <div className="flex-1 min-w-0">
              <Link
                to={profileHref}
                className="font-semibold text-theme-primary hover:text-accent transition-colors truncate block"
              >
                {user.name}
              </Link>
              {user.location && (
                <p className="text-xs text-theme-muted mt-0.5 truncate">{user.location}</p>
              )}
              {user.bio && (
                <p className="text-sm text-theme-muted mt-1 line-clamp-2">{stripHtmlToText(user.bio)}</p>
              )}
              {note}
            </div>
          </div>
          <div className="mt-auto flex flex-wrap gap-2 pt-4">{children}</div>
        </CardBody>
      </Card>
    </motion.div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────

export default function ConnectionsPage() {
  const { t } = useTranslation(['connections', 'profile', 'common']);
  usePageTitle(t('title'));

  const { tenantPath, hasFeature, hasModule } = useTenant();
  const canMessage = hasModule('messages') && hasFeature('direct_messaging');
  const { success: toastSuccess, error: toastError, info: toastInfo } = useToast();
  const confirm = useConfirm();

  const [params, setParams] = useSearchParams();
  const requestedTab = params.get('tab');
  const activeTab = TABS.find(({ key }) => key === requestedTab)?.key ?? 'accepted';
  const openTab = (tab: TabKey) => setParams((current) => {
    const next = new URLSearchParams(current);
    next.set('tab', tab);
    return next;
  }, { replace: true });

  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(searchText.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  // ── How many ───────────────────────────────────────────────────────────────
  const [counts, setCounts] = useState<ConnectionCounts | null>(null);
  // A request of its own each time (one with a signal is never shared), so that a count
  // asked for after an action cannot be answered by one read before it.
  const countsRequest = useRef<AbortController | null>(null);
  const loadCounts = useCallback(async () => {
    countsRequest.current?.abort();
    const { signal } = countsRequest.current = new AbortController();
    const response = await api.get<ConnectionCounts>('/v2/connections/pending', { signal }).catch(() => null);
    // No number is better than one that may have changed since.
    if (!signal.aborted) setCounts(response?.success ? response.data ?? null : null);
  }, []);
  useEffect(() => {
    void loadCounts();
    return () => countsRequest.current?.abort();
  }, [loadCounts]);

  // ── The lists ──────────────────────────────────────────────────────────────
  const [lists, setLists] = useState<Record<TabKey, ConnectionList>>({
    accepted: NOT_LOADED, pending_received: NOT_LOADED, pending_sent: NOT_LOADED,
  });
  const [loadingMore, setLoadingMore] = useState(false);
  /** Only the newest request may answer: a slower one is for a list or search left behind. */
  const listRequest = useRef<AbortController | null>(null);
  /** Rows that left a list here, so that an answer already on its way cannot bring them back. */
  const gone = useRef(new Set<string>());

  const load = useCallback(async (tab: TabKey, search: string, cursor: string | null) => {
    listRequest.current?.abort();
    const { signal } = listRequest.current = new AbortController();
    const isFirst = cursor === null;
    setLoadingMore(!isFirst);
    if (isFirst) {
      setLists((current) => (current[tab].query === search && current[tab].status === 'ready'
        ? current // Asked again quietly: what is on screen stays until the answer.
        : { ...current, [tab]: { ...NOT_LOADED, query: search } }));
    }

    const url = new URLSearchParams({ status: tab, per_page: '20' });
    if (search) url.set('search', search);
    if (cursor) url.set('cursor', cursor);
    const response = await api.get<Connection[]>(`/v2/connections?${url}`, { signal }).catch(() => null);
    if (signal.aborted) return;
    setLoadingMore(false);

    if (!response?.success) {
      setLists((current) => ({ ...current, [tab]: { ...current[tab], status: 'failed' } }));
      return;
    }
    const page = (Array.isArray(response.data) ? response.data : [])
      .filter(({ connection_id: id }) => !gone.current.has(`${tab}:${id}`));
    setLists((current) => {
      const before = isFirst ? [] : current[tab].items;
      const known = new Set(before.map(({ connection_id: id }) => id));
      return {
        ...current,
        [tab]: {
          query: search,
          status: 'ready',
          items: [...before, ...page.filter(({ connection_id: id }) => !known.has(id))],
          cursor: response.meta?.cursor ?? null,
          hasMore: Boolean(response.meta?.has_more && response.meta?.cursor),
        },
      };
    });
  }, []);

  useEffect(() => {
    void load(activeTab, query, null);
    return () => listRequest.current?.abort();
  }, [activeTab, load, query]);

  const showing = useRef({ activeTab, query });
  showing.current = { activeTab, query };

  const list = lists[activeTab];
  // The new search or list is asked for just after this draws, so until then it is loading.
  const isLoading = list.status === 'loading' || list.query !== query;
  const nextPage = () => void load(activeTab, query, list.cursor);

  // Somebody who has answered all the requests they can see must not read "No pending
  // requests" while there are more to come.
  const isUsedUp = !isLoading && list.status === 'ready' && list.items.length === 0 && list.hasMore;
  useEffect(() => {
    if (isUsedUp && !loadingMore) void load(activeTab, query, list.cursor);
  }, [activeTab, isUsedUp, list.cursor, load, loadingMore, query]);

  // ── What can be done ───────────────────────────────────────────────────────
  const [acting, setActing] = useState<{ id: number; action: ConnectionAction } | null>(null);

  // The row that was acted on goes, and the keyboard was on it: carry on at the one after
  // it, or at the list itself when it is empty.
  const panel = useRef<HTMLDivElement>(null);
  const focusNext = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (focusNext.current === undefined) return;
    const next = panel.current?.querySelector<HTMLElement>(`[data-connection="${focusNext.current}"] a:not([tabindex])`);
    (next ?? panel.current)?.focus();
    focusNext.current = undefined;
  }, [list.items]);

  const act = async (connection: Connection, action: ConnectionAction) => {
    const { connection_id: id, user } = connection;
    const from = activeTab;
    if (action === 'disconnect' && !await confirm({
      title: t('profile:disconnect_confirm_title'),
      body: t('profile:disconnect_confirm_description', { name: user.name }),
      confirmLabel: t('profile:disconnect_confirm'),
      status: 'danger',
    })) return;
    if (action === 'decline' && !await confirm({
      title: t('decline_confirm_title'),
      body: t('decline_confirm_body', { name: user.name }),
      confirmLabel: t('decline'),
      status: 'danger',
    })) return;

    setActing({ id, action });
    const response = await send(action, id).catch(() => null);
    setActing(null);
    void loadCounts();
    if (!response?.success) {
      // The server says why: a safeguarding rule, or that it was answered already.
      toastError(response?.error || t(FAILED[action]));
      // The other person may have changed it first; show how things stand now.
      if (showing.current.activeTab === from) void load(from, showing.current.query, null);
      return;
    }
    gone.current.add(`${from}:${id}`);
    if (showing.current.activeTab === from) {
      const { items } = lists[from];
      const place = items.findIndex((row) => row.connection_id === id);
      focusNext.current = (items[place + 1] ?? items[place - 1])?.connection_id ?? null;
    }
    setLists((current) => ({
      ...current,
      [from]: { ...current[from], items: current[from].items.filter((row) => row.connection_id !== id) },
    }));
    (action === 'accept' ? toastSuccess : toastInfo)(t(DONE[action]));
  };

  // ── Drawing ────────────────────────────────────────────────────────────────
  const button = (connection: Connection, action: ConnectionAction, label: string, Icon: typeof Users2) => {
    const isActing = acting?.id === connection.connection_id && acting.action === action;
    return (
      <Button
        size="sm"
        variant={action === 'accept' ? undefined : 'flat'}
        color={action === 'accept' ? 'primary' : 'danger'}
        startContent={<Icon className="w-3.5 h-3.5" aria-hidden="true" />}
        onPress={() => void act(connection, action)}
        isLoading={isActing}
        // Not the pressed one: loading already stops a second press, and disabling it drops the keyboard's place.
        isDisabled={acting !== null && !isActing}
      >
        {label}<span className="sr-only"> {connection.user.name}</span>
      </Button>
    );
  };

  const renderPerson = (connection: Connection) => {
    const { user } = connection;
    const profileHref = tenantPath(`/profile/${user.id}`);
    if (activeTab === 'accepted') {
      // `created_at` is the day of the request; the row changes once, when it is accepted.
      const date = new Date(connection.updated_at ?? connection.created_at)
        .toLocaleDateString(getFormattingLocale(), { year: 'numeric', month: 'short' });
      return (
        <PersonCard
          key={connection.connection_id}
          connectionId={connection.connection_id}
          user={user}
          profileHref={profileHref}
          note={<p className="text-xs text-theme-muted mt-1.5">{t('connected_since', { date })}</p>}
        >
          {canMessage && (
            <Button
              as={Link}
              to={tenantPath(`/messages/new/${user.id}`)}
              size="sm"
              variant="flat"
              color="primary"
              startContent={<MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              {t('message')}<span className="sr-only"> {user.name}</span>
            </Button>
          )}
          {button(connection, 'disconnect', t('disconnect'), UserMinus)}
        </PersonCard>
      );
    }
    const isReceived = activeTab === 'pending_received';
    return (
      <PersonCard
        key={connection.connection_id}
        connectionId={connection.connection_id}
        user={user}
        profileHref={profileHref}
        note={(
          <div className="flex items-center gap-1 mt-1.5">
            {isReceived
              ? <Clock className="w-3 h-3 text-[var(--color-warning)]" aria-hidden="true" />
              : <Send className="w-3 h-3 text-accent" aria-hidden="true" />}
            <p className={`text-xs font-medium ${isReceived ? 'text-theme-warning' : 'text-accent'}`}>
              {t(isReceived ? 'wants_to_connect' : 'request_pending')}
            </p>
          </div>
        )}
      >
        {isReceived ? (
          <>
            {button(connection, 'accept', t('accept'), UserCheck)}
            {button(connection, 'decline', t('decline'), UserX)}
          </>
        ) : button(connection, 'cancel', t('cancel_request'), UserX)}
      </PersonCard>
    );
  };

  const renderList = ({ empty }: (typeof TABS)[number]) => {
    if (isLoading || isUsedUp) {
      return (
        <div role="status" aria-label={t('loading')} aria-busy="true">
          <div className="grid gap-3 sm:grid-cols-2">
            {[1, 2, 3, 4].map((i) => <ConnectionSkeleton key={i} />)}
          </div>
        </div>
      );
    }
    if (list.items.length === 0) {
      if (list.status === 'failed') {
        return (
          <div role="alert">
            <EmptyState
              icon={<AlertTriangle className="w-7 h-7" aria-hidden="true" />}
              title={t('toast_load_failed')}
              action={(
                <Button color="primary" size="sm" onPress={() => void load(activeTab, query, null)}>
                  {t('common:error_boundary.try_again')}
                </Button>
              )}
            />
          </div>
        );
      }
      return (
        <EmptyState
          icon={<empty.icon className="w-7 h-7" aria-hidden="true" />}
          title={t(query ? empty.search : empty.title)}
          description={query ? undefined : t(empty.description)}
          action={query || activeTab === 'pending_received' ? undefined : (
            <Button
              as={Link}
              to={tenantPath('/members')}
              color="primary"
              size="sm"
              variant={activeTab === 'pending_sent' ? 'flat' : undefined}
              startContent={<UserPlus className="w-4 h-4" aria-hidden="true" />}
            >
              {t('find_members')}
            </Button>
          )}
        />
      );
    }
    return (
      <>
        <div className="grid gap-3 sm:grid-cols-2">{list.items.map(renderPerson)}</div>
        {list.status === 'failed' && (
          <p role="alert" className="mt-4 text-center text-sm text-theme-muted">{t('toast_load_failed')}</p>
        )}
        {(list.hasMore || list.status === 'failed') && (
          <div className="mt-4 flex justify-center">
            <Button
              variant="flat"
              onPress={list.hasMore ? nextPage : () => void load(activeTab, query, null)}
              isLoading={loadingMore}
            >
              {t(list.hasMore ? 'load_more' : 'common:error_boundary.try_again')}
            </Button>
          </div>
        )}
      </>
    );
  };

  const received = counts?.received ?? 0;

  return (
    <div className="min-h-screen py-6 px-4">
      <PageMeta title={t('page_meta.title')} noIndex />
      <div className="max-w-3xl mx-auto">
        {/* The same soft panel in the community colour that opens the offers,
          events and groups pages (AWID: warmer, more inviting). */}
        <div className="mb-6">
          <PublicPageHero
            size="compact"
            title={t('title')}
            description={t('subtitle')}
            icon={<Users2 className="h-6 w-6" aria-hidden="true" />}
            accent="indigo"
            action={received > 0 ? (
              <Chip
                size="sm"
                color="warning"
                variant="soft"
                className="self-start sm:self-center"
                startContent={<span className="w-1.5 h-1.5 rounded-full bg-warning animate-pulse" aria-hidden="true" />}
              >
                {t('pending_count', { count: received })}
              </Chip>
            ) : undefined}
          />
        </div>

        {/* Search */}
        <div className="mb-4">
          <SearchField
            placeholder={t('search_placeholder')}
            value={searchText}
            onValueChange={setSearchText}
            aria-label={t('search_placeholder')}
            variant="bordered"
            classNames={{
              inputWrapper: 'bg-theme-elevated border-theme-default hover:border-accent',
            }}
            isClearable
            onClear={() => setSearchText('')}
          />
        </div>

        {/* Tabs */}
        <Tabs
          selectedKey={activeTab}
          onSelectionChange={(key) => openTab(key as TabKey)}
          variant="underlined"
          classNames={{ panel: 'px-0' }}
          aria-label={t('title')}
        >
          {TABS.map((tab) => {
            const count = counts?.[tab.count] ?? 0;
            const isWaiting = tab.key === 'pending_received';
            return (
              <Tab
                key={tab.key}
                title={(
                  <div className="flex items-center gap-2">
                    {/* On a phone the three names and their numbers need the room. */}
                    <tab.icon className="hidden w-4 h-4 sm:block" aria-hidden="true" />
                    <span>{t(tab.label)}</span>
                    {count > 0 && (
                      <Chip
                        size="sm"
                        color={isWaiting ? 'warning' : undefined}
                        variant={isWaiting ? 'solid' : 'flat'}
                        className={`text-xs min-w-[20px] ${isWaiting ? '' : 'bg-theme-elevated'}`}
                      >
                        {count.toLocaleString(getFormattingLocale())}
                      </Chip>
                    )}
                  </div>
                )}
              >
                {tab.key === activeTab ? <div ref={panel} tabIndex={-1} className="mt-4 outline-none">{renderList(tab)}</div> : null}
              </Tab>
            );
          })}
        </Tabs>
      </div>
    </div>
  );
}
