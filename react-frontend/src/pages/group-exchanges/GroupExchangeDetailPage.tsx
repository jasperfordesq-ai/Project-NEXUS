// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Group Exchange Detail Page - View and manage a single group exchange
 *
 * Features:
 * - Breadcrumbs: Group Exchanges > Exchange Title
 * - Status badge and description
 * - Organizer info with avatar
 * - Kind of exchange, shown by its name (never the raw value)
 * - Participants table with name, role (giving / receiving time), hours or weight, confirmed status
 * - Action buttons based on status (organizer vs participant)
 * - What everyone will earn or pay, plus any leftover hours for the community time fund
 * - "You will earn / pay N hours" for the signed-in participant
 * - Completed: transaction receipt
 * - Cancelled: notice
 * - Somebody taking part can decline; the organiser sees who did
 * - A warning when somebody cannot pay yet. It never stops anything
 *
 * Route: /group-exchanges/:id
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { motion } from '@/lib/motion';

import ArrowLeftRight from 'lucide-react/icons/arrow-left-right';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import Users from 'lucide-react/icons/users';
import Scale from 'lucide-react/icons/scale';
import AlertTriangle from 'lucide-react/icons/triangle-alert';
import Play from 'lucide-react/icons/play';
import UserPlus from 'lucide-react/icons/user-plus';
import X from 'lucide-react/icons/x';
import XCircle from 'lucide-react/icons/circle-x';
import Search from 'lucide-react/icons/search';
import Plus from 'lucide-react/icons/plus';
import { useTranslation } from 'react-i18next';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { DetailCover } from '@/components/ui/DetailCover';
import { GlassCard } from '@/components/ui/GlassCard';
import { Input } from '@/components/ui/Input';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { Table, TableHeader, TableColumn, TableBody, TableRow, TableCell } from '@/components/ui/Table';
import { Breadcrumbs } from '@/components/navigation';
import { LoadingScreen, EmptyState } from '@/components/feedback';
import { useAuth, useToast, useTenant } from '@/contexts';
import { PageMeta } from '@/components/seo';
import { usePageTitle } from '@/hooks';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { coverSeed } from '@/lib/coverSeeds';
import { getFormattingLocale, resolveAvatarUrl, resolveUserDisplayName } from '@/lib/helpers';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

type GroupExchangeStatus =
  | 'draft'
  | 'pending_participants'
  | 'pending_broker'
  | 'active'
  | 'pending_confirmation'
  | 'completed'
  | 'cancelled'
  | 'disputed';

interface GroupExchangeParticipant {
  id: number;
  group_exchange_id: number;
  user_id: number;
  role: 'provider' | 'receiver';
  hours: number;
  weight: number;
  confirmed: boolean;
  confirmed_at: string | null;
  notes: string | null;
  user_name: string;
  user_avatar: string | null;
  user_email: string | null;
  created_at: string;
}

interface GroupExchangeDetail {
  terms_token?: string;
  id: number;
  tenant_id: number;
  title: string;
  description: string | null;
  organizer_id: number;
  organizer_name: string;
  organizer_avatar: string | null;
  listing_id: number | null;
  status: GroupExchangeStatus;
  split_type: 'workshop' | 'team' | 'equal' | 'weighted' | 'custom';
  total_hours: number;
  broker_id: number | null;
  // The coordinator's reason when they did not approve the exchange. Sent to the
  // organiser only.
  broker_notes: string | null;
  // Organiser only. Missing on a server that does not have coordinator approval yet.
  coordinator_decision?: 'approved' | 'refused' | null;
  // Organiser only: why nobody could approve it as it is now.
  waiting_problem?: string | null;
  // The next three are missing on a server that does not have declining yet: show nothing then.
  can_decline?: boolean;
  // Organiser only: who declined, as a full sentence in the reader's language.
  declined_notice?: string | null;
  // Somebody cannot pay their share yet, in the reader's language. Never blocks anything.
  credit_warning?: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  participants: GroupExchangeParticipant[];
  // Flat per-participant split: how much each person giving time is credited / each
  // person receiving time is debited when the exchange completes. This is exactly what
  // the wallet ledger does, so it is the honest thing to show. The community fund is
  // NOT a line here; it comes separately as `community_fund_hours`.
  calculated_split: { user_id: number; role: 'provider' | 'receiver'; hours: number }[];
  // A workshop's leftover hours (paid minus earned) that go to the community time fund.
  community_fund_hours?: number;
}

interface SearchResult {
  id: number;
  name?: string;
  first_name?: string;
  last_name?: string;
  avatar_url?: string;
  avatar?: string;
  email?: string;
}

interface StatusConfig {
  color: 'default' | 'warning' | 'secondary' | 'primary' | 'success' | 'danger';
  bgClass: string;
}

