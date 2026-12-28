// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import * as Haptics from '@/lib/haptics';
import { Card as HeroCard, Description, Text } from 'heroui-native';

import { useTranslation } from 'react-i18next';

import { updatePassword } from '@/lib/api/profile';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import { useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { useHasPassword } from '@/lib/hooks/useHasPassword';
import { useTheme } from '@/lib/hooks/useTheme';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import FormActionFooter from '@/components/ui/FormActionFooter';
import Input from '@/components/ui/Input';
import NoPasswordCard from '@/components/settings/NoPasswordCard';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';

function ChangePasswordScreenInner() {
  const { t } = useTranslation(['settings', 'common']);
  const hasPassword = useHasPassword();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { endSessionLocally, captureSessionGuard } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const submitInFlightRef = useRef(false);
  const isMountedRef = useRef(true);
  const [fieldErrors, setFieldErrors] = useState<{
    currentPassword?: string;
    newPassword?: string;
    confirmPassword?: string;
  }>({});

  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  async function handleSubmit() {
    if (!isMountedRef.current || submitInFlightRef.current) return;
    const errors: typeof fieldErrors = {};
    if (!currentPassword.trim()) {
      errors.currentPassword = t('password.validation.currentRequired');
    }
    if (!newPassword.trim()) {
      errors.newPassword = t('password.validation.newRequired');
    } else if (newPassword.length < 12) {
      errors.newPassword = t('password.validation.tooShort');
    }
    if (newPassword.trim() && newPassword !== confirmPassword) {
      errors.confirmPassword = t('password.validation.mismatch');
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    submitInFlightRef.current = true;
    const isCurrentSession = captureSessionGuard();
    setFieldErrors({});

    setIsLoading(true);
    try {
      await updatePassword({
        current_password: currentPassword,
        new_password: newPassword,
        new_password_confirmation: confirmPassword,
      });
      if (!isCurrentSession()) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      await endSessionLocally({
        title: t('password.success'),
        description: t('password.successSignIn'),
        variant: 'success',
      });
    } catch (err: unknown) {
      if (!isCurrentSession()) return;
      if (err instanceof ApiResponseError && err.status === 0) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        await endSessionLocally({
          title: t('password.unconfirmedTitle'),
          description: t('password.unconfirmedMessage'),
          variant: 'warning',
        });
        return;
      }
      if (!isMountedRef.current) return;
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      const message =
        describeApiError(err, t('password.changeError'));
      showToast({ title: t('common:errors.generic'), description: message, variant: 'danger' });
    } finally {
      submitInFlightRef.current = false;
      if (isMountedRef.current) setIsLoading(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      <AppTopBar title={t('password.title')} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/settings" />
      {hasPassword === false ? (
        <ScrollView contentContainerStyle={{ padding: 16 }}><NoPasswordCard /></ScrollView>
      ) : (
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 64 : 0}
      >
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingBottom: 120, gap: 12 }}
          keyboardShouldPersistTaps="handled"
        >

          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-4 p-4">
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('password.hint')}</Text>
              <PasswordField
                autoComplete="current-password"
                label={t('password.currentLabel')}
                placeholder={t('password.currentPlaceholder')}
                value={currentPassword}
                onChangeText={(v) => { setCurrentPassword(v); setFieldErrors((e) => ({ ...e, currentPassword: undefined })); }}
                error={fieldErrors.currentPassword}
                editable={!isLoading}
                theme={theme}
              />
              <PasswordField
                autoComplete="new-password"
                label={t('password.newLabel')}
                placeholder={t('password.newPlaceholder')}
                value={newPassword}
                onChangeText={(v) => { setNewPassword(v); setFieldErrors((e) => ({ ...e, newPassword: undefined })); }}
                error={fieldErrors.newPassword}
                helper={t('password.newHint')}
                editable={!isLoading}
                theme={theme}
              />
              <PasswordField
                autoComplete="new-password"
                label={t('password.confirmLabel')}
                placeholder={t('password.confirmPlaceholder')}
                value={confirmPassword}
                onChangeText={(v) => { setConfirmPassword(v); setFieldErrors((e) => ({ ...e, confirmPassword: undefined })); }}
                error={fieldErrors.confirmPassword}
                editable={!isLoading}
                theme={theme}
              />
            </HeroCard.Body>
          </HeroCard>
        </ScrollView>
        <FormActionFooter
          title={t('password.reviewTitle')}
          subtitle={
            !currentPassword || !newPassword || !confirmPassword
              ? t('password.footerMissing')
              : newPassword !== confirmPassword
                ? t('password.footerMismatch')
                : t('password.reviewSubtitle')
          }
          submitLabel={isLoading ? t('password.saving') : t('password.save')}
          secondaryLabel={t('common:buttons.cancel')}
          isSubmitting={isLoading}
          onSubmit={() => void handleSubmit()}
          onSecondary={() => router.back()}
        />
      </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

function PasswordField({
  label,
  value,
  placeholder,
  onChangeText,
  error,
  helper,
  editable,
  autoComplete,
  theme,
}: {
  label: string;
  value: string;
  placeholder: string;
  onChangeText: (value: string) => void;
  error?: string;
  helper?: string;
  editable: boolean;
  autoComplete: 'current-password' | 'new-password';
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <View className="gap-1.5">
      <Input
        label={label}
        error={error}
        style={{ color: theme.text }}
        placeholder={placeholder}
        placeholderTextColor={theme.textMuted}
        secureTextEntry
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect={false}
        value={value}
        onChangeText={onChangeText}
        accessibilityLabel={label}
        editable={editable}
      />
      {helper ? (
        <Description isInvalid={!!error} hideOnInvalid className="text-xs">{helper}</Description>
      ) : null}
    </View>
  );
}

export default function ChangePasswordScreen() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`}>
      <ChangePasswordScreenInner />
    </ModalErrorBoundary>
  );
}
