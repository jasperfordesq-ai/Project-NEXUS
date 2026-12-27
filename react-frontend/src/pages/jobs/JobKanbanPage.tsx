// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Chip } from '@/components/ui/Chip';
import { GlassCard } from '@/components/ui/GlassCard';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { NumberField } from '@/components/ui/NumberField';
import { Select, SelectItem } from '@/components/ui/Select';
import { Spinner } from '@/components/ui/Spinner';
import { Tabs, Tab } from '@/components/ui/Tabs';
import { Textarea } from '@/components/ui/Textarea';
import { Popover, PopoverTrigger, PopoverContent, PopoverHeading } from '@/components/ui/Popover';
/**
 * Job Kanban Pipeline Page
 *
 * Drag-and-drop board for employers to manage applications to a job posting.
 * Columns: Applied | Screening | Interview | Offer | Accepted | Rejected
 * Uses HTML5 native drag events — no external DnD library.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { motion } from '@/lib/motion';

import ArrowLeft from 'lucide-react/icons/arrow-left';
import Briefcase from 'lucide-react/icons/briefcase';
import Download from 'lucide-react/icons/download';
import FileText from 'lucide-react/icons/file-text';
import Calendar from 'lucide-react/icons/calendar';
import Percent from 'lucide-react/icons/percent';
import DollarSign from 'lucide-react/icons/dollar-sign';
import Sparkles from 'lucide-react/icons/sparkles';
import Star from 'lucide-react/icons/star';
import ScrollText from 'lucide-react/icons/scroll-text';
import { useTranslation } from 'react-i18next';
import { useAuth, useToast, useTenant } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { usePageTitle } from '@/hooks';
import { PageMeta } from '@/components/seo';
import { resolveAvatarUrl, getFormattingLocale } from '@/lib/helpers';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface KanbanApplication {
  id: number;
  vacancy_id: number;
  user_id: number;
  status: string;
  stage: string;
  message: string | null;
  created_at: string;
  match_percentage?: number | null;
  has_cv?: boolean;
  applicant: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
}

interface KanbanVacancy {
  id: number;
  title: string;
  user_id: number;
  status: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const COLUMNS: Array<{
  id: string;
  status: string;
  color: 'default' | 'accent' | 'warning' | 'success' | 'danger';
}> = [
  { id: 'Applied',    status: 'pending',    color: 'default' },
  { id: 'Screening',  status: 'screening',  color: 'accent' },
  { id: 'Interview',  status: 'interview',  color: 'default' },
  { id: 'Offer',      status: 'offer',      color: 'warning' },
  { id: 'Accepted',   status: 'accepted',   color: 'success' },
  { id: 'Rejected',   status: 'rejected',   color: 'danger' },
];

const STATUS_TO_COLUMN: Record<string, string> = {
  applied:   'Applied',
  pending:   'Applied',
  screening: 'Screening',
  reviewed:  'Screening',
  interview: 'Interview',
  offer:     'Offer',
  accepted:  'Accepted',
  rejected:  'Rejected',
};

function getApplicationStatusLabel(t: (key: string) => string, status: string): string {
  switch (status) {
    case 'applied':
      return t('application_status.applied');
    case 'pending':
      return t('application_status.pending');
    case 'screening':
      return t('application_status.screening');
    case 'reviewed':
      return t('application_status.reviewed');
    case 'interview':
      return t('application_status.interview');
    case 'offer':
      return t('application_status.offer');
    case 'accepted':
      return t('application_status.accepted');
    case 'rejected':
      return t('application_status.rejected');
    case 'withdrawn':
      return t('application_status.withdrawn');
    default:
      return t('application_status.pending');
  }
}

// ---------------------------------------------------------------------------
// ApplicationKanbanCard
// ---------------------------------------------------------------------------

interface AppCardProps {
  application: KanbanApplication;
  onDragStart: (appId: number) => void;
  /** WCAG 2.5.1 — keyboard-accessible stage change (alternative to drag-and-drop) */
  onStageChange?: (appId: number, targetStatus: string) => void;
  onDownloadCv?: (appId: number, applicantName: string) => void;
  onScheduleInterview?: (app: KanbanApplication) => void;
  onSendOffer?: (app: KanbanApplication) => void;
  onScoreApplicant?: (app: KanbanApplication) => void;
  onSelect?: (id: number, checked: boolean) => void;
  isSelected?: boolean;
  aiRanking?: { rank: number; score: number; reason: string };
}

