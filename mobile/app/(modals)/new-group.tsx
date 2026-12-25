// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { Ionicons } from '@/components/ui/Icon';
import * as ImagePicker from 'expo-image-picker';
import { Card as HeroCard, Text } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import {
  createGroup,
  deleteGroupImage,
  getGroup,
  getGroupFormCapabilities,
  updateGroup,
  updateGroupImageDescription,
  uploadGroupImage,
  type CreateGroupPayload,
  type GroupDetail,
  type GroupFormCapabilities,
  type GroupParentCandidate,
  type GroupTemplate,
  type GroupVisibility,
} from '@/lib/api/groups';
import { ApiResponseError } from '@/lib/api/client';
import { groupVisibilityDisplay } from '@/lib/groups/visibility';
import { markGroupsChanged } from '@/lib/groups/listVersion';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { withAlpha } from '@/lib/utils/color';
import { groupThumbnail, type GroupPictures } from '@/lib/utils/imageDescription';
import { describeApiError } from '@/lib/api/describeApiError';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { completeGroupCreationOperation, reserveGroupCreationOperation } from '@/lib/groupCreationOperation';
import { useReadableColour } from '@/lib/theme/accentForeground';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceRow from '@/components/groups/ChoiceRow';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import EmptyState from '@/components/ui/EmptyState';
import FormActionFooter from '@/components/ui/FormActionFooter';
import { FieldErrorText } from '@/components/ui/FormSection';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RemoteImage from '@/components/ui/RemoteImage';
import SavedImageRecovery from '@/components/ui/SavedImageRecovery';
import TextArea from '@/components/ui/TextArea';
import Toggle from '@/components/ui/Toggle';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { withRouteGate } from '@/components/withRouteGate';

const MAX_GROUP_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_GROUP_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const IMAGE_DESCRIPTION_MAX_LENGTH = 255;
const PARENTS_SHOWN = 5;
const PARENTS_SHOWN_WHEN_SEARCHING = 20;

/** The boxes that can show an error, in the order they appear on the page. */
const FIELD_ORDER = [
  'template_id', 'name', 'description', 'image_alt', 'location', 'type_id', 'visibility', 'parent_id',
] as const;
type FormField = (typeof FIELD_ORDER)[number];
type FormErrors = Partial<Record<FormField, string>>;

function groupTypeId(group: GroupDetail): number | null {
  return group.type && typeof group.type === 'object' ? group.type.id : null;
}

function NewGroupRoute() {
  return (
    <ModalErrorBoundary>
      <NewGroupScreen />
    </ModalErrorBoundary>
  );
}

