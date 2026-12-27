// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import { Ionicons } from '@/components/ui/Icon';
import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { applyToJob, getJobDetail, getSavedProfile, type JobVacancy } from '@/lib/api/jobs';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useJobSettings } from '@/lib/jobs/settings';
import { CV_MAX_MB, pickCvFile, type PickedCvFile } from '@/lib/media/pickCvFile';

type SavedProfile = Awaited<ReturnType<typeof getSavedProfile>>;

/**
 * Applying for a job. Mounted for as long as the page is, so what the member wrote is still
 * there when they close the sheet and open it again.
 */
export default function JobApplySheet({ job, visible, isClosed, onClose, onApplied, onSeeApplication }: {
  job: Pick<JobVacancy, 'id' | 'title'>;
  visible: boolean;
  /** Applications closed while the sheet was open: nothing can be sent, and nothing written is lost. */
  isClosed: boolean;
  onClose: () => void;
  onApplied: () => void;
  onSeeApplication: () => void;
}) {
  const { t } = useTranslation(['jobs', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const settings = useJobSettings();
  const { show: showToast } = useAppToast();
  const [message, setMessage] = useState('');
  const [cvFile, setCvFile] = useState<PickedCvFile | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isSent, setIsSent] = useState(false);
  const picking = useRef(false);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const saved = useSavedProfile(visible && settings.savedProfiles);

  const isMissingMessage = settings.coverMessageRequired && !message.trim();
  const messageLabel = t(settings.coverMessageRequired ? 'apply.messageLabel' : 'apply.messageLabelOptional');

  function close() {
    if (sending.current || picking.current) return;
    onClose();
  }

  async function chooseCv() {
    if (sending.current || picking.current) return;
    picking.current = true;
    setIsPicking(true);
    try {
      const result = await pickCvFile();
      if (result.status === 'picked') setCvFile(result.file);
      else if (result.status !== 'cancelled') {
        showToast({
          title: t('common:errors.alertTitle'),
          description: result.status === 'too_large' ? t('apply.cvTooLarge', { maxMb: CV_MAX_MB }) : t('apply.cvUnsupported'),
          variant: 'warning',
        });
      }
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('common:errors.generic')), variant: 'danger' });
    } finally {
      picking.current = false;
      setIsPicking(false);
    }
  }

  async function send() {
    if (isClosed || isMissingMessage || sending.current || picking.current) return;
    sending.current = true;
    setIsSending(true);
    try {
      await applyToJob(job.id, message.trim(), cvFile);
      succeed();
    } catch (err) {
      // 🔴 The application is written in the first second of a request that then spends several
      // more sending two emails, so no answer does NOT mean nothing happened. Telling the member
      // it failed sends them back to be refused as a duplicate. See TIMEOUTS.API_JOB_APPLY.
      const status = err instanceof ApiResponseError ? err.status : null;
      if (status === 409 || (status === 0 && await hasArrived(job.id))) {
        succeed();
        return;
      }
      if (!mounted.current) return;
      showToast({
        title: t('common:errors.alertTitle'),
        description: status === 0 ? t('apply.noAnswerFromServer') : describeApiError(err, t('apply.error')),
        variant: 'danger',
      });
    } finally {
      sending.current = false;
      if (mounted.current) setIsSending(false);
    }
  }

  function succeed() {
    if (!mounted.current) return;
    setIsSent(true);
    onApplied();
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      snapPoints={['72%', '92%']}
      title={t('apply.title', { jobTitle: job.title })}
      scrollable
      footer={isSent ? undefined : (
        <HeroButton
          variant="primary"
          onPress={() => void send()}
          isDisabled={isMissingMessage || isSending || isPicking || isClosed}
          accessibilityState={{ busy: isSending }}
          testID="job-apply-submit"
        >
          {isSending ? <Spinner size="sm" /> : <AccentIcon name="paper-plane-outline" size={17} />}
          <HeroButton.Label>{t('apply.submit')}</HeroButton.Label>
        </HeroButton>
      )}
    >
      {isSent ? (
        <View className="items-center gap-3 px-4 py-8" accessibilityLiveRegion="polite">
          <Ionicons name="checkmark-circle" size={56} color={theme.success} />
          <Text accessibilityRole="header" className="text-center text-xl font-bold" style={{ color: theme.text }}>{t('apply.success')}</Text>
          <Text className="text-center text-base" style={{ color: theme.textSecondary }}>{t('apply.successMessage')}</Text>
          <HeroButton className="mt-3 w-full" variant="primary" onPress={() => { onClose(); onSeeApplication(); }} testID="job-apply-see">
            <HeroButton.Label>{t('detail.seeApplication')}</HeroButton.Label>
          </HeroButton>
          <HeroButton className="w-full" variant="secondary" onPress={close}>
            <HeroButton.Label>{t('common:close')}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : (
        <View className="gap-5 pt-3">
          {isClosed ? (
            <Text className="text-base font-semibold" style={{ color: theme.error }} accessibilityLiveRegion="assertive">
              {t('detail.applicationsClosed')}
            </Text>
          ) : null}

          {/*
            🔴 What will be sent, and what will not. The server does not attach a saved CV, so a
            member who has one is told by name; an application used to arrive with nothing to read.
          */}
          {settings.cvUpload ? (
            <View className="items-start gap-2">
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>{t('apply.cvLabel')}</Text>
              {cvFile ? (
                <View className="flex-row items-center gap-2" testID="job-apply-cv-attached">
                  <Ionicons name="document-attach-outline" size={18} color={primary} />
                  <Text className="min-w-0 flex-1 text-base" style={{ color: theme.text }} numberOfLines={1} ellipsizeMode="middle">{cvFile.name}</Text>
                  <HeroButton size="sm" variant="ghost" style={{ minHeight: 48 }} isDisabled={isSending || isClosed} onPress={() => setCvFile(null)}>
                    <HeroButton.Label>{t('apply.cvRemove')}</HeroButton.Label>
                  </HeroButton>
                </View>
              ) : saved.state === 'error' ? null : (
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} accessibilityLiveRegion="polite">
                  {saved.state === 'loading' ? t('apply.cvProfileLoading')
                    : saved.profile?.cv_filename ? t('apply.cvSavedNotice', { name: saved.profile.cv_filename }) : t('apply.cvNone')}
                </Text>
              )}
              <HeroButton variant="secondary" testID="job-apply-attach-cv" isDisabled={isSending || isPicking || isClosed} onPress={() => void chooseCv()}>
                <Ionicons name="attach-outline" size={18} color={primary} />
                <HeroButton.Label>{t(cvFile ? 'apply.cvReplace' : 'apply.cvAttach')}</HeroButton.Label>
              </HeroButton>
            </View>
          ) : null}

          {saved.state === 'error' ? (
            <View className="items-start gap-2" accessibilityLiveRegion="polite">
              <Text className="text-sm leading-5" style={{ color: theme.error }}>{t('apply.cvProfileError')}</Text>
              <HeroButton size="sm" variant="secondary" style={{ minHeight: 48 }} onPress={() => void saved.retry()}>
                <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
              </HeroButton>
            </View>
          ) : null}

          <View className="gap-2">
            <Text className="text-sm font-semibold" style={{ color: theme.text }}>{messageLabel}</Text>
            {saved.profile?.cover_text ? (
              <HeroButton variant="secondary" className="self-start" onPress={() => setMessage(saved.profile?.cover_text ?? '')} isDisabled={isSending || isClosed}>
                <Ionicons name="document-text-outline" size={18} color={primary} />
                <HeroButton.Label>{t('saved_profile.use')}</HeroButton.Label>
              </HeroButton>
            ) : null}
            <Input
              className="min-h-[140px] text-base"
              style={{ color: theme.text, textAlignVertical: 'top' }}
              placeholder={t('apply.messagePlaceholder')}
              placeholderTextColor={theme.textMuted}
              value={message}
              editable={!isSending && !isClosed}
              onChangeText={setMessage}
              multiline
              numberOfLines={6}
              textAlignVertical="top"
              accessibilityLabel={messageLabel}
            />
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

/** Whether an application whose answer was lost did arrive. No answer here either proves nothing. */
async function hasArrived(jobId: number): Promise<boolean> {
  try {
    return (await getJobDetail(jobId)).data?.has_applied === true;
  } catch {
    return false;
  }
}

/** The CV and cover message the member keeps for jobs, read each time the sheet opens. */
function useSavedProfile(isWanted: boolean) {
  const [profile, setProfile] = useState<SavedProfile>(null);
  const [state, setState] = useState<'loading' | 'loaded' | 'error'>('loaded');
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setState('loading');
    try {
      const answer = await getSavedProfile();
      if (request.current !== id) return;
      setProfile(answer);
      setState('loaded');
    } catch {
      if (request.current !== id) return;
      setProfile(null);
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (!isWanted) return undefined;
    void load();
    return () => { request.current += 1; };
  }, [isWanted, load]);

  return { profile, state, retry: load };
}
