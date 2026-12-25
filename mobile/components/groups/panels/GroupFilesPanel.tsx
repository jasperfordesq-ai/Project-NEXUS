// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import {
  EmptyCard,
  formatDate,
  formatFileSize,
  ListFailed,
  LoadingCard,
  LoadMoreRow,
  SectionTitle,
  useAsyncMutationBoundary,
} from '@/components/groups/panels/shared';
import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useConfirm } from '@/components/ui/useConfirm';
import { describeApiError } from '@/lib/api/describeApiError';
import { deleteGroupFile, uploadGroupFile, type GroupFileItem } from '@/lib/api/groups';
import { API_V2 } from '@/lib/constants';
import { completeGroupFileUploadOperation, reserveGroupFileUploadOperation } from '@/lib/groupFileUploadOperation';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { pickGroupFile } from '@/lib/media/pickGroupFile';
import { withAlpha } from '@/lib/utils/color';
import { downloadAuthenticatedFile, SHARING_UNAVAILABLE } from '@/lib/volunteering/authenticatedFileDownload';

export function GroupFilesPanel({
  groupId,
  files,
  isLoading,
  hasMore,
  isLoadingMore,
  onLoadMore,
  canView,
  canManage,
  currentUserId,
  onRefresh,
  error,
}: {
  groupId: number;
  files: GroupFileItem[];
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  canView: boolean;
  canManage: boolean;
  currentUserId: number | null;
  onRefresh: () => void;
  error?: string | null;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();

  async function handleUpload() {
    if (!beginMutation()) return;
    setUploading(true);
    try {
      const selection = await pickGroupFile();
      if (!isMountedRef.current || selection.status === 'cancelled') return;
      if (selection.status === 'too_large') {
        showToast({ title: t('common:errors.alertTitle'), description: t('detail.files.tooLarge', { max: selection.maxMb }), variant: 'danger' });
        return;
      }
      if (selection.status === 'unsupported_type') {
        showToast({ title: t('common:errors.alertTitle'), description: t('detail.files.unsupportedType'), variant: 'danger' });
        return;
      }
      const intent = JSON.stringify({
        groupId,
        mimeType: selection.file.mimeType,
        name: selection.file.name,
        size: selection.file.size,
      });
      const operation = await reserveGroupFileUploadOperation(intent);
      await uploadGroupFile(groupId, {
        uri: selection.file.uri,
        fileName: selection.file.name,
        mimeType: selection.file.mimeType,
      }, operation.key);
      await completeGroupFileUploadOperation(operation);
      if (!isMountedRef.current) return;
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('detail.files.uploadSuccess'), variant: 'success' });
    } catch (err) {
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.files.uploadError')), variant: 'danger' });
    } finally {
      finishMutation();
      if (isMountedRef.current) setUploading(false);
    }
  }

  function openDownload(file: GroupFileItem) {
    /*
      🔴 S4-11: this handed the API URL to the system browser, which carries no bearer token,
      so every Download tap landed on a JSON "Unauthenticated." page. The bytes are fetched
      with the member's own session and handed to the share sheet instead.
    */
    void downloadAuthenticatedFile(`${API_V2}/groups/${groupId}/files/${file.id}/download`, file.file_name)
      .catch((err) => {
        const description = (err as Error)?.message === SHARING_UNAVAILABLE
          ? t('detail.files.sharingUnavailable')
          : describeApiError(err, t('detail.files.downloadFailed'));
        showToast({ title: t('common:errors.alertTitle'), description, variant: 'danger' });
      });
  }

  function confirmDelete(file: GroupFileItem) {
    confirm({
      title: t('detail.files.deleteTitle'),
      message: t('detail.files.deleteMessage', { name: file.file_name }),
      confirmLabel: t('detail.files.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!beginMutation()) return;
        setDeletingId(file.id);
        try {
          await deleteGroupFile(groupId, file.id);
          if (!isMountedRef.current) return;
          onRefresh();
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast({ title: t('detail.files.deleted'), variant: 'success' });
        } catch (err) {
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.files.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setDeletingId(null);
        }
      },
    });
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.files.joinToView')} />;
  }

  return (
    <View className="gap-3">
      <SectionTitle
        title={t('detail.files.title')}
        action={(
          <HeroButton
            size="sm"
            variant="primary"
            isDisabled={uploading}
            onPress={() => void handleUpload()}
            accessibilityLabel={uploading ? t('detail.files.uploading') : t('detail.files.uploadLabel')}
            accessibilityState={{ busy: uploading, disabled: uploading }}
          >
            {uploading ? <Spinner size="sm" /> : <AccentIcon name="cloud-upload-outline" size={16} />}
            <HeroButton.Label>{uploading ? t('detail.files.uploading') : t('detail.files.upload')}</HeroButton.Label>
          </HeroButton>
        )}
      />

      {isLoading && files.length === 0 ? (
        <LoadingCard />
      ) : error && files.length === 0 ? (
        <ListFailed error={error} refusedMessage={t('detail.files.joinToView')} isRetrying={isLoading} onRetry={onRefresh} testID="group-files-load-error" />
      ) : files.length === 0 ? (
        <EmptyCard icon="folder-open-outline" message={t('detail.files.empty')} />
      ) : (
        files.map((file) => (
          <HeroCard key={file.id} className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <View className="flex-row items-start gap-3">
                <View className="size-10 items-center justify-center rounded-panel-inner" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
                  <Ionicons name="document-text-outline" size={19} color={primary} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-semibold" style={{ color: theme.text }}>
                    {file.file_name}
                  </Text>
                  {file.description ? (
                    <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }}>
                      {file.description}
                    </Text>
                  ) : null}
                  <Text className="mt-1 text-xs" style={{ color: theme.textMuted }} >
                    {[formatFileSize(file.file_size), file.folder, file.uploader_name, formatDate(file.created_at)].filter(Boolean).join(' - ')}
                  </Text>
                </View>
              </View>
              <View className="flex-row flex-wrap gap-2">
                <HeroButton
                  size="sm"
                  variant="secondary"
                  onPress={() => openDownload(file)}
                  accessibilityLabel={t('detail.files.downloadLabel', { name: file.file_name })}
                >
                  <Ionicons name="download-outline" size={16} color={primary} />
                  <HeroButton.Label>{t('detail.files.download')}</HeroButton.Label>
                </HeroButton>
                {(file.capabilities?.can_delete ?? (canManage || file.uploaded_by === currentUserId)) ? (
                  <HeroButton
                    size="sm"
                    variant="danger-soft"
                    isDisabled={deletingId === file.id}
                    onPress={() => confirmDelete(file)}
                    accessibilityLabel={t('detail.files.deleteLabel', { name: file.file_name })}
                    accessibilityState={{ busy: deletingId === file.id }}
                  >
                    {deletingId === file.id ? <Spinner size="sm" /> : null}
                    <HeroButton.Label>{t('detail.files.delete')}</HeroButton.Label>
                  </HeroButton>
                ) : null}
              </View>
            </HeroCard.Body>
          </HeroCard>
        ))
      )}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={onLoadMore} error={files.length > 0 ? error : null} onRefresh={onRefresh} testID="group-files-load-more" />
      {confirmDialog}
    </View>
  );
}