function NewGroupScreen() {
  const { t } = useTranslation(['groups', 'common']);
  const params = useLocalSearchParams<{ id?: string }>();
  const primary = usePrimaryColor();
  const { hasFeature } = useTenant();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const groupId = Number(params.id);
  const isEditing = Number.isFinite(groupId) && groupId > 0;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [visibility, setVisibility] = useState<GroupVisibility>('public');
  const [typeId, setTypeId] = useState<number | null>(null);
  const [isFederated, setIsFederated] = useState(false);
  const hydratedFederatedVisibilityRef = useRef<string | null>(null);
  const [capabilities, setCapabilities] = useState<GroupFormCapabilities | null>(null);
  const [parentId, setParentId] = useState<number | null>(null);
  // The group as it was loaded. An edit sends only what the member changed.
  const loadedGroupRef = useRef<GroupDetail | null>(null);
  const [errors, setErrors] = useState<FormErrors>({});
  const scrollRef = useRef<ScrollView>(null);
  const errorScroll = useScrollToFirstError<FormField>(scrollRef);
  const [parentSearch, setParentSearch] = useState('');
  const [capabilitiesLoadFailed, setCapabilitiesLoadFailed] = useState(false);
  const [capabilitiesRetryToken, setCapabilitiesRetryToken] = useState(0);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [imageDescription, setImageDescription] = useState('');
  const [savedPictures, setSavedPictures] = useState<GroupPictures>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const [pendingImageId, setPendingImageId] = useState<number | null>(null);
  const [hasHydratedEdit, setHasHydratedEdit] = useState(false);
  const [editLoadFailed, setEditLoadFailed] = useState(false);
  const [editRetryToken, setEditRetryToken] = useState(0);
  const attemptedEditRetryRef = useRef<number | null>(null);
  // Mount tracking in its own effect: a re-render mid-fetch must not cancel the hydration.
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const tRef = useRef(t);
  tRef.current = t;
  const fallbackHref = isEditing
    ? ({ pathname: '/(modals)/group-detail', params: { id: String(groupId) } } as unknown as Href)
    : '/(modals)/groups';

  useEffect(() => {
    if (!isEditing || hasHydratedEdit || attemptedEditRetryRef.current === editRetryToken) return;
    attemptedEditRetryRef.current = editRetryToken;

    setEditLoadFailed(false);
    getGroup(groupId)
      .then((response) => {
        if (!isMountedRef.current) return;
        hydrateFromGroup(response.data);
        setHasHydratedEdit(true);
      })
      .catch(() => {
        if (!isMountedRef.current) return;
        // 🔴 Not a dead form. A failed hydration used to leave empty fields under a live
        // "Update group" button — one tap would have wiped the server record (S4-03).
        setEditLoadFailed(true);
        showToastRef.current({
          title: tRef.current('create.loadFailedTitle'),
          description: tRef.current('create.loadFailed'),
          variant: 'danger',
        });
      });
     
  }, [editRetryToken, groupId, hasHydratedEdit, isEditing]);

  useEffect(() => {
    let isMounted = true;
    setCapabilitiesLoadFailed(false);
    getGroupFormCapabilities()
      .then((response) => {
        if (!isMounted) return;
        setCapabilities(response);
      })
      .catch(() => {
        if (!isMounted) return;
        setCapabilities(null);
        setCapabilitiesLoadFailed(true);
      });

    return () => {
      isMounted = false;
    };
  }, [capabilitiesRetryToken]);

  /**
   * What an earlier save on this page already sent. The group may no longer hold the value it
   * was opened with, so choosing that value again has to be sent too.
   */
  const sentFieldsRef = useRef(new Set<string>());

  function hydrateFromGroup(group: GroupDetail) {
    loadedGroupRef.current = group;
    setName(group.name ?? '');
    setDescription(group.description ?? '');
    setLocation(group.location ?? '');
    setVisibility(group.visibility);
    setTypeId(groupTypeId(group));
    setIsFederated(group.federated_visibility === 'listed' || group.federated_visibility === 'joinable');
    setParentId(group.parent_id ?? null);
    // Remember the exact level so an unrelated edit does not turn "joinable" into "listed"
    // (audit 2026-09-07, C/F-10). The toggle only decides between federated and not.
    hydratedFederatedVisibilityRef.current = group.federated_visibility ?? null;
    setSavedPictures({
      image_url: group.image_url,
      image_alt: group.image_alt,
      cover_image_url: group.cover_image_url ?? group.cover_image,
      cover_image_alt: group.cover_image_alt,
    });
    setImageDescription(groupThumbnail(group).description ?? '');
    setSelectedImageUri(null);
  }

  const templates = capabilities?.templates ?? [];
  const groupTypes = capabilities?.groupTypes ?? [];
  const allowedVisibility = capabilities?.allowedVisibility ?? ['public', 'private'];
  // A group keeps its own setting as a choice even where the community no longer allows it.
  const visibilityChoices = (['public', 'private', 'secret'] as const)
    .filter((value) => allowedVisibility.includes(value) || (isEditing && value === loadedGroupRef.current?.visibility));
  const chosenVisibility = visibilityChoices.includes(visibility) ? visibility : visibilityChoices[0];
  // Partner communities are only ever shown public groups.
  const canFederate = hasFeature('federation') && chosenVisibility === 'public';
  const savedPicture = groupThumbnail(savedPictures);
  const savedPictureKind = savedPictures.image_url || !savedPicture.uri ? 'avatar' : 'cover';

  // Everything the member can type or choose, compared with the form as first shown.
  const formFingerprint = JSON.stringify([
    name, description, location, visibility, typeId, isFederated, parentId, selectedTemplateId, selectedImageUri,
    imageDescription === (savedPicture.description ?? '') ? null : imageDescription,
  ]);
  const baselineRef = useRef<string | null>(null);
  if (!isEditing && baselineRef.current === null) baselineRef.current = formFingerprint;
  useEffect(() => {
    if (isEditing && hasHydratedEdit && baselineRef.current === null) baselineRef.current = formFingerprint;
  }, [formFingerprint, hasHydratedEdit, isEditing]);
  const isDirty = baselineRef.current !== null && formFingerprint !== baselineRef.current;
  useUnsavedChangesGuard({
    isDirty,
    isSaving: isSubmitting,
    hasSaved,
    confirm,
    title: isEditing ? t('create.editUnsavedTitle') : t('create.unsavedTitle'),
    message: t('create.unsavedMessage'),
    discardLabel: t('create.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  function clearError(field: FormField) {
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function showErrors(next: FormErrors) {
    setErrors(next);
    errorScroll.reveal(FIELD_ORDER, next);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  }

  function applyTemplate(template: GroupTemplate | undefined) {
    clearError('template_id');
    setSelectedTemplateId(template?.id ?? null);
    const suggested = allowedVisibility.find((value) => value === template?.default_visibility);
    if (suggested) setVisibility(suggested);
    if (groupTypes.some((type) => type.id === template?.default_type_id)) setTypeId(template?.default_type_id ?? null);
  }

  async function pickGroupImage() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsMultipleSelection: false,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;

      const asset = result.assets[0];
      if (asset.mimeType && !ALLOWED_GROUP_IMAGE_TYPES.includes(asset.mimeType)) {
        showToast({ title: t('create.validationTitle'), description: t('create.imageTypeError'), variant: 'warning' });
        return;
      }
      /*
        Resize BEFORE the size check, and only apply the check if the resize did not happen.
        See the same block in new-event.tsx: the 5 MB limit was rejecting ordinary phone
        photos the app can now upload comfortably.
      */
      const prepared = await prepareImageForUpload(asset);
      if (prepared.uri === asset.uri && asset.fileSize && asset.fileSize > MAX_GROUP_IMAGE_SIZE) {
        showToast({ title: t('create.validationTitle'), description: t('create.imageSizeError'), variant: 'warning' });
        return;
      }

      setSelectedImageUri(prepared.uri);
      // The words described the picture that is being replaced.
      setImageDescription('');
      clearError('image_alt');
    } catch (err) {
      showToast({ title: t('create.imagePickFailedTitle'), description: describeApiError(err, t('create.imagePickFailedDescription')), variant: 'danger' });
    }
  }

  function undoPickedImage() {
    setSelectedImageUri(null);
    setImageDescription(savedPicture.description ?? '');
  }

  function removeSavedImage() {
    confirm({
      title: t('create.removeImageTitle'),
      message: t('create.removeImageMessage'),
      confirmLabel: t('create.removeImage'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        try {
          await deleteGroupImage(groupId, savedPictureKind);
          markGroupsChanged();
          if (!isMountedRef.current) return;
          const left: GroupPictures = savedPictureKind === 'avatar'
            ? { ...savedPictures, image_url: null, image_alt: null }
            : { image_url: null };
          setSavedPictures(left);
          setImageDescription(groupThumbnail(left).description ?? '');
        } catch (err) {
          if (isMountedRef.current) showToast({ title: t('create.removeImageFailed'), description: describeApiError(err, t('common:errors.generic')), variant: 'danger' });
        }
      },
    });
  }

  function lengthError(key: 'nameLength' | 'descriptionLength' | 'locationLength', value: string, min = 0, max = Infinity) {
    if (value.length >= min && value.length <= max) return undefined;
    return value.length < min ? t(`create.${key}Min`, { min }) : t(`create.${key}Max`, { max });
  }

  function validate(payload: CreateGroupPayload): FormErrors {
    const limits = capabilities?.limits;
    const next: FormErrors = {};
    next.name = payload.name ? lengthError('nameLength', payload.name, limits?.name_min, limits?.name_max) : t('create.nameRequired');
    // Text the member did not touch is not sent, so it cannot be refused.
    if (payload.description !== undefined) {
      next.description = !payload.description && limits?.description_min !== 0
        ? t('create.descriptionRequired')
        : lengthError('descriptionLength', payload.description, limits?.description_min, limits?.description_max);
    }
    if (payload.location) next.location = lengthError('locationLength', payload.location, 0, limits?.location_max);
    return next;
  }

  function buildPayload(): CreateGroupPayload {
    const loaded = isEditing ? loadedGroupRef.current : null;
    const trimmedDescription = description.trim();
    const trimmedLocation = location.trim();
    const payload: CreateGroupPayload = { name: name.trim() };
    const sent = sentFieldsRef.current;
    if (!loaded || sent.has('description') || trimmedDescription !== (loaded.description ?? '').trim()) payload.description = trimmedDescription;
    if (!loaded || sent.has('location') || trimmedLocation !== (loaded.location ?? '').trim()) payload.location = trimmedLocation || null;
    // 🔴 Only when the member changed it. Sending what the form happened to show once made
    // secret groups public.
    if (!loaded || sent.has('visibility') || chosenVisibility !== loaded.visibility) payload.visibility = chosenVisibility;
    // With a template chosen, "No type" has to be said: leaving it out means the template's type.
    if (loaded ? sent.has('type_id') || typeId !== groupTypeId(loaded) : typeId !== null || selectedTemplateId !== null) payload.type_id = typeId;
    if (loaded ? sent.has('parent_id') || parentId !== (loaded.parent_id ?? null) : parentId !== null) payload.parent_id = parentId;
    if (!loaded && selectedTemplateId !== null) payload.template_id = selectedTemplateId;
    if (canFederate) {
      payload.federated_visibility = isFederated
        ? (hydratedFederatedVisibilityRef.current === 'joinable' ? 'joinable' : 'listed')
        : 'none';
    }
    return payload;
  }

  // Leaving goes back to the group page that opened the form, which refreshes itself, so an
  // edit does not leave an old copy of the page behind the new one.
  function openSavedGroup(id: number) {
    if (isEditing && router.canGoBack()) router.back();
    else router.replace({ pathname: '/(modals)/group-detail', params: { id: String(id) } });
  }

  async function submit() {
    if (isEditing && !hasHydratedEdit) return;

    const payload = buildPayload();
    const localErrors = validate(payload);
    if (Object.values(localErrors).some(Boolean)) {
      showErrors(localErrors);
      return;
    }
    setErrors({});

    setIsSubmitting(true);
    let savedId: number | null = null;
    const newlySent = isEditing ? Object.keys(payload).filter((field) => !sentFieldsRef.current.has(field)) : [];
    newlySent.forEach((field) => sentFieldsRef.current.add(field));
    let isSaved = false;
    try {
      const creationOperation = isEditing
        ? null
        : await reserveGroupCreationOperation(JSON.stringify(payload));
      const result = isEditing
        ? await updateGroup(groupId, payload)
        : await createGroup(payload, creationOperation?.key);
      isSaved = true;
      const id = isEditing ? groupId : result.data.id;
      if (creationOperation) await completeGroupCreationOperation(creationOperation);
      markGroupsChanged();

      if (selectedImageUri) {
        try {
          await uploadPickedImage(id, selectedImageUri);
        } catch (err) {
          setHasSaved(true);
          showToast({ title: t('create.imageUploadFailedTitle'), description: describeApiError(err, t('create.imageUploadFailedDescription')), variant: 'danger' });
          setPendingImageId(id);
          return;
        }
      } else if (isEditing && savedPicture.uri && imageDescription.trim() !== (savedPicture.description ?? '')) {
        try {
          await updateGroupImageDescription(groupId, savedPictureKind, imageDescription);
        } catch (err) {
          showErrors({ image_alt: describeApiError(err, t('create.imageDescriptionFailed')) });
          return;
        }
      }

      setHasSaved(true);
      savedId = id;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (isEditing) {
        showToast({ title: t('create.imageUploadFailedTitle'), variant: 'success' });
      } else if (result.data.status === 'pending_review') {
        showToast({ title: t('create.sentForApprovalTitle'), description: t('create.sentForApproval'), variant: 'success' });
      }
    } catch (error) {
      // Refused outright, so the group still holds what it held before this attempt.
      if (!isSaved && error instanceof ApiResponseError && error.status >= 400 && error.status < 500) {
        newlySent.forEach((field) => sentFieldsRef.current.delete(field));
      }
      const message = describeApiError(error, isEditing ? t('create.saveFailedDescription') : t('create.failedDescription'));
      const field = error instanceof ApiResponseError ? FIELD_ORDER.find((key) => key === error.field) : undefined;
      if (field) {
        showErrors({ [field]: message });
      } else {
        showToast({ title: isEditing ? t('create.saveFailedTitle') : t('create.failedTitle'), description: message, variant: 'danger' });
      }
    } finally {
      setIsSubmitting(false);
    }

    // 🔴 A rejected save used to fall through to the navigation below and leave the form
    // anyway, taking every typed field with it (S4-02).
    if (savedId === null || !isMountedRef.current) return;

    // 🔴 `replace`, not `push`: from a screen opened by a link, `push` does nothing and the
    // member is left on a filled form with no sign that it was saved (measured 2026-08-22).
    // The timeout lets the unsaved-changes guard stand down first.
    const id = savedId;
    setTimeout(() => openSavedGroup(id), 0);
  }

  function uploadPickedImage(id: number, uri: string) {
    return uploadGroupImage(id, uri, { kind: savedPictureKind, description: imageDescription });
  }

  if (pendingImageId !== null) {
    return <SavedImageRecovery
      title={t('create.imageUploadFailedTitle')}
      message={t('create.imageUploadFailedDescription')}
      uri={selectedImageUri}
      onChoose={pickGroupImage}
      onContinue={() => openSavedGroup(pendingImageId)}
      onRetry={async () => {
        if (!selectedImageUri) return false;
        try { await uploadPickedImage(pendingImageId, selectedImageUri); return true; }
        catch (err) {
          if (isMountedRef.current) showToast({ title: t('create.imageUploadFailedTitle'), description: describeApiError(err, t('create.imageUploadFailedDescription')), variant: 'danger' });
          return false;
        }
      }}
    />;
  }

  return (
    <SafeAreaView testID="new-group-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={isEditing ? t('create.editTitle') : t('create.title')}
        backLabel={t('common:back')}
        fallbackHref={fallbackHref}
      />
      {isEditing && editLoadFailed ? (
        <View className="flex-1 justify-center" style={{ flex: 1, backgroundColor: theme.bg }} testID="new-group-load-failed">
          <EmptyState
            icon="people-outline"
            title={t('create.loadFailedTitle')}
            subtitle={t('create.loadFailed')}
            actionLabel={t('common:buttons.retry')}
            onAction={() => setEditRetryToken((value) => value + 1)}
          />
        </View>
      ) : isEditing && !hasHydratedEdit ? (
        <View className="flex-1 items-center justify-center" style={{ flex: 1, backgroundColor: theme.bg }} testID="new-group-loading">
          <LoadingSpinner />
        </View>
      ) : !isEditing && capabilities?.canCreate === false ? (
        <View className="flex-1 justify-center" style={{ flex: 1, backgroundColor: theme.bg }} testID="new-group-not-allowed">
          <EmptyState
            icon="people-outline"
            title={t('create.notAllowedTitle')}
            subtitle={t('create.notAllowed')}
            actionLabel={t('browseGroups')}
            onAction={() => router.replace('/(modals)/groups')}
          />
        </View>
      ) : (
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: theme.bg }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
      <ScrollView
        ref={scrollRef}
        testID="new-group-scroll"
        className="flex-1"
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 120, backgroundColor: theme.bg }}
        keyboardShouldPersistTaps="handled"
      >
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-5 p-4">
            {!isEditing && templates.length > 0 ? (
              <View ref={errorScroll.anchor('template_id')} collapsable={false} className="gap-2">
                <ChoiceRow<number | null>
                  label={t('create.templateLabel')}
                  options={[{ value: null, label: t('create.noTemplate') }, ...templates.map((template) => ({ value: template.id, label: template.name }))]}
                  value={selectedTemplateId}
                  onChange={(value) => applyTemplate(templates.find((template) => template.id === value))}
                />
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {templates.find((template) => template.id === selectedTemplateId)?.description || t('create.templateHint')}
                </Text>
                {errors.template_id ? <FieldErrorText message={errors.template_id} /> : null}
              </View>
            ) : null}

            <View ref={errorScroll.anchor('name')} collapsable={false}>
              <Input
                label={t('create.nameLabel')}
                value={name}
                onChangeText={(value) => { setName(value); clearError('name'); }}
                placeholder={t('create.namePlaceholder')}
                placeholderTextColor={theme.textMuted}
                style={{ color: theme.text }}
                error={errors.name}
                containerClassName=""
              />
            </View>

            <View ref={errorScroll.anchor('description')} collapsable={false}>
              <TextArea
                label={t('create.descriptionLabel')}
                value={description}
                onChangeText={(value) => { setDescription(value); clearError('description'); }}
                placeholder={t('create.descriptionPlaceholder')}
                placeholderTextColor={theme.textMuted}
                style={{ color: theme.text }}
                error={errors.description}
                containerClassName=""
              />
            </View>

            <View className="gap-3">
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('create.imageLabel')}</Text>
              {selectedImageUri || savedPicture.uri ? (
                <>
                  <RemoteImage
                    uri={selectedImageUri ?? resolveImageUrl(savedPicture.uri)}
                    style={{ width: '100%', height: 180, borderRadius: 12 }}
                    accessibilityLabel={imageDescription.trim() || t('create.imageLabel')}
                    testID="group-picture"
                  />
                  <View className="flex-row flex-wrap gap-2">
                    <HeroButton className="flex-1" variant="secondary" isDisabled={isSubmitting} onPress={() => void pickGroupImage()}>
                      <Ionicons name="image-outline" size={16} color={primary} />
                      <HeroButton.Label>{t('create.replaceImage')}</HeroButton.Label>
                    </HeroButton>
                    <HeroButton className="flex-1" variant="danger-soft" isDisabled={isSubmitting} onPress={selectedImageUri ? undoPickedImage : removeSavedImage}>
                      <Ionicons name="trash-outline" size={16} color={theme.error} />
                      <HeroButton.Label>{t('create.removeImage')}</HeroButton.Label>
                    </HeroButton>
                  </View>
                  <View ref={errorScroll.anchor('image_alt')} collapsable={false}>
                    <Input
                      testID="group-picture-description"
                      label={t('common:imageDescription.label')}
                      value={imageDescription}
                      onChangeText={(value) => { setImageDescription(value); clearError('image_alt'); }}
                      maxLength={IMAGE_DESCRIPTION_MAX_LENGTH}
                      style={{ color: theme.text }}
                      error={errors.image_alt}
                      containerClassName=""
                    />
                  </View>
                </>
              ) : (
                <HeroButton variant="secondary" isDisabled={isSubmitting} onPress={() => void pickGroupImage()}>
                  <Ionicons name="image-outline" size={16} color={primary} />
                  <HeroButton.Label>{t('create.addImage')}</HeroButton.Label>
                </HeroButton>
              )}
            </View>

            <View ref={errorScroll.anchor('location')} collapsable={false}>
              <Input
                label={t('create.locationLabel')}
                value={location}
                onChangeText={(value) => { setLocation(value); clearError('location'); }}
                placeholder={t('create.locationPlaceholder')}
                placeholderTextColor={theme.textMuted}
                style={{ color: theme.text }}
                error={errors.location}
                containerClassName=""
              />
            </View>

            {groupTypes.length > 0 ? (
              <View ref={errorScroll.anchor('type_id')} collapsable={false} className="gap-2">
                <ChoiceRow<number | null>
                  label={t('create.typeLabel')}
                  options={[{ value: null, label: t('create.noType') }, ...groupTypes.map((type) => ({ value: type.id, label: type.name }))]}
                  value={typeId}
                  onChange={(value) => { setTypeId(value); clearError('type_id'); }}
                />
                {errors.type_id ? <FieldErrorText message={errors.type_id} /> : null}
              </View>
            ) : null}

            {visibilityChoices.length > 1 || errors.visibility ? (
              <View ref={errorScroll.anchor('visibility')} collapsable={false} className="gap-2" accessibilityRole="radiogroup">
                <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('create.visibilityLabel')}</Text>
                {visibilityChoices.map((value) => {
                  const selected = chosenVisibility === value;
                  const help = t(`create.visibilityHelp.${value}`);
                  return (
                    <NativePressable
                      key={value}
                      className="w-full p-0"
                      accessibilityRole="radio"
                      accessibilityState={{ selected, checked: selected }}
                      accessibilityLabel={`${t(value)}. ${help}`}
                      onPress={() => { setVisibility(value); clearError('visibility'); }}
                      feedback="highlight"
                      testID={`group-visibility-${value}`}
                    >
                      <View
                        className="gap-1 rounded-panel-inner border-2 p-3"
                        style={{ borderColor: selected ? primary : theme.border, backgroundColor: selected ? withAlpha(primary, 0.1) : undefined }}
                      >
                        <View className="flex-row items-center gap-2">
                          <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={18} color={selected ? primary : theme.textSecondary} />
                          <Text className="flex-1 text-base font-semibold" style={{ color: theme.text }}>{t(value)}</Text>
                          <Ionicons name={groupVisibilityDisplay(value).icon} size={18} color={theme.textSecondary} />
                        </View>
                        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{help}</Text>
                      </View>
                    </NativePressable>
                  );
                })}
                {errors.visibility ? <FieldErrorText message={errors.visibility} /> : null}
              </View>
            ) : null}

            {canFederate ? (
              <View className="gap-1">
                <Toggle label={t('create.federated')} value={isFederated} onValueChange={setIsFederated} />
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('create.federatedHelp')}</Text>
              </View>
            ) : null}

            {capabilities?.canSelectParent || parentId !== null || capabilitiesLoadFailed ? (
              <View ref={errorScroll.anchor('parent_id')} collapsable={false} className="gap-2">
                <ParentGroupSelector
                  candidates={capabilities?.parentCandidates ?? []}
                  currentGroupId={isEditing ? groupId : null}
                  selectedId={parentId}
                  search={parentSearch}
                  loadFailed={capabilitiesLoadFailed}
                  onSearch={setParentSearch}
                  onSelect={(value) => { setParentId(value); clearError('parent_id'); }}
                  onRetry={() => setCapabilitiesRetryToken((value) => value + 1)}
                  t={t}
                  theme={theme}
                  primary={primary}
                />
                {errors.parent_id ? <FieldErrorText message={errors.parent_id} /> : null}
              </View>
            ) : null}
          </HeroCard.Body>
        </HeroCard>
      </ScrollView>
        <FormActionFooter
          title={isEditing ? t('create.editReviewTitle') : t('create.reviewTitle')}
          subtitle={isEditing ? t('create.editReviewSubtitle') : t('create.reviewSubtitle')}
          submitLabel={isEditing ? t('create.updateSubmit') : t('create.submit')}
          isSubmitting={isSubmitting}
          onSubmit={submit}
        />
      </KeyboardAvoidingView>
      )}
      {confirmDialog}
    </SafeAreaView>
  );
}

