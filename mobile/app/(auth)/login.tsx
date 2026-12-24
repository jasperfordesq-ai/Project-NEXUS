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
import {
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Alert, Card as HeroCard } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';

import * as Haptics from '@/lib/haptics';
import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';
import type { LoginChallenge } from '@/lib/api/auth';
import MfaSignIn from '@/components/auth/MfaSignIn';
import { useAuth } from '@/lib/hooks/useAuth';
import { useJoining } from '@/lib/hooks/useJoining';
import { useTheme } from '@/lib/hooks/useTheme';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';

function makeLoginSchema(t: (key: string) => string) {
  return z.object({
    email: z.string().email(t('errors.validEmail')),
    password: z.string().min(1, t('errors.passwordRequired')),
  });
}

type LoginFormValues = { email: string; password: string };

export default function LoginScreen() {
  const { t } = useTranslation(['auth', 'common']);
  const { login: authLogin } = useAuth();
  const router = useRouter();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const { joining, closedMessage } = useJoining();

  const loginSchema = useMemo(() => makeLoginSchema(t), [t]);

  const {
    control,
    handleSubmit,
    resetField,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const [isLoading, setIsLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function onSubmit(data: LoginFormValues) {
    if (submitting.current || !mounted.current) return;
    submitting.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setIsLoading(true);
    setGlobalError(null);

    try {
      const pending = await authLogin({ email: data.email.trim().toLowerCase(), password: data.password });
      if (!mounted.current) return;
      if (pending) { resetField('password'); setChallenge(pending); return; }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ApiResponseError) {
        setGlobalError(describeApiError(err, t('errors.unableToSignIn')));
      } else {
        setGlobalError(t('errors.unableToSignIn'));
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setIsLoading(false);
    }
  }

  if (challenge) return <MfaSignIn challenge={challenge} onCancel={() => setChallenge(null)} />;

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
        <View
          testID="login-content"
          className="flex-1 justify-center px-5 py-10"
          style={{ width: '100%', maxWidth: 720, alignSelf: 'center' }}
        >
          <HeroCard className="overflow-hidden" style={{ flexShrink: 0 }}>
            <HeroCard.Header className="items-center px-6 pt-8 pb-4">
              <View
                className="w-[72px] h-[72px] rounded-2xl items-center justify-center mb-4"
                style={{ backgroundColor: primary }}
                accessibilityRole="image"
                accessibilityLabel={t('common:appName')}
              >
                <Text className="text-[32px] font-bold" style={{ color: contrastText(primary) }}>N</Text>
              </View>
              <HeroCard.Title className="text-2xl font-bold text-center">
                {t('login.title')}
              </HeroCard.Title>
              <HeroCard.Description className="text-center mt-1">
                {t('login.subtitle')}
              </HeroCard.Description>
            </HeroCard.Header>

            <HeroCard.Body className="px-6 pb-6">
              {globalError ? (
                <Alert
                  status="danger"
                  className="mb-4"
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                >
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Description className="text-danger">{globalError}</Alert.Description>
                  </Alert.Content>
                </Alert>
              ) : null}

              <View className="gap-1">
                <Controller
                  control={control}
                  name="email"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="email-input"
                      label={t('login.email')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.email?.message}
                      placeholder={t('login.emailPlaceholder')}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoComplete="email"
                      returnKeyType="next"
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="password"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="password-input"
                      label={t('login.password')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.password?.message}
                      placeholder={t('login.passwordPlaceholder')}
                      secureTextEntry={!showPassword}
                      autoComplete="password"
                      textContentType="password"
                      returnKeyType="done"
                      onSubmitEditing={isLoading ? undefined : handleSubmit(onSubmit)}
                      rightIcon={
                        <HeroButton
                          isIconOnly
                          size="md"
                          variant="ghost"
                          onPress={() => setShowPassword((p) => !p)}
                          accessibilityLabel={showPassword ? t('login.hidePassword') : t('login.showPassword')}
                        >
                          <Ionicons
                            name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                            size={20}
                            color={theme.textMuted}
                          />
                        </HeroButton>
                      }
                    />
                  )}
                />

                <View className="mt-6">
                  <Button
                    testID="login-submit"
                    onPress={handleSubmit(onSubmit)}
                    isLoading={isLoading}
                    accessibilityLabel={t('login.submit')}
                    fullWidth
                  >
                    {t('login.submit')}
                  </Button>
                </View>

                <Button
                  variant="outline"
                  size="sm"
                  fullWidth
                  onPress={() => router.push('/forgot-password' as never)}
                  accessibilityLabel={t('login.forgotPassword')}
                  className="mt-3.5"
                >
                  {t('login.forgotPassword')}
                </Button>

                {/*
                  Someone an administrator added has an account but has never chosen a
                  password, so "Forgot password?" does not speak to them.
                */}
                <View className="mt-3.5 items-center gap-2">
                  <Text className="text-muted-foreground text-sm text-center">
                    {t('login.firstTime')}
                  </Text>
                  <Button
                    variant="outline"
                    size="sm"
                    fullWidth
                    onPress={() => router.push('/forgot-password?first=1' as never)}
                    accessibilityLabel={t('forgotPassword.firstTitle')}
                  >
                    {t('forgotPassword.firstTitle')}
                  </Button>
                </View>
              </View>
            </HeroCard.Body>

            <HeroCard.Footer className="px-6 pb-6 pt-0">
              <View className="w-full gap-3">
                {/*
                  🔴 A community with registration closed still offered "Create account",
                  and the member could fill in the whole form before the server turned
                  them away. `/v2/auth/registration-info` has always said whether this
                  community is taking members; nothing in the app asked.

                  An "Invite only" community offers it only to people who have a code
                  (joining audit, November 2026). `useJoining` says what happens while the
                  answer is unknown.
                */}
                {joining !== 'closed' ? (
                  <View className="items-center gap-2">
                    <Text className="text-muted-foreground text-sm text-center">
                      {t(joining === 'invite_only' ? 'login.haveInviteCode' : 'login.noAccount')}
                    </Text>
                    <Button
                      variant="outline"
                      fullWidth
                      onPress={() => router.push('/register')}
                      accessibilityLabel={t('login.register')}
                    >
                      {t('login.register')}
                    </Button>
                  </View>
                ) : (
                  <View className="items-center gap-2" testID="login-registration-closed">
                    <Text className="text-muted-foreground text-sm text-center">
                      {closedMessage}
                    </Text>
                  </View>
                )}

                <View className="items-center gap-2">
                  <Text className="text-muted-foreground text-sm text-center">
                    {t('wrongTimebank')}
                  </Text>
                  <Button
                    variant="outline"
                    fullWidth
                    onPress={() => router.push('/select-tenant')}
                    accessibilityLabel={t('switchCommunity')}
                  >
                    {t('switchCommunity')}
                  </Button>
                </View>
              </View>
            </HeroCard.Footer>
          </HeroCard>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
