// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, Platform, ScrollView, Text, View, useWindowDimensions, type TextInput } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import PersonPicker, { type PersonRole, type PickedPerson } from '@/components/groupExchanges/PersonPicker';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import FormActionFooter from '@/components/ui/FormActionFooter';
import { FormSection } from '@/components/ui/FormSection';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { SkeletonBox } from '@/components/ui/Skeleton';
import TextArea from '@/components/ui/TextArea';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  createGroupExchange,
  previewGroupExchange,
  type CreateGroupExchangePayload,
  type GroupExchange,
  type GroupExchangePreview,
  type PreviewGroupExchangePayload,
} from '@/lib/api/groupExchanges';
import {
  completeGroupExchangeCreationOperation,
  reserveGroupExchangeCreationOperation,
} from '@/lib/groupExchangeCreationOperation';
import { describeGroupExchangeError, markGroupExchangesChanged } from '@/lib/groupExchanges/presentation';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { onReconnect } from '@/lib/network/reconnectSignal';
import { withAlpha } from '@/lib/utils/color';
import { parseDecimalInput } from '@/lib/utils/decimal';

type Kind = GroupExchange['split_type'];
/** The five kinds, in the order members see them. A new form starts on the first. */
const kinds: Kind[] = ['workshop', 'team', 'equal', 'weighted', 'custom'];

/** A short pause in typing before the server is asked what everyone will earn or pay. */
const PREVIEW_DELAY_MS = 300;
const MIN_TITLE = 3;
/** The database keeps two decimals and cuts a longer title without saying so. */
const MAX_TITLE = 255;
const MAX_WEIGHT = 999.99;

/** What is still to be filled in, rather than something that is wrong: not shown in red. */
const missingSideCodes = ['NO_GIVERS', 'NO_RECEIVERS'];
const unfinishedCodes = [...missingSideCodes, 'HOURS_MISSING'];

type ParticipantDraft = PickedPerson & {
  role: PersonRole;
  hours: string;
  /** Typed for this person, so a change to the figure above the people leaves it alone. */
  hoursTyped: boolean;
  weight: string;
};

function weightIsValid(value: string): boolean {
  const weight = parseDecimalInput(value) ?? 0;
  return weight >= 0.01 && weight <= MAX_WEIGHT;
}

/**
 * Does this kind take the person's own hours? A workshop and a custom exchange do for everyone;
 * a team does for the helpers only (the person helped shares the cost and types nothing);
 * equal and weighted share one total and need no hours at all.
 */
function takesOwnHours(kind: Kind, role: ParticipantDraft['role']): boolean {
  if (kind === 'workshop' || kind === 'custom') return true;
  return kind === 'team' && role === 'provider';
}

/** Does the number typed above the people stand in for each person's hours until they change it? */
function fillsInHours(kind: Kind): boolean {
  return kind === 'workshop' || kind === 'team';
}

function roundHours(value: number): number {
  return Math.round(value * 100) / 100;
}

function NewGroupExchangeRoute() {
  return (
    <ModalErrorBoundary>
      <NewGroupExchangeScreen />
    </ModalErrorBoundary>
  );
}