function ParentGroupSelector({
  candidates,
  currentGroupId,
  selectedId,
  search,
  loadFailed,
  onSearch,
  onSelect,
  onRetry,
  t,
  theme,
  primary,
}: {
  candidates: GroupParentCandidate[];
  currentGroupId: number | null;
  selectedId: number | null;
  search: string;
  loadFailed: boolean;
  onSearch: (value: string) => void;
  onSelect: (value: number | null) => void;
  onRetry: () => void;
  t: ReturnType<typeof useTranslation>['t'];
  theme: ReturnType<typeof useTheme>;
  primary: string;
}) {
  const readable = useReadableColour();
  const excluded = new Set<number>();
  if (currentGroupId !== null) {
    excluded.add(currentGroupId);
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of candidates) {
        if (candidate.parent_id !== null && excluded.has(candidate.parent_id) && !excluded.has(candidate.id)) {
          excluded.add(candidate.id);
          changed = true;
        }
      }
    }
  }
  const needle = search.trim().toLocaleLowerCase();
  const choices = candidates.filter((candidate) => !excluded.has(candidate.id)
    && (needle === '' || candidate.name.toLocaleLowerCase().includes(needle)));
  const shown = choices.slice(0, needle ? PARENTS_SHOWN_WHEN_SEARCHING : PARENTS_SHOWN);
  const selected = candidates.find((candidate) => candidate.id === selectedId) ?? null;

  return (
    <View className="gap-3">
      <View className="gap-1">
        <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('create.parentLabel')}</Text>
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('create.parentHint')}</Text>
      </View>
      {selected ? (
        <Text testID="selected-parent-group" className="text-sm font-semibold" style={{ color: readable(primary) }}>
          {t('create.parentSelected', { name: selected.name })}
        </Text>
      ) : null}
      {loadFailed ? (
        <View className="gap-2">
          <Text className="text-sm" style={{ color: theme.error }}>{t('create.choicesLoadFailed')}</Text>
          <HeroButton variant="secondary" onPress={onRetry}><HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label></HeroButton>
        </View>
      ) : (
        <>
          <Input
            label={t('create.parentSearchLabel')}
            value={search}
            onChangeText={onSearch}
            placeholder={t('create.parentSearchPlaceholder')}
            placeholderTextColor={theme.textMuted}
            style={{ color: theme.text }}
          />
          <HeroButton
            variant={selectedId === null ? 'primary' : 'secondary'}
            accessibilityState={{ selected: selectedId === null }}
            onPress={() => onSelect(null)}
          >
            <HeroButton.Label>{t('create.noParent')}</HeroButton.Label>
          </HeroButton>
          {shown.map((candidate) => (
            <HeroButton
              key={candidate.id}
              variant={selectedId === candidate.id ? 'primary' : 'secondary'}
              accessibilityState={{ selected: selectedId === candidate.id }}
              onPress={() => onSelect(candidate.id)}
            >
              <HeroButton.Label>{candidate.name}</HeroButton.Label>
            </HeroButton>
          ))}
          {choices.length === 0 ? (
            <Text className="text-sm" style={{ color: theme.textMuted }}>{t('create.parentEmpty')}</Text>
          ) : null}
          {choices.length > shown.length ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('create.parentMore')}</Text>
          ) : null}
        </>
      )}
    </View>
  );
}

export default withRouteGate(NewGroupRoute, 'new-group');
