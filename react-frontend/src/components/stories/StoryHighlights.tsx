// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * StoryHighlights — Circle row on profile page showing saved story highlights.
 *
 * Each highlight shows a cover image circle + title.
 * Owner sees a "+" button to create new highlights.
 * Clicking opens the highlight stories in the StoryViewer.
 * Owner picks stories from their story archive when creating a highlight, and
 * in the edit dialog can rename it, add or remove stories, and move it earlier
 * or later in the row.
 */

import { useState, useEffect, useCallback } from 'react';
import { useDisclosure, Button, Input, Modal, ModalContent, ModalHeader, ModalBody, ModalFooter, Skeleton, useConfirm } from '@/components/ui';
import { OverlayActionButton } from '@/components/ui/OverlayActionButton';

import Plus from 'lucide-react/icons/plus';
import X from 'lucide-react/icons/x';
import Pencil from 'lucide-react/icons/pencil';
import Trash2 from 'lucide-react/icons/trash-2';
import ChevronLeft from 'lucide-react/icons/chevron-left';
import ChevronRight from 'lucide-react/icons/chevron-right';
import Film from 'lucide-react/icons/film';
import Check from 'lucide-react/icons/check';
import { useTranslation } from 'react-i18next';
import { useAuth, useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import { resolveThumbnailUrl, getFormattingLocale } from '@/lib/helpers';
import { StoryViewer, type Story } from '@/components/stories/StoryViewer';
import { resolveStoryGradient } from '@/components/stories/storyBackground';
import type { StoryUser } from '@/components/feed/StoriesBar';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

interface Highlight {
  id: number;
  title: string;
  cover_url?: string | null;
  story_count: number;
  display_order: number;
  created_at: string;
}

interface HighlightStory {
  id: number;
  user_id: number;
  media_type: 'image' | 'text' | 'poll' | 'video';
  media_url?: string | null;
  thumbnail_url?: string | null;
  text_content?: string | null;
  background_gradient?: string | null;
  background_color?: string | null;
  duration: number;
  view_count: number;
  is_viewed: boolean;
  expires_at: string;
  created_at: string;
  user?: {
    id: number;
    name: string;
    first_name: string;
    avatar_url?: string | null;
  };
  poll_question?: string;
  poll_options?: string[];
  poll_results?: { votes: Record<number, number>; total_votes: number };
}

/** One of the owner's own past stories, from GET /v2/stories/archive. */
interface ArchivedStory {
  id: number;
  media_type: 'image' | 'text' | 'poll' | 'video';
  media_url?: string | null;
  thumbnail_url?: string | null;
  text_content?: string | null;
  poll_question?: string | null;
  background_gradient?: string | null;
  background_color?: string | null;
  created_at: string;
}

/** Small square preview of a story, for the create and edit dialogs. */
function StoryThumb({ story, alt }: { story: Pick<ArchivedStory, 'media_type' | 'media_url' | 'thumbnail_url' | 'background_gradient' | 'background_color'>; alt: string }) {
  const still = story.media_type === 'video' ? story.thumbnail_url : story.media_url;
  if (still) {
    return (
      <span className="relative block h-full w-full">
        <img
          src={resolveThumbnailUrl(still, { width: 160, height: 160 })}
          alt={alt}
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
        />
        {story.media_type === 'video' && (
          <Film className="absolute bottom-1 right-1 size-4 text-white drop-shadow" aria-hidden="true" />
        )}
      </span>
    );
  }
  if (story.media_type === 'video') {
    return (
      <span className="flex h-full w-full items-center justify-center bg-neutral-800" role="img" aria-label={alt}>
        <Film className="size-5 text-white" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      className="flex h-full w-full items-center justify-center text-xs font-bold text-white"
      // Story backgrounds are stored per story; storyBackground maps them to CSS.
      style={{ background: resolveStoryGradient(story.background_gradient), backgroundColor: story.background_color || undefined }}
      role="img"
      aria-label={alt}
    >
      {story.media_type === 'poll' ? '?' : 'Aa'}
    </span>
  );
}

interface StoryHighlightsProps {
  userId: number;
  userName: string;
  userAvatar?: string | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────────────────

export function StoryHighlights({ userId, userName, userAvatar }: StoryHighlightsProps) {
  const { user: currentUser } = useAuth();
  const { t } = useTranslation(['stories', 'common']);
  const toast = useToast();
  const confirm = useConfirm();
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerStories, setViewerStories] = useState<StoryUser[]>([]);
  const [viewerPreset, setViewerPreset] = useState<Story[]>([]);
  /** The owner's past stories, for choosing what goes in a highlight. */
  const [archive, setArchive] = useState<ArchivedStory[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [addingStoryId, setAddingStoryId] = useState<number | null>(null);
  const { isOpen: isCreateOpen, onOpen: onCreateOpen, onClose: onCreateClose } = useDisclosure();
  const [newTitle, setNewTitle] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  // Edit highlight state
  const { isOpen: isEditOpen, onOpen: onEditOpen, onClose: onEditClose } = useDisclosure();
  const [editingHighlight, setEditingHighlight] = useState<Highlight | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editStories, setEditStories] = useState<HighlightStory[]>([]);
  const [isEditLoading, setIsEditLoading] = useState(false);
  const [isSavingTitle, setIsSavingTitle] = useState(false);
  const [removingStoryId, setRemovingStoryId] = useState<number | null>(null);

  const isOwner = currentUser?.id === userId;

  const loadHighlights = useCallback(async () => {
    try {
      setIsLoading(true);
      const response = await api.get<Highlight[]>(`/v2/stories/highlights/${userId}`);
      if (response.success && response.data) {
        setHighlights(Array.isArray(response.data) ? response.data : []);
      }
    } catch (err) {
      logError('Failed to load highlights', err);
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    loadHighlights();
  }, [loadHighlights]);

  const handleHighlightClick = async (highlight: Highlight) => {
    try {
      const response = await api.get<HighlightStory[]>(
        `/v2/stories/highlights/${highlight.id}/stories`
      );
      if (response.success && response.data && Array.isArray(response.data) && response.data.length > 0) {
        // Create a synthetic StoryUser for the viewer
        const syntheticUser: StoryUser = {
          user_id: userId,
          name: userName,
          first_name: userName.split(' ')[0] || userName,
          avatar_url: userAvatar ?? undefined,
          story_count: response.data.length,
          has_unseen: false,
          is_own: isOwner,
          is_connected: false,
          latest_at: response.data[response.data.length - 1]?.created_at || '',
        };
        setViewerStories([syntheticUser]);
        // Play the highlight's own saved stories, not today's live ones.
        setViewerPreset(response.data as unknown as Story[]);
        setViewerOpen(true);
      } else {
        toast.info(t('highlights.no_stories'));
      }
    } catch (err) {
      logError('Failed to load highlight stories', err);
      toast.error(t('highlights.load_error'));
    }
  };

  const loadArchive = useCallback(async () => {
    setArchive(null);
    try {
      const response = await api.get<ArchivedStory[]>('/v2/stories/archive?limit=100');
      setArchive(response.success && Array.isArray(response.data) ? response.data : []);
    } catch (err) {
      logError('Failed to load story archive', err);
      setArchive([]);
    }
  }, []);

  const openCreate = () => {
    setSelectedIds([]);
    setNewTitle('');
    loadArchive();
    onCreateOpen();
  };

  const toggleSelected = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleCreateHighlight = async () => {
    if (!newTitle.trim() || selectedIds.length === 0 || isCreating) return;
    setIsCreating(true);
    try {
      const response = await api.post('/v2/stories/highlights', {
        title: newTitle.trim(),
        story_ids: selectedIds,
      });
      if (response.success) {
        toast.success(t('highlights.create_success'));
        setNewTitle('');
        setSelectedIds([]);
        onCreateClose();
        loadHighlights();
      } else {
        toast.error(t('highlights.create_error'));
      }
    } catch (err) {
      logError('Failed to create highlight', err);
      toast.error(t('highlights.create_error'));
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteHighlight = async (highlightId: number) => {
    const ok = await confirm({
      title: t('highlights.delete_confirm'),
      status: 'danger',
      confirmLabel: t('common:delete', { defaultValue: 'Delete' }),
    });
    if (!ok) return;
    try {
      const response = await api.delete(`/v2/stories/highlights/${highlightId}`);
      if (response.success) {
        setHighlights((prev) => prev.filter((h) => h.id !== highlightId));
        toast.success(t('highlights.delete_success'));
      } else {
        toast.error(t('highlights.delete_error'));
      }
    } catch (err) {
      logError('Failed to delete highlight', err);
      toast.error(t('highlights.delete_error'));
    }
  };

  // ── Edit highlight handlers ──────────────────────────────────────────────

  const handleEditClick = async (highlight: Highlight) => {
    setEditingHighlight(highlight);
    setEditTitle(highlight.title);
    setEditStories([]);
    setIsEditLoading(true);
    onEditOpen();
    loadArchive();

    // Load stories in this highlight
    try {
      const response = await api.get<HighlightStory[]>(
        `/v2/stories/highlights/${highlight.id}/stories`
      );
      if (response.success && response.data) {
        setEditStories(Array.isArray(response.data) ? response.data : []);
      }
    } catch (err) {
      logError('Failed to load highlight stories for editing', err);
    } finally {
      setIsEditLoading(false);
    }
  };

  const handleSaveTitle = async () => {
    if (!editingHighlight || !editTitle.trim() || isSavingTitle) return;
    if (editTitle.trim() === editingHighlight.title) return; // No change

    setIsSavingTitle(true);
    try {
      const response = await api.put(`/v2/stories/highlights/${editingHighlight.id}`, {
        title: editTitle.trim(),
      });
      if (response.success) {
        toast.success(t('highlights.title_updated'));
        // Update local state
        setHighlights((prev) =>
          prev.map((h) => (h.id === editingHighlight.id ? { ...h, title: editTitle.trim() } : h))
        );
        setEditingHighlight((prev) => (prev ? { ...prev, title: editTitle.trim() } : prev));
      } else {
        toast.error(t('highlights.title_update_error'));
      }
    } catch (err) {
      logError('Failed to update highlight title', err);
      toast.error(t('highlights.title_update_error'));
    } finally {
      setIsSavingTitle(false);
    }
  };

  const handleRemoveStory = async (storyId: number) => {
    if (!editingHighlight || removingStoryId !== null) return;

    setRemovingStoryId(storyId);
    try {
      const response = await api.delete(
        `/v2/stories/highlights/${editingHighlight.id}/items/${storyId}`
      );
      if (response.success) {
        setEditStories((prev) => prev.filter((s) => s.id !== storyId));
        // Update story count in highlights list
        setHighlights((prev) =>
          prev.map((h) =>
            h.id === editingHighlight.id ? { ...h, story_count: Math.max(0, h.story_count - 1) } : h
          )
        );
        toast.success(t('highlights.story_removed'));
      } else {
        toast.error(t('highlights.story_remove_error'));
      }
    } catch (err) {
      logError('Failed to remove story from highlight', err);
      toast.error(t('highlights.story_remove_error'));
    } finally {
      setRemovingStoryId(null);
    }
  };

  const handleAddStory = async (story: ArchivedStory) => {
    if (!editingHighlight || addingStoryId !== null) return;
    setAddingStoryId(story.id);
    try {
      const response = await api.post(`/v2/stories/highlights/${editingHighlight.id}/items`, { story_id: story.id });
      if (response.success) {
        setEditStories((prev) => [...prev, { ...story, user_id: userId, duration: 5, view_count: 0, is_viewed: true, expires_at: '' } as HighlightStory]);
        setHighlights((prev) =>
          prev.map((h) => (h.id === editingHighlight.id ? { ...h, story_count: h.story_count + 1 } : h))
        );
        toast.success(t('highlights.story_added'));
      } else {
        toast.error(response.error || t('highlights.story_add_error'));
      }
    } catch (err) {
      logError('Failed to add story to highlight', err);
      toast.error(t('highlights.story_add_error'));
    } finally {
      setAddingStoryId(null);
    }
  };

  const moveHighlight = async (direction: -1 | 1) => {
    if (!editingHighlight) return;
    const from = highlights.findIndex((h) => h.id === editingHighlight.id);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= highlights.length) return;
    const previous = highlights;
    const next = [...highlights];
    const [moved] = next.splice(from, 1);
    if (!moved) return;
    next.splice(to, 0, moved);
    setHighlights(next);
    try {
      const response = await api.put('/v2/stories/highlights/reorder', { order: next.map((h) => h.id) });
      if (!response.success) throw new Error('reorder refused');
    } catch (err) {
      logError('Failed to reorder highlights', err);
      setHighlights(previous);
      toast.error(t('highlights.reorder_error'));
    }
  };

  const handleEditClose = () => {
    onEditClose();
    setEditingHighlight(null);
    setEditTitle('');
    setEditStories([]);
  };

  const getStorySummary = (story: HighlightStory) => {
    if (story.text_content) {
      return story.text_content.substring(0, 40) + (story.text_content.length > 40 ? '...' : '');
    }

    if (story.poll_question) {
      return story.poll_question.substring(0, 40);
    }

    return t(`highlights.story_type_${story.media_type}`);
  };

  const archiveSummary = (story: ArchivedStory) => {
    if (story.text_content) return story.text_content.substring(0, 40);
    if (story.poll_question) return story.poll_question.substring(0, 40);
    return t(`highlights.story_type_${story.media_type}`);
  };

  // Show skeleton while loading
  if (isLoading) {
    return (
      <div className="flex gap-4 px-1 py-2 overflow-x-auto scrollbar-hide">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="flex flex-col items-center gap-1.5 flex-shrink-0 w-18">
            <Skeleton className="w-16 h-16 rounded-full" />
            <Skeleton className="h-3 w-12 rounded" />
          </div>
        ))}
      </div>
    );
  }

  // Don't render if no highlights and not owner
  if (highlights.length === 0 && !isOwner) return null;

  return (
    <>
      <div className="overflow-x-auto scrollbar-hide">
        <div className="flex items-start gap-4 px-1 py-2 min-w-min">
          {/* Create new highlight button (owner only) */}
          {isOwner && (
            <Button
              variant="ghost"
              onPress={openCreate}
              className="flex min-h-[92px] w-18 flex-shrink-0 flex-col items-center gap-1.5 p-0 group"
              aria-label={t('highlights.aria_create')}
            >
              <div className="w-16 h-16 rounded-full border-2 border-dashed border-[var(--border-default)] flex items-center justify-center group-hover:border-[var(--color-primary)] transition-colors">
                <Plus className="w-6 h-6 text-[var(--text-muted)] group-hover:text-[var(--color-primary)] transition-colors" />
              </div>
              <span className="text-xs text-[var(--text-muted)] text-center">{t('highlights.new')}</span>
            </Button>
          )}

          {/* Highlight circles */}
          {highlights.map((highlight) => (
            <div
              key={highlight.id}
              className="group relative w-18 flex-shrink-0"
            >
              <Button
                variant="ghost"
                onPress={() => handleHighlightClick(highlight)}
                className="flex min-h-[92px] w-18 flex-col items-center gap-1.5 p-0"
                aria-label={t('highlights.aria_view', { title: highlight.title })}
              >
                <div className="w-16 h-16 rounded-full p-[2px] bg-[var(--border-default)] group-hover:bg-gradient-to-tr group-hover:from-yellow-400 group-hover:via-red-500 group-hover:to-accent-gradient-end transition-all">
                  <div className="w-full h-full rounded-full bg-[var(--surface-elevated)] p-[2px]">
                    {highlight.cover_url ? (
                      <img
                        src={resolveThumbnailUrl(highlight.cover_url, { width: 160, height: 160 })}
                        alt={highlight.title}
                        className="w-full h-full rounded-full object-cover"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="w-full h-full rounded-full bg-[var(--surface-elevated)] flex items-center justify-center">
                        <span className="text-lg text-[var(--text-muted)]">
                          {highlight.title.charAt(0).toUpperCase()}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
                <span className="text-xs text-[var(--text-primary)] text-center truncate w-full">
                  {highlight.title}
                </span>
              </Button>

              {/* Sibling actions avoid nested controls; touch keeps them visible. */}
              {isOwner && (
                <>
                  <OverlayActionButton
                    variant="ghost"
                    className="absolute -top-3 -left-2 rounded-full transition-opacity [--button-bg:transparent] [--button-bg-hover:transparent]"
                    onPress={() => handleEditClick(highlight)}
                    aria-label={t('highlights.aria_edit', { title: highlight.title })}
                  >
                    <span className="flex size-6 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-sm">
                      <Pencil className="size-3" aria-hidden="true" />
                    </span>
                  </OverlayActionButton>
                  <OverlayActionButton
                    variant="ghost"
                    className="absolute top-8 -right-2 rounded-full transition-opacity [--button-bg:transparent] [--button-bg-hover:transparent]"
                    onPress={() => handleDeleteHighlight(highlight.id)}
                    aria-label={t('highlights.aria_delete', { title: highlight.title })}
                  >
                    <span className="flex size-6 items-center justify-center rounded-full bg-danger text-danger-foreground shadow-sm">
                      <X className="size-3" aria-hidden="true" />
                    </span>
                  </OverlayActionButton>
                </>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Create Highlight Modal */}
      <Modal isOpen={isCreateOpen} onClose={onCreateClose} size="md">
        <ModalContent>
          <ModalHeader>{t('highlights.create_title')}</ModalHeader>
          <ModalBody className="gap-4">
            <Input
              value={newTitle}
              onValueChange={setNewTitle}
              label={t('highlights.title_label')}
              placeholder={t('highlights.title_placeholder')}
              variant="secondary"
              maxLength={100}
              autoFocus
            />
            <div className="pt-2">
              <p id="highlight-pick-label" className="mb-2 text-sm font-medium text-[var(--text-primary)]">
                {t('highlights.pick_stories')}
              </p>
              {archive === null ? (
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <Skeleton key={i} className="aspect-[9/16] w-full rounded-lg" />
                  ))}
                </div>
              ) : archive.length === 0 ? (
                <p className="py-4 text-center text-sm text-[var(--text-muted)]">{t('highlights.archive_empty')}</p>
              ) : (
                <ul aria-labelledby="highlight-pick-label" className="grid max-h-80 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5">
                  {archive.map((story) => {
                    const picked = selectedIds.includes(story.id);
                    const summary = archiveSummary(story);
                    return (
                      <li key={story.id}>
                        <Button
                          variant="ghost"
                          onPress={() => toggleSelected(story.id)}
                          aria-pressed={picked}
                          aria-label={t(picked ? 'highlights.aria_unpick' : 'highlights.aria_pick', { summary })}
                          className={`relative aspect-[9/16] h-auto w-full overflow-hidden rounded-lg p-0 ${picked ? 'ring-3 ring-[var(--color-primary)]' : ''}`}
                        >
                          <StoryThumb story={story} alt="" />
                          {picked && (
                            <span className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-[var(--color-primary)] text-white">
                              <Check className="size-4" aria-hidden="true" />
                            </span>
                          )}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)]">{t('highlights.create_hint')}</p>
          </ModalBody>
          <ModalFooter>
            <Button variant="tertiary" onPress={onCreateClose}>
              {t('highlights.cancel')}
            </Button>
            <Button
              onPress={handleCreateHighlight}
              isLoading={isCreating}
              isDisabled={!newTitle.trim() || selectedIds.length === 0}
            >
              {t('highlights.create')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Edit Highlight Modal */}
      <Modal isOpen={isEditOpen} onClose={handleEditClose} size="md">
        <ModalContent>
          <ModalHeader>{t('highlights.edit_title')}</ModalHeader>
          <ModalBody className="gap-4">
            {/* Title editing */}
            <div className="flex gap-2 items-end">
              <Input
                value={editTitle}
                onValueChange={setEditTitle}
                label={t('highlights.title_label')}
                variant="secondary"
                maxLength={100}
                className="flex-1"
              />
              <Button
                size="sm"
                onPress={handleSaveTitle}
                isLoading={isSavingTitle}
                isDisabled={!editTitle.trim() || editTitle.trim() === editingHighlight?.title}
              >
                {t('common:save')}
              </Button>
            </div>

            {/* Stories list */}
            <div className="pt-2">
              <p className="text-sm font-medium text-[var(--text-primary)] mb-2">
                {t('highlights.stories_in_highlight')}
              </p>
              {isEditLoading ? (
                <div className="flex flex-col gap-2">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-14 w-full rounded-lg" />
                  ))}
                </div>
              ) : editStories.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)] py-4 text-center">
                  {t('highlights.no_stories')}
                </p>
              ) : (
                <div className="flex flex-col gap-2 max-h-64 overflow-y-auto">
                  {editStories.map((story) => (
                    <div
                      key={story.id}
                      className="flex items-center gap-3 p-2 rounded-lg bg-[var(--surface-default)] border border-[var(--border-default)]"
                    >
                      {/* Story preview thumbnail */}
                      <div className="w-10 h-10 rounded-lg overflow-hidden flex-shrink-0 bg-[var(--surface-elevated)]">
                        <StoryThumb story={story} alt={t('creator.preview_alt')} />
                      </div>

                      {/* Story info */}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-[var(--text-primary)] truncate">
                          {getStorySummary(story)}
                        </p>
                        <p className="text-xs text-[var(--text-muted)]">
                          {new Date(story.created_at).toLocaleDateString(getFormattingLocale())}
                        </p>
                      </div>

                      {/* Remove button */}
                      <Button
                        size="sm"
                        variant="danger-soft"
                        isIconOnly
                        className="size-11 min-h-11 min-w-11 p-0"
                        isLoading={removingStoryId === story.id}
                        onPress={() => handleRemoveStory(story.id)}
                        aria-label={t('highlights.aria_remove_story')}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Add more stories from the archive */}
            {archive && archive.some((a) => !editStories.some((e) => e.id === a.id)) && (
              <div className="pt-2">
                <p id="highlight-add-label" className="mb-2 text-sm font-medium text-[var(--text-primary)]">
                  {t('highlights.add_stories')}
                </p>
                <ul aria-labelledby="highlight-add-label" className="grid max-h-56 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5">
                  {archive
                    .filter((a) => !editStories.some((e) => e.id === a.id))
                    .map((story) => (
                      <li key={story.id}>
                        <Button
                          variant="ghost"
                          onPress={() => handleAddStory(story)}
                          isPending={addingStoryId === story.id}
                          aria-label={t('highlights.aria_add_story', { summary: archiveSummary(story) })}
                          className="relative aspect-[9/16] h-auto w-full overflow-hidden rounded-lg p-0"
                        >
                          <StoryThumb story={story} alt="" />
                          <span className="absolute bottom-1 right-1 flex size-6 items-center justify-center rounded-full bg-black/60 text-white">
                            <Plus className="size-4" aria-hidden="true" />
                          </span>
                        </Button>
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {/* Position in the row */}
            {highlights.length > 1 && editingHighlight && (
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-[var(--text-primary)]">{t('highlights.position')}</p>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    className="min-h-11"
                    onPress={() => moveHighlight(-1)}
                    isDisabled={highlights[0]?.id === editingHighlight.id}
                  >
                    <ChevronLeft className="size-4" aria-hidden="true" />
                    {t('highlights.move_earlier')}
                  </Button>
                  <Button
                    variant="secondary"
                    className="min-h-11"
                    onPress={() => moveHighlight(1)}
                    isDisabled={highlights[highlights.length - 1]?.id === editingHighlight.id}
                  >
                    {t('highlights.move_later')}
                    <ChevronRight className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="tertiary" onPress={handleEditClose}>
              {t('common:common.dismiss')}
            </Button>
          </ModalFooter>
        </ModalContent>
      </Modal>

      {/* Highlight Viewer */}
      {viewerOpen && viewerStories.length > 0 && (
        <StoryViewer
          storyUsers={viewerStories}
          initialUserIndex={0}
          onClose={() => setViewerOpen(false)}
          presetStories={viewerPreset}
        />
      )}
    </>
  );
}

export default StoryHighlights;
