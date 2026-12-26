// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * One group exchange, for the coordinator who decides whether it can go ahead.
 *
 * Shows what a coordinator needs to judge it: what it is, who organises it, and
 * what each person will earn or pay, with a mark on whoever asked for checks.
 * While it waits, it can be approved or not approved; afterwards the page is a
 * record of the decision.
 *
 * It does not refresh itself in the background as the lists do: every read is
 * recorded as a look at the safeguarding choices of the people who asked.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import AlertCircle from 'lucide-react/icons/circle-alert';
import ArrowLeft from 'lucide-react/icons/arrow-left';
import CheckCircle from 'lucide-react/icons/circle-check-big';
import ClipboardList from 'lucide-react/icons/clipboard-list';
import FileText from 'lucide-react/icons/file-text';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import ShieldAlert from 'lucide-react/icons/shield-alert';
import UsersRound from 'lucide-react/icons/users-round';
import XCircle from 'lucide-react/icons/circle-x';
import { usePageTitle } from '@/hooks';
import { adminBroker } from '@/admin/api/adminApi';
import type { BrokerGroupExchangeDetail, BrokerGroupExchangePerson } from '@/admin/api/types';
import { useTenant, useToast } from '@/contexts';
import { resolveAvatarUrl } from '@/lib/helpers';
import { formatServerDateTime } from '@/lib/serverTime';
import { Alert, Avatar, Button, Card, CardBody, CardHeader, Chip } from '@/components/ui';
import { BrokerEmptyState, BrokerPageShell, BrokerSkeleton } from '../components';
import { BrokerQueueNav } from '../components/BrokerQueueNav';
import {
  GroupExchangeDecisionModal,
  type GroupExchangeDecision,
} from '../components/exchanges/GroupExchangeDecisionModal';
import { MemberName } from '../BrokerMemberWindow';
import { useBrokerBreadcrumbLabel } from '../BrokerBreadcrumbContext';
import { useBrokerQueue } from '../useBrokerQueue';

const cardClass = 'rounded-2xl border border-divider/70 bg-surface shadow-sm shadow-black/[0.03]';

const LIST_PATH = '/broker/group-exchanges';

/** What the page can say when there is no exchange to show. */
type LoadErrorKind = 'invalid_id' | 'not_found' | 'own' | 'load_failed';

/**
 * Answers that mean "what you read is out of date": the exchange is read again
 * so the coordinator can decide about what it says now. Anything else (no
 * connection, a check that is unavailable) can simply be tried again.
 */
const READ_AGAIN_CODES = new Set(['EXCHANGE_CHANGED', 'CONTACT_NOT_ALLOWED', 'INVALID_STATUS', 'FORBIDDEN', 'NOT_FOUND']);

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-medium text-foreground">{children}</dd>
    </div>
  );
}

function AskedForChecks() {
  const { t } = useTranslation('broker');
  return (
    <Chip size="sm" variant="soft" color="warning">
      <ShieldAlert size={12} aria-hidden="true" />
      <Chip.Label>{t('group_exchanges.asked_for_checks')}</Chip.Label>
    </Chip>
  );
}

function PersonRow({ person, hours }: { person: BrokerGroupExchangePerson; hours: number | undefined }) {
  const { t } = useTranslation('broker');
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <Avatar
        src={person.avatar_url ? resolveAvatarUrl(person.avatar_url) : undefined}
        name={person.name}
        size="sm"
        className="shrink-0"
      />
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate text-sm">
          <MemberName userId={person.user_id} name={person.name} />
        </p>
        {hours !== undefined && (
          <p className="text-sm tabular-nums text-muted">
            {t(person.role === 'provider' ? 'group_exchanges.earns' : 'group_exchanges.pays', { count: hours })}
          </p>
        )}
      </div>
      {person.asked_for_checks && <AskedForChecks />}
    </li>
  );
}

/** Keyed on the id: moving to the next exchange must not carry over typed text or messages. */
export default function GroupExchangeDetailPage() {
  const { id } = useParams<{ id: string }>();
  return <GroupExchangeDetail key={id} id={Number(id)} />;
}

