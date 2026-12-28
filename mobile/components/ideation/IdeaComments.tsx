// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { EventSection } from '@/components/events/EventSection';
import { ListAction, ListFailed } from '@/components/ideation/listParts';
import MemberLink from '@/components/MemberLink';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import type { ConfirmOptions } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  addIdeationComment, deleteIdeationComment, getIdeationComments, type IdeationComment,
} from '@/lib/api/ideation';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import { announceIdeationChange } from '@/lib/ideation/ideationChanges';
import { useIdeationList } from '@/lib/ideation/useIdeationList';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { mutationAttemptFor, type MutationAttempt } from '@/lib/utils/idempotencyKey';

/**
 * What members say about an idea, newest first as the server sends it.
 *
 * The words being typed belong to the page, whose unsaved-text warning has to know about them.
 */
export default function IdeaComments({ ideaId, challengeId, count, canManage, text, onText, onPosting, onReport, confirm, refreshSignal }: {
  ideaId: number;
  challengeId: number;
  count: number;
  /** Organisers may remove anybody's comment; everybody else only their own. */
  canManage: boolean;
  text: string;
  onText: (value: string) => void;
  onPosting: (isPosting: boolean) => void;
  onReport: (commentId: number) => void;
  confirm: (options: ConfirmOptions) => void;
  refreshSignal: number;
}) {
  const { t } = useTranslation(['ideation', 'common']);
  const theme = useTheme();
  const { user } = useAuth();
  const { show: showToast } = useAppToast();
  const { items, isLoading, isLoadingMore, hasMore, firstPageError, nextPageError, loadMore, refresh, mutateItems } =
    useIdeationList<IdeationComment>(String(ideaId), (cursor) => getIdeationComments(ideaId, cursor));
  const [isPosting, setIsPosting] = useState(false);
  const pendingRef = useRef(false);
  const attemptRef = useRef<MutationAttempt | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const firstSignal = useRef(refreshSignal);
  useEffect(() => {
    if (firstSignal.current === refreshSignal) return;
    firstSignal.current = refreshSignal;
    refresh();
  }, [refresh, refreshSignal]);

  const setPosting = (value: boolean) => { setIsPosting(value); onPosting(value); };
  const tellCount = (next: number) => announceIdeationChange({ type: 'idea', id: ideaId, challengeId, fields: { comments_count: Math.max(0, next) } });

  async function post() {
    const body = text.trim();
    if (!body || pendingRef.current) return;
    const attempt = mutationAttemptFor(attemptRef.current, JSON.stringify({ body, ideaId }), 'mobile-idea-comment');
    attemptRef.current = attempt;
    pendingRef.current = true;
    setPosting(true);
    try {
      const posted = await addIdeationComment(ideaId, body, attempt.key);
      attemptRef.current = null;
      if (!mountedRef.current) return;
      onText('');
      if (posted?.id) mutateItems((rows) => [posted, ...rows.filter((row) => row.id !== posted.id)]);
      else refresh();
      tellCount(count + 1);
      showToast({ title: t('ideation:toast.comment_added'), variant: 'success' });
    } catch (error) {
      // What was typed stays in the box.
      if (mountedRef.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('ideation:comments.post_failed')), variant: 'danger' });
    } finally {
      pendingRef.current = false;
      if (mountedRef.current) setPosting(false);
    }
  }

  function askRemove(comment: IdeationComment) {
    const own = user?.id === comment.user_id;
    confirm({
      title: t('ideation:comments.delete_title'),
      message: t(own ? 'ideation:comments.delete_message' : 'ideation:comments.delete_any_message'),
      confirmLabel: t('common:buttons.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'idea-comment-delete-confirm',
      onConfirm: async () => {
        if (pendingRef.current) return;
        pendingRef.current = true;
        try {
          await deleteIdeationComment(comment.id);
          if (!mountedRef.current) return;
          mutateItems((rows) => rows.filter((row) => row.id !== comment.id));
          tellCount(count - 1);
          showToast({ title: t('ideation:toast.comment_deleted'), variant: 'success' });
        } catch (error) {
          if (mountedRef.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('ideation:comments.delete_failed')), variant: 'danger' });
        } finally {
          pendingRef.current = false;
        }
      },
    });
  }

  return (
    <EventSection title={count > 0 ? t('ideation:ideas.comments', { count }) : t('ideation:comments.title')} icon="chatbubble-outline" testID="idea-comments">
      <TextArea
        label={t('ideation:comments.add_label')}
        value={text}
        onChangeText={onText}
        placeholder={t('ideation:comments.add_placeholder')}
        editable={!isPosting}
        numberOfLines={3} inputClassName="h-auto min-h-20"
        containerClassName="mb-0"
        testID="ideation-comment-text"
      />
      <HeroButton
        testID="ideation-comment-submit"
        variant="secondary"
        isDisabled={!text.trim() || isPosting}
        accessibilityState={{ busy: isPosting, disabled: !text.trim() || isPosting }}
        onPress={() => void post()}
      >
        {isPosting ? <Spinner size="sm" /> : null}
        <HeroButton.Label>{t(isPosting ? 'ideation:comments.posting' : 'ideation:comments.add_button')}</HeroButton.Label>
      </HeroButton>

      {isLoading && items.length === 0 ? <LoadingSpinner /> : null}
      {firstPageError && items.length === 0 ? (
        <ListFailed title={t('ideation:comments.load_error')} error={firstPageError} onRetry={refresh} testID="idea-comments-retry" />
      ) : null}
      {!isLoading && !firstPageError && items.length === 0 ? (
        <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('ideation:comments.empty_description')}</Text>
      ) : null}
      {items.map((item) => {
        const name = item.author?.name || t('common:unknown');
        const when = item.created_at ? formatRelativeTime(item.created_at) : null;
        return (
          <View key={item.id} className="gap-1 pt-3" style={{ borderTopWidth: 1, borderTopColor: theme.borderSubtle }}>
            <View className="flex-row items-center gap-2">
              <MemberLink
                memberId={item.author?.id}
                name={name}
                details={[when]}
                className="min-w-0 flex-1"
                contentClassName="min-h-12 flex-row items-center gap-2"
                testID={`idea-comment-author-${item.id}`}
              >
                <Avatar uri={item.author?.avatar_url} name={name} size={32} decorative />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold" style={{ color: theme.text }}>{name}</Text>
                  {when ? <Text className="text-xs" style={{ color: theme.textSecondary }}>{when}</Text> : null}
                </View>
              </MemberLink>
              {user && item.user_id !== user.id ? (
                <HeroButton
                  isIconOnly
                  variant="ghost"
                  accessibilityLabel={`${t('common:memberReport.titleComment')}. ${name}`}
                  testID={`idea-comment-report-${item.id}`}
                  onPress={() => onReport(item.id)}
                  style={{ width: 48, height: 48 }}
                >
                  <Ionicons name="flag-outline" size={18} color={theme.textMuted} />
                </HeroButton>
              ) : null}
              {(user && item.user_id === user.id) || canManage ? (
                <HeroButton
                  isIconOnly
                  variant="ghost"
                  accessibilityLabel={t('ideation:comments.delete_spoken', { name })}
                  testID={`idea-comment-delete-${item.id}`}
                  onPress={() => askRemove(item)}
                  style={{ width: 48, height: 48 }}
                >
                  <Ionicons name="trash-outline" size={18} color={theme.textMuted} />
                </HeroButton>
              ) : null}
            </View>
            {/* Stored exactly as typed, so nothing in it is markup: cleaning it could only hide words. */}
            <Text selectable className="text-base leading-6" style={{ color: theme.text }}>{item.body}</Text>
          </View>
        );
      })}
      {items.length > 0 && nextPageError ? (
        <ListFailed title={t('ideation:comments.load_error')} error={nextPageError} onRetry={loadMore} />
      ) : hasMore && items.length > 0 ? (
        <View className="items-center">
          {isLoadingMore ? <Spinner size="sm" /> : <ListAction label={t('ideation:comments.load_more')} onPress={loadMore} testID="idea-comments-more" />}
        </View>
      ) : null}
    </EventSection>
  );
}
