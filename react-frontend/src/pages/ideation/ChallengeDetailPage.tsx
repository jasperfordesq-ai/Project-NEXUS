import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { Dropdown, DropdownTrigger, DropdownMenu, DropdownItem } from '@/components/ui/Dropdown';
import { GlassCard } from '@/components/ui/GlassCard';
import { TranslateButton } from '@/components/i18n/TranslateButton';
import { Input } from '@/components/ui/Input';
import { Modal, ModalContent, ModalHeader, ModalBody, ModalFooter } from '@/components/ui/Modal';
import { Select, SelectItem } from '@/components/ui/Select';
import { Spinner } from '@/components/ui/Spinner';
import { Textarea } from '@/components/ui/Textarea';
import { useDisclosure } from '@/components/ui/useDisclosure';
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Challenge Detail Page - View challenge details and browse/submit ideas
 *
 * Features:
 * - Challenge header with status, description, deadlines, prize
 * - Admin controls: full status lifecycle transitions (I11)
 * - Ideas list with sort toggle (Top Voted / Newest)
 * - Rich media on ideas (I2)
 * - Vote toggle on each idea
 * - Submit Idea modal with media attachment (I2)
 * - Outcomes section on closed challenges (I10)
 * - Campaign link (I7)
 * - Favorite toggle (I8)
 * - Cursor-based pagination for ideas
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';

import Lightbulb from 'lucide-react/icons/lightbulb';
import Plus from 'lucide-react/icons/plus';
import RefreshCw from 'lucide-react/icons/refresh-cw';
import AlertTriangle from 'lucide-react/icons/triangle-alert';
import Trophy from 'lucide-react/icons/trophy';
import MoreVertical from 'lucide-react/icons/ellipsis-vertical';
import Edit3 from 'lucide-react/icons/pen-line';
import Trash2 from 'lucide-react/icons/trash-2';
import Bookmark from 'lucide-react/icons/bookmark';
import Star from 'lucide-react/icons/star';
import Copy from 'lucide-react/icons/copy';
import Award from 'lucide-react/icons/award';
import Target from 'lucide-react/icons/target';
import Layers from 'lucide-react/icons/layers';
import { useTranslation } from 'react-i18next';
import { Helmet } from 'react-helmet-async';
import { ThemedCover } from '@/components/ui/ThemedCover';
import { ImageUploader } from '@/components/compose/shared/ImageUploader';
import { ShareButton } from '@/components/social/ShareButton';
import { EmptyState } from '@/components/feedback';
import { SocialInteractionPanel } from '@/components/social/SocialInteractionPanel';
import { useAuth, useToast, useTenant } from '@/contexts';
import { useSitePalette } from '@/contexts/SiteAccentContext';
import { usePageTitle } from '@/hooks';
import { useSocialInteractions } from '@/hooks/useSocialInteractions';
import { PageMeta } from '@/components/seo/PageMeta';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { colourForSeed } from '@/lib/categoryColours';
import { coverSeed } from '@/lib/coverSeeds';
import { resolveAssetUrl, resolveThumbnailUrl, formatRelativeTime, getFormattingLocale } from '@/lib/helpers';
import { toJsonLd } from '@/lib/json-ld';
import { ChallengeProgress, SupportButton, daysLeft, parseCriteria } from './ideaParts';
import { accepted, refusalReason } from './serverRefusal';

/* ───────────────────────── Types ───────────────────────── */

interface Challenge {
  id: number;
  tenant_id: number;
  user_id: number;
  title: string;
  description: string;
  category: string | null;
  status: 'draft' | 'open' | 'voting' | 'evaluating' | 'closed' | 'archived';
  ideas_count: number;
  submission_deadline: string | null;
  voting_deadline: string | null;
  prize_description: string | null;
  max_ideas_per_user: number | null;
  created_at: string;
  user_idea_count?: number;
  accepting_submissions?: boolean;
  tags: string[];
  /** JSON text, a list, or null. */
  evaluation_criteria?: unknown;
  cover_image: string | null;
  is_favorited: boolean;
  favorites_count: number;
  is_liked?: boolean;
  likes_count?: number;
  comments_count?: number;
  views_count: number;
  is_featured: boolean;
  campaign_id?: number | null;
  campaign_name?: string | null;
  creator: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
}

interface IdeaMedia {
  id: number;
  idea_id: number;
  media_type: 'image' | 'video' | 'document' | 'link';
  url: string;
  caption: string | null;
  created_at: string;
}

interface Idea {
  id: number;
  challenge_id: number;
  user_id: number;
  title: string;
  description: string;
  votes_count: number;
  comments_count: number;
  status: 'draft' | 'submitted' | 'shortlisted' | 'winner' | 'withdrawn';
  has_voted: boolean;
  /** False when the server would refuse a vote: own idea, wrong phase, or past the deadline. */
  can_vote?: boolean;
  created_at: string;
  image_url: string | null;
  media?: IdeaMedia[];
  creator: {
    id: number;
    name: string;
    avatar_url: string | null;
  };
}

interface VoteResult {
  voted: boolean;
  votes_count: number;
}

interface ChallengeOutcome {
  winning_idea_id: number | null;
  winning_idea_title: string | null;
  implementation_status: 'not_started' | 'in_progress' | 'implemented' | 'abandoned';
  impact_description: string | null;
  updated_at: string | null;
}

interface Campaign {
  id: number;
  title: string;
}

type SortMode = 'votes' | 'newest';

const STATUS_COLOR_MAP: Record<string, 'default' | 'success' | 'warning' | 'danger' | 'secondary' | 'primary'> = {
  draft: 'default',
  open: 'success',
  voting: 'warning',
  evaluating: 'primary',
  closed: 'danger',
  archived: 'secondary',
};

const IDEA_STATUS_COLOR_MAP: Record<string, 'default' | 'success' | 'warning' | 'secondary'> = {
  draft: 'warning',
  submitted: 'default',
  shortlisted: 'warning',
  winner: 'success',
  withdrawn: 'secondary',
};

