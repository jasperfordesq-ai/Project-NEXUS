// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { BottomSheetFlatList, BottomSheetFooter, type BottomSheetFooterProps } from '@gorhom/bottom-sheet';
import { Ionicons } from '@/components/ui/Icon';
import { BottomSheet as HeroBottomSheet, Spinner, Surface, useBottomSheetAwareHandlers } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';

import { useBottomInset } from '@/lib/ui/rootInsets';
import * as Haptics from '@/lib/haptics';

import MemberLink from '@/components/MemberLink';
import Avatar from '@/components/ui/Avatar';
import ErrorState from '@/components/ui/ErrorState';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import TextArea from '@/components/ui/TextArea';
import ActionSheet from '@/components/ui/ActionSheet';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { useDeferredBottomSheetState } from '@/components/ui/useDeferredBottomSheetState';
import {
  deleteComment,
  editComment,
  getComments,
  normalizeCommentReactions,
  submitComment,
  toggleCommentReaction,
  type CommentItem,
  type CommentTargetType,
} from '@/lib/api/comments';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { TenantContextBridge, useOptionalTenantContext } from '@/lib/context/TenantContext';
import {
  UgcTranslationPreferencesBridge,
  useUgcTranslationPreferences,
} from '@/lib/context/UgcTranslationPreferencesContext';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { describeApiError } from '@/lib/api/describeApiError';
import AccentIcon from '@/components/ui/AccentIcon';
import { dateLocale } from '@/lib/utils/dateLocale';
import { announceFeedChange } from '@/lib/feed/feedListEdits';
import type { FeedItem } from '@/lib/api/feed';
import { useReadableColour } from '@/lib/theme/accentForeground';

const MAX_COMMENT_LENGTH = 10000;
const COUNTER_VISIBLE_FROM = 9000;
/** Replies are allowed on depth 0 and 1 only (matches web CommentsSection). */
const MAX_REPLY_DEPTH = 2;

interface CommentSheetStrings {
  title: string;
  placeholder: string;
  empty: string;
  loadFailed: string;
  submitFailed: string;
  actionFailedTitle: string;
  send: string;
  authorFallback: string;
  reply: string;
  /** Template containing a literal `{name}` token, e.g. "Replying to {name}". */
  replyingTo: string;
  edit: string;
  editing: string;
  delete: string;
  deleteConfirmTitle: string;
  deleteConfirmMessage: string;
  edited: string;
  cancel: string;
  like: string;
  editFailed: string;
  deleteFailed: string;
  reactionFailed: string;
}

interface CommentSheetProps {
  visible: boolean;
  targetType: CommentTargetType;
  targetId: number;
  focusCommentId?: number | null;
  initialCount?: number;
  strings: CommentSheetStrings;
  onClose: () => void;
  onCountChange?: (count: number) => void;
}

interface FlatComment extends CommentItem {
  depth: number;
}

/**
 * What the sheet's footer shows.
 *
 * 🔴 The footer has to be the SAME component from one render to the next. Written inline it was
 * a new one after every letter, so the text box was thrown away and rebuilt while the member
 * typed: the cursor went, and the letters after it were lost (seen on Android, 26 Dec 2026).
 */
const FooterContent = createContext<{ content: ReactNode; bottomInset: number; colour: string } | null>(null);

function CommentFooter(props: BottomSheetFooterProps) {
  const footer = useContext(FooterContent);
  return (
    <BottomSheetFooter {...props} bottomInset={footer?.bottomInset ?? 0} style={{ backgroundColor: footer?.colour }}>
      {footer?.content}
    </BottomSheetFooter>
  );
}

interface HeldDraft {
  targetKey: string;
  draft: string;
  replyTarget: { id: number; name: string } | null;
  editTarget: { id: number } | null;
}

export default function CommentSheet(props: CommentSheetProps) {
  // Held out here because the Home feed changes the target while the sheet is closed, and the
  // key below then throws the contents away.
  const heldDraft = useRef<HeldDraft | null>(null);
  return <CommentSheetContent key={`${props.targetType}:${props.targetId}`} {...props} heldDraft={heldDraft} />;
}

