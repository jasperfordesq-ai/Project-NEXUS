import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@/components/ui/Dropdown';
import { GlassCard } from '@/components/ui/GlassCard';
import { Input } from '@/components/ui/Input';
import { Modal, ModalContent, ModalHeader, ModalHeading, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { Select, SelectItem } from '@/components/ui/Select';
import { Spinner } from '@/components/ui/Spinner';
import { Textarea } from '@/components/ui/Textarea';
import { useDisclosure } from '@/components/ui/useDisclosure';
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Idea Detail Page - View full idea with comments and voting
 *
 * Features:
 * - Full idea content with creator info
 * - Vote toggle button with count
 * - Status chip (shortlisted/winner)
 * - Admin controls: set shortlisted / set winner
 * - Comments section with add comment form
 * - Cursor-based pagination for comments
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';

import AlertTriangle from 'lucide-react/icons/triangle-alert';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import MoreVertical from 'lucide-react/icons/ellipsis-vertical';
import Award from 'lucide-react/icons/award';
import Star from 'lucide-react/icons/star';
import Trash2 from 'lucide-react/icons/trash-2';
import ImagePlus from 'lucide-react/icons/image-plus';
import Edit3 from 'lucide-react/icons/pen-line';
import ExternalLink from 'lucide-react/icons/external-link';
import Flag from 'lucide-react/icons/flag';
import Send from 'lucide-react/icons/send';
import Users from 'lucide-react/icons/users';
import { useTranslation } from 'react-i18next';
import { Helmet } from 'react-helmet-async';
import { MemberPlainText } from '@/components/ui/MemberPlainText';
import { TranslateButton } from '@/components/i18n/TranslateButton';
import { EmptyState } from '@/components/feedback';
import { isAdminTierUser } from '@/lib/access';
import { useAuth, useToast, useTenant } from '@/contexts';
import { usePageTitle } from '@/hooks';
import { PageMeta } from '@/components/seo/PageMeta';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { resolveAvatarUrl, resolveThumbnailUrl, formatRelativeTime } from '@/lib/helpers';
import { toJsonLd } from '@/lib/json-ld';
import { ReportConcernModal } from '@/components/safety/ReportConcernModal';
import { ImageUploader } from '@/components/compose/shared/ImageUploader';
import { IdeaProgress, SupportButton, daysLeft, type ChallengeStage } from './ideaParts';
import { accepted, refusalReason } from './serverRefusal';

/* ───────────────────────── Types ───────────────────────── */

interface IdeaMedia {
  id: number;
  media_type: 'image' | 'video' | 'document' | 'link';
  url: string;
  caption: string | null;
}

interface Idea {
  /** The server's answer to "may this viewer run it?", which also counts access given by a flag. */
  can_manage?: boolean;
  id: number;
  challenge_id: number;
  user_id: number;
  title: string;
  description: string;
  /** Optional picture attached to the idea (shown on its card in the challenge). */
  image_url?: string | null;
  votes_count: number;
  comments_count: number;
  status: 'submitted' | 'shortlisted' | 'winner' | 'withdrawn';
  has_voted: boolean;
  /** False when the server would refuse a vote: own idea, wrong phase, or past the deadline. */
  can_vote?: boolean;
  can_edit?: boolean;
  challenge?: ChallengeStage & { id: number; title: string };
  media?: IdeaMedia[];
  created_at: string;
  creator: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
}

interface Comment {
  id: number;
  idea_id: number;
  user_id: number;
  body: string;
  created_at: string;
  author: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
}

interface VoteResult {
  voted: boolean;
  votes_count: number;
}

const IDEA_STATUS_COLOR_MAP: Record<string, 'default' | 'success' | 'warning' | 'secondary'> = {
  submitted: 'default',
  shortlisted: 'warning',
  winner: 'success',
  withdrawn: 'secondary',
};

// A member typed the address: only a web address is ever loaded or linked.
const isWebAddress = (url: string) => /^https?:\/\//i.test(url.trim());

/* ───────────────────────── Main Component ───────────────────────── */

export function IdeaDetailPage() {
  const { t } = useTranslation(['ideation', 'common', 'feed']);
  const confirm = useConfirm();
  const { challengeId, id } = useParams<{ challengeId: string; id: string }>();
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuth();
  const { tenantPath } = useTenant();
  const toast = useToast();

  const [idea, setIdea] = useState<Idea | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingComments, setIsLoadingComments] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [commentsCursor, setCommentsCursor] = useState<string | undefined>();
  const [isLoadingMoreComments, setIsLoadingMoreComments] = useState(false);
  const [isVoting, setIsVoting] = useState(false);

  // Comment form
  const [newComment, setNewComment] = useState('');
  const [isPostingComment, setIsPostingComment] = useState(false);

  // Delete idea modal
  const { isOpen: isDeleteOpen, onOpen: onDeleteOpen, onClose: onDeleteClose } = useDisclosure();
  const [isDeletingIdea, setIsDeletingIdea] = useState(false);

  // Edit idea modal
  const { isOpen: isEditOpen, onOpen: onEditOpen, onClose: onEditClose } = useDisclosure();
  const [editForm, setEditForm] = useState({ title: '', description: '' });
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editPhoto, setEditPhoto] = useState<File | null>(null);
  const [editPhotoPreview, setEditPhotoPreview] = useState<string | null>(null);

  // Other ideas from the same challenge
  const [otherIdeas, setOtherIdeas] = useState<Pick<Idea, 'id' | 'title' | 'votes_count'>[]>([]);

  // Delete comment state
  const [deletingCommentId, setDeletingCommentId] = useState<number | null>(null);

  // What is being reported to the community's coordinators, while the dialog is open
  const [reporting, setReporting] = useState<{ kind: 'idea' | 'idea_comment'; id: number } | null>(null);

  // Convert to group modal
  const [isConvertOpen, setIsConvertOpen] = useState(false);
  const [isConverting, setIsConverting] = useState(false);
  const [groupForm, setGroupForm] = useState({ name: '', description: '', visibility: 'public' });

  // Reader-requested translation of the idea's title and description (31 Oct 2026).
  const [translatedDesc, setTranslatedDesc] = useState<string | null>(null);
  const [translatedTitle, setTranslatedTitle] = useState<string | null>(null);
  const onTranslatedText = useCallback((text: string, isTranslated: boolean) => setTranslatedDesc(isTranslated ? text : null), []);
  const onTranslatedFields = useCallback((fields: Record<string, string> | null) => setTranslatedTitle(fields?.title ?? null), []);

  const isAdmin = idea?.can_manage ?? isAdminTierUser(user);
  const isOwner = user?.id === idea?.user_id;

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable refs for t/toast — avoids re-creating callbacks when i18n namespace loads
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  usePageTitle(idea?.title ?? t('idea_detail.page_title'));

  /* ───── Fetch idea ───── */
  const fetchIdea = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      setIsLoading(true);
      const response = await api.get<Idea>(`/v2/ideation-ideas/${id}`);
      if (controller.signal.aborted) return;
      if (response.success && response.data) {
        setIdea(response.data);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to fetch idea', err);
      setError(tRef.current('ideas.load_error'));
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  /* ───── Fetch comments ───── */
  const commentsAbortRef = useRef<AbortController | null>(null);
  const fetchComments = useCallback(async (loadMore = false) => {
    commentsAbortRef.current?.abort();
    const controller = new AbortController();
    commentsAbortRef.current = controller;
    try {
      if (loadMore) {
        setIsLoadingMoreComments(true);
      } else {
        setIsLoadingComments(true);
      }

      const params = new URLSearchParams();
      params.set('per_page', '20');
      if (loadMore && commentsCursor) {
        params.set('cursor', commentsCursor);
      }

      const response = await api.get<Comment[]>(`/v2/ideation-ideas/${id}/comments?${params}`);
      if (controller.signal.aborted) return;

      if (response.success && response.data) {
        const items = Array.isArray(response.data) ? response.data : [];
        if (loadMore) {
          setComments(prev => [...prev, ...items]);
        } else {
          setComments(items);
        }
        setCommentsCursor(response.meta?.cursor ?? undefined);
        setHasMoreComments(response.meta?.has_more ?? false);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to fetch comments', err);
    } finally {
      setIsLoadingComments(false);
      setIsLoadingMoreComments(false);
    }
  }, [id, commentsCursor]);

  useEffect(() => {
    fetchIdea();
    fetchComments();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on id change; fetchIdea/fetchComments excluded to avoid loop
  }, [id]);

  const parentId = challengeId ?? idea?.challenge_id;
  useEffect(() => {
    if (!parentId) return;
    let cancelled = false;
    // Six, because this idea may be one of them and five are shown.
    api.get<Idea[]>(`/v2/ideation-challenges/${parentId}/ideas?per_page=6&sort=votes`)
      .then((response) => {
        if (!cancelled && response.success && Array.isArray(response.data)) {
          setOtherIdeas(response.data.filter((other) => String(other.id) !== id).slice(0, 5));
        }
      })
      .catch((err) => logError('Failed to fetch other ideas', err));
    return () => { cancelled = true; };
  }, [parentId, id]);

  // Pre-populate group form when idea loads
  useEffect(() => {
    if (idea) {
      setGroupForm(prev => ({
        ...prev,
        name: idea.title,
        description: idea.description,
      }));
    }
  }, [idea?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- sync edit form when idea loads; editForm excluded to avoid loop

  /* ───── Actions ───── */

  const handleVote = async () => {
    if (!isAuthenticated || !idea || isVoting) return;

    setIsVoting(true);
    try {
      const response = await api.post<VoteResult>(`/v2/ideation-ideas/${idea.id}/vote`);

      if (response.success && response.data) {
        const result = response.data;
        setIdea(prev => prev ? {
          ...prev,
          has_voted: result.voted,
          votes_count: result.votes_count,
        } : prev);

        toastRef.current.success(result.voted ? tRef.current('toast.vote_added') : tRef.current('toast.vote_removed'));
      } else {
        // A failed vote (4xx/5xx resolves to { success: false } without throwing)
        // previously fell through silently — no update, no feedback. Surface it.
        toastRef.current.error(response.error || tRef.current('toast.error_generic'));
      }
    } catch (err) {
      logError('Failed to vote', err);
      toastRef.current.error(tRef.current('toast.error_generic'));
    } finally {
      setIsVoting(false);
    }
  };

  const handlePostComment = async () => {
    if (!newComment.trim()) return;

    setIsPostingComment(true);
    try {
      const response = await api.post(`/v2/ideation-ideas/${id}/comments`, {
        body: newComment.trim(),
      });

      if (response.success) {
        toastRef.current.success(tRef.current('toast.comment_added'));
        setNewComment('');

        // Refresh comments
        setCommentsCursor(undefined);
        fetchComments();
        fetchIdea();
      } else {
        // A failed post resolves to { success: false } without throwing — the
        // unconditional success toast + cleared input used to fake a posted comment.
        toastRef.current.error(response.error || tRef.current('toast.error_generic'));
      }
    } catch (err) {
      logError('Failed to post comment', err);
      toastRef.current.error(tRef.current('toast.error_generic'));
    } finally {
      setIsPostingComment(false);
    }
  };

  const handleDeleteComment = async (commentId: number) => {
    const ok = await confirm({
      title: tRef.current('comments.delete_confirm'),
      status: 'danger',
      confirmLabel: tRef.current('common:delete'),
    });
    if (!ok) return;
    setDeletingCommentId(commentId);
    try {
      const response = await api.delete(`/v2/ideation-comments/${commentId}`);
      if (response.success) {
        toastRef.current.success(tRef.current('toast.comment_deleted'));

        setComments(prev => prev.filter(c => c.id !== commentId));
        // Update count on idea
        setIdea(prev => prev ? { ...prev, comments_count: Math.max(0, prev.comments_count - 1) } : prev);
      } else {
        // Don't remove the comment from the list on a failed delete.
        toastRef.current.error(response.error || tRef.current('toast.error_generic'));
      }
    } catch (err) {
      logError('Failed to delete comment', err);
      toastRef.current.error(tRef.current('toast.error_generic'));
    } finally {
      setDeletingCommentId(null);
    }
  };

  const handleIdeaStatusChange = async (newStatus: string) => {
    try {
      const response = await api.put(`/v2/ideation-ideas/${id}/status`, { status: newStatus });
      if (response.success) {
        toastRef.current.success(tRef.current('admin.idea_status_updated'));
        fetchIdea();
      } else {
        toastRef.current.error(response.error || tRef.current('toast.error_generic'));
      }
    } catch (err) {
      logError('Failed to update idea status', err);
      toastRef.current.error(tRef.current('toast.error_generic'));
    }
  };

  const handleOpenEdit = () => {
    if (!idea) return;
    setEditForm({ title: idea.title, description: idea.description });
    setEditPhoto(null);
    setEditPhotoPreview(idea.image_url ? resolveThumbnailUrl(idea.image_url, { width: 640, height: 480 }) : null);
    onEditOpen();
  };

  const handleSaveEdit = async () => {
    const title = editForm.title.trim();
    const description = editForm.description.trim();
    if (!title || !description) return;

    setIsSavingEdit(true);
    try {
      await accepted(api.put(`/v2/ideation-ideas/${id}`, { title, description }));
      setIdea(prev => prev ? { ...prev, title, description } : prev);
      if (editPhoto) {
        const uploaded = await accepted(api.upload<{ image_url: string }>(`/v2/ideation-ideas/${id}/image`, editPhoto, 'image'));
        setIdea(prev => prev ? { ...prev, image_url: uploaded.data?.image_url ?? prev.image_url } : prev);
      } else if (idea?.image_url && !editPhotoPreview) {
        await accepted(api.delete(`/v2/ideation-ideas/${id}/image`));
        setIdea(prev => prev ? { ...prev, image_url: null } : prev);
      }
      // A translation of the old text no longer matches.
      setTranslatedTitle(null);
      setTranslatedDesc(null);
      toastRef.current.success(tRef.current('toast.idea_updated'));
      onEditClose();
    } catch (err) {
      logError('Failed to update idea', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteIdea = async () => {
    setIsDeletingIdea(true);
    try {
      const response = await api.delete(`/v2/ideation-ideas/${id}`);
      if (response.success) {
        toastRef.current.success(tRef.current('toast.idea_deleted'));
        navigate(tenantPath(`/ideation/${challengeId ?? idea?.challenge_id}`));
      } else {
        // Don't navigate away as if deleted on a failed request.
        toastRef.current.error(response.error || tRef.current('toast.error_generic'));
      }
    } catch (err) {
      logError('Failed to delete idea', err);
      toastRef.current.error(tRef.current('toast.error_generic'));
    } finally {
      setIsDeletingIdea(false);
      onDeleteClose();
    }
  };

  const handleConvertToGroup = async () => {
    setIsConverting(true);
    try {
      const response = await api.post<{ group_id: number }>(`/v2/ideation-ideas/${id}/convert-to-group`, {
        name: groupForm.name,
        description: groupForm.description,
        visibility: groupForm.visibility,
      });

      if (response.success && response.data) {
        toastRef.current.success(tRef.current('convert_to_group.success'));
        setIsConvertOpen(false);
        // `id` is the number of the link between idea and group, not of the group.
        navigate(tenantPath(`/groups/${response.data.group_id}`));
      } else {
        // A failed convert (4xx/5xx resolves to { success: false } without throwing)
        // previously fell through silently — no navigation, no feedback. Surface it.
        toastRef.current.error(tRef.current('convert_to_group.error'));
      }
    } catch (err) {
      logError('Failed to convert idea to group', err);
      toastRef.current.error(tRef.current('convert_to_group.error'));
    } finally {
      setIsConverting(false);
    }
  };

  const canConvertToGroup = isAuthenticated && idea &&
    (idea.status === 'shortlisted' || idea.status === 'winner') &&
    (isAdmin || isOwner);

  /* ───── Render ───── */

  if (isLoading) {
    return (
      <div className="flex justify-center py-12" role="status" aria-label={t('ideas.loading')} aria-busy="true">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !idea) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-6">
        <EmptyState
          icon={<AlertTriangle aria-hidden="true" className="w-10 h-10 text-theme-subtle" />}
          title={t('ideas.load_error')}
          action={
            <Button
              color="primary"
              variant="flat"
              startContent={<RefreshCw aria-hidden="true" className="w-4 h-4" />}
              onPress={() => fetchIdea()}
            >
              {t('actions.retry')}
            </Button>
          }
        />
      </div>
    );
  }

  const challenge = idea.challenge;
  const days = daysLeft(challenge?.voting_deadline);
  let supportNote = t('support.finished');
  if (isOwner) supportNote = t('support.own_idea');
  else if (idea.can_vote !== false) supportNote = days ? t('support.days_left', { count: days }) : t('support.open');

  // Any signed-in member can report somebody else's idea; the rest is for its author and organisers.
  const dropdownItems = [
    ...(idea.can_edit ? [{
      key: 'edit',
      label: t('ideas.edit'),
      startContent: <Edit3 aria-hidden="true" className="w-4 h-4" />,
      onPress: handleOpenEdit,
    }] : []),
    ...(isAdmin ? [
      {
        key: 'shortlist',
        label: idea.status === 'shortlisted' ? t('admin.remove_status') : t('admin.set_shortlisted'),
        startContent: <Star aria-hidden="true" className="w-4 h-4" />,
        onPress: () => handleIdeaStatusChange(
          idea.status === 'shortlisted' ? 'submitted' : 'shortlisted'
        ),
      },
      {
        key: 'winner',
        label: idea.status === 'winner' ? t('admin.remove_status') : t('admin.set_winner'),
        startContent: <Award aria-hidden="true" className="w-4 h-4" />,
        onPress: () => handleIdeaStatusChange(
          idea.status === 'winner' ? 'submitted' : 'winner'
        ),
      },
    ] : []),
    ...(isAuthenticated && !isOwner ? [{
      key: 'report',
      label: t('common:member_report.title_idea'),
      startContent: <Flag aria-hidden="true" className="w-4 h-4" />,
      onPress: () => setReporting({ kind: 'idea', id: idea.id }),
    }] : []),
    ...(isAdmin || isOwner ? [{
      key: 'delete',
      label: t('ideas.delete'),
      className: 'text-danger',
      color: 'danger' as const,
      startContent: <Trash2 aria-hidden="true" className="w-4 h-4" />,
      onPress: onDeleteOpen,
    }] : []),
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 py-6">
      <PageMeta title={idea?.title} description={idea?.description?.substring(0, 160)} />
      <Helmet>
        <script type="application/ld+json">
          {toJsonLd({
            '@context': 'https://schema.org',
            '@type': 'CreativeWork',
            name: idea?.title,
            ...(idea?.description ? { description: idea.description.substring(0, 300) } : {}),
          })}
        </script>
      </Helmet>
      {/* Where this idea belongs */}
      <nav aria-label={t('common:accessibility.breadcrumb')} className="mb-4">
        <ol className="flex flex-wrap items-center gap-x-2 text-sm">
          <li>
            <Link to={tenantPath('/ideation')} className="inline-flex min-h-11 items-center text-accent underline">
              {t('title')}
            </Link>
          </li>
          <li className="flex items-center gap-x-2">
            <span aria-hidden="true">›</span>
            <Link to={tenantPath(`/ideation/${parentId}`)} className="inline-flex min-h-11 items-center text-accent underline">
              {challenge?.title ?? t('idea_detail.back_to_challenge')}
            </Link>
          </li>
        </ol>
      </nav>

      {/* Two columns on a computer. On a phone the wrappers dissolve and the
          order classes put the support button straight after the idea. */}
      <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="contents lg:flex lg:flex-col lg:gap-5">
          {/* The idea */}
          <GlassCard className="order-1 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="break-words text-2xl font-bold text-[var(--color-text)] sm:text-3xl">
                  {translatedTitle ?? idea.title}
                </h1>
                {idea.status !== 'submitted' && (
                  <Chip
                    size="sm"
                    color={IDEA_STATUS_COLOR_MAP[idea.status] ?? 'default'}
                    variant="flat"
                    className="mt-2"
                    startContent={idea.status === 'winner' ? <Award aria-hidden="true" className="w-3 h-3" /> : undefined}
                  >
                    {t(`idea_status.${idea.status}`)}
                  </Chip>
                )}
              </div>
              {dropdownItems.length > 0 && (
                <Dropdown>
                  <DropdownTrigger>
                    <Button isIconOnly variant="flat" className="min-h-11 min-w-11 shrink-0" aria-label={t('idea_detail.actions')}>
                      <MoreVertical aria-hidden="true" className="w-4 h-4" />
                    </Button>
                  </DropdownTrigger>
                  <DropdownMenu aria-label={t('idea_detail.actions')} items={dropdownItems}>
                    {(item) => (
                      <DropdownItem
                        key={item.key} id={item.key}
                        className={item.className}
                        color={item.color}
                        startContent={item.startContent}
                        onPress={item.onPress}
                      >
                        {item.label}
                      </DropdownItem>
                    )}
                  </DropdownMenu>
                </Dropdown>
              )}
            </div>

            <div className="mb-4 mt-3 flex flex-wrap items-center gap-2 text-sm text-[var(--color-text-secondary)]">
              <Avatar src={resolveAvatarUrl(idea.creator.avatar_url)} size="sm" name={idea.creator.name} />
              <span>{t('idea_detail.submitted_by', { name: idea.creator.name })}</span>
              <span>{formatRelativeTime(idea.created_at, 'long')}</span>
            </div>

            {!idea.image_url && isOwner && idea.can_edit && (
              <Button
                variant="outline"
                className="mb-4 min-h-11"
                startContent={<ImagePlus aria-hidden="true" className="w-4 h-4" />}
                onPress={handleOpenEdit}
              >
                {t('feed:compose.image_add')}
              </Button>
            )}

            {idea.image_url && (
              <img
                src={resolveThumbnailUrl(idea.image_url, { width: 1200, height: 800 })}
                alt={t('idea_image')}
                className="mb-4 max-h-96 w-full rounded-xl object-cover"
                decoding="async"
              />
            )}

            <MemberPlainText content={translatedDesc ?? idea.description} className="text-[var(--color-text)] whitespace-pre-wrap" as="div" />
            <TranslateButton
              contentType="ideation_idea"
              contentId={idea.id}
              sourceText={idea.description ?? ''}
              sourceLocale={null}
              onTextChange={onTranslatedText}
              extraFields={{ title: idea.title }}
              onFieldsChange={onTranslatedFields}
              className="mt-1"
            />

            {/* Attachments */}
            {idea.media && idea.media.length > 0 && (
              <section aria-labelledby="idea-attachments" className="mt-4">
                <h2 id="idea-attachments" className="mb-2 text-sm font-semibold text-[var(--color-text)]">
                  {t('media.title')}
                </h2>
                <ul className="flex flex-wrap items-start gap-3">
                  {idea.media.map((item) => {
                    const label = item.caption || item.url;
                    if (!isWebAddress(item.url)) {
                      return <li key={item.id} className="break-all text-sm text-[var(--color-text-secondary)]">{label}</li>;
                    }
                    return (
                      <li key={item.id} className="max-w-full">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="inline-flex max-w-full items-center gap-1.5 break-all text-sm text-accent underline"
                        >
                          {item.media_type === 'image' ? (
                            <img
                              src={resolveThumbnailUrl(item.url, { width: 640, height: 480 })}
                              alt={item.caption || t('idea_image')}
                              className="max-h-64 max-w-full rounded-lg border border-[var(--color-border)] object-contain"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <>
                              <ExternalLink aria-hidden="true" className="h-4 w-4 shrink-0" />
                              {label}
                            </>
                          )}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </GlassCard>

          {/* What happens next */}
          {challenge && !['draft', 'withdrawn'].includes(idea.status) && (
            <GlassCard className="order-3 p-5 sm:p-6">
              <h2 className="mb-5 text-xl font-semibold text-[var(--color-text)]">{t('progress.idea_title')}</h2>
              <IdeaProgress status={idea.status} stage={challenge} />
            </GlassCard>
          )}

          {/* Comments */}
          <GlassCard className="order-4 p-5 sm:p-6">
            <h2 className="mb-4 text-xl font-semibold text-[var(--color-text)]">
              {t('comments.title')} ({idea.comments_count})
            </h2>

            {isLoadingComments && (
              <div className="flex justify-center py-6" role="status" aria-label={t('comments.loading')} aria-busy="true">
                <Spinner size="md" />
              </div>
            )}

            {!isLoadingComments && comments.length === 0 && (
              <p className="text-[var(--color-text-secondary)]">{t('comments.empty_description')}</p>
            )}

            {!isLoadingComments && comments.length > 0 && (
              <ul className="space-y-5">
                {comments.map((comment) => (
                  <li key={comment.id} className="flex items-start gap-3">
                    <Avatar
                      src={resolveAvatarUrl(comment.author.avatar_url)}
                      size="sm"
                      className="shrink-0"
                      name={comment.author.name}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-semibold text-[var(--color-text)]">{comment.author.name}</span>
                        <span className="text-sm text-[var(--color-text-secondary)]">{formatRelativeTime(comment.created_at, 'long')}</span>
                      </p>
                      {/* Stored exactly as typed, so nothing in it is markup: cleaning it could only hide words. */}
                      <div className="whitespace-pre-wrap break-words text-[var(--color-text)]">{comment.body}</div>
                    </div>
                    {isAuthenticated && user?.id !== comment.user_id && (
                      <Button
                        isIconOnly
                        variant="light"
                        className="min-h-11 min-w-11 shrink-0"
                        onPress={() => setReporting({ kind: 'idea_comment', id: comment.id })}
                        aria-label={`${t('common:member_report.title_comment')}. ${comment.author?.name ?? ''}`}
                      >
                        <Flag aria-hidden="true" className="w-4 h-4 text-[var(--color-text-secondary)]" />
                      </Button>
                    )}
                    {/* Delete comment (owner or admin) */}
                    {(user?.id === comment.user_id || isAdmin) && (
                      <Button
                        isIconOnly
                        variant="light"
                        className="min-h-11 min-w-11 shrink-0"
                        isLoading={deletingCommentId === comment.id}
                        onPress={() => handleDeleteComment(comment.id)}
                        aria-label={t('comments.delete')}
                      >
                        <Trash2 aria-hidden="true" className="w-4 h-4 text-[var(--color-text-secondary)]" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {!isLoadingComments && hasMoreComments && (
              <div className="mt-4 flex justify-center">
                <Button variant="flat" isLoading={isLoadingMoreComments} onPress={() => fetchComments(true)}>
                  {t('comments.load_more')}
                </Button>
              </div>
            )}

            {isAuthenticated && (
              <div className="mt-6">
                <Textarea
                  label={t('comments.add_label')}
                  placeholder={t('comments.add_placeholder')}
                  value={newComment}
                  onValueChange={setNewComment}
                  variant="bordered"
                  minRows={2}
                  maxRows={6}
                />
                <div className="mt-2 flex justify-end">
                  <Button
                    color="primary"
                    isLoading={isPostingComment}
                    isDisabled={!newComment.trim()}
                    startContent={<Send aria-hidden="true" className="w-4 h-4" />}
                    onPress={handlePostComment}
                  >
                    {t('comments.add_button')}
                  </Button>
                </div>
              </div>
            )}
          </GlassCard>
        </div>

        <div className="contents lg:flex lg:flex-col lg:gap-5">
          {/* Support */}
          <GlassCard className="order-2 p-5 sm:p-6">
            <p className="text-5xl font-extrabold text-[var(--color-text)]">{idea.votes_count}</p>
            <p className="mb-4 mt-1 text-[var(--color-text)]">{t('support.members_label', { count: idea.votes_count })}</p>
            <SupportButton
              full
              supported={idea.has_voted}
              isDisabled={!isAuthenticated || idea.can_vote === false || isVoting}
              isLoading={isVoting}
              onPress={handleVote}
            />
            <p className="mt-3 text-sm text-[var(--color-text-secondary)]">{supportNote}</p>
          </GlassCard>

          {/* Turn a chosen idea into a team */}
          {canConvertToGroup && (
            <GlassCard className="order-2 p-5 sm:p-6">
              <h2 className="text-lg font-semibold text-[var(--color-text)]">{t('convert_to_group.title')}</h2>
              <p className="mb-4 mt-1 text-sm text-[var(--color-text-secondary)]">{t('convert_to_group.description')}</p>
              <Button
                color="primary"
                variant="flat"
                fullWidth
                className="min-h-11"
                startContent={<Users aria-hidden="true" className="w-4 h-4" />}
                onPress={() => setIsConvertOpen(true)}
              >
                {t('convert_to_group.button')}
              </Button>
            </GlassCard>
          )}

          {/* More from this challenge */}
          {otherIdeas.length > 0 && (
            <GlassCard className="order-5 p-5 sm:p-6">
              <h2 className="mb-2 text-lg font-semibold text-[var(--color-text)]">{t('idea_detail.more_from_challenge')}</h2>
              <ul>
                {otherIdeas.map((other) => (
                  <li key={other.id} className="py-1.5">
                    <Link to={tenantPath(`/ideation/${parentId}/ideas/${other.id}`)} className="text-accent underline">
                      {other.title}
                    </Link>
                    <span className="block text-sm text-[var(--color-text-secondary)]">
                      {other.votes_count} {t('support.supporters_label', { count: other.votes_count })}
                    </span>
                  </li>
                ))}
              </ul>
            </GlassCard>
          )}
        </div>
      </div>

      {/* Edit Idea Modal */}
      <Modal isOpen={isEditOpen} onClose={onEditClose} size="lg">
        <ModalContent>
          <ModalHeader>{t('ideas.edit')}</ModalHeader>
          <ModalBody>
            <Input
              label={t('form.title_label')}
              value={editForm.title}
              onValueChange={(title) => setEditForm(prev => ({ ...prev, title }))}
              variant="bordered"
              isRequired
            />
            <Textarea
              label={t('form.description_label')}
              value={editForm.description}
              onValueChange={(description) => setEditForm(prev => ({ ...prev, description }))}
              variant="bordered"
              minRows={4}
              isRequired
            />
            <ImageUploader
              file={editPhoto}
              preview={editPhotoPreview}
              maxSizeMb={8}
              onSelect={(file, preview) => { setEditPhoto(file); setEditPhotoPreview(preview); }}
              onRemove={() => { setEditPhoto(null); setEditPhotoPreview(null); }}
              onError={(message) => toastRef.current.error(message)}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={onEditClose}>
              {t('form.cancel')}
            </Button>
            <Button
              color="primary"
              isLoading={isSavingEdit}
              isDisabled={!editForm.title.trim() || !editForm.description.trim()}
              onPress={handleSaveEdit}
            >
              {t('form.save')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Delete Idea Confirmation Modal */}
      <Modal isOpen={isDeleteOpen} onClose={onDeleteClose}>
        <ModalContent>
          <ModalHeader>{t('ideas.delete')}</ModalHeader>
          <ModalBody>
            <p className="text-[var(--color-text-secondary)]">
              {t('ideas.delete_confirm')}
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={onDeleteClose}>
              {t('form.cancel')}
            </Button>
            <Button
              color="danger"
              isLoading={isDeletingIdea}
              onPress={handleDeleteIdea}
            >
              {t('ideas.delete')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Convert to Group Modal */}
      <Modal isOpen={isConvertOpen} onClose={() => setIsConvertOpen(false)} size="lg">
        <ModalContent>
            <ModalHeader className="flex flex-col gap-1">
              <ModalHeading>{t('convert_to_group.title')}</ModalHeading>
              <p className="text-sm font-normal text-[var(--color-text-tertiary)]">
              {t('convert_to_group.description')}
            </p>
          </ModalHeader>
          <ModalBody>
            <Input
              label={t('convert_to_group.name_label')}
              value={groupForm.name}
              onValueChange={(val) => setGroupForm(prev => ({ ...prev, name: val }))}
              variant="bordered"
              isRequired
            />
            <Textarea
              label={t('convert_to_group.description_label')}
              value={groupForm.description}
              onValueChange={(val) => setGroupForm(prev => ({ ...prev, description: val }))}
              variant="bordered"
              minRows={3}
              maxRows={8}
            />
            <Select
              label={t('convert_to_group.visibility_label')}
              selectedKeys={[groupForm.visibility]}
              onSelectionChange={(keys) => {
                const selected = Array.from(keys)[0] as string;
                if (selected) setGroupForm(prev => ({ ...prev, visibility: selected }));
              }}
              variant="bordered"
            >
              <SelectItem key="public" id="public">{t('convert_to_group.visibility_public')}</SelectItem>
              <SelectItem key="private" id="private">{t('convert_to_group.visibility_private')}</SelectItem>
            </Select>
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={() => setIsConvertOpen(false)}>
              {t('form.cancel')}
            </Button>
            <Button
              color="primary"
              isLoading={isConverting}
              isDisabled={!groupForm.name.trim()}
              startContent={<Users aria-hidden="true" className="w-4 h-4" />}
              onPress={handleConvertToGroup}
            >
              {isConverting ? t('convert_to_group.creating') : t('convert_to_group.confirm')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {reporting && (
        <ReportConcernModal
          targetKind={reporting.kind}
          targetId={reporting.id}
          isOpen
          onClose={() => setReporting(null)}
        />
      )}
    </div>
  );
}

export default IdeaDetailPage;
