// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type Href, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Card } from 'heroui-native';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import { FieldErrorText } from '@/components/ui/FormSection';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { Button } from '@/components/ui/NativeButton';
import TextArea from '@/components/ui/TextArea';
import { withRouteGate } from '@/components/withRouteGate';
import { useConfirm } from '@/components/ui/useConfirm';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import { useTheme } from '@/lib/hooks/useTheme';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { dateLocale } from '@/lib/utils/dateLocale';
import {
  createGroupInviteLink,
  getGroupInvites,
  revokeGroupInvite,
  sendGroupEmailInvites,
  type GroupEmailInviteResult,
  type GroupPendingInvite,
} from '@/lib/api/groups';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The parts of the page, top to bottom, that can each show what went wrong in them. */
const PARTS = ['link', 'emails', 'pending'] as const;
type Part = (typeof PARTS)[number];

const uncertain = (error: unknown) => !(error instanceof ApiResponseError) || error.status === 0 || error.status >= 500;

export function parseGroupInviteEmails(value: string): { emails: string[]; invalid: string[] } {
  const candidates = [...new Set(value.split(/[\s,;]+/).map(item => item.trim().toLowerCase()).filter(Boolean))];
  return { emails: candidates.filter(item => EMAIL.test(item)), invalid: candidates.filter(item => !EMAIL.test(item)) };
}