const IMPLEMENTATION_STATUS_COLORS: Record<string, 'default' | 'warning' | 'success' | 'danger'> = {
  not_started: 'default',
  in_progress: 'warning',
  implemented: 'success',
  abandoned: 'danger',
};

/* ───────────────────────── Main Component ───────────────────────── */

export function ChallengeDetailPage() {
  const { t } = useTranslation(['ideation', 'common']);
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { isAuthenticated, user } = useAuth();
  const { tenantPath, hasFeature } = useTenant();
  const toast = useToast();

  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingIdeas, setIsLoadingIdeas] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('votes');
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<string | undefined>();
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [votingIds, setVotingIds] = useState<Set<number>>(new Set());

  // Submit idea modal
  const { isOpen: isSubmitOpen, onOpen: onSubmitOpen, onClose: onSubmitClose } = useDisclosure();
  const [newIdea, setNewIdea] = useState({ title: '', description: '' });
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Media attachment for new idea (I2)
  const [newIdeaMediaUrl, setNewIdeaMediaUrl] = useState('');
  const [newIdeaMediaCaption, setNewIdeaMediaCaption] = useState('');
  const [newIdeaPhoto, setNewIdeaPhoto] = useState<File | null>(null);
  const [newIdeaPhotoPreview, setNewIdeaPhotoPreview] = useState<string | null>(null);

  // Draft ideas
  const [drafts, setDrafts] = useState<Array<{id: number; title: string; description: string; created_at: string; updated_at: string | null; image_url?: string | null}>>([]);
  const [isLoadingDrafts, setIsLoadingDrafts] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<number | null>(null);

  // Delete challenge modal
  const { isOpen: isDeleteOpen, onOpen: onDeleteOpen, onClose: onDeleteClose } = useDisclosure();
  const [isDeleting, setIsDeleting] = useState(false);

  // Favorite toggle
  const [isFavoriting, setIsFavoriting] = useState(false);

  // Duplicate
  const [isDuplicating, setIsDuplicating] = useState(false);

  // Outcomes (I10)
  const [outcome, setOutcome] = useState<ChallengeOutcome | null>(null);
  const [, setIsLoadingOutcome] = useState(false);
  const { isOpen: isOutcomeOpen, onOpen: onOutcomeOpen, onClose: onOutcomeClose } = useDisclosure();
  const [outcomeForm, setOutcomeForm] = useState({
    winning_idea_id: '',
    implementation_status: 'not_started',
    impact_description: '',
  });
  const [isSavingOutcome, setIsSavingOutcome] = useState(false);

  // Campaign linking (I7)
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const { isOpen: isCampaignOpen, onOpen: onCampaignOpen, onClose: onCampaignClose } = useDisclosure();
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>('');
  const [isLinkingCampaign, setIsLinkingCampaign] = useState(false);
  // Reader-requested translation of the challenge's title and description (31 Oct 2026).
  const [translatedDesc, setTranslatedDesc] = useState<string | null>(null);
  const [translatedTitle, setTranslatedTitle] = useState<string | null>(null);
  const onTranslatedText = useCallback((text: string, isTranslated: boolean) => setTranslatedDesc(isTranslated ? text : null), []);
  const onTranslatedFields = useCallback((fields: Record<string, string> | null) => setTranslatedTitle(fields?.title ?? null), []);

  const isAdmin = user?.role && ['admin', 'tenant_admin', 'tenant_super_admin', 'super_admin'].includes(user.role);

  const palette = useSitePalette();
  const { shareToFeed } = useSocialInteractions({ targetType: 'challenge', targetId: Number(id), enabled: isAuthenticated });

  // AbortController ref to cancel stale requests
  const abortRef = useRef<AbortController | null>(null);

  // Stable refs for t/toast — avoids re-creating callbacks when i18n namespace loads
  const tRef = useRef(t);
  tRef.current = t;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  usePageTitle(challenge?.title ?? t('page_title'));

  /* ───── Fetch challenge ───── */
  const fetchChallenge = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      setIsLoading(true);
      const response = await api.get<Challenge>(`/v2/ideation-challenges/${id}`);
      if (controller.signal.aborted) return;
      if (response.success && response.data) {
        setChallenge(response.data);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to fetch challenge', err);
      setError(tRef.current('challenges.load_error'));
    } finally {
      setIsLoading(false);
    }
  }, [id]);

  /* ───── Fetch ideas ───── */
  const ideasAbortRef = useRef<AbortController | null>(null);
  const fetchIdeas = useCallback(async (sort: SortMode, loadMore = false) => {
    ideasAbortRef.current?.abort();
    const controller = new AbortController();
    ideasAbortRef.current = controller;
    try {
      if (loadMore) {
        setIsLoadingMore(true);
      } else {
        setIsLoadingIdeas(true);
      }

      const params = new URLSearchParams();
      params.set('per_page', '20');
      params.set('sort', sort);
      if (loadMore && cursor) {
        params.set('cursor', cursor);
      }

      const response = await api.get<Idea[]>(`/v2/ideation-challenges/${id}/ideas?${params}`);
      if (controller.signal.aborted) return;

      if (response.success && response.data) {
        const items = Array.isArray(response.data) ? response.data : [];
        if (loadMore) {
          setIdeas(prev => [...prev, ...items]);
        } else {
          setIdeas(items);
        }
        setCursor(response.meta?.cursor ?? undefined);
        setHasMore(response.meta?.has_more ?? false);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      logError('Failed to fetch ideas', err);
    } finally {
      setIsLoadingIdeas(false);
      setIsLoadingMore(false);
    }
  }, [id, cursor]);

  /* ───── Fetch outcome (I10) ───── */
  const fetchOutcome = useCallback(async () => {
    if (!challenge || !['closed', 'archived'].includes(challenge.status)) return;
    setIsLoadingOutcome(true);
    try {
      const response = await api.get<ChallengeOutcome>(`/v2/ideation-challenges/${id}/outcome`);
      if (response.success && response.data) {
        setOutcome(response.data);
        setOutcomeForm({
          winning_idea_id: response.data.winning_idea_id ? String(response.data.winning_idea_id) : '',
          implementation_status: response.data.implementation_status ?? 'not_started',
          impact_description: response.data.impact_description ?? '',
        });
      }
    } catch (err) {
      logError('Failed to fetch outcome', err);
    } finally {
      setIsLoadingOutcome(false);
    }
  }, [id, challenge?.status]); // eslint-disable-line react-hooks/exhaustive-deps -- load outcome when challenge closes; loadOutcome excluded to avoid loop

  /* ───── Fetch user's draft ideas ───── */
  const fetchDrafts = useCallback(async () => {
    if (!isAuthenticated || !challenge) return;
    setIsLoadingDrafts(true);
    try {
      const response = await api.get<typeof drafts>(`/v2/ideation-challenges/${challenge.id}/ideas/drafts`);
      if (response.success && response.data) {
        setDrafts(Array.isArray(response.data) ? response.data : []);
      }
    } catch (err) {
      logError('Failed to fetch drafts', err);
    } finally {
      setIsLoadingDrafts(false);
    }
  }, [isAuthenticated, challenge]);  

  useEffect(() => {
    fetchChallenge();
  }, [fetchChallenge]);

  useEffect(() => {
    if (id) {
      setCursor(undefined);
      fetchIdeas(sortMode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on sort change; fetchIdeas excluded to avoid loop
  }, [id, sortMode]);

  useEffect(() => {
    if (challenge && ['closed', 'archived'].includes(challenge.status)) {
      fetchOutcome();
    }
  }, [challenge?.status, fetchOutcome]); // eslint-disable-line react-hooks/exhaustive-deps -- only trigger on status change

  // Fetch drafts when submit modal opens
  useEffect(() => {
    if (isSubmitOpen) {
      fetchDrafts();
    } else {
      // Reset draft editing state when modal closes
      setEditingDraftId(null);
    }
  }, [isSubmitOpen, fetchDrafts]);

  /* ───── Actions ───── */

  const handleVote = async (ideaId: number) => {
    if (!isAuthenticated) return;
    if (votingIds.has(ideaId)) return;

    setVotingIds(prev => new Set(prev).add(ideaId));

    try {
      const response = await api.post<VoteResult>(`/v2/ideation-ideas/${ideaId}/vote`);

      if (response.success && response.data) {
        const result = response.data;
        setIdeas(prev => prev.map(idea => {
          if (idea.id === ideaId) {
            return {
              ...idea,
              has_voted: result.voted,
              votes_count: result.votes_count,
            };
          }
          return idea;
        }));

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
      setVotingIds(prev => {
        const next = new Set(prev);
        next.delete(ideaId);
        return next;
      });
    }
  };

  const resetIdeaForm = () => {
    setNewIdea({ title: '', description: '' });
    setNewIdeaMediaUrl('');
    setNewIdeaMediaCaption('');
    setNewIdeaPhoto(null);
    setNewIdeaPhotoPreview(null);
    setEditingDraftId(null);
  };

  const openDraft = (draft: (typeof drafts)[number]) => {
    setEditingDraftId(draft.id);
    setNewIdea({ title: draft.title, description: draft.description });
    setNewIdeaPhoto(null);
    setNewIdeaPhotoPreview(draft.image_url ? resolveThumbnailUrl(draft.image_url, { width: 640, height: 480 }) : null);
  };

  // The idea is already saved, so a refused photo or link is reported on its own.
  const attachToIdea = async (ideaId: number) => {
    try {
      const draft = drafts.find((item) => item.id === ideaId);
      if (newIdeaPhoto) {
        await accepted(api.upload(`/v2/ideation-ideas/${ideaId}/image`, newIdeaPhoto, 'image'));
      } else if (draft?.image_url && !newIdeaPhotoPreview) {
        await accepted(api.delete(`/v2/ideation-ideas/${ideaId}/image`));
      }
      if (newIdeaMediaUrl.trim()) {
        await accepted(api.post(`/v2/ideation-ideas/${ideaId}/media`, {
          media_type: 'link',
          url: newIdeaMediaUrl.trim(),
          caption: newIdeaMediaCaption.trim() || null,
        }));
      }
    } catch (err) {
      logError('Failed to attach a photo or link to the idea', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    }
  };

  const handleSubmitIdea = async () => {
    if (!newIdea.title.trim() || !newIdea.description.trim()) return;

    // If editing a draft, publish it instead of creating new
    if (editingDraftId) {
      setIsSubmitting(true);
      try {
        await accepted(api.put(`/v2/ideation-ideas/${editingDraftId}/draft`, {
          title: newIdea.title.trim(),
          description: newIdea.description.trim(),
          publish: true,
        }));

        await attachToIdea(editingDraftId);

        toastRef.current.success(tRef.current('toast.idea_submitted'));
        onSubmitClose();
        resetIdeaForm();
        setCursor(undefined);
        fetchIdeas(sortMode, false);
        fetchChallenge();
      } catch (err) {
        logError('Failed to publish draft', err);
        toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    setIsSubmitting(true);
    try {
      const ideaResponse = await accepted(api.post<{ id: number }>(`/v2/ideation-challenges/${id}/ideas`, {
        title: newIdea.title.trim(),
        description: newIdea.description.trim(),
      }));

      if (ideaResponse.data?.id) await attachToIdea(ideaResponse.data.id);

      toastRef.current.success(tRef.current('toast.idea_submitted'));
      resetIdeaForm();
      onSubmitClose();

      // Refresh
      setCursor(undefined);
      fetchIdeas(sortMode);
      fetchChallenge();
    } catch (err) {
      logError('Failed to submit idea', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!newIdea.title.trim()) {
      toastRef.current.error(tRef.current('validation.title_required'));
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingDraftId) {
        // Update existing draft
        await accepted(api.put(`/v2/ideation-ideas/${editingDraftId}/draft`, {
          title: newIdea.title.trim(),
          description: newIdea.description.trim(),
        }));
        await attachToIdea(editingDraftId);
      } else {
        // Create new draft
        const draft = await accepted(api.post<{ id: number }>(`/v2/ideation-challenges/${challenge!.id}/ideas`, {
          title: newIdea.title.trim(),
          description: newIdea.description.trim(),
          is_draft: true,
        }));
        if (draft.data?.id) await attachToIdea(draft.data.id);
      }

      toastRef.current.success(tRef.current('ideas.draft_saved'));
      resetIdeaForm();
      fetchDrafts();
    } catch (err) {
      logError('Failed to save draft', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusChange = async (newStatus: string) => {
    try {
      await accepted(api.put(`/v2/ideation-challenges/${id}/status`, { status: newStatus }));
      toastRef.current.success(tRef.current('admin.status_updated'));
      fetchChallenge();
    } catch (err) {
      logError('Failed to update status', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    }
  };

  const handleDeleteChallenge = async () => {
    setIsDeleting(true);
    try {
      await accepted(api.delete(`/v2/ideation-challenges/${id}`));
      toastRef.current.success(tRef.current('toast.challenge_deleted'));
      navigate(tenantPath('/ideation'));
    } catch (err) {
      logError('Failed to delete challenge', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    } finally {
      setIsDeleting(false);
      onDeleteClose();
    }
  };

  const handleToggleFavorite = async () => {
    if (isFavoriting || !challenge) return;

    setIsFavoriting(true);
    try {
      const response = await accepted(api.post<{ favorited: boolean; favorites_count: number }>(
        `/v2/ideation-challenges/${id}/favorite`
      ));

      if (response.success && response.data) {
        setChallenge(prev => prev ? {
          ...prev,
          is_favorited: response.data!.favorited,
          favorites_count: response.data!.favorites_count,
        } : prev);
      }
    } catch (err) {
      logError('Failed to toggle favorite', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    } finally {
      setIsFavoriting(false);
    }
  };

  const handleDuplicate = async () => {
    if (isDuplicating) return;

    setIsDuplicating(true);
    try {
      const response = await accepted(api.post<{ id: number }>(`/v2/ideation-challenges/${id}/duplicate`));

      if (response.success && response.data) {
        toastRef.current.success(tRef.current('duplicate.success'));
        navigate(tenantPath(`/ideation/${response.data.id}/edit`));
      }
    } catch (err) {
      logError('Failed to duplicate challenge', err);
      toastRef.current.error(refusalReason(err, tRef.current('duplicate.error')));
    } finally {
      setIsDuplicating(false);
    }
  };

  // Save outcome (I10)
  const handleSaveOutcome = async () => {
    setIsSavingOutcome(true);
    try {
      await accepted(api.put(`/v2/ideation-challenges/${id}/outcome`, {
        winning_idea_id: outcomeForm.winning_idea_id ? parseInt(outcomeForm.winning_idea_id, 10) : null,
        implementation_status: outcomeForm.implementation_status,
        impact_description: outcomeForm.impact_description.trim() || null,
      }));
      toastRef.current.success(tRef.current('toast.outcome_saved'));
      onOutcomeClose();
      fetchOutcome();
    } catch (err) {
      logError('Failed to save outcome', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    } finally {
      setIsSavingOutcome(false);
    }
  };

  // Link to campaign (I7)
  const handleLinkCampaign = async () => {
    if (!selectedCampaignId) return;
    setIsLinkingCampaign(true);
    try {
      await accepted(api.post(`/v2/ideation-campaigns/${selectedCampaignId}/challenges`, {
        challenge_id: parseInt(id!, 10),
      }));
      toastRef.current.success(tRef.current('campaigns.link_challenge'));
      onCampaignClose();
      fetchChallenge();
    } catch (err) {
      logError('Failed to link campaign', err);
      toastRef.current.error(refusalReason(err, tRef.current('toast.error_generic')));
    } finally {
      setIsLinkingCampaign(false);
    }
  };

  const openCampaignModal = async () => {
    onCampaignOpen();
    if (campaigns.length === 0) {
      try {
        const response = await api.get<Campaign[]>('/v2/ideation-campaigns');
        if (response.success && response.data) {
          setCampaigns(Array.isArray(response.data) ? response.data : []);
        }
      } catch (err) {
        logError('Failed to fetch campaigns', err);
      }
    }
  };

  const canSubmitIdea = challenge?.status === 'open' && isAuthenticated &&
    challenge.accepting_submissions !== false &&
    (challenge.max_ideas_per_user === null ||
     (challenge.user_idea_count ?? 0) < challenge.max_ideas_per_user);

  /* ───── Render ───── */

  if (isLoading) {
    return (
      <div className="flex justify-center py-12" role="status" aria-label={t('challenges.loading')} aria-busy="true">
        <Spinner size="lg" />
      </div>
    );
  }

  if (error || !challenge) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-6">
        <EmptyState
          icon={<AlertTriangle className="w-10 h-10 text-theme-subtle" />}
          title={t('challenges.load_error')}
          action={
            <Button
              color="primary"
              variant="flat"
              startContent={<RefreshCw className="w-4 h-4" aria-hidden="true" />}
              onPress={() => fetchChallenge()}
            >
              {t('actions.retry')}
            </Button>
          }
        />
      </div>
    );
  }

  // Status transition options for the admin dropdown (I11 - full lifecycle)
  const statusTransitions: Record<string, { key: string; label: string }[]> = {
    draft: [{ key: 'open', label: t('admin.set_open') }],
    open: [
      { key: 'voting', label: t('admin.set_voting') },
      { key: 'evaluating', label: t('admin.set_evaluating') },
      { key: 'closed', label: t('admin.set_closed') },
    ],
    voting: [
      { key: 'evaluating', label: t('admin.set_evaluating') },
      { key: 'closed', label: t('admin.set_closed') },
    ],
    evaluating: [
      { key: 'closed', label: t('admin.set_closed') },
    ],
    closed: [
      { key: 'archived', label: t('admin.set_archived') },
      { key: 'open', label: t('admin.reopen') },
    ],
    archived: [
      { key: 'closed', label: t('admin.unarchive') },
    ],
  };

  // Build admin dropdown items with uniform shape
  interface AdminMenuItem {
    key: string;
    label: string;
    onPress: () => void;
    className?: string;
    color?: 'danger';
    startContent?: React.ReactNode;
  }

  const adminMenuItems: AdminMenuItem[] = [
    ...(statusTransitions[challenge.status] ?? []).map((transition) => ({
      key: transition.key,
      label: transition.label,
      onPress: () => handleStatusChange(transition.key),
    })),
    {
      key: 'link-campaign',
      label: t('campaigns.link_challenge'),
      startContent: <Layers className="w-4 h-4" />,
      onPress: openCampaignModal,
    },
    {
      key: 'duplicate',
      label: t('duplicate.button'),
      startContent: <Copy className="w-4 h-4" />,
      onPress: handleDuplicate,
    },
    {
      key: 'edit',
      label: t('admin.edit_challenge'),
      startContent: <Edit3 className="w-4 h-4" />,
      onPress: () => navigate(tenantPath(`/ideation/${id}/edit`)),
    },
    ...(['closed', 'archived'].includes(challenge.status) ? [{
      key: 'outcome',
      label: t('outcomes.title'),
      startContent: <Target className="w-4 h-4" />,
      onPress: onOutcomeOpen,
    }] : []),
    {
      key: 'delete',
      label: t('admin.delete_challenge'),
      className: 'text-danger',
      color: 'danger' as const,
      startContent: <Trash2 className="w-4 h-4" />,
      onPress: onDeleteOpen,
    },
  ];

  // Feature gate — checked before loading/error to avoid useless rendering
  if (!hasFeature('ideation_challenges')) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] px-6 py-16 text-center">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-amber-100 to-yellow-100 dark:from-amber-900/30 dark:to-yellow-900/30 flex items-center justify-center mb-4">
          <Lightbulb className="w-8 h-8 text-[var(--color-warning)]" aria-hidden="true" />
        </div>
        <h2 className="text-xl font-semibold text-[var(--color-text)] mb-2">{t('campaigns.feature_not_available')}</h2>
        <p className="text-[var(--color-text-muted)] max-w-sm">
          {t('campaigns.feature_not_available_desc')}
        </p>
      </div>
    );
  }

  const criteria = parseCriteria(challenge.evaluation_criteria);
  const ideaDays = daysLeft(challenge.submission_deadline);
  const voteDays = daysLeft(challenge.voting_deadline);
  let timeLeft: string | null = null;
  if (challenge.status === 'open' && ideaDays) timeLeft = t('challenge.days_left_ideas', { count: ideaDays });
  else if (['open', 'voting'].includes(challenge.status) && voteDays) timeLeft = t('support.days_left_short', { count: voteDays });

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <PageMeta title={challenge?.title} description={challenge?.description?.substring(0, 160)} image={challenge?.cover_image ? resolveAssetUrl(challenge.cover_image) : undefined} />
      <Helmet>
        <script type="application/ld+json">
          {toJsonLd({
            '@context': 'https://schema.org',
            '@type': 'CreativeWork',
            name: challenge?.title,
            ...(challenge?.description ? { description: challenge.description.substring(0, 300) } : {}),
            ...(challenge?.cover_image ? { image: resolveAssetUrl(challenge.cover_image) } : {}),
          })}
        </script>
      </Helmet>
      <nav aria-label={t('common:accessibility.breadcrumb')} className="mb-4">
        <Link to={tenantPath('/ideation')} className="inline-flex min-h-11 items-center text-sm text-accent underline">
          {t('title')}
        </Link>
      </nav>

      {/* Challenge Header */}
      <GlassCard className="mb-5 p-5 sm:p-6">
        {challenge.cover_image && (
          <img
            src={resolveThumbnailUrl(challenge.cover_image, { width: 1200, height: 675 })}
            alt={challenge.title}
            className="mb-5 max-h-72 w-full rounded-xl object-cover"
            decoding="async"
          />
        )}

        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Chip color={STATUS_COLOR_MAP[challenge.status] ?? 'default'} variant="flat">
                {t(`status.${challenge.status}`)}
              </Chip>
              {Boolean(challenge.is_featured) && (
                <Chip color="warning" variant="flat" startContent={<Star className="w-3 h-3 fill-current" aria-hidden="true" />}>
                  {t('featured')}
                </Chip>
              )}
              {timeLeft && <span className="text-sm text-[var(--color-text-secondary)]">{timeLeft}</span>}
            </div>
            <h1 className="break-words text-2xl font-bold text-[var(--color-text)] sm:text-3xl">
              {translatedTitle ?? challenge.title}
            </h1>
          </div>

          {/* Admin Controls */}
          {isAdmin && (
            <Dropdown>
              <DropdownTrigger>
                <Button isIconOnly variant="flat" className="min-h-11 min-w-11 shrink-0" aria-label={t('challenge_detail.actions')}>
                  <MoreVertical className="w-4 h-4" aria-hidden="true" />
                </Button>
              </DropdownTrigger>
              <DropdownMenu aria-label={t('admin.change_status')} items={adminMenuItems}>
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

        <p className="mt-3 max-w-[70ch] whitespace-pre-wrap text-[var(--color-text)]">
          {translatedDesc ?? challenge.description}
        </p>
        <TranslateButton
          contentType="ideation_challenge"
          contentId={challenge.id}
          sourceText={challenge.description ?? ''}
          sourceLocale={null}
          onTextChange={onTranslatedText}
          extraFields={{ title: challenge.title }}
          onFieldsChange={onTranslatedFields}
          className="mt-1"
        />

        {(challenge.category || challenge.campaign_name || (Array.isArray(challenge.tags) && challenge.tags.length > 0)) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {challenge.category && <Chip size="sm" variant="flat">{challenge.category}</Chip>}
            {challenge.campaign_name && (
              <Chip size="sm" variant="flat" color="secondary" startContent={<Layers className="w-3 h-3" aria-hidden="true" />}>
                {challenge.campaign_name}
              </Chip>
            )}
            {(Array.isArray(challenge.tags) ? challenge.tags : []).map((tag) => (
              <Chip key={tag} size="sm" variant="bordered">{tag}</Chip>
            ))}
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-3">
          {canSubmitIdea && (
            <Button color="primary" className="min-h-11" startContent={<Plus className="w-4 h-4" aria-hidden="true" />} onPress={onSubmitOpen}>
              {t('ideas.submit')}
            </Button>
          )}
          {isAuthenticated && (
            <Button
              variant="outline"
              className="min-h-11"
              aria-pressed={challenge.is_favorited}
              isDisabled={isFavoriting}
              startContent={<Bookmark className={`w-4 h-4 ${challenge.is_favorited ? 'fill-current' : ''}`} aria-hidden="true" />}
              onPress={handleToggleFavorite}
            >
              {challenge.is_favorited ? t('save.saved') : t('save.save')}
            </Button>
          )}
          <ShareButton
            shareToFeed={shareToFeed}
            title={challenge.title}
            description={challenge.description}
            isAuthenticated={isAuthenticated}
            canShareToFeed={user?.id !== challenge.user_id}
            className="min-h-11 border border-[var(--color-border)]"
          />
        </div>

        {challenge.status !== 'draft' && (
          <div className="mt-6 border-t border-[var(--color-border)] pt-6">
            <ChallengeProgress stage={challenge} hasOutcome={outcome !== null} />
          </div>
        )}
      </GlassCard>

      {(criteria.length > 0 || challenge.prize_description) && (
        <GlassCard className="mb-5 grid gap-5 p-5 sm:grid-cols-2 sm:p-6">
          {criteria.length > 0 && (
            <div>
              <h2 className="text-lg font-semibold text-[var(--color-text)]">{t('challenge.evaluation_criteria')}</h2>
              <ul className="mt-1 list-disc ps-5 text-[var(--color-text-secondary)]">
                {criteria.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          )}
          {challenge.prize_description && (
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-[var(--color-text)]">
                <Trophy className="w-4 h-4 text-[var(--color-warning)]" aria-hidden="true" />
                {t('challenge.prize')}
              </h2>
              <p className="mt-1 text-[var(--color-text-secondary)]">{challenge.prize_description}</p>
            </div>
          )}
        </GlassCard>
      )}

      {/* Outcome Section (I10) — shown on closed/archived challenges */}
      {['closed', 'archived'].includes(challenge.status) && outcome && (
        <GlassCard className="p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-[var(--color-text)] flex items-center gap-2">
              <Target className="w-5 h-5" aria-hidden="true" />
              {t('outcomes.title')}
            </h2>
            {isAdmin && (
              <Button variant="flat" size="sm" onPress={onOutcomeOpen} aria-label={t('outcomes.edit')}>
                <Edit3 className="w-4 h-4" aria-hidden="true" />
              </Button>
            )}
          </div>

          <div className="space-y-3">
            {outcome.winning_idea_title && (
              <div>
                <span className="text-sm font-medium text-[var(--color-text-tertiary)]">
                  {t('outcomes.winning_idea')}
                </span>
                <p className="text-[var(--color-text)] flex items-center gap-2 mt-0.5">
                  <Award className="w-4 h-4 text-[var(--color-warning)]" aria-hidden="true" />
                  {outcome.winning_idea_title}
                </p>
              </div>
            )}

            <div>
              <span className="text-sm font-medium text-[var(--color-text-tertiary)]">
                {t('outcomes.status_label')}
              </span>
              <div className="mt-0.5">
                <Chip
                  size="sm"
                  color={IMPLEMENTATION_STATUS_COLORS[outcome.implementation_status] ?? 'default'}
                  variant="flat"
                >
                  {t(`outcomes.status_${outcome.implementation_status}`)}
                </Chip>
              </div>
            </div>

            {outcome.impact_description && (
              <div>
                <span className="text-sm font-medium text-[var(--color-text-tertiary)]">
                  {t('outcomes.impact_description')}
                </span>
                <p className="text-[var(--color-text-secondary)] mt-0.5 whitespace-pre-wrap">
                  {outcome.impact_description}
                </p>
              </div>
            )}
          </div>
        </GlassCard>
      )}

      {/* Ideas Section */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-[var(--color-text)]">
          {t('ideas.title')} ({challenge.ideas_count})
        </h2>

        <div className="flex items-center gap-2">
          {/* Sort Toggle */}
          <div className="flex rounded-lg overflow-hidden border border-[var(--color-border)]" role="group" aria-label={t('ideas.sort_label')}>
            <Button
              variant={sortMode === 'votes' ? 'primary' : 'tertiary'}
              size="sm"
              onPress={() => setSortMode('votes')}
              aria-pressed={sortMode === 'votes'}
              className={`min-h-11 rounded-none px-4 text-sm transition-colors ${
                sortMode !== 'votes' ? 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]' : ''
              }`}
            >
              {t('ideas.sort_votes')}
            </Button>
            <Button
              variant={sortMode === 'newest' ? 'primary' : 'tertiary'}
              size="sm"
              onPress={() => setSortMode('newest')}
              aria-pressed={sortMode === 'newest'}
              className={`min-h-11 rounded-none px-4 text-sm transition-colors ${
                sortMode !== 'newest' ? 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]' : ''
              }`}
            >
              {t('ideas.sort_newest')}
            </Button>
          </div>

        </div>
      </div>

      {/* User idea count */}
      {challenge.max_ideas_per_user && isAuthenticated && (
        <p className="text-xs text-[var(--color-text-tertiary)] mb-3">
          {t('ideas.your_ideas', {
            count: challenge.user_idea_count ?? 0,
            max: challenge.max_ideas_per_user,
          })}
        </p>
      )}

      {/* Ideas Loading */}
      {isLoadingIdeas && (
        <div className="flex justify-center py-8" role="status" aria-label={t('ideas.loading')} aria-busy="true">
          <Spinner size="md" />
        </div>
      )}

      {/* Ideas Empty */}
      {!isLoadingIdeas && ideas.length === 0 && (
        <EmptyState
          icon={<Lightbulb className="w-10 h-10 text-theme-subtle" />}
          title={t('ideas.empty_title')}
          description={t('ideas.empty_description')}
          action={
            canSubmitIdea ? (
              <Button
                color="primary"
                startContent={<Plus className="w-4 h-4" />}
                onPress={onSubmitOpen}
              >
                {t('ideas.submit')}
              </Button>
            ) : undefined
          }
        />
      )}

      {/* Ideas List */}
      {!isLoadingIdeas && ideas.length > 0 && (
        <div className="space-y-3">
          {ideas.map((idea) => {
            const attachedPicture = idea.media?.find((item) => item.media_type === 'image');
            const picture = idea.image_url
              ? { url: idea.image_url, alt: '' }
              : attachedPicture && { url: attachedPicture.url, alt: attachedPicture.caption ?? '' };

            return (
              <GlassCard key={idea.id} className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-4 gap-y-3 p-4 sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:p-5">
                <div className="relative size-16 overflow-hidden rounded-xl sm:size-24">
                  {picture ? (
                    <img
                      src={resolveThumbnailUrl(picture.url, { width: 240, height: 240 })}
                      alt={picture.alt}
                      className="h-full w-full object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <ThemedCover colour={colourForSeed(coverSeed.idea(idea.id), palette)} icon={Lightbulb} size="sm" seed={coverSeed.idea(idea.id)} />
                  )}
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-lg font-semibold">
                      <Link to={tenantPath(`/ideation/${challenge.id}/ideas/${idea.id}`)} className="text-[var(--color-text)] hover:text-accent hover:underline">
                        {idea.title}
                      </Link>
                    </h3>
                    {idea.status !== 'submitted' && (
                      <Chip size="sm" color={IDEA_STATUS_COLOR_MAP[idea.status] ?? 'default'} variant="flat">
                        {t(`idea_status.${idea.status}`)}
                      </Chip>
                    )}
                  </div>
                  <p className="line-clamp-2 text-[var(--color-text-secondary)]">{idea.description}</p>
                  <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-[var(--color-text-secondary)]">
                    <span>{idea.creator.name}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('ideas.comments', { count: idea.comments_count })}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTime(idea.created_at)}</span>
                  </p>
                </div>

                <div className="col-span-2 flex items-center justify-between gap-2 sm:col-span-1 sm:min-w-32 sm:flex-col sm:justify-center">
                  <p className="flex items-baseline gap-1.5 text-[var(--color-text)] sm:flex-col sm:items-center sm:gap-0">
                    <span className="text-2xl font-bold">{idea.votes_count}</span>
                    <span className="text-sm">{t('support.supporters_label', { count: idea.votes_count })}</span>
                  </p>
                  {!['draft', 'withdrawn'].includes(idea.status) && (
                    <SupportButton
                      supported={idea.has_voted}
                      title={idea.title}
                      isDisabled={!isAuthenticated || idea.can_vote === false || votingIds.has(idea.id)}
                      isLoading={votingIds.has(idea.id)}
                      onPress={() => handleVote(idea.id)}
                    />
                  )}
                </div>
              </GlassCard>
            );
          })}

          {/* Load More Ideas */}
          {hasMore && (
            <div className="flex justify-center mt-4">
              <Button
                variant="flat"
                isLoading={isLoadingMore}
                onPress={() => fetchIdeas(sortMode, true)}
              >
                {t('ideas.load_more')}
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Reactions and comments on the challenge itself, the same ones its feed card shows. */}
      <section aria-labelledby="challenge-talk" className="mt-8">
        <h2 id="challenge-talk" className="mb-3 text-xl font-semibold text-[var(--color-text)]">{t('challenge_detail.talk')}</h2>
        <SocialInteractionPanel
          targetType="challenge"
          targetId={challenge.id}
          initialLikesCount={challenge.likes_count ?? 0}
          initialCommentsCount={challenge.comments_count ?? 0}
          title={challenge.title}
          description={challenge.description}
          targetOwnerId={challenge.user_id}
          showShare={false}
        />
      </section>

      {/* Submit Idea Modal (I2 - with media attachment + draft support) */}
      <Modal isOpen={isSubmitOpen} onClose={onSubmitClose} size="lg">
        <ModalContent>
          <ModalHeader>{editingDraftId ? t('ideas.edit') : t('ideas.submit_title')}</ModalHeader>
          <ModalBody>
            {/* Drafts Section */}
            {isLoadingDrafts && (
              <div role="status" aria-busy="true" aria-label={t('loading')} className="flex justify-center py-2">
                <Spinner size="sm" />
              </div>
            )}
            {!isLoadingDrafts && drafts.length > 0 && (
              <div className="mb-2 p-3 rounded-lg bg-[var(--color-surface-hover)]">
                <p className="text-sm font-medium text-[var(--color-text)] mb-2">
                  {t('ideas.your_drafts')}
                </p>
                <div className="space-y-2">
                  {drafts.map((draft) => (
                    <div
                      key={draft.id}
                      role="button"
                      tabIndex={0}
                      aria-label={draft.title || t('ideas.untitled_draft')}
                      className={`flex items-center justify-between p-2 rounded-md cursor-pointer transition-colors ${
                        editingDraftId === draft.id
                          ? 'bg-accent/10 border border-accent/30'
                          : 'hover:bg-[var(--color-surface)] border border-transparent'
                      }`}
                      onClick={() => {
                        openDraft(draft);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openDraft(draft);
                        }
                      }}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[var(--color-text)] truncate">
                          {draft.title || t('ideas.untitled_draft')}
                        </p>
                        <p className="text-xs text-[var(--color-text-tertiary)]">
                          {draft.updated_at
                            ? t('ideas.draft_updated', { date: new Date(draft.updated_at).toLocaleDateString(getFormattingLocale()) })
                            : t('ideas.draft_created', { date: new Date(draft.created_at).toLocaleDateString(getFormattingLocale()) })}
                        </p>
                      </div>
                      <Chip size="sm" variant="flat" color="warning">{t('ideas.draft')}</Chip>
                    </div>
                  ))}
                </div>
                {editingDraftId && (
                  <Button
                    size="sm"
                    variant="light"
                    className="mt-2"
                    onPress={resetIdeaForm}
                  >
                    {t('ideas.new_idea')}
                  </Button>
                )}
              </div>
            )}

            <Input
              label={t('form.title_label')}
              placeholder={t('form.title_placeholder')}
              value={newIdea.title}
              onValueChange={(val) => setNewIdea(prev => ({ ...prev, title: val }))}
              variant="bordered"
              isRequired
            />
            <Textarea
              label={t('form.description_label')}
              placeholder={t('form.description_placeholder')}
              value={newIdea.description}
              onValueChange={(val) => setNewIdea(prev => ({ ...prev, description: val }))}
              variant="bordered"
              minRows={4}
              isRequired
            />

            <ImageUploader
              file={newIdeaPhoto}
              preview={newIdeaPhotoPreview}
              maxSizeMb={8}
              onSelect={(file, preview) => { setNewIdeaPhoto(file); setNewIdeaPhotoPreview(preview); }}
              onRemove={() => { setNewIdeaPhoto(null); setNewIdeaPhotoPreview(null); }}
              onError={(message) => toastRef.current.error(message)}
            />

            {/* A link, for more detail elsewhere */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label={t('media.link_label')}
                placeholder={t('media.url_placeholder')}
                value={newIdeaMediaUrl}
                onValueChange={setNewIdeaMediaUrl}
                variant="bordered"
              />
              <Input
                label={t('media.link_name_label')}
                value={newIdeaMediaCaption}
                onValueChange={setNewIdeaMediaCaption}
                variant="bordered"
              />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={onSubmitClose}>
              {t('form.cancel')}
            </Button>
            <Button
              variant="bordered"
              isLoading={isSubmitting}
              isDisabled={!newIdea.title.trim()}
              onPress={handleSaveDraft}
            >
              {t('ideas.save_draft')}
            </Button>
            <Button
              color="primary"
              isLoading={isSubmitting}
              isDisabled={!newIdea.title.trim() || !newIdea.description.trim()}
              onPress={handleSubmitIdea}
            >
              {editingDraftId ? t('ideas.publish_draft') : t('ideas.submit')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Delete Challenge Confirmation Modal */}
      <Modal isOpen={isDeleteOpen} onClose={onDeleteClose}>
        <ModalContent>
          <ModalHeader>{t('admin.delete_challenge')}</ModalHeader>
          <ModalBody>
            <p className="text-[var(--color-text-secondary)]">
              {t('admin.delete_confirm')}
            </p>
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={onDeleteClose}>
              {t('form.cancel')}
            </Button>
            <Button
              color="danger"
              isLoading={isDeleting}
              onPress={handleDeleteChallenge}
            >
              {t('admin.delete_challenge')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Outcome Editor Modal (I10) */}
      <Modal isOpen={isOutcomeOpen} onClose={onOutcomeClose} size="lg">
        <ModalContent>
          <ModalHeader>{t('outcomes.title')}</ModalHeader>
          <ModalBody>
            {/* Winning idea selector */}
            {ideas.length > 0 && (
              <Select
                label={t('outcomes.winning_idea')}
                selectedKeys={outcomeForm.winning_idea_id ? new Set([outcomeForm.winning_idea_id]) : new Set<string>()}
                onSelectionChange={(keys) => {
                  if (keys === 'all') return;
                  const selected = Array.from(keys)[0];
                  setOutcomeForm(prev => ({
                    ...prev,
                    winning_idea_id: selected ? String(selected) : '',
                  }));
                }}
                variant="bordered"
              >
                {ideas.map((idea) => (
                  <SelectItem key={String(idea.id)} id={String(idea.id)}>
                    {idea.title}
                  </SelectItem>
                ))}
              </Select>
            )}

            <Select
              label={t('outcomes.implementation_status_label')}
              selectedKeys={[outcomeForm.implementation_status]}
              onSelectionChange={(keys) => {
                const selected = Array.from(keys)[0];
                if (selected) {
                  setOutcomeForm(prev => ({
                    ...prev,
                    implementation_status: String(selected),
                  }));
                }
              }}
              variant="bordered"
            >
              <SelectItem key="not_started" id="not_started">{t('outcomes.status_not_started')}</SelectItem>
              <SelectItem key="in_progress" id="in_progress">{t('outcomes.status_in_progress')}</SelectItem>
              <SelectItem key="implemented" id="implemented">{t('outcomes.status_implemented')}</SelectItem>
              <SelectItem key="abandoned" id="abandoned">{t('outcomes.status_abandoned')}</SelectItem>
            </Select>

            <Textarea
              label={t('outcomes.impact_description')}
              placeholder={t('outcomes.impact_placeholder')}
              value={outcomeForm.impact_description}
              onValueChange={(val) => setOutcomeForm(prev => ({ ...prev, impact_description: val }))}
              variant="bordered"
              minRows={3}
            />
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={onOutcomeClose}>
              {t('form.cancel')}
            </Button>
            <Button
              color="primary"
              isLoading={isSavingOutcome}
              onPress={handleSaveOutcome}
            >
              {isSavingOutcome ? t('outcomes.saving') : t('outcomes.save')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Link to Campaign Modal (I7) */}
      <Modal isOpen={isCampaignOpen} onClose={onCampaignClose}>
        <ModalContent>
          <ModalHeader>{t('campaigns.link_challenge')}</ModalHeader>
          <ModalBody>
            {campaigns.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">
                {t('campaigns.empty_description')}
              </p>
            ) : (
              <Select
                label={t('campaigns.title')}
                selectedKeys={selectedCampaignId ? new Set([selectedCampaignId]) : new Set<string>()}
                onSelectionChange={(keys) => {
                  if (keys === 'all') return;
                  const selected = Array.from(keys)[0];
                  setSelectedCampaignId(selected ? String(selected) : '');
                }}
                variant="bordered"
              >
                {campaigns.map((c) => (
                  <SelectItem key={String(c.id)} id={String(c.id)}>
                    {c.title}
                  </SelectItem>
                ))}
              </Select>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="flat" onPress={onCampaignClose}>
              {t('form.cancel')}
            </Button>
            <Button
              color="primary"
              isLoading={isLinkingCampaign}
              isDisabled={!selectedCampaignId}
              onPress={handleLinkCampaign}
            >
              {t('campaigns.link_challenge')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </div>
  );
}

export default ChallengeDetailPage;
