// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { EmptyCard, formatDate, LoadingCard, SectionTitle, useAsyncMutationBoundary } from '@/components/groups/panels/shared';
import ReadMoreText from '@/components/groups/ReadMoreText';
import RecoveryErrorCard from '@/components/groups/RecoveryErrorCard';
import { useAppToast } from '@/components/ui/AppToast';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { Chip } from '@/components/ui/StatusChip';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createGroupWikiPage,
  deleteGroupWikiPage,
  getGroupWikiPage,
  getGroupWikiPages,
  getGroupWikiRevisions,
  updateGroupWikiPage,
  type GroupWikiPage,
  type GroupWikiPageDetail,
  type GroupWikiRevision,
} from '@/lib/api/groups';
import { isRefusalStatus } from '@/lib/api/refusal';
import {
  completeGroupContentCreationOperation,
  discardGroupContentCreationOperation,
  loadGroupContentCreationOperation,
  reserveGroupContentCreationOperation,
  type GroupContentCreationOperation,
} from '@/lib/groupContentCreationOperation';
import { definitelyRefused } from '@/lib/groups/definitelyRefused';
import * as Haptics from '@/lib/haptics';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import { toPlainText } from '@/lib/utils/plainText';

export function GroupWikiPanel({
  groupId,
  canView,
  canEdit,
  canManage,
  onAuthorityLost,
  refreshToken = 0,
}: {
  groupId: number;
  canView: boolean;
  canEdit: boolean;
  canManage: boolean;
  onAuthorityLost: () => void;
  /** Counts up on a pull or a return to the page. What is on screen stays while it loads. */
  refreshToken?: number;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const { user } = useAuth();
  const [pages, setPages] = useState<GroupWikiPage[]>([]);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [selectedPage, setSelectedPage] = useState<GroupWikiPageDetail | null>(null);
  const selectedPageRef = useRef(selectedPage);
  selectedPageRef.current = selectedPage;
  const [isLoading, setIsLoading] = useState(true);
  const [pageLoading, setPageLoading] = useState(false);
  const [showComposer, setShowComposer] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [creating, setCreating] = useState(false);
  const [isRestoringCreate, setIsRestoringCreate] = useState(false);
  const [createRecoveryError, setCreateRecoveryError] = useState<string | null>(null);
  const [pendingCreateOperation, setPendingCreateOperation] = useState<GroupContentCreationOperation<'wiki-page'> | null>(null);
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const [editContent, setEditContent] = useState('');
  const [changeSummary, setChangeSummary] = useState('');
  const [saving, setSaving] = useState(false);
  const [revisions, setRevisions] = useState<GroupWikiRevision[]>([]);
  const [showRevisions, setShowRevisions] = useState(false);
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [deletingPage, setDeletingPage] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const pageRequestVersionRef = useRef(0);
  const pagesRequestVersionRef = useRef(0);
  const createRestoreVersionRef = useRef(0);

  async function loadPage(slug: string) {
    const requestVersion = ++pageRequestVersionRef.current;
    setPageLoading(true);
    setEditing(false);
    setShowRevisions(false);
    setRevisions([]);
    setRevisionsLoading(false);
    try {
      const response = await getGroupWikiPage(groupId, slug);
      if (!isMountedRef.current || requestVersion !== pageRequestVersionRef.current) return;
      setSelectedPage(response.data);
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== pageRequestVersionRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.pageLoadError')), variant: 'danger' });
    } finally {
      if (isMountedRef.current && requestVersion === pageRequestVersionRef.current) setPageLoading(false);
    }
  }

  async function loadPages(openFirst = false) {
    const requestVersion = ++pagesRequestVersionRef.current;
    const selectionVersion = pageRequestVersionRef.current;
    setIsLoading(true);
    setPagesError(null);
    try {
      const response = await getGroupWikiPages(groupId);
      if (!isMountedRef.current || requestVersion !== pagesRequestVersionRef.current) return null;
      const items = Array.isArray(response.data) ? response.data : [];
      setPages(items);
      if (selectionVersion !== pageRequestVersionRef.current) return items;
      if (openFirst && items.length > 0) {
        await loadPage(items[0].slug);
      } else if (!editingRef.current && selectedPageRef.current && !items.some((page) => page.id === selectedPageRef.current?.id)) {
        setSelectedPage(null);
      }
      return items;
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== pagesRequestVersionRef.current) return null;
      setPagesError(describeApiError(err, t('detail.wiki.loadError')));
      return null;
    } finally {
      if (isMountedRef.current && requestVersion === pagesRequestVersionRef.current) setIsLoading(false);
    }
  }

  useEffect(() => {
    if (canView) void loadPages(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  /** The list, and the open page unless the member is part-way through editing it. */
  async function refreshPages() {
    // A page tapped meanwhile wins: this silent read must never cancel it.
    const selectionVersion = pageRequestVersionRef.current;
    const items = await loadPages(!selectedPageRef.current);
    const open = selectedPageRef.current;
    const isStale = () => !isMountedRef.current || editingRef.current || selectionVersion !== pageRequestVersionRef.current;
    if (!items || !open || isStale()) return;
    const latest = items.find((page) => page.id === open.id);
    if (!latest) return;
    try {
      const response = await getGroupWikiPage(groupId, latest.slug);
      if (isStale()) return;
      setSelectedPage((current) => (current?.id === open.id ? response.data : current));
    } catch {
      // The copy already on screen stays; the list above has reported its own failure.
    }
  }

  useEffect(() => {
    if (canView && refreshToken > 0) void refreshPages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  const restoreCreateOperation = useCallback(async () => {
    const version = ++createRestoreVersionRef.current;
    setIsRestoringCreate(true);
    setCreateRecoveryError(null);
    setPendingCreateOperation(null);
    if (!canEdit) {
      setIsRestoringCreate(false);
      return;
    }
    try {
      const operation = await loadGroupContentCreationOperation(groupId, 'wiki-page');
      if (!isMountedRef.current || version !== createRestoreVersionRef.current) return;
      if (operation) {
        setPendingCreateOperation(operation);
        setNewTitle(operation.payload.title);
        setNewContent(operation.payload.content);
        setShowComposer(true);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== createRestoreVersionRef.current) return;
      setCreateRecoveryError(describeApiError(err, t('detail.wiki.recoveryError')));
    } finally {
      if (isMountedRef.current && version === createRestoreVersionRef.current) setIsRestoringCreate(false);
    }
  // The encrypted operation store owns identity scoping. Avoid restarting recovery when i18n changes function identity.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, groupId]);

  useEffect(() => {
    void restoreCreateOperation();
    return () => { createRestoreVersionRef.current += 1; };
  }, [restoreCreateOperation]);

  async function createPage() {
    const title = newTitle.trim();
    const content = newContent.trim();
    if (!title || !content) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.wiki.validation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const selectionVersion = pageRequestVersionRef.current;
    let operation: GroupContentCreationOperation<'wiki-page'> | null = null;
    setCreating(true);
    try {
      operation = await reserveGroupContentCreationOperation(groupId, 'wiki-page', { title, content, parent_id: null });
      if (!isMountedRef.current) return;
      setPendingCreateOperation(operation);
      const response = await createGroupWikiPage(groupId, {
        title: operation.payload.title,
        content: operation.payload.content,
        ...(operation.payload.parent_id === null ? {} : { parent_id: operation.payload.parent_id }),
      }, operation.key);
      await completeGroupContentCreationOperation(operation);
      if (!isMountedRef.current) return;
      setPendingCreateOperation(null);
      setNewTitle('');
      setNewContent('');
      setShowComposer(false);
      if (selectionVersion === pageRequestVersionRef.current) {
        pageRequestVersionRef.current += 1;
        setSelectedPage(response.data);
        setPageLoading(false);
        setEditing(false);
        setRevisions([]);
        setShowRevisions(false);
        setRevisionsLoading(false);
      }
      await loadPages(false);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      let displayError = err;
      if (operation && definitelyRefused(err)) {
        try {
          await discardGroupContentCreationOperation(operation);
          if (isMountedRef.current) setPendingCreateOperation(null);
        } catch (cleanupError) {
          displayError = cleanupError;
        }
      }
      if (!isMountedRef.current) return;
      if (err instanceof ApiResponseError && isRefusalStatus(err.status)) onAuthorityLost();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.wiki.createError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setCreating(false);
    }
  }

  async function savePage() {
    if (!selectedPage || !editContent.trim()) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.wiki.validation'), variant: 'warning' });
      return;
    }

    if (!beginMutation()) return;
    const page = selectedPage;
    const content = editContent.trim();
    const selectionVersion = pageRequestVersionRef.current;
    setSaving(true);
    try {
      const response = await updateGroupWikiPage(groupId, page.id, {
        title: page.title,
        content,
        change_summary: changeSummary.trim() || undefined,
        expected_updated_at: page.updated_at,
      });
      if (!isMountedRef.current) return;
      if (selectionVersion === pageRequestVersionRef.current) {
        setSelectedPage(response.data);
        setEditing(false);
        setChangeSummary('');
      }
      await loadPages(false);
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (err instanceof ApiResponseError && err.status === 0) {
        try {
          const latest = (await getGroupWikiPage(groupId, page.slug)).data;
          if (!isMountedRef.current) return;
          if (latest.content.trim() === content && latest.title === page.title) {
            if (selectionVersion === pageRequestVersionRef.current) {
              setSelectedPage(latest);
              setEditing(false);
              setChangeSummary('');
            }
            await loadPages(false);
            return;
          }
        } catch {
          // Both the response and authoritative readback remain unknown.
        }
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.saveError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setSaving(false);
    }
  }

  async function loadRevisions() {
    if (!selectedPage) return;
    const pageId = selectedPage.id;
    const pageVersion = pageRequestVersionRef.current;
    setRevisionsLoading(true);
    try {
      const response = await getGroupWikiRevisions(groupId, pageId);
      if (!isMountedRef.current || pageVersion !== pageRequestVersionRef.current) return;
      setRevisions(response.data ?? []);
      setShowRevisions(true);
    } catch (err) {
      if (!isMountedRef.current || pageVersion !== pageRequestVersionRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.revisionsError')), variant: 'danger' });
    } finally {
      if (isMountedRef.current && pageVersion === pageRequestVersionRef.current) setRevisionsLoading(false);
    }
  }

  function confirmDeletePage() {
    if (!selectedPage) return;
    const selectionVersion = pageRequestVersionRef.current;
    confirm({
      title: t('detail.wiki.deleteTitle'),
      message: t('detail.wiki.deleteMessage', { title: selectedPage.title }),
      confirmLabel: t('detail.wiki.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!selectedPage || selectionVersion !== pageRequestVersionRef.current || !beginMutation()) return;
        const page = selectedPage;
        setDeletingPage(true);
        try {
          await deleteGroupWikiPage(groupId, page.id);
          if (!isMountedRef.current) return;
          if (selectionVersion === pageRequestVersionRef.current) {
            setSelectedPage(null);
            setRevisions([]);
            setShowRevisions(false);
          }
          showToast({ title: t('detail.wiki.deleted'), variant: 'success' });
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          await loadPages(false);
        } catch (err) {
          if (err instanceof ApiResponseError && err.status === 0) {
            try {
              const pagesAfterDelete = (await getGroupWikiPages(groupId)).data;
              if (!isMountedRef.current) return;
              if (!pagesAfterDelete.some((candidate) => candidate.id === page.id)) {
                if (selectionVersion === pageRequestVersionRef.current) {
                  setSelectedPage(null);
                  setRevisions([]);
                  setShowRevisions(false);
                }
                setPages(pagesAfterDelete);
                return;
              }
            } catch {
              // Both the response and authoritative readback remain unknown.
            }
          }
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.wiki.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setDeletingPage(false);
        }
      },
    });
  }

  /** Always starts from the page on screen, so another page's text can never be saved over it. */
  function toggleEditing() {
    setEditContent(selectedPage?.content ?? '');
    setChangeSummary('');
    setEditing((value) => !value);
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.wiki.joinToView')} />;
  }

  // The server's own rule: whoever wrote the page, last edited it, or runs the group. A server that
  // does not say who wrote it keeps the buttons and refuses for itself.
  const canEditSelected = canEdit && selectedPage !== null && (canManage || selectedPage.created_by === undefined
    || (user != null && [selectedPage.created_by, selectedPage.last_edited_by].includes(user.id)));

  return (
    <View className="gap-3">
      <SectionTitle
        title={t('detail.wiki.title')}
        action={canEdit ? (
          <HeroButton testID="group-wiki-composer-toggle" size="sm" variant={showComposer ? 'secondary' : 'primary'} isDisabled={creating || isRestoringCreate || Boolean(createRecoveryError) || Boolean(pendingCreateOperation)} onPress={() => setShowComposer((value) => !value)}>
            <HeroButton.Label>{showComposer ? t('common:buttons.cancel') : t('detail.wiki.newPage')}</HeroButton.Label>
          </HeroButton>
        ) : undefined}
      />

      {showComposer ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            {pendingCreateOperation ? (
              <Text accessibilityRole="alert" className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.wiki.recoveryNotice')}</Text>
            ) : null}
            <Input
              label={t('detail.titleLabel')}
              containerClassName="mb-0"
              value={newTitle}
              onChangeText={setNewTitle}
              placeholder={t('detail.wiki.titlePlaceholder')}
              editable={!creating && !pendingCreateOperation}
            />
            <TextArea
              label={t('detail.wiki.editContentLabel')}
              containerClassName="mb-0"
              value={newContent}
              onChangeText={setNewContent}
              placeholder={t('detail.wiki.contentPlaceholder')}
              editable={!creating && !pendingCreateOperation}
            />
            <HeroButton isDisabled={creating} accessibilityState={{ busy: creating, disabled: creating }} onPress={() => void createPage()}>
              {creating ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t('detail.wiki.create')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {createRecoveryError ? (
        <RecoveryErrorCard message={createRecoveryError} isRetrying={isRestoringCreate} onRetry={() => void restoreCreateOperation()} testID="group-wiki-recovery-error" />
      ) : null}

      {pagesError ? <ErrorState subtitle={pagesError} onRetry={() => void loadPages(!selectedPageRef.current)} /> : null}
      {isLoading && pages.length === 0 ? (
        <LoadingCard />
      ) : pages.length === 0 ? (
        pagesError ? null : <EmptyCard icon="book-outline" message={t('detail.wiki.empty')} />
      ) : (
        <View className="gap-2">
          {pages.map((page) => {
            const selected = selectedPage?.id === page.id;
            const facts = [page.author?.name, formatDate(page.updated_at)].filter(Boolean);
            return (
              <NativePressable
                key={page.id}
                testID={`group-wiki-page-${page.id}`}
                contentClassName="flex-row items-center gap-3 rounded-panel px-3 py-3"
                style={selected ? { backgroundColor: theme.surface, borderRadius: 16 } : undefined}
                onPress={() => void loadPage(page.slug)}
                accessibilityLabel={[page.title, page.is_published ? null : t('detail.wiki.draft'), ...facts].filter(Boolean).join('. ')}
                accessibilityState={{ selected }}
              >
                <Ionicons name="document-text-outline" size={18} color={theme.textSecondary} />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={2}>
                    {page.title}
                  </Text>
                  <Text className="text-xs" style={{ color: theme.textMuted }}>{facts.join(' - ')}</Text>
                </View>
                {!page.is_published ? (
                  <Chip size="sm" variant="secondary" color="warning">
                    <Chip.Label>{t('detail.wiki.draft')}</Chip.Label>
                  </Chip>
                ) : null}
              </NativePressable>
            );
          })}
        </View>
      )}

      {pageLoading ? (
        <LoadingCard />
      ) : selectedPage ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <View className="min-w-0">
              <Text accessibilityRole="header" className="text-lg font-semibold" style={{ color: theme.text }}>
                {selectedPage.title}
              </Text>
              <Text className="mt-1 text-xs" style={{ color: theme.textMuted }}>
                {[selectedPage.author?.name, formatDate(selectedPage.updated_at)].filter(Boolean).join(' - ')}
              </Text>
            </View>
            {canEditSelected ? (
              <View className="flex-row flex-wrap gap-2">
                <HeroButton size="sm" variant="secondary" isDisabled={saving || deletingPage} onPress={toggleEditing}>
                  <HeroButton.Label>{editing ? t('common:buttons.cancel') : t('detail.wiki.edit')}</HeroButton.Label>
                </HeroButton>
                <HeroButton
                  size="sm"
                  variant="secondary"
                  isDisabled={revisionsLoading}
                  accessibilityState={{ busy: revisionsLoading, expanded: showRevisions, disabled: revisionsLoading }}
                  onPress={() => void (showRevisions ? setShowRevisions(false) : loadRevisions())}
                >
                  {revisionsLoading ? <Spinner size="sm" /> : <Ionicons name="time-outline" size={15} color={theme.textSecondary} />}
                  <HeroButton.Label>{showRevisions ? t('detail.wiki.hideRevisions') : t('detail.wiki.revisions')}</HeroButton.Label>
                </HeroButton>
                {canManage ? (
                  <HeroButton size="sm" variant="danger-soft" isDisabled={deletingPage} accessibilityState={{ busy: deletingPage, disabled: deletingPage }} onPress={confirmDeletePage}>
                    {deletingPage ? <Spinner size="sm" /> : <Ionicons name="trash-outline" size={15} color={theme.error} />}
                    <HeroButton.Label>{t('detail.wiki.delete')}</HeroButton.Label>
                  </HeroButton>
                ) : null}
              </View>
            ) : null}

            {editing ? (
              <View className="gap-3">
                <TextArea
                  label={t('detail.wiki.editContentLabel')}
                  containerClassName="mb-0"
                  numberOfLines={8}
                  value={editContent}
                  onChangeText={setEditContent}
                  placeholder={t('detail.wiki.contentPlaceholder')}
                  editable={!saving}
                />
                <Input
                  label={t('detail.wiki.changeSummaryLabel')}
                  containerClassName="mb-0"
                  value={changeSummary}
                  onChangeText={setChangeSummary}
                  placeholder={t('detail.wiki.changeSummaryPlaceholder')}
                  editable={!saving}
                />
                <HeroButton isDisabled={saving} accessibilityState={{ busy: saving, disabled: saving }} onPress={() => void savePage()}>
                  {saving ? <Spinner size="sm" /> : null}
                  <HeroButton.Label>{t('detail.wiki.save')}</HeroButton.Label>
                </HeroButton>
              </View>
            ) : (
              <Text className="text-sm leading-6" style={{ color: theme.textSecondary }}>
                {toPlainText(selectedPage.content) || t('detail.wiki.emptyContent')}
              </Text>
            )}

            {showRevisions ? (
              <View className="gap-2 border-t pt-3" style={{ borderColor: theme.borderSubtle }}>
                <SectionTitle title={t('detail.wiki.revisions')} />
                {revisions.length === 0 ? (
                  <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('detail.wiki.noRevisions')}</Text>
                ) : (
                  revisions.map((revision) => (
                    <Surface key={revision.id} variant="secondary" className="gap-2 rounded-panel-inner p-3">
                      <Text className="text-sm font-semibold" style={{ color: theme.text }}>
                        {[revision.editor?.name, formatDate(revision.created_at)].filter(Boolean).join(' - ') || t('detail.wiki.revisionFallback')}
                      </Text>
                      {revision.change_summary ? (
                        <Text className="text-xs" style={{ color: theme.textSecondary }}>
                          {revision.change_summary}
                        </Text>
                      ) : null}
                      <ReadMoreText className="text-xs leading-5" text={toPlainText(revision.content) || t('detail.wiki.emptyContent')} />
                    </Surface>
                  ))
                )}
              </View>
            ) : null}
          </HeroCard.Body>
        </HeroCard>
      ) : null}
      {confirmDialog}
    </View>
  );
}
