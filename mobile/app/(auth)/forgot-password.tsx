// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { contrastText } from '@/lib/utils/color';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Platform, ScrollView, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Alert, Card as HeroCard } from 'heroui-native';

import { forgotPassword } from '@/lib/api/auth';
import { ApiResponseError } from '@/lib/api/client';
import { useJoining } from '@/lib/hooks/useJoining';
import { useTheme } from '@/lib/hooks/useTheme';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';

type ForgotPasswordFormValues = { email: string };

function makeForgotPasswordSchema(t: (key: string) => string) {
  return z.object({
    email: z.string().email(t('errors.validEmail')),
  });
}

/**
 * With `?first=1` it speaks to someone who has never chosen a password: an administrator
 * added them, and their invitation ran out or got lost. "Reset your password" means nothing
 * to them. The request is the same one: the server decides which email to send, and says
 * the same to everybody, so nobody can use it to find out who has an account.
 */
export default function ForgotPasswordScreen() {
  const { t } = useTranslation(['auth', 'common']);
  const isFirstTime = useLocalSearchParams<{ first?: string }>().first === '1';
  const { joining } = useJoining(isFirstTime);
  const router = useRouter();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const schema = useMemo(() => makeForgotPasswordSchema(t), [t]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: '' },
  });

  async function onSubmit(data: ForgotPasswordFormValues) {
    if (submitting.current || !mounted.current) return;
    submitting.current = true;
    setIsLoading(true);
    setSubmitError(null);
    try {
      const response = await forgotPassword(data.email.trim().toLowerCase());
      if (!mounted.current) return;
      if (response.success === false) {
        setSubmitError(response.code === 'RATE_LIMIT_EXCEEDED' ? t('forgotPassword.rateLimited') : response.error ?? t('forgotPassword.genericError'));
        return;
      }
      setIsSubmitted(true);
    } catch (err) {
      if (!mounted.current) return;
      setSubmitError(err instanceof ApiResponseError ? err.message : t('forgotPassword.genericError'));
    } finally {
      submitting.current = false;
      if (mounted.current) setIsLoading(false);
    }
  }

  const submitLabel = t(isFirstTime ? 'forgotPassword.firstSubmit' : 'forgotPassword.submit');

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-background"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}
        className="flex-grow"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View className="flex-1 justify-center px-5 py-10">
          <HeroCard
            testID="forgot-password-card"
            className="overflow-hidden"
            style={{ flexShrink: 0 }}
          >
            <HeroCard.Header className="items-center px-6 pt-8 pb-4">
              <View
                className="mb-4 h-[72px] w-[72px] items-center justify-center rounded-2xl"
                style={{ backgroundColor: isSubmitted ? theme.success : primary }}
              >
                <Ionicons
                  name={isSubmitted ? 'checkmark-outline' : 'mail-outline'}
                  size={32}
                  color={contrastText(isSubmitted ? theme.success : primary)}
                />
              </View>
              <HeroCard.Title className="text-center text-2xl font-bold">
                {isSubmitted
                  ? t('forgotPassword.successTitle')
                  : t(isFirstTime ? 'forgotPassword.firstTitle' : 'forgotPassword.title')}
              </HeroCard.Title>
              <HeroCard.Description className="mt-1 text-center">
                {isSubmitted
                  ? t(isFirstTime ? 'forgotPassword.firstSuccessSubtitle' : 'forgotPassword.successSubtitle')
                  : t(isFirstTime ? 'forgotPassword.firstSubtitle' : 'forgotPassword.subtitle')}
              </HeroCard.Description>
            </HeroCard.Header>

            <HeroCard.Body className="px-6 pb-6">
              {isSubmitted ? (
                <View className="gap-4">
                  <Text className="text-center text-sm leading-5 text-muted-foreground">
                    {t('forgotPassword.helpText')}
                  </Text>
                  <Button variant="outline" fullWidth onPress={() => setIsSubmitted(false)}>
                    {t('forgotPassword.tryAgain')}
                  </Button>
                  <Button fullWidth onPress={() => router.replace('/login')}>
                    {t('forgotPassword.backToLogin')}
                  </Button>
                </View>
              ) : (
                <View className="gap-1">
                  {submitError ? (
                    <Alert status="danger" className="mb-4" accessibilityRole="alert" accessibilityLiveRegion="polite">
                      <Alert.Indicator />
                      <Alert.Content>
                        <Alert.Description className="text-danger">{submitError}</Alert.Description>
                      </Alert.Content>
                    </Alert>
                  ) : null}

                  <Controller
                    control={control}
                    name="email"
                    render={({ field: { onChange, onBlur, value } }) => (
                      <Input
                        label={t('forgotPassword.email')}
                        value={value}
                        onChangeText={(next) => {
                          onChange(next);
                          setSubmitError(null);
                        }}
                        onBlur={onBlur}
                        error={errors.email?.message}
                        placeholder={t('forgotPassword.emailPlaceholder')}
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoComplete="email"
                        returnKeyType="send"
                        onSubmitEditing={isLoading ? undefined : handleSubmit(onSubmit)}
                        leftIcon={<Ionicons name="mail-outline" size={18} color={theme.textMuted} />}
                      />
                    )}
                  />

                  <View className="mt-6 gap-3">
                    <Button onPress={handleSubmit(onSubmit)} isLoading={isLoading} accessibilityLabel={submitLabel} fullWidth>
                      {submitLabel}
                    </Button>
                    <Button variant="ghost" fullWidth onPress={() => router.replace('/login')}>
                      {t('forgotPassword.backToLogin')}
                    </Button>
                  </View>

                  {/* Someone new can end up here too: "first time" is true of them. */}
                  {isFirstTime && joining !== 'closed' ? (
                    <View className="mt-3 items-center gap-2">
                      <Text className="text-center text-sm text-muted-foreground">
                        {t(joining === 'invite_only' ? 'login.haveInviteCode' : 'login.noAccount')}
                      </Text>
                      <Button
                        variant="outline"
                        fullWidth
                        onPress={() => router.replace('/register')}
                        accessibilityLabel={t('login.register')}
                      >
                        {t('login.register')}
                      </Button>
                    </View>
                  ) : null}
                </View>
              )}
            </HeroCard.Body>
          </HeroCard>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