function NewGroupExchangeScreen() {
  const submittingRef = useRef(false);
  const descriptionRef = useRef<TextInput>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const { t } = useTranslation(['exchanges', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { fontScale } = useWindowDimensions();
  /*
    The bar with Create steps aside while someone types. Above the keyboard it covered the people
    a search had just found, so the search looked as if it had done nothing.
  */
  const [isTyping, setIsTyping] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const viewportRef = useRef<View>(null);
  const pickerRef = useRef<View>(null);
  const scrollOffset = useRef(0);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setIsTyping(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setIsTyping(false));
    return () => { shown.remove(); hidden.remove(); };
  }, []);
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // One number, whose meaning follows the kind: the session length (workshop), the hours each
  // helper spent (team) or the total to share (equal, weighted). A custom exchange has none.
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<Kind>('workshop');
  const [participants, setParticipants] = useState<ParticipantDraft[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [hasSubmitted, setHasSubmitted] = useState(false);
  // What the server said about the numbers on the form. It is only trusted for the exact request
  // it answered: change a figure and it is stale until the next answer arrives.
  const [preview, setPreview] = useState<{ key: string; data: GroupExchangePreview } | null>(null);
  const [previewFailure, setPreviewFailure] = useState<{ key: string; message: string } | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const latestPreviewKeyRef = useRef('');
  const { confirm, confirmDialog } = useConfirm();
  useUnsavedChangesGuard({
    isDirty: Boolean(title.trim() || description.trim() || amount.trim() || participants.length > 0),
    isSaving: isSubmitting,
    hasSaved: hasSubmitted,
    confirm,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  // parseDecimalInput, not parseFloat: parseFloat('1,5') is 1 — silently the wrong
  // number of hours for a comma-locale member (audit 2026-09-05, F06).
  const parsedAmount = useMemo(() => parseDecimalInput(amount) ?? Number.NaN, [amount]);
  const selectedIds = useMemo(() => new Set(participants.map((participant) => participant.user_id)), [participants]);
  const providerCount = participants.filter((participant) => participant.role === 'provider').length;
  const receiverCount = participants.filter((participant) => participant.role === 'receiver').length;

  /*
    The request the server is asked about, and the one sent on create, are built from the same
    place, so what is previewed is exactly what is saved. No split is worked out here: the server
    does the arithmetic for every kind.
  */
  const splitRequest = useMemo<PreviewGroupExchangePayload>(() => {
    // In the order the server saves them: the last person takes the odd hundredth of an hour, and
    // it must be the same person before and after saving.
    const order = (person: ParticipantDraft) => `${person.user_id}:${person.role}`;
    const people = [...participants].sort((a, b) => (order(a) < order(b) ? -1 : 1)).map((participant) => ({
      user_id: participant.user_id,
      role: participant.role,
      hours: takesOwnHours(kind, participant.role) ? roundHours(parseDecimalInput(participant.hours) ?? 0) : 0,
      weight: kind === 'weighted' ? roundHours(parseDecimalInput(participant.weight) ?? 1) : 1,
    }));
    // A custom exchange has no typed total: the total is what the people giving time earn.
    const total = kind === 'custom'
      ? roundHours(people.filter((person) => person.role === 'provider').reduce((sum, person) => sum + person.hours, 0))
      : (Number.isFinite(parsedAmount) ? roundHours(parsedAmount) : 0);
    return { split_type: kind, total_hours: total, participants: people };
  }, [kind, participants, parsedAmount]);
  const splitRequestKey = JSON.stringify(splitRequest);
  latestPreviewKeyRef.current = splitRequestKey;

  useEffect(() => {
    // Nobody added yet: nothing to work out, and Create stays off until someone is.
    if (splitRequest.participants.length === 0) return undefined;
    const key = splitRequestKey;
    const timer = setTimeout(() => {
      previewGroupExchange(splitRequest)
        .then((response) => {
          if (!mountedRef.current || latestPreviewKeyRef.current !== key) return;
          setPreviewFailure(null);
          setPreview({ key, data: response.data });
        })
        .catch((err: unknown) => {
          if (!mountedRef.current || latestPreviewKeyRef.current !== key) return;
          // A refusal says why (too many people, say). A lost connection has nothing to add.
          const refused = err instanceof ApiResponseError && err.status >= 400 && err.status < 500 && err.status !== 429;
          setPreviewFailure({ key, message: refused ? describeApiError(err, t('groupExchanges.summary.error')) : t('groupExchanges.summary.error') });
        });
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
    // splitRequestKey is the serialised splitRequest, so it covers every field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitRequestKey, previewAttempt]);

  const currentPreview = preview && preview.key === splitRequestKey ? preview.data : null;
  const previewFailed = previewFailure?.key === splitRequestKey ? previewFailure.message : null;
  const previewProblem = currentPreview?.problem ?? null;
  const problemIsUnfinished = previewProblem !== null && unfinishedCodes.includes(previewProblem.code);

  function retryPreview() {
    setPreviewFailure(null);
    setPreviewAttempt((attempt) => attempt + 1);
  }
  const retryRef = useRef<(() => void) | null>(null);
  retryRef.current = previewFailed ? retryPreview : null;
  useEffect(() => onReconnect(() => retryRef.current?.()), []);

  /*
    The first thing still missing, in the order of the form. Create was simply grey, with five
    different reasons and none of them given.
  */
  const missing: string | null = (() => {
    if (kind !== 'custom' && !(splitRequest.total_hours > 0)) return t('groupExchanges.create.missing.amount');
    if (title.trim().length < MIN_TITLE) return t('groupExchanges.create.missing.title');
    if (participants.length === 0) return t('groupExchanges.create.missing.people');
    if (providerCount === 0) return t('groupExchanges.create.missing.giver');
    if (receiverCount === 0) return t('groupExchanges.create.missing.receiver');
    // A blank or unreadable share was previewed as a normal share of 1.
    if (kind === 'weighted' && participants.some((participant) => !weightIsValid(participant.weight))) {
      return t('groupExchanges.create.participantWeightInvalid');
    }
    if (previewFailed) return t('groupExchanges.create.missing.hours');
    if (currentPreview === null) return t('groupExchanges.summary.loading');
    if (previewProblem || !(splitRequest.total_hours > 0)) return t('groupExchanges.create.missing.hours');
    return null;
  })();
  const canSubmit = missing === null && !isSubmitting;

  /** A workshop's session length or a team's hours per helper is filled in for each person added. */
  function startingHours(role: ParticipantDraft['role'], forKind: Kind = kind, figure: string = amount): string {
    return fillsInHours(forKind) && takesOwnHours(forKind, role) && (parseDecimalInput(figure) ?? 0) > 0 ? figure : '';
  }

  /** The figure above the people moves everyone except those whose own hours were typed. */
  function changeAmount(value: string) {
    setAmount(value);
    if (!fillsInHours(kind)) return;
    setParticipants((current) => current.map((participant) => (
      takesOwnHours(kind, participant.role) && !participant.hoursTyped ? { ...participant, hours: value } : participant
    )));
  }

  /** Switching kind keeps every person and every figure typed, and fills in the rest again. */
  function changeKind(next: Kind) {
    if (next === kind) return;
    setKind(next);
    if (!fillsInHours(next)) return;
    setParticipants((current) => current.map((participant) => (
      takesOwnHours(next, participant.role) && !participant.hoursTyped
        ? { ...participant, hours: startingHours(participant.role, next) }
        : participant
    )));
  }

  function addParticipant(person: PickedPerson, role: PersonRole) {
    if (selectedIds.has(person.user_id)) return;
    setParticipants((current) => [...current, { ...person, role, hours: startingHours(role), hoursTyped: false, weight: '1' }]);
    // The person appears above the search, where a screen reader is not reading.
    AccessibilityInfo.announceForAccessibility?.(
      `${t('groupExchanges.detail.done.added', { name: person.name })} ${t(`groupExchanges.detail.roles.${role}`)}`,
    );
  }

  function updateParticipant(userId: number, values: Partial<Pick<ParticipantDraft, 'hours' | 'hoursTyped' | 'weight'>>) {
    setParticipants((current) => current.map((participant) => (
      participant.user_id === userId ? { ...participant, ...values } : participant
    )));
  }

  async function handleSubmit() {
    if (!canSubmit || submittingRef.current || !mountedRef.current) return;
    submittingRef.current = true;
    let accepted = false;
    try {
      setIsSubmitting(true);
      const payload: CreateGroupExchangePayload = {
        title: title.trim(),
        description: description.trim() || null,
        split_type: splitRequest.split_type,
        total_hours: splitRequest.total_hours,
        participants: splitRequest.participants,
      };
      const creationOperation = await reserveGroupExchangeCreationOperation(JSON.stringify(payload));
      const response = await createGroupExchange(payload, creationOperation.key);
      await completeGroupExchangeCreationOperation(creationOperation);
      accepted = true;
      markGroupExchangesChanged();
      if (!mountedRef.current) return;
      const id = response.data?.id;
      if (id) {
        setHasSubmitted(true);
        router.replace({ pathname: '/(modals)/group-exchange-detail', params: { id: String(id) } } as unknown as Href);
        return;
      }
      setHasSubmitted(true);
      router.replace('/(modals)/group-exchanges' as Href);
    } catch (err) {
      if (!mountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeGroupExchangeError(err, t, t('groupExchanges.create.error')), variant: 'danger' });
    } finally {
      if (!accepted) submittingRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
    }
  }

  /** With the keyboard up, the people found were drawn underneath it. */
  function bringPeopleIntoView() {
    if (!isTyping) return;
    viewportRef.current?.measureInWindow((_x, top) => {
      pickerRef.current?.measureInWindow((_pickerX, pickerTop) => {
        scrollRef.current?.scrollTo({ y: Math.max(0, scrollOffset.current + pickerTop - top - 8), animated: true });
      });
    });
  }

  const amountLabel = kind === 'workshop' ? t('groupExchanges.create.inputs.sessionHours')
    : kind === 'team' ? t('groupExchanges.create.inputs.teamHours')
      : t('groupExchanges.create.fields.totalHours');
  const amountHint = kind === 'workshop' ? t('groupExchanges.create.inputs.sessionHoursHint')
    : kind === 'team' ? t('groupExchanges.create.inputs.teamHoursHint')
      : undefined;
  // Nobody needs to read that a person earns 0 hours while the figures are still being typed.
  const previewLines = (currentPreview?.lines ?? [])
    .filter((line) => Number(line.hours) > 0)
    .sort((a, b) => Number(a.role === 'receiver') - Number(b.role === 'receiver'));
  const hoursText = (count: number) => t('groupExchanges.hours', { count });

  const renderChosen = (role: PersonRole, heading: string) => {
    const people = participants.filter((participant) => participant.role === role);
    return people.length === 0 ? null : (
      <View className="gap-2">
        <Text className="text-xs font-semibold leading-5" style={{ color: theme.textSecondary }} accessibilityRole="header">{heading}</Text>
        {people.map((participant) => (
          <View key={participant.user_id} className="gap-2 rounded-panel-inner border p-3" style={{ borderColor: theme.borderSubtle }}>
            <View className="flex-row items-center gap-3">
              <Avatar uri={participant.avatar} name={participant.name} size={36} decorative />
              <Text className="min-w-0 flex-1 font-semibold" style={{ color: theme.text }} numberOfLines={fontScale > 1.3 ? undefined : 2}>
                {participant.name}
              </Text>
              <NativePressable
                className="h-12 w-12 items-center justify-center"
                accessibilityLabel={t('groupExchanges.create.removeParticipant', { name: participant.name })}
                feedback="highlight"
                onPress={() => setParticipants((current) => current.filter((item) => item.user_id !== participant.user_id))}
              >
                <Ionicons name="close" size={20} color={theme.textSecondary} />
              </NativePressable>
            </View>
            {takesOwnHours(kind, participant.role) ? (
              <Input
                label={t('groupExchanges.create.fields.participantHours')}
                accessibilityLabel={t('groupExchanges.create.inputs.hoursFor', { name: participant.name })}
                value={participant.hours}
                onChangeText={(value) => updateParticipant(participant.user_id, { hours: value, hoursTyped: value.trim() !== '' })}
                placeholder={t('groupExchanges.create.placeholders.participantHours')}
                keyboardType="decimal-pad"
              />
            ) : null}
            {kind === 'weighted' ? (
              <Input
                label={t('groupExchanges.create.inputs.weight', { name: participant.name })}
                helper={t('groupExchanges.create.inputs.weightHint')}
                error={weightIsValid(participant.weight) ? undefined : t('groupExchanges.create.weightInvalid')}
                value={participant.weight}
                onChangeText={(value) => updateParticipant(participant.user_id, { weight: value })}
                placeholder={t('groupExchanges.create.placeholders.participantWeight')}
                keyboardType="decimal-pad"
              />
            ) : null}
          </View>
        ))}
      </View>
    );
  };

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t('groupExchanges.create.title')} backLabel={t('common:buttons.back')} fallbackHref={'/(modals)/group-exchanges' as Href} />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: theme.bg }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View ref={viewportRef} collapsable={false} style={{ flex: 1 }}>
        <ScrollView
          ref={scrollRef}
          onScroll={(event) => { scrollOffset.current = event.nativeEvent.contentOffset.y; }}
          scrollEventThrottle={16}
          className="flex-1"
          style={{ flex: 1, backgroundColor: theme.bg }}
          contentContainerStyle={{ flexGrow: 1, gap: 12, paddingHorizontal: 16, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
          // A number keypad has no key that puts it away.
          keyboardDismissMode="on-drag"
        >
          <FormSection title={t('groupExchanges.create.kinds.heading')} icon="git-compare-outline">
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('groupExchanges.create.kinds.rule')}</Text>
            <View className="gap-1" accessibilityRole="radiogroup" accessibilityLabel={t('groupExchanges.create.kinds.heading')}>
              {kinds.map((value) => {
                const selected = kind === value;
                return (
                  <NativePressable
                    key={value}
                    className="w-full p-0"
                    accessibilityRole="radio"
                    accessibilityState={{ selected, checked: selected }}
                    accessibilityLabel={t(`groupExchanges.split.${value}`)}
                    onPress={() => changeKind(value)}
                    feedback="highlight"
                  >
                    <View
                      className="min-h-12 flex-row items-center gap-3 rounded-panel-inner px-3 py-2"
                      style={{ backgroundColor: selected ? withAlpha(primary, 0.1) : undefined }}
                    >
                      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={20} color={selected ? primary : theme.textSecondary} />
                      <Text className={`flex-1 text-base ${selected ? 'font-semibold' : ''}`} style={{ color: theme.text }}>
                        {t(`groupExchanges.split.${value}`)}
                      </Text>
                    </View>
                  </NativePressable>
                );
              })}
            </View>
            {/* Only the chosen kind is explained. All five together were two screens long. */}
            <View className="gap-1" accessibilityLiveRegion="polite">
              <Text className="text-sm leading-5" style={{ color: theme.text }}>{t(`groupExchanges.create.kinds.descriptions.${kind}`)}</Text>
              <Text className="text-sm italic leading-5" style={{ color: theme.textSecondary }}>{t(`groupExchanges.create.kinds.examples.${kind}`)}</Text>
            </View>
            {kind === 'custom' ? null : (
              <Input
                label={amountLabel}
                helper={amountHint}
                value={amount}
                onChangeText={changeAmount}
                placeholder={t('groupExchanges.create.placeholders.totalHours')}
                keyboardType="decimal-pad"
              />
            )}
          </FormSection>

          <FormSection title={t('groupExchanges.create.aboutHeading')} icon="create-outline">
            <Input
              label={t('groupExchanges.create.fields.title')}
              value={title}
              onChangeText={setTitle}
              placeholder={t('groupExchanges.create.placeholders.title')}
              autoCapitalize="sentences"
              maxLength={MAX_TITLE}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => descriptionRef.current?.focus()}
            />
            <TextArea
              ref={descriptionRef}
              label={t('groupExchanges.create.fields.description')}
              value={description}
              onChangeText={setDescription}
              placeholder={t('groupExchanges.create.placeholders.description')}
            />
          </FormSection>

          <FormSection title={t('groupExchanges.create.participantsTitle')} icon="people-outline">
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('groupExchanges.create.participantsDescription')}</Text>
            {/* Above the search, so adding someone shows without scrolling past the results. */}
            {renderChosen('provider', t('groupExchanges.create.providers', { count: providerCount }))}
            {renderChosen('receiver', t('groupExchanges.create.receivers', { count: receiverCount }))}
            <View ref={pickerRef} collapsable={false}>
              <PersonPicker viewer={user} excludeIds={selectedIds} onAdd={addParticipant} onFound={bringPeopleIntoView} disabled={isSubmitting} />
            </View>
          </FormSection>

          {participants.length > 0 ? (
            <FormSection title={t('groupExchanges.summary.heading')} icon="swap-horizontal-outline">
              {previewFailed ? (
                <View className="gap-2">
                  <Text className="text-sm leading-5" style={{ color: theme.error }} accessibilityRole="alert">{previewFailed}</Text>
                  <HeroButton size="sm" variant="secondary" onPress={retryPreview}>
                    <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
                  </HeroButton>
                </View>
              ) : currentPreview === null ? (
                // The bar at the bottom already says the hours are being worked out.
                <View className="gap-2">
                  <SkeletonBox width="60%" height={14} />
                  <SkeletonBox width="45%" height={14} />
                </View>
              ) : (
                <View className="gap-1">
                  {previewLines.map((line, index) => (
                    <Text key={`${line.user_id}-${line.role}-${index}`} className="text-sm leading-5" style={{ color: theme.text }}>
                      {t(line.role === 'provider' ? 'groupExchanges.summary.earns' : 'groupExchanges.summary.pays', {
                        // The server sends the viewer their own full name. The form shows first names.
                        name: (line.user_id === user?.id ? user.first_name : null) || line.name || t('groupExchanges.summary.unknownMember'),
                        count: Number(line.hours),
                      })}
                    </Text>
                  ))}
                  {Number(currentPreview.community_fund_hours) > 0 ? (
                    <Text className="text-sm leading-5" style={{ color: theme.text }}>
                      {t('groupExchanges.summary.fund', { count: Number(currentPreview.community_fund_hours) })}
                    </Text>
                  ) : null}
                  {/* The one line that is announced: the whole list was read again after every figure typed. */}
                  <Text className="mt-1 text-xs leading-5" style={{ color: theme.textSecondary }} accessibilityLiveRegion="polite">
                    {Number(currentPreview.totals.to_fund) > 0
                      ? t('groupExchanges.summary.totalsWithFund', {
                          paid: hoursText(Number(currentPreview.totals.paid)),
                          earned: hoursText(Number(currentPreview.totals.earned)),
                          fund: hoursText(Number(currentPreview.totals.to_fund)),
                        })
                      : t('groupExchanges.summary.totals', {
                          paid: hoursText(Number(currentPreview.totals.paid)),
                          earned: hoursText(Number(currentPreview.totals.earned)),
                        })}
                  </Text>
                  {previewProblem && !missingSideCodes.includes(previewProblem.code) ? (
                    <Text
                      className={`text-sm leading-5 ${problemIsUnfinished ? '' : 'font-semibold'}`}
                      style={{ color: problemIsUnfinished ? theme.textSecondary : theme.error }}
                      accessibilityRole={problemIsUnfinished ? undefined : 'alert'}
                    >
                      {previewProblem.message}
                    </Text>
                  ) : null}
                </View>
              )}
            </FormSection>
          ) : null}
        </ScrollView>
        </View>
        {isTyping ? null : <FormActionFooter
          title={t(missing === null ? 'groupExchanges.create.ready' : 'groupExchanges.create.stillNeeded')}
          subtitle={missing ?? t('groupExchanges.create.subtitle')}
          submitLabel={isSubmitting ? t('groupExchanges.create.saving') : t('groupExchanges.create.submit')}
          icon="checkmark-outline"
          isSubmitting={isSubmitting}
          isDisabled={!canSubmit}
          onSubmit={() => { void handleSubmit(); }}
        />}
      </KeyboardAvoidingView>
      {confirmDialog}
    </SafeAreaView>
  );
}

export default withRouteGate(NewGroupExchangeRoute, 'new-group-exchange');