function CommentSheetContent({
  visible,
  targetType,
  targetId,
  focusCommentId = null,
  initialCount = 0,
  strings,
  onClose,
  onCountChange: onCountChangeProp,
  heldDraft,
}: CommentSheetProps & {
  /** What was being written when a name was opened: coming back to the same comments restores it. */
  heldDraft: MutableRefObject<HeldDraft | null>;
}) {
  // Every open feed list shows this number too, whichever page the comments were opened from.
  const onCountChange = useCallback((count: number) => {
    announceFeedChange({ type: targetType as FeedItem['type'], id: targetId }, { comments_count: count });
    onCountChangeProp?.(count);
  }, [onCountChangeProp, targetId, targetType]);
  const primary = usePrimaryColor();
  // 🔴 Read here, OUTSIDE the portal, and handed back to the sheet's contents below: the
  // portal host sits above these providers, and each comment row's Translate control needs
  // them (14 Nov 2026: without them every comment panel crashed the app once it held a
  // comment). See TenantContextBridge.
  const tenantContext = useOptionalTenantContext();
  const translationPreferences = useUgcTranslationPreferences();
  const isMounted = useRef(true);
  const isVisible = useRef(visible);
  const visibilityVersion = useRef(0);
  const deletingIds = useRef(new Set<number>());
  const pendingReactions = useRef(new Set<number>());
  const reactionVersions = useRef(new Map<number, number>());
  const [reactingIds, setReactingIds] = useState(new Set<number>());
  useEffect(() => {
    isVisible.current = visible;
    visibilityVersion.current += 1;
  }, [visible]);
  useEffect(() => {
    isMounted.current = true;
    return () => { isMounted.current = false; };
  }, []);
  const theme = useTheme();
  const footerBottomInset = useBottomInset();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const loadPending = useRef(false);
  const loadVersion = useRef(0);
  const [loadedTargetKey, setLoadedTargetKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<{ targetKey: string; message: string } | null>(null);
  const [draft, setDraft] = useState('');
  /** Goes up whenever the text changes by anything other than typing; the box then takes it over. */
  const [draftRevision, setDraftRevision] = useState(0);
  const replaceDraft = useCallback((text: string) => {
    setDraft(text);
    setDraftRevision((revision) => revision + 1);
  }, []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitPending = useRef(false);
  /** Which text is on its way to the server, to tell it from anything typed since. */
  const submittingVersion = useRef<number | null>(null);
  const composerVersion = useRef(0);
  const renderedComposerVersion = composerVersion.current;
  const [replyTarget, setReplyTarget] = useState<{ id: number; name: string } | null>(null);
  const [editTarget, setEditTarget] = useState<{ id: number } | null>(null);
  const [actionComment, setActionComment] = useState<FlatComment | null>(null);
  const commentListRef = useRef<{
    scrollToIndex: (options: { animated?: boolean; index: number; viewPosition?: number }) => void;
    scrollToOffset: (options: { animated?: boolean; offset: number }) => void;
  } | null>(null);
  const { mounted: sheetMounted, open: sheetOpen, shouldHonorClose } = useDeferredBottomSheetState(visible);
  const targetKey = `${targetType}-${targetId}`;
  // Android modal screens report bottom inset 0 — floor with the root inset
  // so the composer footer clears the system navigation bar.
  const composerBottomPadding = 12;
  const listBottomPadding = 112 + footerBottomInset;

  const flattenedComments = useMemo(() => flattenComments(comments), [comments]);
  const focusedCommentIndex = useMemo(
    () => focusCommentId ? flattenedComments.findIndex((comment) => comment.id === focusCommentId) : -1,
    [flattenedComments, focusCommentId],
  );

  const loadSheetComments = useCallback(async (force = false) => {
    // Closed before its own comment was sent: read them again next time, or it would be missing.
    if (force && isMounted.current && !isVisible.current) setLoadedTargetKey(null);
    if (!isMounted.current || !isVisible.current || (!force && (loadPending.current || loadedTargetKey === targetKey || loadError?.targetKey === targetKey))) return;
    const version = ++loadVersion.current;
    loadPending.current = true;
    setIsLoading(true);
    setLoadError(null);
    const readReactionVersions = new Map(reactionVersions.current);
    try {
      const response = await getComments(targetType, targetId);
      if (!isMounted.current || version !== loadVersion.current) return;
      const payload = ('data' in response && response.data ? response.data : response) as { comments?: CommentItem[]; count?: number };
      const nextComments = payload.comments ?? [];
      const nextCount = payload.count ?? countComments(nextComments);
      setComments((current) => {
        const currentById = new Map(flattenComments(current).map((comment) => [comment.id, comment]));
        const reconcile = (rows: CommentItem[]): CommentItem[] => rows.map((row) => {
          const previous = currentById.get(row.id);
          const preserveReaction = previous && (pendingReactions.current.has(row.id)
            || (readReactionVersions.get(row.id) ?? 0) !== (reactionVersions.current.get(row.id) ?? 0));
          return {
            ...row,
            ...(preserveReaction ? { reactions: previous.reactions, user_reactions: previous.user_reactions } : {}),
            ...(row.replies ? { replies: reconcile(row.replies) } : {}),
          };
        });
        return reconcile(nextComments);
      });
      setLoadedTargetKey(targetKey);
      onCountChange(nextCount);
    } catch (err) {
      if (!isMounted.current || version !== loadVersion.current) return;
      setLoadError({ targetKey, message: describeApiError(err, strings.loadFailed) });
      showToast({
        title: strings.actionFailedTitle,
        description: describeApiError(err, strings.loadFailed),
        variant: 'danger',
      });
    } finally {
      if (isMounted.current && version === loadVersion.current) {
        loadPending.current = false;
        setIsLoading(false);
      }
    }
  }, [loadedTargetKey, loadError, onCountChange, showToast, strings.actionFailedTitle, strings.loadFailed, targetId, targetKey, targetType]);

  useEffect(() => {
    if (visible) {
      void loadSheetComments();
    }
  }, [loadSheetComments, visible]);

  useEffect(() => {
    if (!visible) return;
    const held = heldDraft.current?.targetKey === targetKey ? heldDraft.current : null;
    heldDraft.current = null;
    composerVersion.current += 1;
    replaceDraft(held?.draft ?? '');
    setReplyTarget(held?.replyTarget ?? null);
    setEditTarget(held?.editTarget ?? null);
    setActionComment(null);
  }, [heldDraft, replaceDraft, targetKey, visible]);

  useEffect(() => {
    if (!visible || isLoading || focusedCommentIndex < 0) return;
    const timer = setTimeout(() => {
      commentListRef.current?.scrollToIndex({
        animated: true,
        index: focusedCommentIndex,
        viewPosition: 0.3,
      });
    }, 150);

    return () => clearTimeout(timer);
  }, [focusedCommentIndex, isLoading, visible]);

  async function handleSubmit(expectedComposerVersion: number) {
    const content = draft.trim();
    if (!isMounted.current || !isVisible.current || !content || submitPending.current
      || expectedComposerVersion !== composerVersion.current) return;
    submitPending.current = true;
    const submittedVersion = composerVersion.current;
    submittingVersion.current = submittedVersion;
    setIsSubmitting(true);
    try {
      if (editTarget) {
        await editComment(editTarget.id, content);
        if (!isMounted.current) return;
        if (submittedVersion === composerVersion.current) {
          replaceDraft('');
          setEditTarget(null);
        }
      } else {
        await submitComment(targetType, targetId, content, replyTarget?.id);
        if (!isMounted.current) return;
        if (submittedVersion === composerVersion.current) {
          replaceDraft('');
          setReplyTarget(null);
        }
        const optimisticCount = Math.max(initialCount, countComments(comments)) + 1;
        onCountChange(optimisticCount);
      }
      await loadSheetComments(true);
      if (!isMounted.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      // Not sent, and the comments were closed meanwhile: it is waiting when they are opened again.
      if ((!isMounted.current || !isVisible.current) && !heldDraft.current && submittedVersion === composerVersion.current) {
        heldDraft.current = { targetKey, draft: content, replyTarget, editTarget };
      }
      if (!isMounted.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: strings.actionFailedTitle,
        description: describeApiError(err, editTarget ? strings.editFailed : strings.submitFailed),
        variant: 'danger',
      });
    } finally {
      submitPending.current = false;
      submittingVersion.current = null;
      if (isMounted.current) setIsSubmitting(false);
    }
  }

  function startReply(comment: FlatComment) {
    composerVersion.current += 1;
    setEditTarget(null);
    setReplyTarget({ id: comment.id, name: comment.author?.name || strings.authorFallback });
  }

  function startEdit(comment: FlatComment) {
    composerVersion.current += 1;
    setReplyTarget(null);
    setEditTarget({ id: comment.id });
    replaceDraft(stripHtml(comment.content));
  }

  function cancelComposerContext() {
    composerVersion.current += 1;
    if (editTarget) replaceDraft('');
    setReplyTarget(null);
    setEditTarget(null);
  }

  function leaveForProfile() {
    // One already on its way to the server is not held: it would come back looking unsent.
    if (submittingVersion.current !== composerVersion.current) heldDraft.current = { targetKey, draft, replyTarget, editTarget };
    onClose();
  }

  function requestDelete(comment: FlatComment) {
    if (!isMounted.current || !isVisible.current || deletingIds.current.has(comment.id)) return;
    const confirmationVersion = visibilityVersion.current;
    let consumed = false;
    confirm({
      title: strings.deleteConfirmTitle,
      message: strings.deleteConfirmMessage,
      confirmLabel: strings.delete,
      cancelLabel: strings.cancel,
      variant: 'danger',
      onConfirm: async () => {
        if (!isMounted.current || !isVisible.current || confirmationVersion !== visibilityVersion.current
          || consumed || deletingIds.current.has(comment.id)) return;
        consumed = true;
        deletingIds.current.add(comment.id);
        try {
          await deleteComment(comment.id);
          if (!isMounted.current || confirmationVersion !== visibilityVersion.current) return;
          if (editTarget?.id === comment.id) cancelComposerContext();
          if (replyTarget?.id === comment.id) setReplyTarget(null);
          await loadSheetComments(true);
          if (!isMounted.current || confirmationVersion !== visibilityVersion.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch (err) {
          if (!isMounted.current || confirmationVersion !== visibilityVersion.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({
            title: strings.actionFailedTitle,
            description: describeApiError(err, strings.deleteFailed),
            variant: 'danger',
          });
        } finally {
          deletingIds.current.delete(comment.id);
        }
      },
    });
  }

  function handleToggleLike(comment: FlatComment) {
    if (!isMounted.current || !isVisible.current || pendingReactions.current.has(comment.id)) return;
    pendingReactions.current.add(comment.id);
    reactionVersions.current.set(comment.id, (reactionVersions.current.get(comment.id) ?? 0) + 1);
    setReactingIds(new Set(pendingReactions.current));
    const reactionVisibilityVersion = visibilityVersion.current;
    const previousReactions = normalizeCommentReactions(comment.reactions);
    const previousUserReactions = [...(comment.user_reactions ?? [])];
    const wasLiked = previousUserReactions.includes('like');
    // Optimistic toggle — restore the previous reaction on failure, then reconcile with the server.
    setComments((prev) => updateCommentTree(prev, comment.id, (c) => {
      const reactions = normalizeCommentReactions(c.reactions);
      // The server permits one reaction per viewer: changing type replaces it.
      for (const type of c.user_reactions ?? []) {
        const next = (reactions[type] ?? 0) - 1;
        if (next > 0) reactions[type] = next;
        else delete reactions[type];
      }
      const userReactions: string[] = [];
      if (!wasLiked) {
        reactions.like = (reactions.like ?? 0) + 1;
        userReactions.push('like');
      }
      return { ...c, reactions, user_reactions: userReactions };
    }));
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    toggleCommentReaction(comment.id, 'like').then((response) => {
      reactionVersions.current.set(comment.id, (reactionVersions.current.get(comment.id) ?? 0) + 1);
      if (!isMounted.current || !response.data?.reactions) return;
      const summary = response.data.reactions;
      setComments((prev) => updateCommentTree(prev, comment.id, (c) => ({
        ...c,
        reactions: normalizeCommentReactions(summary.counts),
        user_reactions: summary.user_reaction ? [summary.user_reaction] : [],
      })));
    }).catch((err) => {
      reactionVersions.current.set(comment.id, (reactionVersions.current.get(comment.id) ?? 0) + 1);
      pendingReactions.current.delete(comment.id);
      if (!isMounted.current) return;
      setComments((prev) => updateCommentTree(prev, comment.id, (c) => ({
        ...c,
        reactions: previousReactions,
        user_reactions: previousUserReactions,
      })));
      if (!isVisible.current || reactionVisibilityVersion !== visibilityVersion.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: strings.actionFailedTitle,
        description: describeApiError(err, strings.reactionFailed),
        variant: 'danger',
      });
      void loadSheetComments(true);
    }).finally(() => {
      pendingReactions.current.delete(comment.id);
      if (isMounted.current) setReactingIds(new Set(pendingReactions.current));
    });
  }

  const composerContextLabel = editTarget
    ? strings.editing
    : replyTarget
      ? strings.replyingTo.replace('{name}', replyTarget.name)
      : null;

  if (!sheetMounted) return null;

  const composer = (
    <CommentComposer
      draft={draft}
      draftRevision={draftRevision}
      placeholder={strings.placeholder}
      primary={primary}
      sendLabel={strings.send}
      contextLabel={composerContextLabel}
      cancelLabel={strings.cancel}
      isSubmitting={isSubmitting}
      bottomPadding={composerBottomPadding}
      onChangeDraft={(value) => { composerVersion.current += 1; setDraft(value); }}
      onCancelContext={cancelComposerContext}
      onSubmit={() => void handleSubmit(renderedComposerVersion)}
    />
  );

  return (
    <>
      <HeroBottomSheet
        isOpen={sheetOpen}
        onOpenChange={(open) => {
          // shouldHonorClose() filters the library's spurious mount-time close
          // event (see useDeferredBottomSheetState) that made the comment sheet
          // need multiple taps to open.
          if (!open && shouldHonorClose()) onClose();
        }}
      >
        <HeroBottomSheet.Portal unstable_accessibilityContainerViewIsModal>
          <TenantContextBridge value={tenantContext}>
          <UgcTranslationPreferencesBridge value={translationPreferences}>
          <FooterContent.Provider value={{ content: composer, bottomInset: footerBottomInset, colour: theme.bg }}>
          <HeroBottomSheet.Overlay isCloseOnPress className="bg-black/55" />
          <HeroBottomSheet.Content
            snapPoints={['62%', '90%']}
            enableDynamicSizing={false}
            enableOverDrag={false}
            keyboardBehavior="extend"
            keyboardBlurBehavior="restore"
            contentContainerClassName="h-full bg-background"
            backgroundClassName="rounded-t-[30px] bg-background"
            handleClassName="rounded-t-[30px] bg-background"
            handleIndicatorClassName="bg-muted-foreground/50"
            footerComponent={CommentFooter}
          >
            <View className="flex-1 bg-background" style={{ flex: 1, height: '100%' }}>
              <View className="flex-row items-center justify-between gap-3 border-b border-border px-5 pb-4 pt-2">
                <View className="min-w-0 flex-1">
                  <HeroBottomSheet.Title className="text-xl font-bold text-foreground">
                    {strings.title}
                  </HeroBottomSheet.Title>
                </View>
                <HeroBottomSheet.Close iconProps={{ size: 20 }} />
              </View>

              <BottomSheetFlatList
                ref={commentListRef as never}
                data={flattenedComments}
                keyExtractor={(item) => `${item.id}-${item.depth}`}
                keyboardShouldPersistTaps="handled"
                style={{ flex: 1, backgroundColor: theme.bg }}
                onScrollToIndexFailed={({ averageItemLength, index }) => {
                  commentListRef.current?.scrollToOffset({
                    animated: false,
                    offset: Math.max(0, averageItemLength * index),
                  });
                  setTimeout(() => {
                    commentListRef.current?.scrollToIndex({ animated: true, index, viewPosition: 0.3 });
                  }, 150);
                }}
                contentContainerStyle={{
                  flexGrow: 1,
                  gap: 10,
                  paddingHorizontal: 16,
                  paddingTop: 14,
                  paddingBottom: listBottomPadding,
                }}
                ListEmptyComponent={
                  isLoading ? (
                    <View className="flex-1 items-center justify-center py-12">
                      <Spinner size="sm" />
                    </View>
                  ) : loadError?.targetKey === targetKey ? (
                    <ErrorState title={strings.loadFailed} subtitle={loadError.message}
                      onRetry={() => void loadSheetComments(true)} />
                  ) : (
                    <Surface variant="secondary" className="items-center gap-3 rounded-panel p-6">
                      <View className="h-12 w-12 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
                        <Ionicons name="chatbubble-ellipses-outline" size={22} color={primary} />
                      </View>
                      <Text className="text-center text-sm text-muted-foreground">{strings.empty}</Text>
                    </Surface>
                  )
                }
                ListHeaderComponent={flattenedComments.length > 0 ? (
                  <RefreshFailedNotice
                    error={loadError?.targetKey === targetKey ? loadError.message : null}
                    onRetry={() => void loadSheetComments(true)}
                    isRetrying={isLoading}
                  />
                ) : null}
                renderItem={({ item }) => (
                  <CommentRow
                    comment={item}
                    authorFallback={strings.authorFallback}
                    editedLabel={strings.edited}
                    replyLabel={strings.reply}
                    likeLabel={strings.like}
                    primary={primary}
                    focused={item.id === focusCommentId}
                    isReacting={reactingIds.has(item.id)}
                    onReply={startReply}
                    onToggleLike={handleToggleLike}
                    onOpenActions={setActionComment}
                    onLeaveForProfile={leaveForProfile}
                  />
                )}
              />
            </View>
          </HeroBottomSheet.Content>
          </FooterContent.Provider>
          </UgcTranslationPreferencesBridge>
          </TenantContextBridge>
        </HeroBottomSheet.Portal>
      </HeroBottomSheet>

      <ActionSheet
        visible={actionComment !== null}
        onClose={() => setActionComment(null)}
        actions={
          actionComment
            ? [
                ...(actionComment.depth < MAX_REPLY_DEPTH
                  ? [{ label: strings.reply, icon: 'arrow-undo-outline', onPress: () => startReply(actionComment) }]
                  : []),
                ...(actionComment.is_own
                  ? [
                      { label: strings.edit, icon: 'pencil-outline', onPress: () => startEdit(actionComment) },
                      { label: strings.delete, icon: 'trash-outline', destructive: true, onPress: () => requestDelete(actionComment) },
                    ]
                  : []),
              ]
            : []
        }
      />
      {confirmDialog}
    </>
  );
}

function CommentComposer({
  draft,
  draftRevision,
  placeholder,
  primary,
  sendLabel,
  contextLabel,
  cancelLabel,
  isSubmitting,
  bottomPadding,
  onChangeDraft,
  onCancelContext,
  onSubmit,
}: {
  draft: string;
  draftRevision: number;
  placeholder: string;
  primary: string;
  sendLabel: string;
  contextLabel: string | null;
  cancelLabel: string;
  isSubmitting: boolean;
  bottomPadding: number;
  onChangeDraft: (value: string) => void;
  onCancelContext: () => void;
  onSubmit: () => void;
}) {
  const readable = useReadableColour();
  const theme = useTheme();
  const awareHandlers = useBottomSheetAwareHandlers();
  const { onFocus, onBlur } = Platform.OS === 'web'
    ? { onBlur: undefined, onFocus: undefined }
    : awareHandlers;
  const showCounter = draft.length > COUNTER_VISIBLE_FROM;
  // 🔴 The box keeps its own copy. The sheet's contents are drawn one step behind the state above
  // the portal, so a box fed from there is set back to the old text after each letter, and on
  // Android the cursor slips back with it: "xyz" typed in the middle of a word became "zyx".
  const [text, setText] = useState(draft);
  const shownRevision = useRef(draftRevision);
  useEffect(() => {
    if (shownRevision.current === draftRevision) return;
    shownRevision.current = draftRevision;
    setText(draft);
  }, [draft, draftRevision]);

  return (
    <View className="border-t border-border bg-background" style={{ paddingBottom: bottomPadding }}>
      {contextLabel ? (
        <View className="flex-row items-center gap-2 px-4 pt-2" testID="comment-composer-context">
          <View
            className="flex-row items-center gap-1.5 rounded-full px-3 py-1"
            style={{ backgroundColor: withAlpha(primary, 0.12) }}
          >
            <Text className="max-w-56 text-xs font-medium" style={{ color: readable(primary) }} numberOfLines={1}>
              {contextLabel}
            </Text>
            <Pressable
              onPress={onCancelContext}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={cancelLabel}
              testID="comment-composer-context-cancel"
            >
              <Ionicons name="close-circle" size={16} color={primary} />
            </Pressable>
          </View>
        </View>
      ) : null}
      {showCounter ? (
        <View className="flex-row justify-end px-4 pt-1">
          <Text className="text-[11px] text-muted-foreground" testID="comment-composer-counter">
            {`${draft.length.toLocaleString(dateLocale())} / ${MAX_COMMENT_LENGTH.toLocaleString(dateLocale())}`}
          </Text>
        </View>
      ) : null}
      <View className="flex-row items-end gap-2 px-4 pt-3">
        <TextArea
          value={text}
          onChangeText={(value) => { setText(value); onChangeDraft(value); }}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder={placeholder}
          placeholderTextColor={theme.textMuted}
          multiline
          maxLength={MAX_COMMENT_LENGTH}
          className="min-h-12 text-sm"
          containerClassName="mb-0 min-w-0 flex-1"
          inputClassName="max-h-28 min-h-12 flex-1 rounded-3xl px-4 py-3"
          style={{ color: theme.text, textAlignVertical: 'top' }}
          accessibilityLabel={placeholder}
        />
        <HeroButton
          isIconOnly
          variant="primary"
          isDisabled={isSubmitting || !draft.trim()}
          accessibilityLabel={sendLabel}
          onPress={onSubmit}
          className="h-12 w-12 rounded-full"
        >
          {isSubmitting ? <Spinner size="sm" /> : <AccentIcon name="send" size={18} />}
        </HeroButton>
      </View>
    </View>
  );
}

function CommentRow({
  comment,
  authorFallback,
  editedLabel,
  replyLabel,
  likeLabel,
  primary,
  focused,
  isReacting,
  onReply,
  onToggleLike,
  onOpenActions,
  onLeaveForProfile,
}: {
  comment: FlatComment;
  authorFallback: string;
  editedLabel: string;
  replyLabel: string;
  likeLabel: string;
  primary: string;
  focused: boolean;
  isReacting: boolean;
  onReply: (comment: FlatComment) => void;
  onToggleLike: (comment: FlatComment) => void;
  onOpenActions: (comment: FlatComment) => void;
  onLeaveForProfile: () => void;
}) {
  const readable = useReadableColour();
  const theme = useTheme();
  const author = comment.author ?? { id: 0, name: authorFallback, avatar_url: null };
  const authorName = author.name || authorFallback;
  const createdLabel = comment.created_at ? formatRelativeTime(comment.created_at, true) : null;
  const marginLeft = Math.min(comment.depth, 2) * 20;
  const reactions = normalizeCommentReactions(comment.reactions);
  const reactionTotal = Object.values(reactions).reduce((sum, count) => sum + count, 0);
  const liked = (comment.user_reactions ?? []).includes('like');

  // Hold-to-act detection. We deliberately do NOT pass onLongPress — with
  // reanimated-wrapped pressables, supplying onLongPress broke quick-tap
  // classification (see FeedItem handleLikePressIn/Out for the verified
  // pattern). We time the press ourselves from onPressIn/onPressOut and open
  // the action sheet mid-hold; onPress is skipped when the hold already fired.
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdFiredRef = useRef(false);

  function handleRowPressIn() {
    holdFiredRef.current = false;
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      holdFiredRef.current = true;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      onOpenActions(comment);
    }, 450);
  }

  function handleRowPressOut() {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }

  function handleRowPress() {
    if (holdFiredRef.current) {
      // The hold already opened the action sheet — releasing the finger must
      // not ALSO count as a tap.
      holdFiredRef.current = false;
    }
  }

  return (
    <View
      style={{
        marginLeft,
        borderColor: focused ? primary : 'transparent',
        borderRadius: 18,
        borderWidth: focused ? 2 : 0,
      }}
    >
      <Surface variant="secondary" className="rounded-panel p-3.5">
        {/*
          Beside the hold-to-act area, not inside it: VoiceOver reads that area as one button and
          could not reach a link within it. Holding the name still opens the same actions.
        */}
        <MemberLink
          memberId={author.id}
          name={authorName}
          details={[createdLabel, comment.edited && editedLabel]}
          onBeforeOpen={onLeaveForProfile}
          onLongPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            onOpenActions(comment);
          }}
          contentClassName="min-h-12 flex-row items-center gap-3"
          testID={`comment-author-${comment.id}`}
        >
          <Avatar uri={author.avatar_url ?? author.avatar ?? null} name={authorName} size={34} decorative />
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-x-2">
            <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>{authorName}</Text>
            {createdLabel ? <Text className="text-[11px] text-muted-foreground">{createdLabel}</Text> : null}
            {comment.edited ? (
              <Text className="text-[11px] italic text-muted-foreground" testID={`comment-edited-${comment.id}`}>
                {editedLabel}
              </Text>
            ) : null}
          </View>
        </MemberLink>
        <Pressable
          accessibilityRole="button"
          onPress={handleRowPress}
          onPressIn={handleRowPressIn}
          onPressOut={handleRowPressOut}
          testID={`comment-row-${comment.id}`}
          accessibilityState={{ selected: focused }}
        >
          <View className="gap-1 pl-[60px]">
            <Text className="text-sm leading-5 text-muted-foreground">
              {stripHtml(comment.content)}
            </Text>
            <ContentTranslation contentType="comment" contentId={comment.id} fields={{ body: stripHtml(comment.content) }} />
            <View className="mt-1 flex-row items-center gap-4">
              <Pressable
                onPress={() => onToggleLike(comment)}
                disabled={isReacting}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={likeLabel}
                accessibilityState={{ selected: liked, disabled: isReacting, busy: isReacting }}
                testID={`comment-like-${comment.id}`}
                className="flex-row items-center gap-1"
              >
                <Ionicons
                  name={liked ? 'heart' : 'heart-outline'}
                  size={15}
                  color={liked ? primary : theme.textMuted}
                />
                {reactionTotal > 0 ? (
                  <Text className="text-xs font-medium" style={{ color: liked ? readable(primary) : theme.textMuted }}>
                    {reactionTotal}
                  </Text>
                ) : null}
              </Pressable>
              {comment.depth < MAX_REPLY_DEPTH ? (
                <Pressable
                  onPress={() => onReply(comment)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={replyLabel}
                  testID={`comment-reply-${comment.id}`}
                >
                  <Text className="text-xs font-semibold text-muted-foreground">{replyLabel}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        </Pressable>
      </Surface>
    </View>
  );
}

function flattenComments(comments: CommentItem[], depth = 0): FlatComment[] {
  return comments.flatMap((comment) => [
    { ...comment, depth },
    ...flattenComments(comment.replies ?? [], depth + 1),
  ]);
}

function countComments(comments: CommentItem[]): number {
  return comments.reduce((count, comment) => count + 1 + countComments(comment.replies ?? []), 0);
}

function updateCommentTree(
  comments: CommentItem[],
  commentId: number,
  updater: (comment: CommentItem) => CommentItem,
): CommentItem[] {
  return comments.map((comment) => {
    if (comment.id === commentId) return updater(comment);
    if (comment.replies?.length) {
      return { ...comment, replies: updateCommentTree(comment.replies, commentId, updater) };
    }
    return comment;
  });
}

function stripHtml(value: string): string {
  return value.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}