function GroupExchangeDetail({ id }: { id: number }) {
  const { t } = useTranslation('broker');
  // The names of the kinds and the two sides are the ones members see.
  const { t: tMember } = useTranslation('group_exchanges');
  usePageTitle(t('group_exchanges.detail_title'));
  const [searchParams] = useSearchParams();
  const { tenantPath } = useTenant();
  const toast = useToast();
  const validId = Number.isInteger(id) && id > 0;

  const [data, setData] = useState<BrokerGroupExchangeDetail | null>(null);
  const [loading, setLoading] = useState(validId);
  const [errorKind, setErrorKind] = useState<LoadErrorKind | null>(validId ? null : 'invalid_id');
  const [readingAgain, setReadingAgain] = useState(false);
  /** The server's own words when a decision could not be used. */
  const [notice, setNotice] = useState<string | null>(null);

  const [decision, setDecision] = useState<GroupExchangeDecision | null>(null);
  const [drafts, setDrafts] = useState<Record<GroupExchangeDecision, string>>({ approve: '', refuse: '' });
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // State alone lets a second press through before the button is redrawn.
  const sendingRef = useRef(false);

  useBrokerBreadcrumbLabel(data?.title ?? null);

  const queueParam = searchParams.get('queue');
  const backPath = queueParam === 'approved' || queueParam === 'refused' ? `${LIST_PATH}?status=${queueParam}` : LIST_PATH;

  const queue = useBrokerQueue({
    currentId: validId ? id : null,
    fetchQueue: async () => {
      const res = await adminBroker.getGroupExchanges({ status: 'waiting' });
      if (!res.success || !Array.isArray(res.data)) return null;
      return { ids: res.data.map((e) => e.id), total: res.meta?.total ?? res.data.length };
    },
    itemPath: (next) => `${LIST_PATH}/${next}`,
    listPath: LIST_PATH,
  });

  const requestRef = useRef(0);
  const load = useCallback(async (quiet = false) => {
    const request = ++requestRef.current;
    if (quiet) setReadingAgain(true);
    else setLoading(true);
    const res = await adminBroker.showGroupExchange(id).catch(() => null);
    if (request !== requestRef.current) return;
    if (res?.success && res.data) {
      setData(res.data);
      setErrorKind(null);
    } else {
      setData(null);
      setErrorKind(res?.code === 'NOT_FOUND' ? 'not_found' : res?.code === 'FORBIDDEN' ? 'own' : 'load_failed');
    }
    setLoading(false);
    setReadingAgain(false);
  }, [id]);

  useEffect(() => {
    if (validId) void load();
    // An answer that arrives after the page has gone is dropped.
    return () => {
      requestRef.current += 1;
    };
  }, [validId, load]);

  const openDecision = (next: GroupExchangeDecision) => {
    setSendError(null);
    setDecision(next);
  };

  const submit = async () => {
    if (!data || !decision || sendingRef.current) return;
    const text = drafts[decision].trim();
    if (decision === 'refuse' && !text) {
      setSendError(t('group_exchanges.reason_missing'));
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setSendError(null);
    const res = await (decision === 'approve'
      ? adminBroker.approveGroupExchange(id, data.approval_token, text || undefined)
      : adminBroker.rejectGroupExchange(id, text)
    ).catch(() => null);
    sendingRef.current = false;
    setSending(false);

    if (res?.success) {
      toast.success(t(decision === 'approve' ? 'group_exchanges.approved_success' : 'group_exchanges.refused_success'));
      setNotice(null);
      setDrafts({ approve: '', refuse: '' });
    } else if (res?.code && READ_AGAIN_CODES.has(res.code)) {
      // The typed text stays: reopening the dialog shows it again.
      setNotice(res.error || t('group_exchanges.action_failed'));
    } else {
      setSendError(res?.error || t('group_exchanges.action_failed'));
      return;
    }
    setDecision(null);
    await load(true);
  };

  const backButton = (
    <Button
      as={Link}
      to={tenantPath(backPath)}
      variant="tertiary"
      size="sm"
      startContent={<ArrowLeft size={16} aria-hidden="true" />}
    >
      {t('group_exchanges.detail_back')}
    </Button>
  );

  const noticeAlert = notice && (
    <Alert
      role="alert"
      color="warning"
      className="mb-6 rounded-2xl border border-warning/40 border-l-4 border-l-warning bg-surface p-4 shadow-sm"
      classNames={{ description: 'text-sm leading-6 text-foreground' }}
      icon={<AlertCircle size={20} aria-hidden="true" />}
      description={notice}
    />
  );

  if (loading || errorKind || !data) {
    const error = {
      invalid_id: { title: t('exchanges.detail_invalid_id'), hint: undefined },
      not_found: { title: t('exchanges.detail_not_found'), hint: t('group_exchanges.detail_not_found_hint') },
      own: { title: t('group_exchanges.detail_own_title'), hint: t('group_exchanges.detail_own_hint') },
      load_failed: { title: t('exchanges.detail_load_failed'), hint: t('group_exchanges.load_error_hint') },
    }[errorKind ?? 'load_failed'];
    return (
      <BrokerPageShell
        title={t('group_exchanges.detail_title')}
        description={t('group_exchanges.detail_description')}
        icon={UsersRound}
        color="accent"
        actions={loading ? backButton : undefined}
      >
        {noticeAlert}
        {loading ? (
          <BrokerSkeleton variant="detail" />
        ) : (
          <BrokerEmptyState
            icon={AlertCircle}
            color="danger"
            title={error.title}
            hint={error.hint}
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {errorKind === 'load_failed' && (
                  <Button
                    variant="tertiary"
                    size="sm"
                    startContent={<RefreshCw size={16} aria-hidden="true" />}
                    onPress={() => void load()}
                  >
                    {t('exchanges.retry')}
                  </Button>
                )}
                {backButton}
              </div>
            }
          />
        )}
      </BrokerPageShell>
    );
  }

  const waiting = data.status === 'pending_broker';
  const refused = data.decision === 'refused';
  const someoneAsked = data.organizer_asked_for_checks || data.people.some((person) => person.asked_for_checks);
  const sides = [
    { role: 'provider', title: tMember('roles.giving') },
    { role: 'receiver', title: tMember('roles.receiving') },
  ].map((side) => ({ ...side, people: data.people.filter((person) => person.role === side.role) }));
  // The same person can be on both sides, so the side is part of the match.
  const hoursOf = (person: BrokerGroupExchangePerson) =>
    data.calculated_split.find((line) => line.user_id === person.user_id && line.role === person.role)?.hours;

  return (
    <BrokerPageShell
      title={data.title}
      description={waiting ? t('group_exchanges.detail_description') : undefined}
      icon={UsersRound}
      color="accent"
      help={{ sectionId: 'broker_group_activities', articleId: 'broker_group_exchange_basics' }}
      actions={
        <>
          <BrokerQueueNav queue={queue} />
          {backButton}
        </>
      }
      // Below the title, which a member wrote and can be long.
      toolbar={waiting ? (
            <div className="flex flex-wrap gap-2">
              <Button
                color="success"
                size="sm"
                startContent={<CheckCircle size={16} aria-hidden="true" />}
                onPress={() => openDecision('approve')}
                isDisabled={readingAgain}
              >
                {t('exchanges.approve')}
              </Button>
              <Button
                variant="danger-soft"
                size="sm"
                startContent={<XCircle size={16} aria-hidden="true" />}
                onPress={() => openDecision('refuse')}
                isDisabled={readingAgain}
              >
                {t('group_exchanges.refuse')}
              </Button>
            </div>
      ) : undefined}
    >
      {noticeAlert}

      {!waiting && data.decision && (
        <Card className={`${cardClass} mb-6`}>
          <CardHeader className="flex flex-row flex-wrap items-center gap-3 pb-0">
            <ClipboardList size={18} className="text-muted" aria-hidden="true" />
            <h2 className="font-semibold tracking-tight">{t('group_exchanges.col_decision')}</h2>
            <Chip size="sm" variant="soft" color={refused ? 'danger' : 'success'} className="ml-auto">
              <Chip.Label>
                {refused
                  ? t('dashboard.activity.chip_group_exchange_rejected')
                  : t('dashboard.activity.chip_group_exchange_approved')}
              </Chip.Label>
            </Chip>
          </CardHeader>
          <CardBody>
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {data.decided_by && <Fact label={t('group_exchanges.decided_by_label')}>{data.decided_by}</Fact>}
              <Fact label={t('exchanges.col_decided_at')}>{formatServerDateTime(data.decided_at)}</Fact>
              {data.notes && (
                <div className="sm:col-span-2">
                  <Fact label={refused ? t('group_exchanges.reason_shown_label') : t('group_exchanges.note_shown_label')}>
                    <span className="whitespace-pre-wrap font-normal">{data.notes}</span>
                  </Fact>
                </div>
              )}
            </dl>
          </CardBody>
        </Card>
      )}

      <Card className={`${cardClass} mb-6`}>
        <CardHeader className="flex flex-row items-center gap-3 pb-0">
          <FileText size={18} className="text-accent" aria-hidden="true" />
          <h2 className="font-semibold tracking-tight">{t('group_exchanges.about_title')}</h2>
        </CardHeader>
        <CardBody className="space-y-4">
          <p className={`whitespace-pre-wrap break-words text-sm leading-6 ${data.description ? 'text-foreground' : 'text-muted'}`}>
            {data.description || t('group_exchanges.no_description')}
          </p>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Fact label={t('group_exchanges.col_organiser')}>
              <span className="flex flex-wrap items-center gap-2">
                <Avatar
                  src={data.organizer_avatar ? resolveAvatarUrl(data.organizer_avatar) : undefined}
                  name={data.organizer_name}
                  size="sm"
                  className="shrink-0"
                />
                <span className="min-w-0">
                  <MemberName userId={data.organizer_id} name={data.organizer_name} />
                </span>
                {data.organizer_asked_for_checks && <AskedForChecks />}
              </span>
            </Fact>
            <Fact label={t('group_exchanges.kind_label')}>
              {tMember(`kinds.${data.split_type}.title`, { defaultValue: data.split_type })}
            </Fact>
            {/* For the other kinds this number is per person; the list below has the real ones. */}
            {['equal', 'weighted'].includes(data.split_type) && (
              <Fact label={t('exchanges.detail_hours_label')}>
                {t('exchanges.settle_hours_value', { count: data.total_hours })}
              </Fact>
            )}
            <Fact label={t('exchanges.detail_created_label')}>{formatServerDateTime(data.created_at)}</Fact>
            {waiting && (
              <Fact label={t('group_exchanges.waiting_since_label')}>
                {formatServerDateTime(data.approval_requested_at)}
              </Fact>
            )}
          </dl>
        </CardBody>
      </Card>

      <Card className={cardClass}>
        <CardHeader className="flex flex-row items-center gap-3 pb-0">
          <UsersRound size={18} className="text-accent" aria-hidden="true" />
          <h2 className="font-semibold tracking-tight">{t('group_exchanges.people_title')}</h2>
        </CardHeader>
        <CardBody className="space-y-4">
          {waiting && <p className="text-sm text-muted">{t('group_exchanges.people_intro')}</p>}
          {someoneAsked && (
            <p className="rounded-lg bg-surface-secondary px-3 py-2 text-sm leading-6 text-foreground">
              {t('group_exchanges.asked_note')}
            </p>
          )}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {sides.map((side) => side.people.length > 0 && (
              <section key={side.role} aria-labelledby={`group-exchange-${side.role}`} className="min-w-0">
                <h3 id={`group-exchange-${side.role}`} className="text-sm font-semibold text-foreground">
                  {side.title}
                </h3>
                <ul className="divide-y divide-divider/70">
                  {side.people.map((person) => (
                    <PersonRow key={person.user_id} person={person} hours={hoursOf(person)} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
          {data.community_fund_hours > 0 && (
            <p className="text-sm tabular-nums text-muted">
              {t('group_exchanges.to_fund', { count: data.community_fund_hours })}
            </p>
          )}
        </CardBody>
      </Card>

      {decision && (
        <GroupExchangeDecisionModal
          decision={decision}
          text={drafts[decision]}
          onTextChange={(text) => setDrafts((current) => ({ ...current, [decision]: text }))}
          error={sendError}
          sending={sending}
          onSubmit={() => void submit()}
          onClose={() => setDecision(null)}
        />
      )}
    </BrokerPageShell>
  );
}
