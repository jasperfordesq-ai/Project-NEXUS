// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import ChoiceRow from '@/components/groups/ChoiceRow';
import GroupMediaTile from '@/components/groups/GroupMediaTile';
import GroupPhotoViewer from '@/components/groups/GroupPhotoViewer';
import { EmptyCard, LoadingCard, LoadMoreRow, SectionTitle, useAsyncMutationBoundary } from '@/components/groups/panels/shared';
import { useAppToast } from '@/components/ui/AppToast';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useConfirm } from '@/components/ui/useConfirm';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  deleteGroupMedia,
  getGroupMedia,
  GROUP_MEDIA_CAPTION_MAX_LENGTH,
  uploadGroupMedia,
  type GroupMediaItem,
  type GroupMediaType,
} from '@/lib/api/groups';
import { isRefusalStatus } from '@/lib/api/refusal';
import {
  completeGroupContentCreationOperation,
  discardGroupContentCreationOperation,
  loadGroupContentCreationOperation,
  reserveGroupContentCreationOperation,
  type GroupContentCreationOperation,
} from '@/lib/groupContentCreationOperation';
import { removeGroupMediaDraftAsset, retainGroupMediaDraftAsset, verifyGroupMediaDraftAsset } from '@/lib/groupMediaDraftAsset';
import { definitelyRefused } from '@/lib/groups/definitelyRefused';
import { GALLERY_PICKER_QUALITY, prepareGalleryFile } from '@/lib/groups/galleryFile';
import { isGroupMediaOnOurApi } from '@/lib/groups/groupMediaSource';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { downloadAuthenticatedFile, SHARING_UNAVAILABLE } from '@/lib/volunteering/authenticatedFileDownload';