const STATUS_CONFIGS: Record<GroupExchangeStatus, StatusConfig> = {
  draft: { color: 'default', bgClass: 'bg-gray-500/20 text-gray-600 dark:text-gray-400' },
  pending_participants: { color: 'warning', bgClass: 'bg-amber-500/20 text-amber-700 dark:text-amber-400' },
  pending_broker: { color: 'secondary', bgClass: 'bg-accent/20 text-accent-soft-foreground' },
  active: { color: 'primary', bgClass: 'bg-accent/20 text-accent-soft-foreground' },
  pending_confirmation: { color: 'warning', bgClass: 'bg-amber-500/20 text-amber-700 dark:text-amber-400' },
  completed: { color: 'success', bgClass: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-400' },
  cancelled: { color: 'danger', bgClass: 'bg-red-500/20 text-red-600 dark:text-red-400' },
  disputed: { color: 'danger', bgClass: 'bg-red-500/20 text-red-600 dark:text-red-400' },
};

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

/** The request may or may not have reached the server. */
function hadNoAnswer(response: { code?: string }): boolean {
  return response.code === 'NETWORK_ERROR' || response.code === 'TIMEOUT';
}

/** Each exchange gets its own page, so an answer about one can never change another. */
export function GroupExchangeDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <GroupExchangeDetailContent key={id} id={id} />;
}