function Workspace({ groupId }: { groupId: number }) {
  const { t } = useTranslation(['groups', 'common']);
  const genericError = t('common:errors.generic');
  const { confirm, confirmDialog } = useConfirm();
  const mounted = useRef(true);
  const actionInFlight = useRef(false);
  const [invites, setInvites] = useState<GroupPendingInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadStatus, setLoadStatus] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [emails, setEmails] = useState('');
  const [message, setMessage] = useState('');
  const [expiry, setExpiry] = useState('14');
  const [errors, setErrors] = useState<Partial<Record<Part, string>>>({});
  const scrollRef = useRef<ScrollView>(null);
  const errorScroll = useScrollToFirstError<Part>(scrollRef);
  const [results, setResults] = useState<GroupEmailInviteResult[]>([]);

  useEffect(() => () => { mounted.current = false; }, []);
  const refresh = useCallback(async () => {
    if (!mounted.current) return;
    setLoading(true); setLoadError(null); setLoadStatus(null);
    try { const next = await getGroupInvites(groupId); if (mounted.current) { setInvites(next); setLoaded(true); } }
    catch (error) {
      if (!mounted.current) return;
      setInvites([]); setLoadError(error instanceof ApiResponseError ? error.message : genericError);
      setLoadStatus(error instanceof ApiResponseError ? error.status : null);
    } finally { if (mounted.current) setLoading(false); }
  }, [genericError, groupId]);
  useEffect(() => { void refresh(); }, [refresh]);

  useUnsavedChangesGuard({
    isDirty: Boolean(emails.trim() || message.trim()),
    isSaving: busy,
    confirm,
    title: t('groups:invite_manage.unsaved_title'),
    message: t('groups:invite_manage.unsaved_message'),
    discardLabel: t('groups:create.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  function showError(part: Part, text: string) {
    setErrors({ [part]: text });
    errorScroll.reveal(PARTS, { [part]: text });
  }

  const reconcileUncertain = async (part: Part, error: unknown) => {
    if (!mounted.current) return;
    showError(part, uncertain(error) ? t('groups:invite_manage.uncertain') : describeApiError(error, genericError));
    if (uncertain(error) || (error instanceof ApiResponseError && isRefusalStatus(error.status))) {
      await refresh();
    }
  };

  const shareInvite = async (part: Part, url: string) => {
    if (!mounted.current) return;
    setErrors({});
    try { await Share.share({ message: url }); }
    catch { if (mounted.current) showError(part, genericError); }
  };

  async function createLink() {
    if (actionInFlight.current) return;
    const days = Number(expiry);
    if (!Number.isInteger(days) || days < 1 || days > 90) { showError('link', t('groups:invite_manage.expiry_error')); return; }
    actionInFlight.current = true; setBusy(true); setErrors({});
    try {
      const invite = await createGroupInviteLink(groupId, days);
      if (!mounted.current) return;
      setInvites(current => [invite, ...current.filter(item => item.id !== invite.id)]);
      if (invite.invite_url) await shareInvite('link', invite.invite_url);
      await refresh();
    } catch (error) { await reconcileUncertain('link', error); }
    finally { actionInFlight.current = false; if (mounted.current) setBusy(false); }
  }

  async function sendEmails() {
    if (actionInFlight.current) return;
    const parsed = parseGroupInviteEmails(emails);
    if (!parsed.emails.length || parsed.invalid.length) { showError('emails', t('groups:invite_manage.email_error')); return; }
    if (parsed.emails.length > 50) { showError('emails', t('groups:invite_manage.email_limit')); return; }
    actionInFlight.current = true; setBusy(true); setErrors({});
    try {
      const response = await sendGroupEmailInvites(groupId, parsed.emails, message);
      if (!mounted.current) return;
      setResults(response); setEmails(''); setMessage(''); await refresh();
    } catch (error) { await reconcileUncertain('emails', error); }
    finally { actionInFlight.current = false; if (mounted.current) setBusy(false); }
  }

  function askRevoke(invite: GroupPendingInvite) {
    confirm({
      title: t('groups:invite_manage.revoke_title'), message: t('groups:invite_manage.revoke_message'),
      confirmLabel: t('groups:invite_manage.revoke'), cancelLabel: t('common:buttons.cancel'), variant: 'danger',
      onConfirm: async () => {
        if (actionInFlight.current) return;
        actionInFlight.current = true; setBusy(true); setErrors({});
        try {
          await revokeGroupInvite(groupId, invite.id);
          if (mounted.current) setInvites(current => current.filter(item => item.id !== invite.id));
        }
        catch (error) { await reconcileUncertain('pending', error); }
        finally { actionInFlight.current = false; if (mounted.current) setBusy(false); }
      },
    });
  }

  if (loading && !loaded) return <LoadingSpinner />;
  if (isRefusalStatus(loadStatus)) return <><EmptyState icon="lock-closed-outline" title={t('groups:invite_manage.access_denied')} />{confirmDialog}</>;
  if (loadError) return <>
    <EmptyState icon="warning-outline" title={t('groups:invite_manage.load_error')} subtitle={loadError} actionLabel={t('common:buttons.retry')} onAction={() => void refresh()} />
    {confirmDialog}
  </>;

  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    <ScrollView ref={scrollRef} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={loading} enabled={!busy} onRefresh={() => void refresh()} />} contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
      <View className="gap-4">
        <View ref={errorScroll.anchor('link')} collapsable={false}><Card><Card.Body className="gap-3 p-4">
          <Text accessibilityRole="header" className="text-lg font-semibold text-foreground">{t('groups:invite_manage.link_title')}</Text>
          <Text className="text-muted-foreground">{t('groups:invite_manage.link_description')}</Text>
          <Input testID="group-invite-expiry" label={t('groups:invite_manage.expiry_label')} error={errors.link} value={expiry} onChangeText={(value) => { setExpiry(value); setErrors({}); }} keyboardType="number-pad" editable={!busy} />
          <Button isDisabled={busy} onPress={() => void createLink()}>{t('groups:invite_manage.create_link')}</Button>
        </Card.Body></Card></View>
        <View ref={errorScroll.anchor('emails')} collapsable={false}><Card><Card.Body className="gap-3 p-4">
          <Text accessibilityRole="header" className="text-lg font-semibold text-foreground">{t('groups:invite_manage.email_title')}</Text>
          <TextArea testID="group-invite-emails" label={t('groups:invite_manage.email_label')} error={errors.emails} value={emails} onChangeText={(value) => { setEmails(value); setErrors({}); }} autoCapitalize="none" keyboardType="email-address" editable={!busy} />
          <TextArea testID="group-invite-message" label={t('groups:invite_manage.message_label')} value={message} onChangeText={setMessage} editable={!busy} maxLength={10000} />
          <Button isDisabled={busy || !emails.trim()} onPress={() => void sendEmails()}>{t('groups:invite_manage.send')}</Button>
          {results.map(result => {
            const status = result.status === 'sent' && result.email_delivered === false ? 'delivery_failed' : result.status;
            return <Text key={`${result.email}:${result.status}`} className="text-foreground">{result.email}: {t(`groups:invite_manage.status.${status}`)}</Text>;
          })}
        </Card.Body></Card></View>
        <View ref={errorScroll.anchor('pending')} collapsable={false} className="gap-3">
          <Text accessibilityRole="header" className="text-lg font-semibold text-foreground">{t('groups:invite_manage.pending_title')}</Text>
          {errors.pending ? <FieldErrorText message={errors.pending} /> : null}
        </View>
        {!invites.length ? <Text className="text-muted-foreground">{t('groups:invite_manage.pending_empty')}</Text> : invites.map(invite => <Card key={invite.id}><Card.Body className="gap-2 p-4">
          <Text className="font-semibold text-foreground">{invite.email ?? t('groups:invite_manage.share_link')}</Text>
          <Text className="text-muted-foreground">{t('groups:invite_manage.expires', { date: new Date(invite.expires_at).toLocaleDateString(dateLocale()) })}</Text>
          {invite.invite_url ? <Button variant="secondary" isDisabled={busy} onPress={() => void shareInvite('pending', invite.invite_url!)}>{t('groups:invite_manage.share')}</Button> : null}
          {invite.capabilities?.can_revoke ? <Button variant="danger" isDisabled={busy} onPress={() => askRevoke(invite)}>{t('groups:invite_manage.revoke')}</Button> : null}
        </Card.Body></Card>)}
      </View>
    </ScrollView>{confirmDialog}
  </KeyboardAvoidingView>;
}

function Screen() {
  const theme = useTheme();
  const { t } = useTranslation(['groups', 'common']);
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const groupId = typeof id === 'string' && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) ? Number(id) : 0;
  return <ModalErrorBoundary><SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }} className="bg-background">
    <AppTopBar title={t('groups:invite_manage.title')} backLabel={t('common:back')} fallbackHref={{ pathname: '/(modals)/group-detail', params: { id: String(groupId) } } as Href} />
    {groupId ? <Workspace groupId={groupId} /> : <EmptyState icon="warning-outline" title={t('groups:invite_manage.invalid_group')} />}
  </SafeAreaView></ModalErrorBoundary>;
}

export default withRouteGate(Screen, 'group-invitations');
