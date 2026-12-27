// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import CommentSheet from '@/components/comments/CommentSheet';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { getComments } from '@/lib/api/comments';
import { useApi } from '@/lib/hooks/useApi';

/** Talk about the challenge itself, in the comment sheet the rest of the app uses. */
export default function ChallengeComments({ challengeId, refreshSignal }: { challengeId: number; refreshSignal: number }) {
  const { t } = useTranslation(['ideation', 'common', 'exchanges']);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const { data } = useApi(() => getComments('challenge', challengeId), [challengeId, refreshSignal]);
  useEffect(() => {
    if (!data) return;
    const comments = 'comments' in data ? data : data.data;
    if (typeof comments?.count === 'number') setCount(comments.count);
  }, [data]);
  const words = (key: string) => t(`exchanges:detail.${key}`);

  return (
    <>
      <EventSection testID="challenge-comments">
        <EventLinkRow
          icon="chatbubble-outline"
          title={t('ideation:challenge_detail.talk')}
          detail={count ? t('exchanges:detail.comments', { count }) : null}
          onPress={() => setOpen(true)}
          testID="challenge-comments-open"
        />
      </EventSection>
      <CommentSheet
        visible={open}
        targetType="challenge"
        targetId={challengeId}
        initialCount={count ?? 0}
        strings={{
          title: t('ideation:challenge_detail.talk'),
          placeholder: words('commentPlaceholder'),
          empty: words('noComments'),
          loadFailed: words('commentsFailed'),
          submitFailed: words('commentFailed'),
          actionFailedTitle: words('actionFailedTitle'),
          reactionFailed: words('likeFailed'),
          send: t('common:buttons.send'),
          authorFallback: t('common:labels.member'),
          reply: words('commentReply'),
          replyingTo: words('commentReplyingTo'),
          edit: t('common:buttons.edit'),
          editing: words('commentEditing'),
          delete: t('common:buttons.delete'),
          deleteConfirmTitle: words('commentDeleteTitle'),
          deleteConfirmMessage: words('commentDeleteMessage'),
          edited: words('commentEdited'),
          cancel: t('common:buttons.cancel'),
          like: words('commentLike'),
          editFailed: words('commentEditFailed'),
          deleteFailed: words('commentDeleteFailed'),
        }}
        onClose={() => setOpen(false)}
        onCountChange={setCount}
      />
    </>
  );
}
