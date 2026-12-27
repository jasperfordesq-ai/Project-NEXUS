// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href, useLocalSearchParams } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import DeadlineField from '@/components/ideation/DeadlineField';
import PhotoField from '@/components/ideation/PhotoField';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips from '@/components/ui/ChoiceChips';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import * as Haptics from '@/lib/haptics';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createIdeationChallenge,
  getIdeationCategories,
  getIdeationChallenge,
  getIdeationTemplates,
  updateIdeationChallenge,
  uploadIdeationChallengeImage,
  type IdeationTemplate,
} from '@/lib/api/ideation';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { parseCriteria } from '@/lib/ideation/challengeStage';
import { announceIdeationChange } from '@/lib/ideation/ideationChanges';
import { mayRunChallenges } from '@/lib/ideation/organiser';
import { leavePage } from '@/lib/ideation/pageActions';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { eventIsoToLocalInput } from '@/lib/utils/eventDateTime';
import { mutationAttemptFor, type MutationAttempt } from '@/lib/utils/idempotencyKey';
import { memberText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

type Field = 'title' | 'description' | 'submission' | 'voting' | 'maxIdeas';
const FIELD_ORDER: readonly Field[] = ['title', 'description', 'submission', 'voting', 'maxIdeas'];
const TITLE_MAX = 255;

interface Form {
  title: string;
  description: string;
  categoryId: number | null;
  tags: string;
  criteria: string;
  prize: string;
  submissionDeadline: string;
  votingDeadline: string;
  maxIdeas: string;
  status: 'open' | 'draft';
}

const EMPTY: Form = {
  title: '', description: '', categoryId: null, tags: '', criteria: '', prize: '',
  submissionDeadline: '', votingDeadline: '', maxIdeas: '', status: 'open',
};

/** The boxes a template fills. */
type TemplateWords = Omit<Form, 'submissionDeadline' | 'votingDeadline' | 'status'>;

/**
 * 🔴 Deadlines are times on the community's own clock, never on the phone's (24 Dec 2026).
 *
 * The server reads what was chosen on that clock, takes a day alone as the end of that day, and
 * sends the stored time back with the community's offset ("2027-07-15T20:00:00+01:00"), so its
 * digits are the ones that were chosen. Converting to or from the phone's zone would give an
 * organiser abroad a different time from everybody else.
 */
function deadlineToShow(stored: string | null | undefined): string {
  const value = (stored ?? '').slice(0, 16).replace(' ', 'T');
  // The last minute of a day is how "that whole day" is stored.
  return value.endsWith('T23:59') ? value.slice(0, 10) : value;
}

/** For comparing two of them: a day alone lasts until its end. */
function lastMoment(deadline: string): string {
  return deadline.includes('T') ? deadline : `${deadline}T23:59`;
}

function splitList(value: string, separator: RegExp): string[] {
  return [...new Set(value.split(separator).map((item) => item.trim()).filter(Boolean))];
}

function NewChallengeScreen({ challengeId }: { challengeId: number }) {
  const { t } = useTranslation(['ideation', 'common']);
  const { tenant } = useTenant();
  const { user } = useAuth();
  const theme = useTheme();
  const bottomInset = useBottomInset();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const isEdit = challengeId > 0;
  const fallback = (isEdit
    ? { pathname: '/(modals)/ideation-detail', params: { id: String(challengeId) } }
    : '/(modals)/ideation') as unknown as Href;

  const saved = useApi(() => getIdeationChallenge(challengeId), [challengeId], { enabled: isEdit });
  const { data: categories } = useApi(() => getIdeationCategories(), []);
  const { data: templates } = useApi(() => getIdeationTemplates(), [], { enabled: !isEdit });

  const [form, setForm] = useState<Form>(EMPTY);
  const [original, setOriginal] = useState<Form | null>(isEdit ? null : EMPTY);
  const [templateId, setTemplateId] = useState('');
  const templateWordsRef = useRef<Partial<TemplateWords>>({});
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const pendingRef = useRef(false);
  const attemptRef = useRef<MutationAttempt | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const errorScroll = useScrollToFirstError<Field>(scrollRef);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Fill the form once. A later reading must never overwrite what is being typed.
  const challenge = saved.data;
  useEffect(() => {
    if (!challenge || original) return;
    const filled: Form = {
      title: memberText(challenge.title),
      description: memberText(challenge.description),
      categoryId: challenge.category_id ?? null,
      tags: (challenge.tags ?? []).join(', '),
      criteria: parseCriteria(challenge.evaluation_criteria).join('\n'),
      prize: memberText(challenge.prize_description),
      submissionDeadline: deadlineToShow(challenge.submission_deadline),
      votingDeadline: deadlineToShow(challenge.voting_deadline),
      maxIdeas: challenge.max_ideas_per_user == null ? '' : String(challenge.max_ideas_per_user),
      status: 'open',
    };
    setForm(filled);
    setOriginal(filled);
  }, [challenge, original]);

  const isDirty = original !== null && (JSON.stringify(form) !== JSON.stringify(original) || photo !== null);
  useUnsavedChangesGuard({
    isDirty,
    isSaving: isSubmitting,
    hasSaved,
    confirm,
    title: t('ideation:create.unsavedTitle'),
    message: t('ideation:create.unsavedMessage'),
    discardLabel: t('ideation:create.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  function change<K extends keyof Form>(key: K, value: Form[K], field?: Field) {
    setForm((current) => ({ ...current, [key]: value }));
    if (field) setErrors((current) => ({ ...current, [field]: undefined }));
  }

  function applyTemplate(template: IdeationTemplate) {
    const words: TemplateWords = {
      title: memberText(template.title),
      description: memberText(template.description),
      categoryId: template.default_category_id ?? null,
      tags: (template.default_tags ?? []).join(', '),
      criteria: parseCriteria(template.evaluation_criteria).join('\n'),
      prize: memberText(template.prize_description),
      maxIdeas: template.max_ideas_per_user ? String(template.max_ideas_per_user) : '',
    };
    // What was typed is never wiped. What an earlier template put there is not typed: left in, it
    // would be published under the name of this one.
    const earlier = templateWordsRef.current;
    templateWordsRef.current = words;
    setForm((current) => {
      const kept = (Object.keys(words) as (keyof TemplateWords)[])
        .filter((key) => current[key] !== EMPTY[key] && current[key] !== earlier[key])
        .map((key) => [key, current[key]]);
      return { ...current, ...words, ...Object.fromEntries(kept) };
    });
    setErrors({});
  }

  const timezone = String(tenant?.settings?.timezone ?? 'UTC');

  function check(): Partial<Record<Field, string>> {
    const next: Partial<Record<Field, string>> = {};
    if (!form.title.trim()) next.title = t('ideation:validation.title_required');
    if (!form.description.trim()) next.description = t('ideation:validation.description_required');
    // Only a time chosen now: an older challenge keeps the dates it had.
    const now = eventIsoToLocalInput(new Date().toISOString(), timezone);
    const hasPassed = (deadline: string, before: string | undefined) => Boolean(deadline) && deadline !== before && lastMoment(deadline) < now;
    if (hasPassed(form.submissionDeadline, original?.submissionDeadline)) next.submission = t('ideation:create.deadlinePast');
    if (hasPassed(form.votingDeadline, original?.votingDeadline)) next.voting = t('ideation:create.deadlinePast');
    else if (form.submissionDeadline && form.votingDeadline && lastMoment(form.votingDeadline) < lastMoment(form.submissionDeadline)) {
      next.voting = t('ideation:create.votingBeforeIdeas');
    }
    const max = form.maxIdeas.trim();
    if (max && !(/^\d+$/.test(max) && Number(max) >= 1 && Number(max) <= 50)) next.maxIdeas = t('ideation:create.validationMaxIdeas');
    return next;
  }

  async function submit() {
    if (pendingRef.current || preparingPhoto || !original) return;
    const problems = check();
    if (Object.keys(problems).length > 0) {
      setErrors(problems);
      errorScroll.reveal(FIELD_ORDER, problems);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      return;
    }
    const payload = {
      title: form.title.trim(),
      description: form.description.trim(),
      category_id: form.categoryId,
      // Cards show the words; an older challenge may have words and no number, which are kept.
      category: categories?.find((item) => item.id === form.categoryId)?.name
        ?? (form.categoryId === (challenge?.category_id ?? null) ? challenge?.category ?? null : null),
      tags: splitList(form.tags, /,/),
      evaluation_criteria: splitList(form.criteria, /\n/),
      prize_description: form.prize.trim() || null,
      submission_deadline: form.submissionDeadline || null,
      voting_deadline: form.votingDeadline || null,
      max_ideas_per_user: form.maxIdeas.trim() ? Number(form.maxIdeas.trim()) : null,
    };

    pendingRef.current = true;
    setIsSubmitting(true);
    let id = challengeId;
    try {
      if (isEdit) {
        await updateIdeationChallenge(challengeId, payload);
      } else {
        const attempt = mutationAttemptFor(attemptRef.current, JSON.stringify([payload, form.status]), 'mobile-challenge-create');
        attemptRef.current = attempt;
        id = (await createIdeationChallenge({ ...payload, status: form.status }, attempt.key)).id;
      }
    } catch (error) {
      // Everything typed stays where it is.
      pendingRef.current = false;
      if (!mountedRef.current) return;
      setIsSubmitting(false);
      showToast({
        title: t(isEdit ? 'ideation:create.saveFailedTitle' : 'ideation:create.failedTitle'),
        description: describeApiError(error, t('ideation:create.failedDescription')),
        variant: 'danger',
      });
      return;
    }

    let photoFailed = false;
    if (photo) {
      try { await uploadIdeationChallengeImage(id, photo); } catch { photoFailed = true; }
    }
    announceIdeationChange({ type: 'challenges-stale' });
    if (!mountedRef.current) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const done = t(isEdit ? 'ideation:toast.challenge_updated' : 'ideation:toast.challenge_created');
    showToast(photoFailed ? { title: done, description: t('ideation:create.photoFailed'), variant: 'warning' } : { title: done, variant: 'success' });
    setHasSaved(true);
    setIsSubmitting(false);
    // After a moment, so the unsaved-changes guard has stood down.
    setTimeout(() => {
      if (!mountedRef.current) return;
      if (isEdit) leavePage(fallback);
      // `replace`: going "back" to a form that has been sent invites sending it twice.
      else router.replace({ pathname: '/(modals)/ideation-detail', params: { id: String(id) } } as unknown as Href);
    }, 0);
  }

  const submitLabel = isSubmitting
    ? t(isEdit ? 'ideation:form.updating' : 'ideation:create.saving')
    : t(isEdit ? 'ideation:form.save' : 'ideation:create.submit');

  // Changing one: the server's answer for this challenge, which also counts the flags the sign-in reply leaves out.
  if (challenge && !(challenge.can_manage ?? mayRunChallenges(user))) return <OrganisersOnly />;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} testID="new-challenge-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t(isEdit ? 'ideation:edit_page.page_title' : 'ideation:create.title')} backLabel={t('common:back')} fallbackHref={fallback} />
      {!original ? (
        isRefusalStatus(saved.errorStatus) ? (
          <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="new-challenge-refused" />
        ) : saved.error ? (
          // Never an empty form over a saved record: saving it would wipe the challenge.
          <View className="flex-1 justify-center" testID="new-challenge-load-failed">
            <EmptyState
              icon="warning-outline"
              title={t('ideation:create.loadFailedTitle')}
              subtitle={saved.error}
              actionLabel={t('common:buttons.retry')}
              onAction={saved.refresh}
            />
          </View>
        ) : <View className="flex-1 items-center justify-center"><LoadingSpinner /></View>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView
            ref={scrollRef}
            testID="new-challenge-scroll"
            contentContainerStyle={{ gap: 20, padding: 16, paddingBottom: 32 }}
            keyboardShouldPersistTaps="handled"
          >
            {templates && templates.length > 0 ? (
              <ChoiceChips
                label={t('ideation:templates.start_from_template')}
                options={templates.map((template) => ({ value: String(template.id), label: template.title }))}
                selected={templateId}
                onSelect={(value) => {
                  setTemplateId(value);
                  const template = templates.find((item) => String(item.id) === value);
                  if (template) applyTemplate(template);
                }}
                testID="challenge-templates"
              />
            ) : null}
            <View ref={errorScroll.anchor('title')} collapsable={false}>
              <Input
                testID="challenge-title"
                label={t('ideation:create.titleLabel')}
                value={form.title}
                onChangeText={(value) => change('title', value, 'title')}
                placeholder={t('ideation:create.titlePlaceholder')}
                maxLength={TITLE_MAX}
                editable={!isSubmitting}
                error={errors.title}
                containerClassName="mb-0"
              />
            </View>
            <View ref={errorScroll.anchor('description')} collapsable={false}>
              <TextArea
                testID="challenge-description"
                label={t('ideation:create.descriptionLabel')}
                value={form.description}
                onChangeText={(value) => change('description', value, 'description')}
                placeholder={t('ideation:create.descriptionPlaceholder')}
                numberOfLines={8}
                inputClassName="h-auto min-h-44"
                editable={!isSubmitting}
                error={errors.description}
                containerClassName=""
              />
            </View>
            <PhotoField
              uri={photo ?? resolveImageUrl(challenge?.cover_image) ?? null}
              onPick={setPhoto}
              onPreparing={setPreparingPhoto}
              onRemove={photo ? () => setPhoto(null) : undefined}
              disabled={isSubmitting}
            />
            {categories && categories.length > 0 ? (
              <ChoiceChips
                label={t('ideation:create.categoryLabel')}
                options={[
                  { value: '', label: t('ideation:create.noCategory') },
                  ...categories.map((category) => ({ value: String(category.id), label: category.name })),
                ]}
                selected={form.categoryId === null ? '' : String(form.categoryId)}
                onSelect={(value) => change('categoryId', value ? Number(value) : null)}
                testID="challenge-category"
              />
            ) : null}
            <View ref={errorScroll.anchor('submission')} collapsable={false}>
              <DeadlineField
                testID="challenge-submission-deadline"
                label={t('ideation:create.submissionDeadlineLabel')}
                value={form.submissionDeadline}
                onChange={(value) => { change('submissionDeadline', value, 'submission'); setErrors((current) => ({ ...current, voting: undefined })); }}
                timezone={timezone}
                disabled={isSubmitting}
                error={errors.submission}
              />
            </View>
            <View ref={errorScroll.anchor('voting')} collapsable={false}>
              <DeadlineField
                testID="challenge-voting-deadline"
                label={t('ideation:create.votingDeadlineLabel')}
                value={form.votingDeadline}
                onChange={(value) => change('votingDeadline', value, 'voting')}
                timezone={timezone}
                firstDay={form.submissionDeadline.slice(0, 10) || undefined}
                disabled={isSubmitting}
                error={errors.voting}
              />
            </View>
            <TextArea
              testID="challenge-criteria"
              label={t('ideation:form.evaluation_criteria_label')}
              value={form.criteria}
              onChangeText={(value) => change('criteria', value)}
              placeholder={t('ideation:form.evaluation_criteria_placeholder')}
              editable={!isSubmitting}
              containerClassName=""
            />
            <Input
              testID="challenge-prize"
              label={t('ideation:create.prizeLabel')}
              value={form.prize}
              onChangeText={(value) => change('prize', value)}
              placeholder={t('ideation:create.prizePlaceholder')}
              editable={!isSubmitting}
              containerClassName="mb-0"
            />
            <View ref={errorScroll.anchor('maxIdeas')} collapsable={false}>
              <Input
                testID="challenge-max-ideas"
                label={t('ideation:create.maxIdeasLabel')}
                value={form.maxIdeas}
                onChangeText={(value) => change('maxIdeas', value, 'maxIdeas')}
                placeholder={t('ideation:create.maxIdeasPlaceholder')}
                keyboardType="number-pad"
                editable={!isSubmitting}
                error={errors.maxIdeas}
                containerClassName="mb-0"
              />
            </View>
            <Input
              testID="challenge-tags"
              label={t('ideation:tags.label')}
              value={form.tags}
              onChangeText={(value) => change('tags', value)}
              helper={t('ideation:create.tagsHelper')}
              autoCapitalize="none"
              editable={!isSubmitting}
              containerClassName="mb-0"
            />
            {isEdit ? null : (
              <View className="gap-2">
                <ChoiceChips
                  label={t('ideation:create.statusLabel')}
                  options={(['open', 'draft'] as const).map((value) => ({ value, label: t(`ideation:create.status.${value}`) }))}
                  selected={form.status}
                  onSelect={(value) => { if (value) change('status', value); }}
                  testID="challenge-status"
                />
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {t(form.status === 'draft' ? 'ideation:create.draftHint' : 'ideation:create.reviewSubtitle')}
                </Text>
              </View>
            )}
          </ScrollView>
          <View
            className="px-4 pt-3"
            style={{ backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.border, paddingBottom: Math.max(12, bottomInset + 8) }}
          >
            <HeroButton
              variant="primary"
              isDisabled={isSubmitting || preparingPhoto}
              accessibilityState={{ busy: isSubmitting, disabled: isSubmitting || preparingPhoto }}
              onPress={() => void submit()}
              testID="challenge-submit"
            >
              {isSubmitting ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{submitLabel}</HeroButton.Label>
            </HeroButton>
          </View>
        </KeyboardAvoidingView>
      )}
      {confirmDialog}
    </SafeAreaView>
  );
}

function OrganisersOnly() {
  const { t } = useTranslation(['ideation', 'common']);
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }} testID="new-challenge-organisers-only">
      <AppTopBar title={t('ideation:create.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/ideation' as Href} />
      <EmptyState
        icon="bulb-outline"
        title={t('ideation:create.organisersTitle')}
        subtitle={t('ideation:create.organisersSubtitle')}
        actionLabel={t('ideation:list.show_all')}
        onAction={() => router.replace('/(modals)/ideation' as Href)}
      />
    </SafeAreaView>
  );
}

function NewChallengeRoute() {
  const { id, mode } = useLocalSearchParams<{ id?: string; mode?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const challengeId = mode === 'edit' ? Number(id ?? 0) || 0 : 0;
  return (
    <ModalErrorBoundary>
      {challengeId > 0 || mayRunChallenges(user)
        ? <NewChallengeScreen key={`${tenant?.id ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${challengeId}`} challengeId={challengeId} />
        : <OrganisersOnly />}
    </ModalErrorBoundary>
  );
}

export default withRouteGate(NewChallengeRoute, 'new-challenge');
