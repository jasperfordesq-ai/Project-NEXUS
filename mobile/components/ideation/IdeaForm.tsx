// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import PhotoField from '@/components/ideation/PhotoField';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import * as Haptics from '@/lib/haptics';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  addIdeationLink,
  deleteIdeationMedia,
  removeIdeationIdeaImage,
  saveIdeationDraft,
  submitIdeationIdea,
  updateIdeationIdea,
  uploadIdeationIdeaImage,
  type IdeationIdea,
  type IdeationMedia,
} from '@/lib/api/ideation';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import { useTheme } from '@/lib/hooks/useTheme';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { isWebAddress } from '@/lib/ideation/challengeStage';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { mutationAttemptFor, type MutationAttempt } from '@/lib/utils/idempotencyKey';
import { memberText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

type Field = 'title' | 'description' | 'link';
const FIELD_ORDER: readonly Field[] = ['title', 'description', 'link'];
/** The column is this long, and the server cuts a longer title without a word. */
const TITLE_MAX = 255;

/** What a member types for an address often has no "https://" in front of it. */
function webAddress(typed: string): string {
  const value = typed.trim();
  return !value || /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`;
}

/**
 * Write an idea: a new one, a saved draft, or one that is already shared. It takes the place of
 * the page it was opened from, which stays loaded behind it, so closing it goes back to exactly
 * where the member was.
 */
export default function IdeaForm({ challengeId, idea, onClose, onDirtyChange, onSaved }: {
  challengeId: number;
  /** A draft to finish, or an idea to change. Left out for a new one. */
  idea?: IdeationIdea;
  onClose: () => void;
  /** Told whether something typed here would be lost, so that the page behind asks only when this does not. */
  onDirtyChange?: (isDirty: boolean) => void;
  onSaved: (result: 'published' | 'draft' | 'updated') => void;
}) {
  const { t } = useTranslation(['ideation', 'common']);
  const theme = useTheme();
  const bottomInset = useBottomInset();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const isShared = Boolean(idea) && idea?.status !== 'draft';

  const [first] = useState(() => ({ title: memberText(idea?.title), description: memberText(idea?.description) }));
  const [title, setTitle] = useState(first.title);
  const [description, setDescription] = useState(first.description);
  const [link, setLink] = useState('');
  const [linkName, setLinkName] = useState('');
  const savedPhoto = resolveImageUrl(idea?.image_url) ?? null;
  const [pickedPhoto, setPickedPhoto] = useState<string | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [media, setMedia] = useState<IdeationMedia[]>(idea?.media ?? []);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [saving, setSaving] = useState<'draft' | 'share' | null>(null);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const pendingRef = useRef(false);
  const attemptRef = useRef<MutationAttempt | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const errorScroll = useScrollToFirstError<Field>(scrollRef);

  const isDirty = title !== first.title || description !== first.description
    || Boolean(link.trim() || linkName.trim() || pickedPhoto) || photoRemoved;
  const tellDirtyRef = useRef(onDirtyChange);
  tellDirtyRef.current = onDirtyChange;
  useEffect(() => {
    tellDirtyRef.current?.(isDirty);
    return () => tellDirtyRef.current?.(false);
  }, [isDirty]);
  const discard = {
    title: t('ideation:ideas.discard_title'),
    message: t('ideation:ideas.discard_message'),
  };
  useUnsavedChangesGuard({
    isDirty,
    isSaving: saving !== null,
    confirm,
    ...discard,
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  function close() {
    if (pendingRef.current) return;
    if (!isDirty) { onClose(); return; }
    confirm({
      ...discard,
      confirmLabel: t('common:unsavedChanges.discard'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'idea-form-discard',
      onConfirm: onClose,
    });
  }

  function change(field: Field, set: (value: string) => void) {
    return (value: string) => {
      set(value);
      setErrors((current) => ({ ...current, [field]: undefined }));
    };
  }

  async function save(kind: 'draft' | 'share') {
    if (pendingRef.current || preparingPhoto) return;
    const words = { title: title.trim(), description: description.trim() };
    const address = webAddress(link);
    const next: Partial<Record<Field, string>> = {};
    // A draft may be half an idea, but it needs a name to be found by.
    if (!words.title) next.title = t('ideation:validation.title_required');
    if (!words.description && kind === 'share') next.description = t('ideation:validation.description_required');
    if (address ? !isWebAddress(address) : Boolean(linkName.trim())) next.link = t('ideation:media.link_invalid');
    if (Object.values(next).some(Boolean)) {
      setErrors(next);
      errorScroll.reveal(FIELD_ORDER, next);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }

    pendingRef.current = true;
    setSaving(kind);
    let ideaId = idea?.id ?? 0;
    try {
      if (!idea) {
        const payload = kind === 'draft' ? { ...words, is_draft: true as const } : words;
        const attempt = mutationAttemptFor(attemptRef.current, JSON.stringify(payload), 'mobile-idea-submit');
        attemptRef.current = attempt;
        ideaId = (await submitIdeationIdea(challengeId, payload, attempt.key)).id;
      } else if (isShared) {
        await updateIdeationIdea(ideaId, words);
      } else {
        await saveIdeationDraft(ideaId, kind === 'share' ? { ...words, publish: true } : words);
      }
    } catch (error) {
      pendingRef.current = false;
      setSaving(null);
      // What was typed stays: nothing was saved.
      showToast({ title: t('ideation:submitFailed'), description: describeApiError(error, t('ideation:toast.error_generic')), variant: 'danger' });
      return;
    }

    // The words are safe now. A picture or link that fails must not look like a lost idea.
    let extrasFailed = false;
    try {
      if (pickedPhoto) await uploadIdeationIdeaImage(ideaId, pickedPhoto);
      else if (photoRemoved) await removeIdeationIdeaImage(ideaId);
    } catch { extrasFailed = true; }
    try {
      if (address) await addIdeationLink(ideaId, address, linkName.trim() || null);
    } catch { extrasFailed = true; }

    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const done = isShared ? 'toast.idea_updated' : kind === 'draft' ? 'ideas.draft_saved' : 'submitSuccess';
    showToast(extrasFailed
      ? { title: t(`ideation:${done}`), description: t('ideation:ideas.extras_failed'), variant: 'warning' }
      : { title: t(`ideation:${done}`), variant: 'success' });
    onSaved(isShared ? 'updated' : kind === 'draft' ? 'draft' : 'published');
  }

  function removeMedia(item: IdeationMedia) {
    confirm({
      title: t('ideation:media.delete_confirm'),
      confirmLabel: t('common:buttons.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        try {
          await deleteIdeationMedia(item.id);
          setMedia((current) => current.filter((other) => other.id !== item.id));
        } catch (error) {
          showToast({ title: t('common:errors.alertTitle'), description: describeApiError(error, t('ideation:toast.error_generic')), variant: 'danger' });
        }
      },
    });
  }

  const busy = saving !== null;
  const photo = pickedPhoto ?? (photoRemoved ? null : savedPhoto);

  return (
    <View style={{ flex: 1 }} testID="idea-form">
      <AppTopBar title={t(isShared ? 'ideation:ideas.edit' : 'ideation:ideas.submit_title')} backLabel={t('common:back')} onBack={close} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView ref={scrollRef} contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          <View ref={errorScroll.anchor('title')} collapsable={false}>
            <Input
              testID="idea-form-title"
              label={t('ideation:ideaTitleLabel')}
              value={title}
              onChangeText={change('title', setTitle)}
              placeholder={t('ideation:ideaTitlePlaceholder')}
              maxLength={TITLE_MAX}
              editable={!busy}
              error={errors.title}
              containerClassName="mb-0"
            />
          </View>
          <View ref={errorScroll.anchor('description')} collapsable={false}>
            <TextArea
              testID="idea-form-description"
              label={t('ideation:ideaDescriptionLabel')}
              value={description}
              onChangeText={change('description', setDescription)}
              placeholder={t('ideation:ideaDescriptionPlaceholder')}
              editable={!busy}
              error={errors.description}
              numberOfLines={8}
              inputClassName="h-auto min-h-44"
              containerClassName="mb-0"
            />
          </View>
          <PhotoField
            uri={photo}
            disabled={busy}
            onPick={setPickedPhoto}
            onPreparing={setPreparingPhoto}
            onRemove={() => { if (pickedPhoto) setPickedPhoto(null); else setPhotoRemoved(true); }}
          />
          {media.length > 0 ? (
            <View className="gap-1">
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('ideation:media.title')}</Text>
              {media.map((item) => (
                <View key={item.id} className="flex-row items-center gap-2" style={{ minHeight: 48 }}>
                  <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={2}>{item.caption || item.url}</Text>
                  <HeroButton
                    isIconOnly
                    variant="ghost"
                    isDisabled={busy}
                    accessibilityLabel={t('ideation:media.remove_named', { name: item.caption || item.url })}
                    onPress={() => removeMedia(item)}
                    style={{ width: 48, height: 48 }}
                  >
                    <Ionicons name="trash-outline" size={18} color={theme.error} />
                  </HeroButton>
                </View>
              ))}
            </View>
          ) : null}
          <View ref={errorScroll.anchor('link')} collapsable={false} className="gap-3">
            <Input
              testID="idea-form-link"
              label={t('ideation:media.link_label')}
              value={link}
              onChangeText={change('link', setLink)}
              placeholder={t('ideation:media.url_placeholder')}
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              error={errors.link}
              containerClassName="mb-0"
            />
            {link.trim() || linkName.trim() ? (
              <Input
                label={t('ideation:media.link_name_label')}
                value={linkName}
                onChangeText={change('link', setLinkName)}
                editable={!busy}
                maxLength={TITLE_MAX}
                containerClassName="mb-0"
              />
            ) : null}
          </View>
        </ScrollView>
        <View
          className="gap-2 px-4 pt-3"
          style={{ backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.border, paddingBottom: Math.max(12, bottomInset + 8) }}
        >
          <View className="flex-row flex-wrap gap-3">
            {isShared ? null : (
              <HeroButton
                variant="secondary"
                isDisabled={busy || preparingPhoto}
                accessibilityState={{ busy: saving === 'draft', disabled: busy || preparingPhoto }}
                onPress={() => void save('draft')}
                testID="idea-form-draft"
                style={{ flexGrow: 1 }}
              >
                {saving === 'draft' ? <Spinner size="sm" /> : null}
                <HeroButton.Label>{t('ideation:ideas.save_draft')}</HeroButton.Label>
              </HeroButton>
            )}
            <HeroButton
              variant="primary"
              isDisabled={busy || preparingPhoto}
              accessibilityState={{ busy: saving === 'share', disabled: busy || preparingPhoto }}
              onPress={() => void save('share')}
              testID="idea-form-share"
              style={{ flexGrow: 1 }}
            >
              {saving === 'share' ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t(isShared ? 'ideation:form.save' : 'ideation:ideas.submit')}</HeroButton.Label>
            </HeroButton>
          </View>
          {isShared ? null : (
            <Text className="text-center text-xs" style={{ color: theme.textSecondary }}>{t('ideation:ideas.draft_private')}</Text>
          )}
        </View>
      </KeyboardAvoidingView>
      {confirmDialog}
    </View>
  );
}