function AppKanbanCard({ application, onDragStart, onStageChange, onDownloadCv, onScheduleInterview, onSendOffer, onScoreApplicant, onSelect, isSelected, aiRanking }: AppCardProps) {
  const { t } = useTranslation('jobs');
  const appliedDate = new Date(application.created_at);
  const stage = application.stage ?? application.status;
  const [isDragging, setIsDragging] = useState(false);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      draggable
      role="listitem"
      aria-label={`${application.applicant.name} - ${getApplicationStatusLabel(t, stage)}`}
      aria-grabbed={isDragging}
      onDragStart={() => { setIsDragging(true); onDragStart(application.id); }}
      onDragEnd={() => setIsDragging(false)}
      className="cursor-grab active:cursor-grabbing select-none"
    >
      <GlassCard className="p-3 space-y-2 hover:shadow-md transition-shadow">
        {/* Selection checkbox */}
        {onSelect && (
          <div className="flex items-center gap-2 mb-2">
            <Checkbox
              isSelected={isSelected ?? false}
              onValueChange={(checked) => onSelect(application.id, checked)}
              size="sm"
              aria-label={t('kanban.select_applicant', { name: application.applicant.name })}
              onClick={(e: React.MouseEvent) => e.stopPropagation()}
            />
          </div>
        )}

        {/* Applicant header */}
        <div className="flex items-center gap-2">
          <Avatar
            name={application.applicant.name}
            src={resolveAvatarUrl(application.applicant.avatar_url)}
            size="sm"
            isBordered
          />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-theme-primary truncate">
              {application.applicant.name}
            </p>
            {aiRanking && (
              <div className="flex items-center gap-1.5 mt-1">
                <Chip size="sm" variant="tertiary" color={aiRanking.score >= 70 ? 'success' : aiRanking.score >= 40 ? 'warning' : 'default'}>
                  {t('kanban.ai_score', { score: aiRanking.score })}
                </Chip>
                {/* Tap/click opens the AI ranking reason (hover doesn't exist on touch) */}
                <Popover placement="bottom-start">
                  <PopoverTrigger>
                    <Button
                      variant="light"
                      size="sm"
                      className="h-auto min-h-0 min-w-0 p-0.5"
                      aria-label={t('kanban.ai_score', { score: aiRanking.score })}
                    >
                      <span className="text-[10px] text-muted">#{aiRanking.rank}</span>
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="max-w-[18rem] px-3 py-2 text-xs text-theme-muted">
                    <PopoverHeading className="sr-only">{t('kanban.ai_score', { score: aiRanking.score })}</PopoverHeading>
                    {aiRanking.reason}
                  </PopoverContent>
                </Popover>
              </div>
            )}
          </div>
        </div>

        {/* Meta */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-theme-subtle">
          <span className="flex items-center gap-1">
            <Calendar size={11} aria-hidden="true" />
            {appliedDate.toLocaleDateString(getFormattingLocale())}
          </span>
          {application.match_percentage != null && (
            <span className="flex items-center gap-1 text-accent font-medium">
              <Percent size={11} aria-hidden="true" />
              {application.match_percentage}% {t('match.title')}
            </span>
          )}
        </div>

        {/* Cover message preview */}
        {application.message && (
          <p className="text-xs text-theme-muted line-clamp-2 italic">
            &ldquo;{application.message}&rdquo;
          </p>
        )}

        {/* CV download */}
        {application.has_cv && onDownloadCv && (
          <Button
            size="sm"
            variant="flat"
            className="w-full bg-theme-elevated text-theme-muted text-xs"
            startContent={<Download size={12} aria-hidden="true" />}
            onPress={() => onDownloadCv(application.id, application.applicant.name)}
          >
            {t('kanban.download_cv')}
          </Button>
        )}

        {/* Schedule Interview button — shown for screening/reviewed stage */}
        {(stage === 'screening' || stage === 'reviewed') && onScheduleInterview && (
          <Button
            size="sm"
            variant="flat"
            color="secondary"
            className="w-full text-xs"
            startContent={<Calendar size={14} aria-hidden="true" />}
            onPress={() => onScheduleInterview(application)}
          >
            {t('interview.schedule')}
          </Button>
        )}

        {/* Send Offer button — shown for interview stage */}
        {stage === 'interview' && onSendOffer && (
          <Button
            size="sm"
            variant="flat"
            color="warning"
            className="w-full text-xs"
            startContent={<DollarSign size={14} aria-hidden="true" />}
            onPress={() => onSendOffer(application)}
          >
            {t('offer.send')}
          </Button>
        )}

        {/* Feature 4: Score button */}
        {onScoreApplicant && (
          <Button
            size="sm"
            variant="flat"
            className="w-full text-xs bg-theme-elevated text-theme-muted"
            startContent={<Star size={12} aria-hidden="true" />}
            onPress={() => onScoreApplicant(application)}
          >
            {t('scorecard.title')}
          </Button>
        )}

        {/* WCAG 2.5.1 — keyboard-accessible stage selector as single-pointer
            alternative to the drag-and-drop column reordering above */}
        {onStageChange && (
          <Select
            size="sm"
            aria-label={t('kanban.change_stage_aria', { name: application.applicant.name })}
            selectedKeys={new Set([stage])}
            onSelectionChange={(keys) => {
              const selected = Array.from(keys)[0] as string | undefined;
              if (selected && selected !== stage) {
                onStageChange(application.id, selected);
              }
            }}
            classNames={{
              trigger: 'min-h-7 h-7 text-xs bg-theme-elevated border-theme-default',
              value: 'text-xs',
            }}
          >
            {COLUMNS.map((col) => (
              <SelectItem key={col.status} id={col.status} textValue={getApplicationStatusLabel(t, col.status)}>
                {getApplicationStatusLabel(t, col.status)}
              </SelectItem>
            ))}
          </Select>
        )}
      </GlassCard>
    </motion.div>
  );
}

// ---------------------------------------------------------------------------
// KanbanColumn
// ---------------------------------------------------------------------------

interface ColumnProps {
  column: typeof COLUMNS[number];
  applications: KanbanApplication[];
  onDragStart: (appId: number) => void;
  onDrop: (columnStatus: string) => void;
  /** WCAG 2.5.1 — keyboard-accessible stage change (passed through to cards) */
  onStageChange?: (appId: number, targetStatus: string) => void;
  onDownloadCv?: (appId: number, applicantName: string) => void;
  onScheduleInterview?: (app: KanbanApplication) => void;
  onSendOffer?: (app: KanbanApplication) => void;
  onScoreApplicant?: (app: KanbanApplication) => void;
  onSelect?: (id: number, checked: boolean) => void;
  selectedAppIds?: Set<number>;
  aiRankings?: Record<number, { rank: number; score: number; reason: string }>;
}