function GroupExchangeDetailContent({ id }: { id: string | undefined }) {
  const { t } = useTranslation('group_exchanges');
  usePageTitle(t('detail.page_title'));
  const navigate = useNavigate();
  const { key: visit } = useLocation();
  const { user } = useAuth();
  const { tenantPath } = useTenant();
  const toast = useToast();

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable refs for t/toast — avoids re-creating callbacks when i18n namespace loads
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const [exchange, setExchange] = useState<GroupExchangeDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Cancel modal
  const [showCancelModal, setShowCancelModal] = useState(false);

  // Decline modal
  const [showDeclineModal, setShowDeclineModal] = useState(false);

  // Starting can answer with a credit warning: the organiser must see it straight away.
  const creditWarningRef = useRef<HTMLDivElement | null>(null);
  const showCreditWarningRef = useRef(false);

  // Declining was sent but no answer came, so it may have worked.
  const declineUnansweredRef = useRef(false);
  const isShownRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Add participant modal
  const [showAddParticipantModal, setShowAddParticipantModal] = useState(false);
  const [addRole, setAddRole] = useState<'provider' | 'receiver'>('provider');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchFailed, setSearchFailed] = useState(false);
  const latestSearchRef = useRef(0);
  const [isSearching, setIsSearching] = useState(false);

  // ─────────────────────────────────────────────────────────────────────────
  // Data loading
  // ─────────────────────────────────────────────────────────────────────────

  // They can no longer open this page, so Back must not lead to it.
  const leaveAfterDecline = useCallback(() => {
    toastRef.current.success(tRef.current('toast.exchange_declined'));
    if (mountedRef.current) navigate(tenantPath('/group-exchanges'), { replace: true });
  }, [navigate, tenantPath]);
  const leaveAfterDeclineRef = useRef(leaveAfterDecline);
  leaveAfterDeclineRef.current = leaveAfterDecline;

  const loadExchange = useCallback(async () => {
    if (!id || !mountedRef.current) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      setIsLoading(true);
      setError(null);
      const response = await api.get<GroupExchangeDetail>(`/v2/group-exchanges/${id}`);

      if (controller.signal.aborted) return;
      if (response.success && response.data) {
        isShownRef.current = true;
        setExchange(response.data);
      } else if (declineUnansweredRef.current && ['FORBIDDEN', 'NOT_FOUND'].includes(response.code ?? '')) {
        // No longer allowed to open it: declining did work.
        declineUnansweredRef.current = false;
        leaveAfterDeclineRef.current();
      } else {
        // With no connection, what is already on screen is still the best there is.
        if (!hadNoAnswer(response) || !isShownRef.current) setError(tRef.current('detail.not_found'));
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(tRef.current('detail.not_found'));
      logError('Failed to load group exchange', err);
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  // `visit` changes when a notification about this exchange is opened while it is on screen.
  useEffect(() => {
    loadExchange();
  }, [loadExchange, visit]);

  useEffect(() => {
    if (isLoading || !showCreditWarningRef.current) return;
    showCreditWarningRef.current = false;
    creditWarningRef.current?.scrollIntoView?.({ block: 'center' });
    creditWarningRef.current?.focus({ preventScroll: true });
  }, [isLoading, exchange]);

  // ─────────────────────────────────────────────────────────────────────────
  // Derived state
  // ─────────────────────────────────────────────────────────────────────────

  const isOrganizer = exchange?.organizer_id === user?.id;
  const isParticipant = exchange?.participants?.some((p) => p.user_id === user?.id) ?? false;
  const currentUserParticipant = exchange?.participants?.find((p) => p.user_id === user?.id);
  const statusConfig = exchange ? STATUS_CONFIGS[exchange.status] || STATUS_CONFIGS.draft : STATUS_CONFIGS.draft;

  const providers = exchange?.participants?.filter((p) => p.role === 'provider') ?? [];
  const receivers = exchange?.participants?.filter((p) => p.role === 'receiver') ?? [];
  const allConfirmed = exchange?.participants?.every((p) => p.confirmed) ?? false;
  // For a workshop or team the stored number is a per-person pre-fill, and for
  // custom it is just the sum, so only equal / weighted have a "total" to show.
  const showsTotalHours = exchange?.split_type === 'equal' || exchange?.split_type === 'weighted';

  // Status-based action flags
  const isWaitingForCoordinator = exchange?.status === 'pending_broker';
  const wasRefused = isOrganizer && exchange?.coordinator_decision === 'refused';
  const canAddParticipants = isOrganizer && ['draft', 'pending_participants', 'pending_broker'].includes(exchange?.status ?? '');
  const canStartExchange = isOrganizer && ['draft', 'pending_participants'].includes(exchange?.status ?? '') && providers.length >= 1 && receivers.length >= 1;
  const canConfirm = isParticipant && exchange?.status === 'pending_confirmation' && currentUserParticipant && !currentUserParticipant.confirmed;
  const canComplete = isOrganizer && exchange?.status === 'pending_confirmation' && allConfirmed;
  const canDecline = exchange?.can_decline === true;
  const showCreditsNote = isOrganizer && exchange?.credit_warning !== undefined && ['draft', 'pending_participants'].includes(exchange?.status ?? '');
  const canCancel = isOrganizer && !['completed', 'cancelled'].includes(exchange?.status ?? '');

  // ─────────────────────────────────────────────────────────────────────────
  // Actions
  // ─────────────────────────────────────────────────────────────────────────

  async function handleStart() {
    if (!exchange) return;

    try {
      setIsSubmitting(true);
      // Dedicated action endpoint. Status changes never went through PUT (the
      // update allow-list excludes `status` by design), so the old "Start" was a
      // silent no-op that left the exchange stuck in draft forever.
      const response = await api.post<GroupExchangeDetail>(`/v2/group-exchanges/${exchange.id}/start`, { terms_token: exchange.terms_token });
      if (response.success) {
        toastRef.current.success(tRef.current(
          response.data?.status === 'pending_broker' ? 'toast.exchange_waiting' : 'toast.exchange_started'
        ));
        showCreditWarningRef.current = !!response.data?.credit_warning;
        loadExchange();
      } else {
        toastRef.current.error(response.error || tRef.current('toast.start_failed'));
        loadExchange();
      }
    } catch (err) {
      toastRef.current.error(tRef.current('toast.start_failed'));
      logError('Failed to start group exchange', err);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleConfirm() {
    if (!exchange) return;

    try {
      setIsSubmitting(true);
      const response = await api.post(`/v2/group-exchanges/${exchange.id}/confirm`, { terms_token: exchange.terms_token });
      if (response.success) {
        toastRef.current.success(tRef.current('toast.hours_confirmed'));
        loadExchange();
      } else {
        // A failed confirm resolves to { success: false } without throwing, so the
        // unconditional success toast + reload reported a fake success.
        toastRef.current.error(response.error || tRef.current('toast.confirm_failed'));
        loadExchange();
      }
    } catch (err) {
      toastRef.current.error(tRef.current('toast.confirm_failed'));
      logError('Failed to confirm participation', err);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDecline() {
    if (!exchange) return;

    try {
      setIsSubmitting(true);
      const response = await api.post<{ declined: boolean }>(`/v2/group-exchanges/${exchange.id}/decline`);
      setShowDeclineModal(false);
      if (response.success) {
        leaveAfterDecline();
      } else {
        declineUnansweredRef.current = hadNoAnswer(response);
        toastRef.current.error(response.error || tRef.current('toast.decline_failed'));
        loadExchange();
      }
    } catch (err) {
      setShowDeclineModal(false);
      declineUnansweredRef.current = true;
      toastRef.current.error(tRef.current('toast.decline_failed'));
      logError('Failed to decline group exchange', err);
      loadExchange();
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleComplete() {
    if (!exchange) return;

    try {
      setIsSubmitting(true);
      const response = await api.post<{ message: string; transaction_ids: number[] }>(
        `/v2/group-exchanges/${exchange.id}/complete`
      );

      if (response.success) {
        toastRef.current.success(tRef.current('toast.exchange_completed'), tRef.current('toast.exchange_completed_desc'));
        loadExchange();
      } else {
        toastRef.current.error(tRef.current('toast.complete_failed'), response.error || tRef.current('toast.error_occurred'));
        // Somebody may have declined since: then it is a draft again.
        loadExchange();
      }
    } catch (err) {
      toastRef.current.error(tRef.current('toast.complete_failed'));
      logError('Failed to complete group exchange', err);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCancel() {
    if (!exchange) return;

    try {
      setIsSubmitting(true);
      const response = await api.delete(`/v2/group-exchanges/${exchange.id}`);
      if (response.success) {
        toastRef.current.success(tRef.current('toast.exchange_cancelled'));
        setShowCancelModal(false);
        navigate(tenantPath('/group-exchanges'));
      } else {
        // A failed cancel resolves to { success: false } without throwing — the page
        // used to show "cancelled" and navigate away, so the exchange looked gone
        // when it wasn't.
        toastRef.current.error(response.error || tRef.current('toast.cancel_failed'));
      }
    } catch (err) {
      toastRef.current.error(tRef.current('toast.cancel_failed'));
      logError('Failed to cancel group exchange', err);
    } finally {
      setIsSubmitting(false);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Add participant search
  // ─────────────────────────────────────────────────────────────────────────

  async function handleSearchMembers(query: string) {
    setSearchQuery(query);
    setSearchFailed(false);
    // A slow answer to what was typed before must not replace the answer to this.
    const search = ++latestSearchRef.current;

    if (query.trim().length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    try {
      setIsSearching(true);
      // Member directory filters on `q`, not `search` — see CreateGroupExchangePage.
      const response = await api.get<{ data: SearchResult[] }>(`/v2/users?q=${encodeURIComponent(query.trim())}&limit=10`);
      if (search !== latestSearchRef.current) return;

      if (response.success && response.data) {
        const results = Array.isArray(response.data) ? response.data : [];
        // Filter out existing participants
        const existingIds = new Set(exchange?.participants?.map((p) => p.user_id) ?? []);
        setSearchResults(results.filter((r: SearchResult) => !existingIds.has(r.id)));
      } else {
        setSearchResults([]);
        setSearchFailed(true);
      }
    } catch (err) {
      logError('Failed to search users', err);
      if (search !== latestSearchRef.current) return;
      setSearchResults([]);
      setSearchFailed(true);
    } finally {
      if (search === latestSearchRef.current) setIsSearching(false);
    }
  }

  // A change can send an exchange back to a coordinator. The answer says so.
  function backToCoordinatorMessage(updated?: GroupExchangeDetail): string | undefined {
    return updated?.status === 'pending_broker' && !isWaitingForCoordinator
      ? tRef.current('toast.back_to_coordinator')
      : undefined;
  }

  async function handleAddParticipant(userId: number) {
    if (!exchange) return;

    try {
      setIsSubmitting(true);
      const response = await api.post<GroupExchangeDetail>(`/v2/group-exchanges/${exchange.id}/participants`, {
        user_id: userId,
        role: addRole,
      });
      if (response.success) {
        toastRef.current.success(tRef.current('toast.participant_added'), backToCoordinatorMessage(response.data));
        setSearchResults((prev) => prev.filter((r) => r.id !== userId));
        loadExchange();
      } else {
        // Don't report a fake success — a failed add resolves to { success: false }
        // without throwing, so the unconditional success toast was wrong.
        toastRef.current.error(response.error || tRef.current('toast.add_participant_failed'));
      }
    } catch (err) {
      toastRef.current.error(tRef.current('toast.add_participant_failed'));
      logError('Failed to add participant', err);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRemoveParticipant(userId: number) {
    if (!exchange) return;

    try {
      setIsSubmitting(true);
      const response = await api.delete<GroupExchangeDetail>(`/v2/group-exchanges/${exchange.id}/participants/${userId}`);
      if (response.success) {
        toastRef.current.success(tRef.current('toast.participant_removed'), backToCoordinatorMessage(response.data));
        loadExchange();
      } else {
        toastRef.current.error(response.error || tRef.current('toast.remove_participant_failed'));
      }
    } catch (err) {
      toastRef.current.error(tRef.current('toast.remove_participant_failed'));
      logError('Failed to remove participant', err);
    } finally {
      setIsSubmitting(false);
    }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Build split rows
  // ─────────────────────────────────────────────────────────────────────────

  function roundHours(value: number): number {
    return Math.round(Number(value) * 100) / 100;
  }

  function hoursText(hours: number): string {
    return tRef.current('hours_count', { count: roundHours(hours) });
  }

  function buildSplitRows(): { key: string; name: string; role: 'provider' | 'receiver'; hours: number }[] {
    if (!Array.isArray(exchange?.calculated_split)) return [];

    const participantMap = new Map(exchange.participants.map((p) => [p.user_id, p.user_name]));

    return exchange.calculated_split
      .filter((entry) => Number(entry.hours) > 0)
      .map((entry) => ({
        key: `${entry.user_id}-${entry.role}`,
        name: participantMap.get(entry.user_id) || tRef.current('summary.unknown_member'),
        role: entry.role,
        hours: roundHours(entry.hours),
      }));
  }

  const splitRows = exchange ? buildSplitRows() : [];
  const fundHours = roundHours(Number(exchange?.community_fund_hours) || 0);
  const earnedHours = roundHours(splitRows.filter((r) => r.role === 'provider').reduce((sum, r) => sum + r.hours, 0));
  const paidHours = roundHours(splitRows.filter((r) => r.role === 'receiver').reduce((sum, r) => sum + r.hours, 0));

  // What the signed-in participant will earn or pay once this completes.
  const myLine = user?.id && exchange
    ? splitRows.find((r) => r.key.startsWith(`${user.id}-`))
    : undefined;
  const showMyLine = !!myLine && isParticipant && !['completed', 'cancelled'].includes(exchange?.status ?? '');

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────

  if (isLoading) {
    return (
      <>
        <PageMeta title={t('detail.loading')} noIndex />
        <LoadingScreen message={t('detail.loading')} />
      </>
    );
  }

  if (error || !exchange) {
    return (
      <>
        <PageMeta title={t('detail.not_found')} noIndex />
        <EmptyState
          icon={<AlertTriangle className="w-12 h-12" />}
          title={t('detail.not_found')}
          description={error || t('detail.not_found_desc')}
          action={
            <Button as={Link} to={tenantPath('/group-exchanges')} className="bg-gradient-to-r from-accent-strong to-accent-strong-end text-white">
              {t('detail.view_exchanges')}
            </Button>
          }
        />
      </>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="max-w-3xl mx-auto space-y-6"
    >
      <PageMeta title={t('page_meta.detail.title')} noIndex />
      {/* Breadcrumbs */}
      <Breadcrumbs items={[
        { label: t('title'), href: '/group-exchanges' },
        { label: exchange.title },
      ]} />

      {/* An exchange has no picture: a cover in its own colour, the same
          wherever it appears (AWID: "attractive visuals"). */}
      <DetailCover
        data-testid="group-exchange-detail-cover"
        seed={coverSeed.groupExchange(exchange.id)}
        icon={ArrowLeftRight}
        className="mb-6 h-28 rounded-2xl sm:h-40"
      />

      {/* Status Card */}
      <GlassCard className="p-6">
        <div className="flex items-center gap-4 mb-4">
          <div className={`w-12 h-12 rounded-full flex items-center justify-center ${statusConfig.bgClass}`}>
            <ArrowLeftRight className="w-6 h-6" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-theme-primary">{exchange.title}</h1>
            <div className="flex items-center gap-2 mt-1">
              <Chip
                color={statusConfig.color}
                variant="flat"
                size="lg"
              >
                {t('status.' + exchange.status)}
              </Chip>
              <Chip size="sm" variant="flat" className="bg-theme-elevated text-theme-muted">
                {t('kinds.' + exchange.split_type + '.title')}
              </Chip>
            </div>
          </div>
        </div>

        {exchange.description && (
          <p className="text-theme-muted mb-4">{exchange.description}</p>
        )}

        {/* Organizer */}
        <div className="flex items-center gap-3 mb-4">
          <Avatar
            src={resolveAvatarUrl(exchange.organizer_avatar)}
            name={exchange.organizer_name}
            size="sm"
          />
          <div>
            <p className="text-sm text-theme-muted">{t('detail.organized_by')}</p>
            <p className="font-medium text-theme-primary">
              {exchange.organizer_name}
              {isOrganizer && ` (${t('detail.you')})`}
            </p>
          </div>
        </div>

        {/* Hours */}
        <div className={`grid grid-cols-2 gap-4 ${showsTotalHours ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
          {showsTotalHours && (
            <div className="bg-theme-elevated rounded-lg p-4">
              <p className="text-sm text-theme-muted">{t('detail.total_hours')}</p>
              <p className="text-2xl font-bold text-theme-primary">{Number(exchange.total_hours)}</p>
            </div>
          )}
          <div className="bg-theme-elevated rounded-lg p-4">
            <p className="text-sm text-theme-muted">{t('roles.giving')}</p>
            <p className="text-2xl font-bold text-theme-success">{providers.length}</p>
          </div>
          <div className="bg-theme-elevated rounded-lg p-4">
            <p className="text-sm text-theme-muted">{t('roles.receiving')}</p>
            <p className="text-2xl font-bold text-theme-warning">{receivers.length}</p>
          </div>
          <div className="bg-theme-elevated rounded-lg p-4">
            <p className="text-sm text-theme-muted">{t('detail.created')}</p>
            <p className="text-sm font-medium text-theme-primary">
              <time dateTime={exchange.created_at}>
                {new Date(exchange.created_at).toLocaleDateString(getFormattingLocale())}
              </time>
            </p>
          </div>
        </div>

        {/* Written by the server, in the reader's language. */}
        {exchange.declined_notice && (
          <div className="flex items-start gap-2 bg-amber-500/10 rounded-lg p-4 mt-4">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-theme-warning" aria-hidden="true" />
            <p className="min-w-0 break-words text-sm font-medium text-theme-primary">{exchange.declined_notice}</p>
          </div>
        )}
        {exchange.credit_warning && (
          <div ref={creditWarningRef} tabIndex={-1} className="flex items-start gap-2 bg-amber-500/10 rounded-lg p-4 mt-4">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-theme-warning" aria-hidden="true" />
            <p className="min-w-0 break-words text-sm font-medium text-theme-primary">{exchange.credit_warning}</p>
          </div>
        )}

        {/* Waiting for a coordinator. Never say or hint who asked. */}
        {isWaitingForCoordinator && (
          <div className="bg-accent/10 rounded-lg p-4 mt-4">
            <h3 className="text-sm font-medium text-theme-primary mb-1">{t('status.pending_broker')}</h3>
            <p className="text-theme-muted text-sm">
              {t(isOrganizer ? 'detail.waiting_organizer' : 'detail.waiting_participant')}
              {canDecline && ` ${t('detail.how_decline')}`}
            </p>
            {/* It can be changed while it waits, into something nobody can approve. */}
            {exchange.waiting_problem && (
              <p className="mt-2 text-sm font-medium text-theme-warning">{exchange.waiting_problem}</p>
            )}
          </div>
        )}

        {/* A coordinator did not approve it: the organiser alone is told why. */}
        {wasRefused && (
          <div className="bg-amber-500/10 rounded-lg p-4 mt-4">
            <h3 className="text-sm font-medium text-theme-warning mb-1">{t('detail.refused_title')}</h3>
            {exchange.broker_notes && (
              <dl className="text-sm">
                <dt className="text-theme-muted">{t('detail.refused_reason')}</dt>
                <dd className="text-theme-primary whitespace-pre-line break-words">{exchange.broker_notes}</dd>
              </dl>
            )}
          </div>
        )}

        {/* What happens next (AWID accessibility report item 16, 30 Oct 2026:
            "it isn't explained what happens once everyone has confirmed"). */}
        {['draft', 'pending_participants', 'pending_confirmation'].includes(exchange.status) && (
          <section className="rounded-lg bg-theme-elevated/50 p-4 mt-4" aria-labelledby="group-exchange-how-heading">
            <h3 id="group-exchange-how-heading" className="text-sm font-medium text-theme-primary mb-2">{t('detail.how_title')}</h3>
            <ol className="list-decimal ps-5 space-y-1 text-sm text-theme-muted">
              <li>{t('detail.how_start')} {t('detail.how_coordinator')}</li>
              <li>{t('detail.how_activity')}</li>
              <li>{t('detail.how_complete')}</li>
            </ol>
            {canDecline && <p className="mt-2 text-sm text-theme-muted">{t('detail.how_decline')}</p>}
            {showCreditsNote && <p className="mt-2 text-sm text-theme-muted">{t('detail.how_credits')}</p>}
          </section>
        )}

        {/* Completed notice */}
        {exchange.status === 'completed' && exchange.completed_at && (
          <div className="bg-emerald-500/10 rounded-lg p-4 mt-4">
            <h3 className="text-sm font-medium text-theme-success mb-1 flex items-center gap-2">
              <CheckCircle className="w-4 h-4" aria-hidden="true" />
              {t('detail.exchange_completed')}
            </h3>
            <p className="text-theme-muted text-sm">
              {t('detail.completed_on', { date: new Date(exchange.completed_at).toLocaleDateString(getFormattingLocale()) })}
            </p>
          </div>
        )}

        {/* Cancelled notice */}
        {exchange.status === 'cancelled' && (
          <div className="bg-red-500/10 rounded-lg p-4 mt-4">
            <h3 className="text-sm font-medium text-theme-danger mb-1 flex items-center gap-2">
              <XCircle className="w-4 h-4" aria-hidden="true" />
              {t('detail.exchange_cancelled')}
            </h3>
            <p className="text-theme-muted text-sm">
              {t('detail.cancelled_notice')}
            </p>
          </div>
        )}

        {/* What the signed-in participant will earn or pay */}
        {showMyLine && myLine && (
          <p className="mt-4 rounded-lg bg-accent/10 px-4 py-3 text-sm font-medium text-theme-primary">
            {t(myLine.role === 'provider' ? 'summary.you_earn' : 'summary.you_pay', { hours: hoursText(myLine.hours) })}
          </p>
        )}

        {/* Actions */}
        {(canAddParticipants || canStartExchange || canConfirm || canDecline || canComplete || canCancel) && (
          <div className="flex flex-wrap gap-3 pt-4 mt-4 border-t border-theme-default">
            {canAddParticipants && (
              <Button
                color="primary"
                variant="flat"
                startContent={<UserPlus className="w-4 h-4" aria-hidden="true" />}
                onPress={() => {
                  setShowAddParticipantModal(true);
                  void handleSearchMembers('');
                }}
              >
                {t('detail.add_participants')}
              </Button>
            )}
            {canStartExchange && (
              <Button
                color="primary"
                startContent={<Play className="w-4 h-4" aria-hidden="true" />}
                onPress={handleStart}
                isLoading={isSubmitting}
              >
                {t('detail.start_exchange')}
              </Button>
            )}
            {canConfirm && (
              <Button
                color="warning"
                startContent={<CheckCircle className="w-4 h-4" aria-hidden="true" />}
                onPress={handleConfirm}
                isLoading={isSubmitting}
              >
                {t('detail.confirm_my_hours')}
              </Button>
            )}
            {canDecline && (
              <Button
                variant="bordered"
                className="text-theme-primary"
                onPress={() => setShowDeclineModal(true)}
              >
                {t('detail.decline_exchange')}
              </Button>
            )}
            {canComplete && (
              <Button
                color="success"
                startContent={<CheckCircle className="w-4 h-4" aria-hidden="true" />}
                onPress={handleComplete}
                isLoading={isSubmitting}
              >
                {t('detail.complete_exchange')}
              </Button>
            )}
            {canCancel && (
              <Button
                color="danger"
                variant="flat"
                startContent={<XCircle className="w-4 h-4" aria-hidden="true" />}
                onPress={() => setShowCancelModal(true)}
              >
                {t('detail.cancel_exchange')}
              </Button>
            )}
          </div>
        )}
      </GlassCard>

      {/* Participants */}
      <GlassCard className="p-6">
        <h2 className="text-xl font-semibold text-theme-primary mb-6 flex items-center gap-3">
          <Users className="w-5 h-5 text-accent" aria-hidden="true" />
          {t('detail.participants_heading', { count: exchange.participants.length })}
        </h2>

        <Table
          aria-label={t('detail.aria_exchange_participants')}
          shadow="sm"
          isStriped
        >
          <TableHeader>
            <TableColumn>{t('detail.col_name')}</TableColumn>
            <TableColumn>{t('detail.col_role')}</TableColumn>
            {exchange.split_type === 'custom' || exchange.split_type === 'workshop' || exchange.split_type === 'team' ? (
              <TableColumn className="text-right">{t('detail.col_hours')}</TableColumn>
            ) : exchange.split_type === 'weighted' ? (
              <TableColumn className="text-right">{t('detail.col_weight')}</TableColumn>
            ) : (
              <TableColumn>{' '}</TableColumn>
            )}
            <TableColumn className="text-center">{t('detail.col_confirmed')}</TableColumn>
            {canAddParticipants ? (
              <TableColumn className="text-right">{' '}</TableColumn>
            ) : (
              <TableColumn>{' '}</TableColumn>
            )}
          </TableHeader>
          <TableBody emptyContent={<div className="text-center py-6"><Users className="w-10 h-10 text-theme-subtle mx-auto mb-2" aria-hidden="true" /><p className="text-theme-muted text-sm">{t('detail.no_participants')}</p></div>}>
            {exchange.participants.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  {/* min-w: on a phone the table scrolls sideways instead of
                      squeezing names into a one-letter-wide column. */}
                  <div className="flex min-w-[9rem] items-center gap-2">
                    <Avatar
                      src={resolveAvatarUrl(p.user_avatar)}
                      name={p.user_name}
                      size="sm"
                    />
                    <span className="text-theme-primary">
                      {p.user_name}
                      {p.user_id === user?.id && (
                        <span className="text-xs text-theme-subtle ml-1">({t('detail.you')})</span>
                      )}
                    </span>
                  </div>
                </TableCell>
                <TableCell>
                  <Chip
                    size="sm"
                    variant="flat"
                    color={p.role === 'provider' ? 'success' : 'warning'}
                  >
                    {p.role === 'provider' ? t('roles.giving') : t('roles.receiving')}
                  </Chip>
                </TableCell>
                <TableCell className={exchange.split_type === 'equal' ? '' : 'text-right text-theme-primary'}>
                  {exchange.split_type === 'weighted'
                    ? `${Number(p.weight)}${t('create.weight_suffix')}`
                    : exchange.split_type === 'equal'
                    ? null
                    : exchange.split_type === 'team' && p.role !== 'provider'
                    ? null
                    : t('detail.hours_amount', { count: roundHours(p.hours) })}
                </TableCell>
                <TableCell className="text-center">
                  {p.confirmed ? (
                    <span className="flex items-center justify-center gap-1 text-theme-success text-xs">
                      <CheckCircle className="w-4 h-4" aria-hidden="true" />
                      {t('detail.confirmed')}
                    </span>
                  ) : (
                    <span className="text-theme-subtle text-xs">{t('detail.pending')}</span>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {canAddParticipants && (
                    <Button
                      isIconOnly
                      size="sm"
                      variant="flat"
                      className="bg-red-500/20 text-red-400"
                      onPress={() => handleRemoveParticipant(p.user_id)}
                      aria-label={t('detail.remove_participant', { name: p.user_name })}
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </GlassCard>

      {/* What everyone will earn or pay */}
      {splitRows.length > 0 && (
        <GlassCard className="p-6">
          <h2 className="text-xl font-semibold text-theme-primary mb-6 flex items-center gap-3">
            <Scale className="w-5 h-5 text-accent" aria-hidden="true" />
            {t('summary.heading')}
          </h2>

          <ul className="space-y-2" aria-label={t('summary.heading')}>
            {splitRows.map((row) => (
              <li
                key={row.key}
                className={`rounded-xl bg-theme-elevated p-3 text-sm font-medium ${
                  row.role === 'provider'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                {t(row.role === 'provider' ? 'summary.earns' : 'summary.pays', {
                  name: row.name,
                  hours: hoursText(row.hours),
                })}
              </li>
            ))}
            {fundHours > 0 && (
              <li className="rounded-xl bg-accent/10 p-3 text-sm font-medium text-theme-primary">
                {t('summary.to_fund', { count: fundHours })}
              </li>
            )}
          </ul>

          <p className="mt-4 text-sm text-theme-muted">
            {fundHours > 0
              ? t('summary.totals_with_fund', { paid: hoursText(paidHours), earned: hoursText(earnedHours), fund: hoursText(fundHours) })
              : t('summary.totals', { paid: hoursText(paidHours), earned: hoursText(earnedHours) })}
          </p>
        </GlassCard>
      )}

      {/* Cancel Confirmation Modal */}
      <Modal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        classNames={{
          base: 'bg-overlay border border-theme-default',
          header: 'border-b border-theme-default',
          body: 'py-6',
          footer: 'border-t border-theme-default',
        }}
      >
        <ModalContent>
          <ModalHeader className="text-theme-primary">{t('detail.cancel_modal_title')}</ModalHeader>
          <ModalBody>
            <p className="text-theme-muted">
              {t('detail.cancel_modal_body')}
            </p>
          </ModalBody>
          <ModalFooter>
            <Button
              variant="flat"
              onPress={() => setShowCancelModal(false)}
              className="bg-theme-elevated text-theme-primary"
            >
              {t('detail.keep_exchange')}
            </Button>
            <Button color="danger" onPress={handleCancel} isLoading={isSubmitting}>
              {t('detail.cancel_exchange')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Decline Confirmation Modal */}
      <Modal
        isOpen={showDeclineModal}
        onClose={() => { if (!isSubmitting) setShowDeclineModal(false); }}
        classNames={{
          base: 'bg-overlay border border-theme-default',
          header: 'border-b border-theme-default',
          body: 'py-6',
          footer: 'border-t border-theme-default',
        }}
      >
        <ModalContent>
          <ModalHeader className="text-theme-primary">{t('detail.decline_modal_title')}</ModalHeader>
          <ModalBody>
            <p className="text-theme-muted">
              {t('detail.decline_modal_body')}
            </p>
          </ModalBody>
          <ModalFooter>
            <Button
              variant="flat"
              onPress={() => setShowDeclineModal(false)}
              isDisabled={isSubmitting}
              className="bg-theme-elevated text-theme-primary"
            >
              {t('detail.stay_in_exchange')}
            </Button>
            <Button color="danger" onPress={handleDecline} isLoading={isSubmitting}>
              {t('detail.decline_exchange')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Add Participant Modal */}
      <Modal
        isOpen={showAddParticipantModal}
        onClose={() => setShowAddParticipantModal(false)}
        size="lg"
        classNames={{
          base: 'bg-overlay border border-theme-default',
          header: 'border-b border-theme-default',
          body: 'py-6',
          footer: 'border-t border-theme-default',
        }}
      >
        <ModalContent>
          <ModalHeader className="text-theme-primary">{t('detail.add_participant_title')}</ModalHeader>
          <ModalBody>
            {/* Role selection */}
            <div className="flex gap-2 mb-4">
              <Button
                size="sm"
                variant={addRole === 'provider' ? 'solid' : 'flat'}
                color={addRole === 'provider' ? 'success' : 'default'}
                onPress={() => setAddRole('provider')}
                aria-pressed={addRole === 'provider'}
                className={addRole !== 'provider' ? 'bg-theme-elevated text-theme-muted' : ''}
              >
                {t('roles.giving')}
              </Button>
              <Button
                size="sm"
                variant={addRole === 'receiver' ? 'solid' : 'flat'}
                color={addRole === 'receiver' ? 'warning' : 'default'}
                onPress={() => setAddRole('receiver')}
                aria-pressed={addRole === 'receiver'}
                className={addRole !== 'receiver' ? 'bg-theme-elevated text-theme-muted' : ''}
              >
                {t('roles.receiving')}
              </Button>
            </div>

            <Input
              placeholder={t('detail.search_members_placeholder')}
              value={searchQuery}
              onChange={(e) => handleSearchMembers(e.target.value)}
              startContent={<Search className="w-4 h-4 text-theme-muted" aria-hidden="true" />}
              aria-label={t('detail.search_members_placeholder')}
              endContent={isSearching ? <span role="status" aria-busy="true" aria-label={t('loading', { ns: 'common' })}><Spinner size="sm" /></span> : null}
              classNames={{
                input: 'bg-transparent text-theme-primary',
                inputWrapper: 'bg-theme-elevated border-theme-default',
              }}
            />

            {searchResults.length > 0 && (
              <div className="mt-4 space-y-2 max-h-60 overflow-y-auto">
                {searchResults.map((result) => {
                  const displayName = result.name || resolveUserDisplayName(result) || 'Unknown';
                  return (
                    <div
                      key={result.id}
                      className="flex items-center justify-between p-3 rounded-lg bg-theme-elevated"
                    >
                      <div className="flex items-center gap-3">
                        <Avatar
                          src={resolveAvatarUrl(result.avatar_url || result.avatar)}
                          name={displayName}
                          size="sm"
                        />
                        <div>
                          <p className="font-medium text-theme-primary text-sm">{displayName}</p>
                          {result.email && (
                            <p className="text-xs text-theme-subtle">{result.email}</p>
                          )}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="flat"
                        color={addRole === 'provider' ? 'success' : 'warning'}
                        onPress={() => handleAddParticipant(result.id)}
                        isLoading={isSubmitting}
                        startContent={<Plus className="w-3 h-3" aria-hidden="true" />}
                      >
                        {t('detail.add_as_role', { role: addRole === 'provider' ? t('roles.giving') : t('roles.receiving') })}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            {searchQuery.trim().length >= 2 && searchResults.length === 0 && !isSearching && (
              <div role="status" className="text-center py-4 text-theme-muted text-sm">
                {searchFailed ? t('detail.search_failed') : t('detail.no_members_found')}
              </div>
            )}
          </ModalBody>
          <ModalFooter>
            <Button
              variant="flat"
              onPress={() => setShowAddParticipantModal(false)}
              className="bg-theme-elevated text-theme-primary"
            >
              {t('detail.done')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </motion.div>
  );
}

export default GroupExchangeDetailPage;