export function GroupMediaPanel({
  groupId,
  canView,
  canManage,
  onAuthorityLost,
  refreshToken = 0,
}: {
  groupId: number;
  canView: boolean;
  canManage: boolean;
  onAuthorityLost: () => void;
  /** Counts up on a pull or a return to the page. What is on screen stays while it loads. */
  refreshToken?: number;
}) {
  const { t } = useTranslation(['groups', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [filter, setFilter] = useState<GroupMediaType | 'all'>('all');
  const openExternal = useOpenExternalUrl();
  const [items, setItems] = useState<GroupMediaItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [openPhoto, setOpenPhoto] = useState<GroupMediaItem | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [uploadingMediaType, setUploadingMediaType] = useState<GroupMediaType | null>(null);
  const [isRestoringUpload, setIsRestoringUpload] = useState(false);
  const [uploadRecoveryError, setUploadRecoveryError] = useState<string | null>(null);
  const [pendingUploadOperation, setPendingUploadOperation] = useState<GroupContentCreationOperation<'gallery-media'> | null>(null);
  /** A saved upload whose file is gone: it can only be discarded. */
  const [brokenUploadOperation, setBrokenUploadOperation] = useState<GroupContentCreationOperation<'gallery-media'> | null>(null);
  /* The caption is sent with the next upload, the same field the website sends; it is also
     what a screen reader reads for the photo. It travels inside the saved upload operation,
     so a retried upload carries the caption it was started with. */
  const [uploadCaption, setUploadCaption] = useState('');
  /* 🔴 The gallery showed the first twenty items and stopped, though the endpoint has
     always answered with a cursor. Audit 2026-09-07. */
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const { isMountedRef, beginMutation, finishMutation } = useAsyncMutationBoundary();
  const loadVersionRef = useRef(0);
  const loadMorePendingRef = useRef(false);
  const uploadRestoreVersionRef = useRef(0);
  const [mediaLoadError, setMediaLoadError] = useState<string | null>(null);
  const mediaPageRef = useRef({ cursor, hasMore, filter, isLoading });
  mediaPageRef.current = { cursor, hasMore, filter, isLoading };

  const loadMedia = useCallback(async (append = false) => {
    if (!canView) return;
    if (append && (loadMorePendingRef.current || mediaPageRef.current.isLoading || !mediaPageRef.current.hasMore || !mediaPageRef.current.cursor)) return;
    if (!append) { loadMorePendingRef.current = false; setIsLoadingMore(false); setMediaLoadError(null); }
    const requestVersion = append ? loadVersionRef.current : ++loadVersionRef.current;
    if (append) loadMorePendingRef.current = true;
    if (append) setIsLoadingMore(true); else setIsLoading(true);
    try {
      const response = await getGroupMedia(groupId, { type: mediaPageRef.current.filter, cursor: append ? mediaPageRef.current.cursor : null });
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      const page = response.data.items ?? [];
      setItems((previous) => (append ? Array.from(new Map([...previous, ...page].map((item) => [item.id, item])).values()) : page));
      setCursor(response.data.cursor ?? null);
      setHasMore(Boolean(response.data.has_more));
    } catch (err) {
      if (!isMountedRef.current || requestVersion !== loadVersionRef.current) return;
      if (!append) setMediaLoadError(describeApiError(err, t('detail.media.loadError')));
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, append ? t('detail.media.loadMoreError') : t('detail.media.loadError')),
        variant: 'danger',
      });
    } finally {
      if (append && requestVersion === loadVersionRef.current) loadMorePendingRef.current = false;
      if (isMountedRef.current && requestVersion === loadVersionRef.current) {
        if (append) setIsLoadingMore(false); else setIsLoading(false);
      }
    }
    // Pagination and delayed mutation refreshes read current inputs through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId, filter]);

  useEffect(() => {
    setItems([]);
    setCursor(null);
    setHasMore(false);
    void loadMedia();
  }, [loadMedia]);

  useEffect(() => {
    if (refreshToken > 0) void loadMedia();
    // A new filter already loads by itself; only the token asks here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshToken]);

  const restoreUploadOperation = useCallback(async () => {
    const version = ++uploadRestoreVersionRef.current;
    setIsRestoringUpload(true);
    setUploadRecoveryError(null);
    setPendingUploadOperation(null);
    setBrokenUploadOperation(null);
    if (!canView) {
      setIsRestoringUpload(false);
      return;
    }
    let operation: GroupContentCreationOperation<'gallery-media'> | null = null;
    try {
      operation = await loadGroupContentCreationOperation(groupId, 'gallery-media');
      if (!isMountedRef.current || version !== uploadRestoreVersionRef.current) return;
      if (operation) {
        await verifyGroupMediaDraftAsset(operation.payload);
        if (!isMountedRef.current || version !== uploadRestoreVersionRef.current) return;
        setPendingUploadOperation(operation);
      }
    } catch (err) {
      if (!isMountedRef.current || version !== uploadRestoreVersionRef.current) return;
      setBrokenUploadOperation(operation);
      setUploadRecoveryError(describeApiError(err, t('detail.media.recoveryError')));
    } finally {
      if (isMountedRef.current && version === uploadRestoreVersionRef.current) setIsRestoringUpload(false);
    }
  // Recovery is scoped by the encrypted operation store; i18n identity must not restart it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, groupId]);

  useEffect(() => {
    void restoreUploadOperation();
    return () => { uploadRestoreVersionRef.current += 1; };
  }, [restoreUploadOperation]);

  async function openVideo(item: GroupMediaItem) {
    if (!item.url) return;
    if (!isGroupMediaOnOurApi(item.url)) {
      void openExternal(resolveImageUrl(item.url));
      return;
    }
    setOpeningId(item.id);
    try {
      await downloadAuthenticatedFile(item.url, item.original_name ?? `group-video-${item.id}.mp4`, {}, { isActive: () => isMountedRef.current });
    } catch (err) {
      if (!isMountedRef.current) return;
      const description = (err as Error)?.message === SHARING_UNAVAILABLE
        ? t('detail.files.sharingUnavailable')
        : describeApiError(err, t('detail.media.openError'));
      showToast({ title: t('common:errors.alertTitle'), description, variant: 'danger' });
    } finally {
      if (isMountedRef.current) setOpeningId(null);
    }
  }

  function confirmDelete(item: GroupMediaItem) {
    confirm({
      title: t('detail.media.deleteTitle'),
      message: t('detail.media.deleteMessage'),
      confirmLabel: t('detail.media.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!beginMutation()) return;
        setDeletingId(item.id);
        try {
          await deleteGroupMedia(groupId, item.id);
          if (!isMountedRef.current) return;
          setItems((current) => current.filter((candidate) => candidate.id !== item.id));
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast({ title: t('detail.media.deleted'), variant: 'success' });
        } catch (err) {
          if (!isMountedRef.current) return;
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.media.deleteError')), variant: 'danger' });
        } finally {
          finishMutation();
          if (isMountedRef.current) setDeletingId(null);
        }
      },
    });
  }

  async function performMediaUpload(operation: GroupContentCreationOperation<'gallery-media'>) {
    setUploadingMediaType(operation.payload.type);
    await verifyGroupMediaDraftAsset(operation.payload);
    await uploadGroupMedia(groupId, {
      uri: operation.payload.uri,
      fileName: operation.payload.fileName,
      mimeType: operation.payload.mimeType ?? undefined,
      ...(operation.payload.caption ? { caption: operation.payload.caption } : {}),
    }, operation.key);
    await completeGroupContentCreationOperation(operation);
    if (isMountedRef.current) setPendingUploadOperation(null);
    await removeGroupMediaDraftAsset(operation.payload.uri).catch(() => undefined);
    if (!isMountedRef.current) return;
    showToast({ title: t('detail.media.uploaded'), variant: 'success' });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await loadMedia();
  }

  async function discardUpload() {
    const operation = pendingUploadOperation ?? brokenUploadOperation;
    if (!operation || !beginMutation()) return;
    try {
      await discardGroupContentCreationOperation(operation);
      await removeGroupMediaDraftAsset(operation.payload.uri).catch(() => undefined);
      if (!isMountedRef.current) return;
      setPendingUploadOperation(null);
      setBrokenUploadOperation(null);
      setUploadRecoveryError(null);
    } catch (err) {
      if (isMountedRef.current) showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('detail.media.recoveryError')), variant: 'danger' });
    } finally {
      finishMutation();
    }
  }

  async function handleMediaUploadError(
    err: unknown,
    operation: GroupContentCreationOperation<'gallery-media'> | null,
  ) {
    let displayError = err;
    if (operation && definitelyRefused(err)) {
      try {
        await discardGroupContentCreationOperation(operation);
        await removeGroupMediaDraftAsset(operation.payload.uri).catch(() => undefined);
        if (isMountedRef.current) setPendingUploadOperation(null);
      } catch (cleanupError) {
        displayError = cleanupError;
      }
    }
    if (!isMountedRef.current) return;
    if (err instanceof ApiResponseError && isRefusalStatus(err.status)) onAuthorityLost();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    showToast({ title: t('common:errors.alertTitle'), description: describeApiError(displayError, t('detail.media.uploadError')), variant: 'danger' });
  }

  async function pickMedia(type: GroupMediaType) {
    if (!beginMutation()) return;
    let retainedUri: string | null = null;
    let operation: GroupContentCreationOperation<'gallery-media'> | null = null;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: type === 'video' ? ['videos'] : ['images'],
        allowsMultipleSelection: false,
        quality: GALLERY_PICKER_QUALITY,
      });
      if (!isMountedRef.current || result.canceled) return;

      const asset = result.assets[0];
      if (!asset?.uri) return;

      setUploadingMediaType(type);
      const prepared = await prepareGalleryFile(type, asset);
      if (!isMountedRef.current) return;
      const retained = await retainGroupMediaDraftAsset(prepared);
      retainedUri = retained.uri;
      const caption = uploadCaption.trim();
      operation = await reserveGroupContentCreationOperation(groupId, 'gallery-media', {
        ...retained,
        ...(caption ? { caption } : {}),
      });
      if (!isMountedRef.current) return;
      setPendingUploadOperation(operation);
      await performMediaUpload(operation);
      if (isMountedRef.current) setUploadCaption('');
    } catch (err) {
      if (retainedUri && !operation) await removeGroupMediaDraftAsset(retainedUri).catch(() => undefined);
      await handleMediaUploadError(err, operation);
    } finally {
      finishMutation();
      if (isMountedRef.current) setUploadingMediaType(null);
    }
  }

  async function retryPendingUpload() {
    if (!pendingUploadOperation || !beginMutation()) return;
    try {
      await performMediaUpload(pendingUploadOperation);
    } catch (err) {
      await handleMediaUploadError(err, pendingUploadOperation);
    } finally {
      finishMutation();
      if (isMountedRef.current) setUploadingMediaType(null);
    }
  }

  if (!canView) {
    return <EmptyCard icon="lock-closed-outline" message={t('detail.media.joinToView')} />;
  }

  const openPhotoUrl = openPhoto?.url ?? openPhoto?.thumbnail_url;
  const uploadBlocked = uploadingMediaType !== null || isRestoringUpload || Boolean(uploadRecoveryError) || Boolean(pendingUploadOperation);

  return (
    <View className="gap-3">
      <SectionTitle title={t('detail.media.title')} />

      {uploadRecoveryError || pendingUploadOperation ? (
        <HeroCard className="rounded-panel p-0" testID={uploadRecoveryError ? 'group-media-recovery-error' : 'group-media-recovery-card'}>
          <HeroCard.Body className="gap-2 p-4">
            <Text accessibilityRole="alert" className="text-sm" style={{ color: uploadRecoveryError ? theme.error : theme.textSecondary }}>
              {uploadRecoveryError ?? t('detail.media.recoveryNotice')}
            </Text>
            {pendingUploadOperation ? (
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{pendingUploadOperation.payload.fileName}</Text>
            ) : null}
            <View className="flex-row flex-wrap gap-2">
              {pendingUploadOperation ? (
                <HeroButton
                  size="sm"
                  variant="primary"
                  isDisabled={uploadingMediaType !== null}
                  accessibilityState={{ busy: uploadingMediaType !== null }}
                  onPress={() => void retryPendingUpload()}
                >
                  {uploadingMediaType ? <Spinner size="sm" /> : null}
                  <HeroButton.Label>{t('detail.media.retryUpload')}</HeroButton.Label>
                </HeroButton>
              ) : (
                <HeroButton
                  size="sm"
                  variant="secondary"
                  isDisabled={isRestoringUpload}
                  accessibilityState={{ busy: isRestoringUpload }}
                  onPress={() => void restoreUploadOperation()}
                >
                  <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
                </HeroButton>
              )}
              {pendingUploadOperation || brokenUploadOperation ? (
                <HeroButton size="sm" variant="ghost" testID="group-media-discard" isDisabled={uploadingMediaType !== null} onPress={() => void discardUpload()}>
                  <HeroButton.Label>{t('detail.media.discard')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </View>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      <Input
        label={t('detail.media.captionLabel')}
        placeholder={t('detail.media.captionPlaceholder')}
        value={uploadCaption}
        onChangeText={setUploadCaption}
        maxLength={GROUP_MEDIA_CAPTION_MAX_LENGTH}
        multiline
        containerClassName="mb-0"
        editable={uploadingMediaType === null && !pendingUploadOperation}
      />
      <View className="flex-row flex-wrap gap-2">
        {(['image', 'video'] as const).map((type) => (
          <HeroButton
            key={type}
            size="sm"
            variant="secondary"
            isDisabled={uploadBlocked}
            accessibilityState={{ busy: uploadingMediaType === type, disabled: uploadBlocked }}
            onPress={() => void pickMedia(type)}
          >
            {uploadingMediaType === type ? <Spinner size="sm" /> : <Ionicons name={type === 'image' ? 'image-outline' : 'film-outline'} size={16} color={primary} />}
            <HeroButton.Label>{t(type === 'image' ? 'detail.media.uploadPhoto' : 'detail.media.uploadVideo')}</HeroButton.Label>
          </HeroButton>
        ))}
      </View>

      <ChoiceRow
        label={t('detail.media.title')}
        showLabel={false}
        options={(['all', 'image', 'video'] as const).map((value) => ({ value, label: t(`detail.media.filters.${value}`) }))}
        value={filter}
        onChange={setFilter}
      />

      {isLoading && items.length === 0 ? (
        <LoadingCard />
      ) : mediaLoadError && items.length === 0 ? (
        <ErrorState title={t('detail.media.loadError')} subtitle={mediaLoadError} onRetry={() => void loadMedia()} testID="group-media-load-error" />
      ) : items.length === 0 ? (
        <EmptyCard icon="images-outline" message={t('detail.media.empty')} />
      ) : (
        <View className="flex-row flex-wrap gap-3">
          {items.map((item) => (
            <GroupMediaTile
              key={item.id}
              item={item}
              canDelete={item.capabilities?.can_delete ?? canManage}
              isDeleting={deletingId === item.id}
              isOpening={openingId === item.id}
              onOpen={() => (item.type === 'video' ? void openVideo(item) : setOpenPhoto(item))}
              onDelete={() => confirmDelete(item)}
            />
          ))}
        </View>
      )}
      <LoadMoreRow hasMore={hasMore} isLoadingMore={isLoadingMore} onPress={() => void loadMedia(true)} testID="group-media-load-more" />
      <GroupPhotoViewer
        photo={openPhotoUrl ? { url: openPhotoUrl, label: openPhoto?.caption?.trim() || t('detail.media.photoAlt'), caption: openPhoto?.caption } : null}
        onClose={() => setOpenPhoto(null)}
      />
      {confirmDialog}
    </View>
  );
}
