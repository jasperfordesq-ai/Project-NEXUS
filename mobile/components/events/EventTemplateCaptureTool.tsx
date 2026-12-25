// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { EventSection } from '@/components/events/EventSection';
import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { describeApiError } from '@/lib/api/describeApiError';
import type { CanonicalEvent } from '@/lib/api/events';
import {
  captureEventTemplate,
  previewEventTemplateCapture,
  type MobileEventTemplateCapturePreview,
} from '@/lib/api/eventTemplates';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';

/**
 * Save this event as a reusable template, without leaving the app.
 *
 * 🔴 The gate is `permissions.manage_agenda`, and that is deliberate. The API derives it
 * from `EventPolicy::manageAgenda()`, which returns `EventPolicy::manage()` unchanged —
 * exactly the predicate `EventTemplateFoundationSupport::authorizeManager()` enforces on
 * both `/v2/events/{id}/template-preview` and `/v2/events/{id}/templates`. Gating on
 * `permissions.edit` instead would hide the action on an event awaiting moderation, where
 * capture is in fact permitted; gating on anything broader would show a button that 403s.
 *
 * The API is deliberately two-step: preview reads what would be captured and writes
 * nothing, capture persists the reviewed snapshot. The organiser sees the preview first.
 */
export default function EventTemplateCaptureTool({ event }: { event: CanonicalEvent }) {
  const { t } = useTranslation(['events', 'common', 'event_templates']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { show: showToast } = useAppToast();
  const [preview, setPreview] = useState<MobileEventTemplateCapturePreview | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const previewPendingRef = useRef(false);
  const savePendingRef = useRef(false);
  const isMountedRef = useRef(true);
  // Held across retries so a failed capture replays as the same request, never a duplicate.
  const captureKeyRef = useRef<string | null>(null);

  useEffect(() => () => {
    isMountedRef.current = false;
  }, []);

  async function reviewCapture() {
    if (previewPendingRef.current || savePendingRef.current) return;
    previewPendingRef.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setIsPreviewing(true);
    try {
      const result = await previewEventTemplateCapture(event.id);
      if (!isMountedRef.current) return;
      captureKeyRef.current = `capture-template-${event.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setPreview(result);
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({
        title: t('event_templates:templates.mobile.capturePreviewFailedTitle'),
        description: describeApiError(
          err,
          t('event_templates:templates.mobile.capturePreviewFailedDescription'),
        ),
        variant: 'danger',
      });
    } finally {
      previewPendingRef.current = false;
      if (isMountedRef.current) setIsPreviewing(false);
    }
  }

  function cancelCapture() {
    if (savePendingRef.current) return;
    captureKeyRef.current = null;
    setPreview(null);
  }

  async function saveTemplate() {
    const idempotencyKey = captureKeyRef.current;
    if (!preview || !idempotencyKey || savePendingRef.current || previewPendingRef.current) return;
    savePendingRef.current = true;
    setIsSaving(true);
    try {
      const result = await captureEventTemplate(event.id, idempotencyKey);
      if (!isMountedRef.current) return;
      captureKeyRef.current = null;
      setPreview(null);
      showToast({
        title: t('event_templates:templates.mobile.capturedTitle'),
        description: result.changed
          ? t('event_templates:templates.mobile.capturedDescription')
          : t('event_templates:templates.mobile.captureReplayDescription'),
        variant: 'success',
      });
      router.push('/(modals)/event-templates' as Href);
    } catch (err) {
      if (!isMountedRef.current) return;
      showToast({
        title: t('event_templates:templates.mobile.captureFailedTitle'),
        description: describeApiError(
          err,
          t('event_templates:templates.mobile.captureFailedDescription'),
        ),
        variant: 'danger',
      });
    } finally {
      savePendingRef.current = false;
      if (isMountedRef.current) setIsSaving(false);
    }
  }

  return (
    <EventSection title={t('event_templates:templates.mobile.captureTitle')} icon="bookmark-outline">
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
          {t('event_templates:templates.mobile.captureDescription')}
        </Text>

        {preview ? (
          <View className="gap-2" testID="event-template-capture-preview">
            <Text className="text-base font-semibold" style={{ color: theme.text }}>
              {preview.configuration.title}
            </Text>
            <Text className="text-sm" style={{ color: theme.textMuted }}>
              {t('event_templates:templates.mobile.captureFieldSummary', {
                copied: preview.copied_fields.length,
                skipped: preview.skipped_fields.length,
              })}
            </Text>
            <Text className="text-sm" style={{ color: theme.textMuted }}>
              {t('event_templates:templates.mobile.captureTimezone', {
                timezone: preview.configuration.timezone,
              })}
            </Text>
            {preview.checklist.map((item) => (
              <Text key={item.code} className="text-sm" style={{ color: theme.text }}>
                {t(`event_templates:templates.checks.${item.code}`)}
              </Text>
            ))}
            <HeroButton isDisabled={isSaving} onPress={() => void saveTemplate()} accessibilityState={{ busy: isSaving }}>
              {isSaving ? <Spinner size="sm" /> : <AccentIcon name="bookmark-outline" size={18} />}
              <HeroButton.Label>{t('event_templates:templates.mobile.captureConfirm')}</HeroButton.Label>
            </HeroButton>
            <HeroButton variant="secondary" isDisabled={isSaving} onPress={cancelCapture}>
              <Ionicons name="close-outline" size={18} color={primary} />
              <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
            </HeroButton>
          </View>
        ) : (
          <HeroButton
            variant="secondary"
            isDisabled={isPreviewing}
            onPress={() => void reviewCapture()}
            accessibilityState={{ busy: isPreviewing }}
          >
            {isPreviewing ? <Spinner size="sm" /> : <Ionicons name="bookmark-outline" size={18} color={primary} />}
            <HeroButton.Label>{t('event_templates:templates.mobile.captureButton')}</HeroButton.Label>
          </HeroButton>
        )}
    </EventSection>
  );
}