function KanbanColumn({ column, applications, onDragStart, onDrop, onStageChange, onDownloadCv, onScheduleInterview, onSendOffer, onScoreApplicant, onSelect, selectedAppIds, aiRankings }: ColumnProps) {
  const { t } = useTranslation('jobs');
  const [isDragOver, setIsDragOver] = useState(false);

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    onDrop(column.status);
  };

  return (
    <div className="flex-shrink-0 w-64">
      {/* Column header */}
      <div className="flex items-center gap-2 mb-3">
        <Chip size="sm" color={column.color} variant="tertiary" className="font-medium">
          {getApplicationStatusLabel(t, column.status)}
        </Chip>
        <span className="text-xs text-theme-subtle font-medium bg-theme-elevated rounded-full px-2 py-0.5">
          {applications.length}
        </span>
      </div>

      {/* Drop zone */}
      <div
        role="list"
        aria-label={getApplicationStatusLabel(t, column.status)}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`min-h-48 rounded-xl p-2 space-y-2 transition-colors ${
          isDragOver
            ? 'bg-accent/10 border-2 border-accent/40 border-dashed'
            : 'bg-theme-elevated/50 border-2 border-transparent'
        }`}
      >
        {applications.length === 0 ? (
          <div className="flex items-center justify-center h-24 text-theme-subtle text-xs">
            <FileText size={16} className="mr-1" aria-hidden="true" />
            {t('kanban.drop_here')}
          </div>
        ) : (
          applications.map((app) => (
            <AppKanbanCard
              key={app.id}
              application={app}
              onDragStart={onDragStart}
              onStageChange={onStageChange}
              onDownloadCv={onDownloadCv}
              onScheduleInterview={onScheduleInterview}
              onSendOffer={onSendOffer}
              onScoreApplicant={onScoreApplicant}
              onSelect={onSelect}
              isSelected={selectedAppIds?.has(app.id)}
              aiRanking={aiRankings?.[app.id]}
            />
          ))
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// JobKanbanPage
// ---------------------------------------------------------------------------

export function JobKanbanPage() {
  const { t } = useTranslation('jobs');
  const { id } = useParams<{ id: string }>();
  const { user, isAuthenticated } = useAuth();
  const { tenantPath } = useTenant();
  const toast = useToast();

  const [vacancy, setVacancy] = useState<KanbanVacancy | null>(null);
  const [applications, setApplications] = useState<KanbanApplication[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);

  // Feature 1: Interview scheduling
  const [interviewModalApp, setInterviewModalApp] = useState<KanbanApplication | null>(null);
  const [interviewForm, setInterviewForm] = useState({
    interview_type: 'video' as 'video' | 'phone' | 'in_person',
    scheduled_at: '',
    duration_mins: 60,
    location_notes: '',
  });
  const [isSubmittingInterview, setIsSubmittingInterview] = useState(false);

  // Feature 2: Offer
  const [offerModalApp, setOfferModalApp] = useState<KanbanApplication | null>(null);
  const [offerForm, setOfferForm] = useState({
    salary_offered: '',
    salary_currency: 'EUR',
    salary_type: 'annual' as 'hourly' | 'monthly' | 'annual',
    start_date: '',
    message: '',
  });
  const [isSubmittingOffer, setIsSubmittingOffer] = useState(false);

  // Feature 4: Scorecard
  const [scorecardModalApp, setScorecardModalApp] = useState<KanbanApplication | null>(null);

  // Bulk selection state
  const [selectedAppIds, setSelectedAppIds] = useState<Set<number>>(new Set());
  const [bulkStatus, setBulkStatus] = useState('');
  const [isBulkUpdating, setIsBulkUpdating] = useState(false);
  const [scorecardCriteria, setScorecardCriteria] = useState([
    { label: t('scorecard.communication'), score: 5 },
    { label: t('scorecard.technical'), score: 5 },
    { label: t('scorecard.cultural_fit'), score: 5 },
    { label: t('scorecard.experience'), score: 5 },
    { label: t('scorecard.motivation'), score: 5 },
  ]);
  const [scorecardNotes, setScorecardNotes] = useState('');
  const [isSubmittingScorecard, setIsSubmittingScorecard] = useState(false);

  // AI Ranking
  const [aiRankings, setAiRankings] = useState<Record<number, { rank: number; score: number; reason: string; community_xp?: number; community_level?: number; community_exchanges?: number; community_rating?: number | null; community_badges?: number }>>({});
  const [isRanking, setIsRanking] = useState(false);

  // Activity Log (audit trail)
  const [activeTab, setActiveTab] = useState<'pipeline' | 'activity'>('pipeline');
  const [auditEvents, setAuditEvents] = useState<Array<{ type: string; timestamp: string; actor: string; description: string; details: string | null }>>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);

  usePageTitle(vacancy ? `${t('kanban.pipeline_title')} — ${vacancy.title}` : t('kanban.pipeline_title'));

  const abortRef = useRef<AbortController | null>(null);
  // In-flight status-change lock — prevents double PUTs (and stale reverts) when a
  // card is dragged or its stage select is changed twice in quick succession.
  const inFlightStatusRef = useRef<Set<number>>(new Set());
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  const loadData = useCallback(async () => {
    if (!id) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setError(null);
    try {
      const [vacancyRes, appsRes] = await Promise.all([
        api.get<KanbanVacancy>(`/v2/jobs/${id}`),
        api.get<KanbanApplication[]>(`/v2/jobs/${id}/applications`),
      ]);
      if (controller.signal.aborted) return;

      if (vacancyRes.success && vacancyRes.data) {
        setVacancy(vacancyRes.data);
      } else {
        setError(tRef.current('detail.not_found'));
        return;
      }
      if (appsRes.success && appsRes.data) {
        setApplications(appsRes.data);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('JobKanbanPage: failed to load data', err);
      setError(tRef.current('detail.unable_to_load'));
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadData();
    return () => { abortRef.current?.abort(); };
  }, [loadData]);

  const isOwner = vacancy && user && vacancy.user_id === user.id;

  const handleDragStart = (appId: number) => {
    setDraggingId(appId);
  };

  const handleDrop = async (targetStatus: string) => {
    if (draggingId == null) return;
    const capturedId = draggingId;
    const app = applications.find((a) => a.id === capturedId);
    if (!app) return;

    // Ignore re-entry while a status change for this card is still in flight —
    // a second PUT could revert to a stale status if it resolves after the first.
    if (inFlightStatusRef.current.has(capturedId)) {
      setDraggingId(null);
      return;
    }

    // Normalize current status to column status
    const currentColumn = STATUS_TO_COLUMN[app.stage ?? app.status];
    const targetColumn = COLUMNS.find((c) => c.status === targetStatus)?.id;
    if (currentColumn === targetColumn) {
      setDraggingId(null);
      return;
    }

    // Optimistic update
    setApplications((prev) =>
      prev.map((a) => a.id === capturedId ? { ...a, status: targetStatus, stage: targetStatus } : a)
    );
    setDraggingId(null);
    inFlightStatusRef.current.add(capturedId);

    try {
      const response = await api.put(`/v2/jobs/applications/${capturedId}`, { status: targetStatus });
      if (!response.success) {
        // Revert on failure
        setApplications((prev) =>
          prev.map((a) => a.id === capturedId ? { ...a, status: app.status, stage: app.stage } : a)
        );
        toastRef.current.error(tRef.current('detail.status_update_error'));
      } else {
        toastRef.current.success(tRef.current('detail.status_updated'));
      }
    } catch (err) {
      logError('JobKanbanPage: failed to update status', err);
      setApplications((prev) =>
        prev.map((a) => a.id === capturedId ? { ...a, status: app.status, stage: app.stage } : a)
      );
      toastRef.current.error(tRef.current('detail.status_update_error'));
    } finally {
      inFlightStatusRef.current.delete(capturedId);
    }
  };

  // WCAG 2.5.1 — keyboard-accessible stage change (single-pointer alternative to drag-and-drop)
  const handleStageChange = async (appId: number, targetStatus: string) => {
    const app = applications.find((a) => a.id === appId);
    if (!app) return;

    // Ignore re-entry while a status change for this card is still in flight.
    if (inFlightStatusRef.current.has(appId)) return;

    // Optimistic update
    setApplications((prev) =>
      prev.map((a) => a.id === appId ? { ...a, status: targetStatus, stage: targetStatus } : a)
    );
    inFlightStatusRef.current.add(appId);

    try {
      const response = await api.put(`/v2/jobs/applications/${appId}`, { status: targetStatus });
      if (!response.success) {
        setApplications((prev) =>
          prev.map((a) => a.id === appId ? { ...a, status: app.status, stage: app.stage } : a)
        );
        toastRef.current.error(tRef.current('detail.status_update_error'));
      } else {
        toastRef.current.success(tRef.current('detail.status_updated'));
      }
    } catch (err) {
      logError('JobKanbanPage: failed to update status via select', err);
      setApplications((prev) =>
        prev.map((a) => a.id === appId ? { ...a, status: app.status, stage: app.stage } : a)
      );
      toastRef.current.error(tRef.current('detail.status_update_error'));
    } finally {
      inFlightStatusRef.current.delete(appId);
    }
  };

  const handleDownloadCv = async (appId: number, applicantName: string) => {
    const safeName = applicantName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'applicant';

    try {
      await api.download(`/v2/jobs/applications/${appId}/cv`, {
        filename: `CV-${safeName}.pdf`,
      });
    } catch (err) {
      logError('JobKanbanPage: failed to download CV', err);
      toastRef.current.error(tRef.current('detail.cv_download_error'));
    }
  };

  // Helper to move a card to a target status (used by interview/offer submit)
  const handleMoveCard = async (appId: number, targetStatus: string) => {
    const app = applications.find((a) => a.id === appId);
    if (!app) return;
    if (inFlightStatusRef.current.has(appId)) return;
    setApplications((prev) =>
      prev.map((a) => a.id === appId ? { ...a, status: targetStatus, stage: targetStatus } : a)
    );
    inFlightStatusRef.current.add(appId);
    try {
      const response = await api.put(`/v2/jobs/applications/${appId}`, { status: targetStatus });
      if (!response.success) {
        setApplications((prev) =>
          prev.map((a) => a.id === appId ? { ...a, status: app.status, stage: app.stage } : a)
        );
        toastRef.current.error(tRef.current('detail.status_update_error'));
      }
    } catch (err) {
      logError('JobKanbanPage: failed to move card', err);
      // Revert on failure
      setApplications((prev) =>
        prev.map((a) => a.id === appId ? { ...a, status: app.status, stage: app.stage } : a)
      );
    } finally {
      inFlightStatusRef.current.delete(appId);
    }
  };

  // Feature 1: Propose interview
  const handleProposeInterview = async () => {
    if (!interviewModalApp) return;
    const appId = interviewModalApp.id;
    setIsSubmittingInterview(true);
    try {
      const response = await api.post(`/v2/jobs/applications/${appId}/interview`, {
        ...interviewForm,
        // The box holds this browser's clock; the server needs to know which one that is.
        scheduled_at: new Date(interviewForm.scheduled_at).toISOString(),
      });
      if (response.success) {
        toastRef.current.success(tRef.current('interview.send_request'));
        setInterviewModalApp(null);
        await handleMoveCard(appId, 'interview');
      } else {
        toastRef.current.error(response.error || tRef.current('detail.status_update_error'));
      }
    } catch (err) {
      logError('JobKanbanPage: failed to propose interview', err);
      toastRef.current.error(tRef.current('detail.status_update_error'));
    } finally {
      setIsSubmittingInterview(false);
    }
  };

  // Feature 2: Send offer
  const handleSendOffer = async () => {
    if (!offerModalApp) return;
    const appId = offerModalApp.id;
    setIsSubmittingOffer(true);
    try {
      const response = await api.post(`/v2/jobs/applications/${appId}/offer`, offerForm);
      if (response.success) {
        toastRef.current.success(tRef.current('offer.send'));
        setOfferModalApp(null);
        setOfferForm({ salary_offered: '', salary_currency: 'EUR', salary_type: 'annual', start_date: '', message: '' });
        await handleMoveCard(appId, 'offer');
      } else {
        toastRef.current.error(response.error || tRef.current('detail.status_update_error'));
      }
      await loadData();
    } catch (err) {
      logError('JobKanbanPage: failed to send offer', err);
      toastRef.current.error(tRef.current('detail.status_update_error'));
    } finally {
      setIsSubmittingOffer(false);
    }
  };

  // Feature 4: Submit scorecard
  const handleSubmitScorecard = async () => {
    if (!scorecardModalApp) return;
    const appId = scorecardModalApp.id;
    setIsSubmittingScorecard(true);
    try {
      const payload = {
        criteria: scorecardCriteria.map((c) => ({ label: c.label, score: c.score, max_score: 10 })),
        notes: scorecardNotes,
      };
      const response = await api.put(`/v2/jobs/applications/${appId}/scorecard`, payload);
      if (response.success) {
        toastRef.current.success(tRef.current('scorecard.saved'));
        setScorecardModalApp(null);
        setScorecardNotes('');
        setScorecardCriteria([
          { label: tRef.current('scorecard.communication'), score: 5 },
          { label: tRef.current('scorecard.technical'), score: 5 },
          { label: tRef.current('scorecard.cultural_fit'), score: 5 },
          { label: tRef.current('scorecard.experience'), score: 5 },
          { label: tRef.current('scorecard.motivation'), score: 5 },
        ]);
      } else {
        toastRef.current.error(tRef.current('detail.status_update_error'));
      }
    } catch (err) {
      logError('JobKanbanPage: failed to submit scorecard', err);
      toastRef.current.error(tRef.current('detail.status_update_error'));
    } finally {
      setIsSubmittingScorecard(false);
    }
  };

  // Bulk selection handler
  const handleSelectApp = (appId: number, checked: boolean) => {
    setSelectedAppIds((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(appId);
      } else {
        next.delete(appId);
      }
      return next;
    });
  };

  // Bulk status update handler
  const handleBulkStatusUpdate = async () => {
    if (!id || !bulkStatus || selectedAppIds.size === 0) return;
    setIsBulkUpdating(true);
    try {
      const res = await api.post(`/v2/jobs/${id}/applications/bulk-status`, {
        application_ids: Array.from(selectedAppIds),
        status: bulkStatus,
      });
      // api.post resolves { success:false } on a 4xx/5xx WITHOUT throwing, so the
      // catch never fired — without gating on res.success a rejected bulk update
      // (invalid status, not-owned vacancy, app ids outside this vacancy) still
      // showed the "Applications updated" toast and cleared the selection while the
      // backend left every application unchanged.
      if (res.success) {
        toastRef.current.success(tRef.current('bulk.success'));
        setSelectedAppIds(new Set());
        setBulkStatus('');
        await loadData();
      } else {
        toastRef.current.error((res as { error?: string }).error || tRef.current('bulk.error'));
      }
    } catch (err) {
      logError('JobKanbanPage: bulk update failed', err);
      toastRef.current.error(tRef.current('bulk.error'));
    } finally {
      setIsBulkUpdating(false);
    }
  };

  // AI Rank handler
  const handleAiRank = useCallback(async () => {
    if (!id || isRanking) return;
    setIsRanking(true);
    try {
      const res = await api.post(`/v2/jobs/${id}/ai-rank`);
      if (res.success && res.data) {
        const data = res.data as { rankings: Array<{ application_id: number; rank: number; score: number; reason: string; community_xp?: number; community_level?: number; community_exchanges?: number; community_rating?: number | null; community_badges?: number }> };
        const map: typeof aiRankings = {};
        for (const r of data.rankings) {
          map[r.application_id] = r;
        }
        setAiRankings(map);
        toast.success(t('kanban.ai_ranked'));
      } else {
        toast.error((res as { error?: string }).error || t('kanban.ai_rank_failed'));
      }
    } catch {
      toast.error(t('kanban.ai_rank_failed'));
    } finally {
      setIsRanking(false);
    }
  }, [id, isRanking, toast, t]);

  // Audit trail loader
  const loadAuditTrail = useCallback(async () => {
    if (!id) return;
    setAuditLoading(true);
    try {
      const res = await api.get(`/v2/jobs/${id}/audit-trail?page=${auditPage}&limit=50`);
      if (res.success && res.data) {
        setAuditEvents(Array.isArray(res.data) ? res.data : []);
        const m = res.meta as unknown as Record<string, unknown> | undefined;
        if (m?.total) setAuditTotal(Number(m.total));
      }
    } catch { /* silent */ }
    finally { setAuditLoading(false); }
  }, [id, auditPage]);

  useEffect(() => {
    if (activeTab === 'activity') loadAuditTrail();
  }, [activeTab, loadAuditTrail]);

  // Map applications to columns
  const columnApplications = (columnStatus: string) =>
    applications.filter((app) => {
      const colId = STATUS_TO_COLUMN[app.stage ?? app.status] ?? 'Applied';
      const col = COLUMNS.find((c) => c.status === columnStatus);
      return col && colId === col.id;
    }).sort((a, b) => {
      const aRank = aiRankings[a.id]?.rank ?? 999;
      const bRank = aiRankings[b.id]?.rank ?? 999;
      return aRank - bRank;
    });

  // ---------------------------------------------------------------------------
  // Guards
  // ---------------------------------------------------------------------------

  if (!isAuthenticated) {
    return (
      <div className="text-center py-16">
        <p className="text-theme-muted">{t('apply.login_required')}</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div role="status" aria-busy="true" aria-label={t('loading')} className="flex justify-center py-16">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !vacancy) {
    return (
      <div className="text-center py-16 space-y-4">
        <Briefcase className="w-12 h-12 mx-auto text-theme-subtle" aria-hidden="true" />
        <p className="text-theme-muted">{error || t('detail.not_found')}</p>
        <Button as={Link} to={tenantPath('/jobs')} variant="flat" className="bg-theme-elevated text-theme-muted">
          {t('detail.browse_vacancies')}
        </Button>
      </div>
    );
  }

  if (!isOwner) {
    return (
      <div className="text-center py-16 space-y-4">
        <Briefcase className="w-12 h-12 mx-auto text-theme-subtle" aria-hidden="true" />
        <p className="text-theme-muted">{t('kanban.not_authorized')}</p>
        <Button as={Link} to={tenantPath(`/jobs/${id}`)} variant="flat" className="bg-theme-elevated text-theme-muted">
          {t('detail.browse_vacancies')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageMeta title={t('page_meta.kanban.title')} noIndex />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <Link
            to={tenantPath(`/jobs/${id}`)}
            className="inline-flex items-center gap-2 text-theme-muted hover:text-theme-primary transition-colors mb-2"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            {t('detail.browse_vacancies')}
          </Link>
          <h1 className="text-2xl font-bold text-theme-primary flex items-center gap-3">
            <Briefcase className="w-7 h-7 text-accent" aria-hidden="true" />
            {t('kanban.pipeline_title')}
          </h1>
          <p className="text-theme-muted text-sm mt-1">{vacancy.title}</p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
          <Button
            variant="flat"
            color="secondary"
            className="w-full sm:w-auto"
            startContent={!isRanking && <Sparkles size={16} />}
            isLoading={isRanking}
            onPress={handleAiRank}
            isDisabled={applications.length === 0}
          >
            {t('kanban.ai_rank')}
          </Button>
          <Chip variant="tertiary" color="default">
            {t('applications', { count: applications.length })}
          </Chip>
        </div>
      </div>

      {/* Tab navigation */}
      <Tabs aria-label={t('kanban.tabs_aria')} selectedKey={activeTab} onSelectionChange={(k) => setActiveTab(k as 'pipeline' | 'activity')} variant="underlined" className="mb-4">
        <Tab key="pipeline" title={<div className="flex items-center gap-2"><Briefcase size={15} /><span>{t('kanban.tab_pipeline')}</span></div>} />
        <Tab key="activity" title={<div className="flex items-center gap-2"><ScrollText size={15} /><span>{t('kanban.tab_activity')}</span></div>} />
      </Tabs>

      {/* Pipeline tab */}
      {activeTab === 'pipeline' && (<>

      {/* Bulk action bar */}
      {selectedAppIds.size > 0 && (
        <div className="sticky top-0 z-20 flex flex-col gap-3 p-3 mb-4 bg-accent/10 border border-accent/30 rounded-xl backdrop-blur-sm sm:flex-row sm:items-center">
          <span className="text-sm font-medium text-accent">{t('bulk.selected_count', { count: selectedAppIds.size })}</span>
          <Select
            size="sm"
            placeholder={t('bulk.select_action')}
            className="w-full sm:w-48"
            selectedKeys={bulkStatus ? [bulkStatus] : []}
            onSelectionChange={(keys) => setBulkStatus(Array.from(keys)[0] as string ?? '')}
          >
            {(['screening', 'reviewed', 'interview', 'rejected'] as const).map((s) => (
              <SelectItem key={s} id={s}>{getApplicationStatusLabel(t, s)}</SelectItem>
            ))}
          </Select>
          <Button
            size="sm"
            color="primary"
            className="w-full sm:w-auto"
            isLoading={isBulkUpdating}
            isDisabled={!bulkStatus}
            onPress={handleBulkStatusUpdate}
          >
            {t('bulk.apply')}
          </Button>
          <Button
            size="sm"
            variant="flat"
            className="w-full sm:w-auto"
            onPress={() => { setSelectedAppIds(new Set()); setBulkStatus(''); }}
          >
            {t('bulk.clear')}
          </Button>
        </div>
      )}

      {/* Kanban board */}
      <div className="overflow-x-auto pb-4">
        <div className="flex min-w-[102rem] gap-4">
          {COLUMNS.map((column) => (
            <KanbanColumn
              key={column.id}
              column={column}
              applications={columnApplications(column.status)}
              onDragStart={handleDragStart}
              onDrop={handleDrop}
              onStageChange={handleStageChange}
              onDownloadCv={handleDownloadCv}
              onScheduleInterview={setInterviewModalApp}
              onSendOffer={setOfferModalApp}
              onScoreApplicant={setScorecardModalApp}
              onSelect={handleSelectApp}
              selectedAppIds={selectedAppIds}
              aiRankings={aiRankings}
            />
          ))}
        </div>
      </div>

      </>)}

      {/* Activity Log tab */}
      {activeTab === 'activity' && (
        <div className="space-y-3">
          {auditLoading ? (
            <div role="status" aria-busy="true" aria-label={t('loading')} className="flex justify-center py-12"><Spinner size="lg" /></div>
          ) : auditEvents.length === 0 ? (
            <div className="text-center py-12 text-muted">
              <ScrollText size={32} className="mx-auto mb-3" />
              <p className="font-medium">{t('kanban.no_activity')}</p>
              <p className="text-sm mt-1">{t('kanban.no_activity_hint')}</p>
            </div>
          ) : (
            <div className="relative pl-6 border-l-2 border-border space-y-4">
              {auditEvents.map((event, i) => (
                <div key={i} className="relative">
                  <div className={`absolute -left-[25px] w-3 h-3 rounded-full border-2 border-background ${
                    event.type === 'status_change' ? 'bg-accent' : event.type === 'interview' ? 'bg-surface-tertiary' : event.type === 'offer' ? 'bg-warning' : 'bg-surface-tertiary'
                  }`} />
                  <div className="bg-surface-secondary rounded-lg p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-foreground">{event.description}</span>
                      <Chip size="sm" variant="tertiary" color={event.type === 'status_change' ? 'accent' : event.type === 'interview' ? 'default' : event.type === 'offer' ? 'warning' : 'default'} className="capitalize shrink-0">
                        {t('kanban.event_type.' + event.type, { defaultValue: event.type.replace('_', ' ') })}
                      </Chip>
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-xs text-muted">
                      <span>{event.actor}</span>
                      <span>·</span>
                      <span>{new Date(event.timestamp).toLocaleString(getFormattingLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    {event.details && (
                      <p className="text-xs text-muted mt-1.5 bg-surface-tertiary rounded px-2 py-1">{event.details}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {auditTotal > 50 && (
            <div className="flex justify-center gap-2 pt-2">
              <Button size="sm" variant="flat" isDisabled={auditPage <= 1} onPress={() => setAuditPage(p => p - 1)}>{t('kanban.previous')}</Button>
              <Button size="sm" variant="flat" onPress={() => setAuditPage(p => p + 1)}>{t('kanban.next')}</Button>
            </div>
          )}
        </div>
      )}

      {/* Feature 1: Interview Scheduling Modal */}
      <Modal isOpen={!!interviewModalApp} onClose={() => setInterviewModalApp(null)} size="md">
        <ModalContent>
          <ModalHeader>{t('interview.schedule')} — {interviewModalApp?.applicant.name}</ModalHeader>
          <ModalBody className="space-y-4">
            <Select
              label={t('interview.type_video')}
              selectedKeys={[interviewForm.interview_type]}
              onSelectionChange={(keys) => {
                const key = [...keys][0] as 'video' | 'phone' | 'in_person';
                setInterviewForm((f) => ({ ...f, interview_type: key }));
              }}
            >
              <SelectItem key="video" id="video">{t('interview.type_video')}</SelectItem>
              <SelectItem key="phone" id="phone">{t('interview.type_phone')}</SelectItem>
              <SelectItem key="in_person" id="in_person">{t('interview.type_in_person')}</SelectItem>
            </Select>
            <Input
              type="datetime-local"
              label={t('interview.datetime')}
              isRequired
              value={interviewForm.scheduled_at}
              onChange={(e) => setInterviewForm((f) => ({ ...f, scheduled_at: e.target.value }))}
            />
            <Select
              label={t('interview.duration')}
              selectedKeys={[String(interviewForm.duration_mins)]}
              onSelectionChange={(keys) => {
                const val = Number([...keys][0]);
                setInterviewForm((f) => ({ ...f, duration_mins: val }));
              }}
            >
              <SelectItem key="30" id="30">{t('self_scheduling.duration_30')}</SelectItem>
              <SelectItem key="45" id="45">{t('self_scheduling.duration_45')}</SelectItem>
              <SelectItem key="60" id="60">{t('self_scheduling.duration_60')}</SelectItem>
              <SelectItem key="90" id="90">{t('kanban.duration_90')}</SelectItem>
            </Select>
            <Input
              label={t('interview.location')}
              placeholder={t('kanban.interview_location_placeholder')}
              value={interviewForm.location_notes}
              onChange={(e) => setInterviewForm((f) => ({ ...f, location_notes: e.target.value }))}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={() => setInterviewModalApp(null)}>
              {t('apply.cancel')}
            </Button>
            <Button color="primary" isLoading={isSubmittingInterview} onPress={handleProposeInterview}>
              {t('interview.send_request')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Feature 4: Scorecard Modal */}
      <Modal isOpen={!!scorecardModalApp} onClose={() => setScorecardModalApp(null)} size="md">
        <ModalContent>
          <ModalHeader>
            <span className="flex items-center gap-2">
              <Star size={16} aria-hidden="true" />
              {t('scorecard.title')}: {scorecardModalApp?.applicant.name}
            </span>
          </ModalHeader>
          <ModalBody className="space-y-4">
            <p className="text-sm font-medium text-theme-primary">{t('scorecard.criteria')}</p>
            {scorecardCriteria.map((criterion, idx) => (
              <div key={criterion.label} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                <span className="text-sm text-theme-secondary sm:w-36 sm:flex-shrink-0">{criterion.label}</span>
                <NumberField
                  aria-label={criterion.label}
                  minValue={1}
                  maxValue={10}
                  step={1}
                  value={criterion.score}
                  onChange={(val) => {
                    const next = Math.min(10, Math.max(1, val ?? 1));
                    setScorecardCriteria((prev) =>
                      prev.map((c, i) => (i === idx ? { ...c, score: next } : c))
                    );
                  }}
                  className="w-full sm:w-24"
                >
                  <NumberField.Group>
                    <NumberField.DecrementButton />
                    <NumberField.Input />
                    <NumberField.IncrementButton />
                  </NumberField.Group>
                </NumberField>
                <span className="text-xs text-theme-subtle">{t('scorecard.max_score_suffix')}</span>
              </div>
            ))}
            <Textarea
              label={t('scorecard.notes')}
              placeholder={t('scorecard.notes_placeholder')}
              value={scorecardNotes}
              onValueChange={setScorecardNotes}
              minRows={3}
              classNames={{
                input: 'bg-transparent text-theme-primary',
                inputWrapper: 'bg-theme-elevated border-theme-default',
              }}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={() => setScorecardModalApp(null)}>
              {t('apply.cancel')}
            </Button>
            <Button color="primary" isLoading={isSubmittingScorecard} onPress={handleSubmitScorecard}>
              {t('scorecard.save')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Feature 2: Send Offer Modal */}
      <Modal isOpen={!!offerModalApp} onClose={() => setOfferModalApp(null)} size="md">
        <ModalContent>
          <ModalHeader>{t('offer.modal_title')} — {offerModalApp?.applicant.name}</ModalHeader>
          <ModalBody className="space-y-4">
            <NumberField
              minValue={0}
              value={offerForm.salary_offered === '' ? undefined : Number(offerForm.salary_offered)}
              onChange={(val) =>
                setOfferForm((f) => ({ ...f, salary_offered: val == null || Number.isNaN(val) ? '' : String(val) }))
              }
            >
              <Label>{t('offer.salary')}</Label>
              <NumberField.Group>
                <NumberField.DecrementButton />
                <NumberField.Input placeholder={t('kanban.offer_salary_placeholder')} />
                <NumberField.IncrementButton />
              </NumberField.Group>
            </NumberField>
            <Select
              label={t('salary.form_currency_label')}
              selectedKeys={[offerForm.salary_currency]}
              onSelectionChange={(keys) => {
                const key = [...keys][0] as string;
                setOfferForm((f) => ({ ...f, salary_currency: key }));
              }}
            >
              <SelectItem key="EUR" id="EUR">{t('salary.currency_eur')}</SelectItem>
              <SelectItem key="GBP" id="GBP">{t('salary.currency_gbp')}</SelectItem>
              <SelectItem key="USD" id="USD">{t('salary.currency_usd')}</SelectItem>
            </Select>
            <Select
              label={t('salary.form_type_label')}
              selectedKeys={[offerForm.salary_type]}
              onSelectionChange={(keys) => {
                const key = [...keys][0] as 'hourly' | 'monthly' | 'annual';
                setOfferForm((f) => ({ ...f, salary_type: key }));
              }}
            >
              <SelectItem key="hourly" id="hourly">{t('salary.hourly')}</SelectItem>
              <SelectItem key="monthly" id="monthly">{t('kanban.salary_monthly')}</SelectItem>
              <SelectItem key="annual" id="annual">{t('salary.annual')}</SelectItem>
            </Select>
            <Input
              type="date"
              label={t('offer.start_date')}
              value={offerForm.start_date}
              onChange={(e) => setOfferForm((f) => ({ ...f, start_date: e.target.value }))}
            />
            <Textarea
              label={t('kanban.personal_message')}
              placeholder={t('kanban.personal_message_placeholder')}
              value={offerForm.message}
              onValueChange={(val) => setOfferForm((f) => ({ ...f, message: val }))}
              minRows={3}
              classNames={{
                input: 'bg-transparent text-theme-primary',
                inputWrapper: 'bg-theme-elevated border-theme-default',
              }}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={() => setOfferModalApp(null)}>
              {t('apply.cancel')}
            </Button>
            <Button color="warning" isLoading={isSubmittingOffer} onPress={handleSendOffer}>
              {t('offer.send')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}

export default JobKanbanPage;
