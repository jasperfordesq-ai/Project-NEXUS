// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { useAsyncMutationBoundary } from '@/components/groups/panels/shared';
import { describeApiError } from '@/lib/api/describeApiError';
import { updateGroupAnnouncement, type GroupAnnouncement } from '@/lib/api/groups';
import { toPlainText } from '@/lib/utils/plainText';

/** Corrects an announcement that is already published. Mount it with the announcement's id as key. */
export default function GroupAnnouncementEditor({ groupId, announcement, onClose, onSaved }: {
  groupId: number;
  announcement: GroupAnnouncement;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const { show: showToast } = useAppToast();
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const original = toPlainText(announcement.content);
  const [title, setTitle] = useState(announcement.title);
  const [content, setContent] = useState(original);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!title.trim() || !content.trim()) {
      showToast({ title: t('common:errors.alertTitle'), description: t('detail.announcementRequired'), variant: 'warning' });
      return;
    }
    if (!beginMutation()) return;
    setSaving(true);
    try {
      await updateGroupAnnouncement(groupId, announcement.id, {
        title: title.trim(),
        // Untouched text is left out, so formatting written on the website is not flattened.
        ...(content !== original ? { content: content.trim() } : {}),
      });
      if (!isMountedRef.current) return;
      showToast({ title: t('detail.announcementUpdated'), variant: 'success' });
      onSaved();
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.announcementUpdateError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setSaving(false);
    }
  }

  return (
    <BottomSheet visible scrollable dismissible={false} onClose={onClose} title={t('detail.editAnnouncementTitle')}>
      <View className="gap-4 py-2">
        <Input
          label={t('detail.titleLabel')}
          value={title}
          onChangeText={setTitle}
          editable={!saving}
          containerClassName="mb-0"
          testID="group-announcement-edit-title"
        />
        <TextArea
          label={t('detail.messageLabel')}
          value={content}
          onChangeText={setContent}
          editable={!saving}
          numberOfLines={6}
          containerClassName="mb-0"
          testID="group-announcement-edit-content"
        />
        <View className="flex-row flex-wrap gap-3">
          <HeroButton className="flex-1" variant="secondary" isDisabled={saving} onPress={onClose}>
            <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
          </HeroButton>
          <HeroButton
            className="flex-1"
            isDisabled={saving}
            accessibilityState={{ busy: saving, disabled: saving }}
            onPress={() => void save()}
            testID="group-announcement-edit-save"
          >
            {saving ? <Spinner size="sm" /> : null}
            <HeroButton.Label>{t('common:buttons.save')}</HeroButton.Label>
          </HeroButton>
        </View>
      </View>
    </BottomSheet>
  );
}
