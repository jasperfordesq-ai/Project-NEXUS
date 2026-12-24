// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { contrastText } from '@/lib/utils/color';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Alert, Card as HeroCard, Spinner } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import * as Haptics from '@/lib/haptics';

import { getRegistrationResult, register as apiRegister, resendVerificationByEmail, type LoginUser, type MfaSession, type RegisterResult } from '@/lib/api/auth';
import { describeApiError } from '@/lib/api/describeApiError';
import { ApiResponseError } from '@/lib/api/client';
import { useAuth } from '@/lib/hooks/useAuth';
import { tidyInviteCode, useInviteCodeCheck } from '@/lib/hooks/useInviteCodeCheck';
import { useJoining } from '@/lib/hooks/useJoining';
import { useTheme } from '@/lib/hooks/useTheme';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import InvitedByEmail from '@/components/auth/InvitedByEmail';
import Button from '@/components/ui/Button';
import Checkbox from '@/components/ui/Checkbox';
import Input from '@/components/ui/Input';
import { useConfirm } from '@/components/ui/useConfirm';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';

function makeRegisterSchema(t: (key: string) => string) {
  const phoneRegex = /^\+?\d{7,15}$/;

  return z
    .object({
      // No rule here: only the server knows whether a code works. See useInviteCodeCheck.
      inviteCode: z.string(),
      firstName: z.string().min(1, t('errors.firstNameRequired')),
      lastName: z.string().min(1, t('errors.lastNameRequired')),
      phone: z
        .string()
        .min(1, t('errors.phoneRequired'))
        .refine((value) => phoneRegex.test(value.replace(/[\s\-().]/g, '')), t('errors.phoneInvalid')),
      location: z.string().min(1, t('errors.locationRequired')),
      email: z.string().email(t('errors.validEmail')),
      password: z
        .string()
        .min(12, t('errors.weakPassword')),
      passwordConfirm: z.string().min(1, t('errors.confirmPasswordRequired')),
      termsAccepted: z.boolean().refine((value) => value, t('errors.termsRequired')),
    })
    .refine((d) => d.password === d.passwordConfirm, {
      message: t('errors.passwordMismatch'),
      path: ['passwordConfirm'],
    });
}

type RegisterFormValues = {
  inviteCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  location: string;
  email: string;
  password: string;
  passwordConfirm: string;
  termsAccepted: boolean;
};

function hasAuthSession(result: RegisterResult): result is RegisterResult & {
  user: LoginUser;
  refresh_token: string;
} {
  return !!(result.access_token ?? result.token)
    && !!result.refresh_token
    && !!result.user
    && 'tenant_id' in result.user;
}

export default function RegisterScreen() {
  const { t } = useTranslation(['auth', 'common']);
  const { completeMfa: completeSession, captureSessionGuard } = useAuth();
  const authRouter = useRouter();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [formStartedAt] = useState(() => Date.now());

  const registerSchema = useMemo(() => makeRegisterSchema(t), [t]);

  const {
    control,
    getValues,
    handleSubmit,
    setError,
    formState: { errors, isDirty },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema) as Resolver<RegisterFormValues>,
    defaultValues: {
      inviteCode: '',
      firstName: '',
      lastName: '',
      phone: '',
      location: '',
      email: '',
      password: '',
      passwordConfirm: '',
      termsAccepted: false,
    },
  });

  /*
    🔴 An "Invite only" community refuses a sign-up without a working code, and this form had
    no box for one: a person filled in all of it and was turned away at the very end (joining
    audit, November 2026). The code comes first, and "Create account" waits for it.
  */
  const { joining, closedMessage } = useJoining();
  const [serverAskedForCode, setServerAskedForCode] = useState(false);
  const needsCode = joining === 'invite_only' || serverAskedForCode;
  const codeCheck = useInviteCodeCheck();
  const waitingForCode = needsCode && codeCheck.state !== 'works';

  const { check } = codeCheck;
  const checkInviteCode = useCallback(async () => {
    const answer = await check(getValues('inviteCode'));
    // The answer arrives after the person has moved on to another box.
    if (answer) AccessibilityInfo.announceForAccessibility(t(`register.inviteCodeAnswer.${answer}`));
  }, [check, getValues, t]);

  // Leaving the box checks the code, but Android's back gesture hides the keyboard without
  // leaving the box. Each code is asked about once, so listening for both costs nothing.
  useEffect(() => {
    const hidden = Keyboard.addListener('keyboardDidHide', () => void checkInviteCode());
    return () => hidden.remove();
  }, [checkInviteCode]);

  const [isLoading, setIsLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const submitting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  /*
    🔴 A validation failure the server blamed on ONE input was shown as a banner at the top
    of a form taller than the screen. The member had to work out for themselves which of
    eight fields it meant. When the API names the input, put the message ON it.

    🔴 THE SERVER ONLY EVER SENDS ONE, AND USUALLY NAMES NO FIELD AT ALL.
    `RegistrationService` ends its validation with `$validator->errors()->first()` and
    `RegistrationController::register` passes `null` as the field. So today this mapping
    fires only for the refusals that do name one, and everything else keeps the banner —
    which is why the banner stays. Filling in three bad fields and being told about one of
    them, with no clue which, needs the API to answer with every failure and its field.
    Written up in mobile/docs/CURRENT_MOBILE_PRODUCTION_STATUS.md.
  */
  const FIELD_BY_API_NAME: Record<string, keyof RegisterFormValues> = {
    first_name: 'firstName',
    firstName: 'firstName',
    last_name: 'lastName',
    lastName: 'lastName',
    phone: 'phone',
    phone_number: 'phone',
    location: 'location',
    email: 'email',
    password: 'password',
    password_confirmation: 'passwordConfirm',
    passwordConfirm: 'passwordConfirm',
    terms_accepted: 'termsAccepted',
    terms: 'termsAccepted',
    invite_code: 'inviteCode',
  };

  /**
   * 🔴 An error the member cannot see is an error they did not get.
   *
   * This form is taller than the screen, and the failure banner renders at the TOP of it —
   * so a member who has just pressed "Create account" at the bottom sees absolutely nothing
   * happen. Measured on a device on 2026-08-22 with a genuinely undeliverable email address:
   * the server answered 422 with a clear, helpful message, the banner rendered it correctly,
   * and it was two screens above where the member was looking. Registration is the first
   * thing anyone does, so a silent failure here loses the member entirely.
   *
   * Scrolling to the banner is the whole fix. `accessibilityLiveRegion` already announces it
   * to a screen reader; this is the sighted equivalent.
   */
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (globalError) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [globalError]);
  const [pendingMessage, setPendingMessage] = useState<string | null>(null);
  /*
    🔴 "Check your email" with nothing but a Sign in button was a dead end. Sign in
    cannot work until the address is verified, so a member whose email went to spam,
    bounced, or simply never arrived had no route forward from inside the app at all —
    and no way to notice they had typed the address wrong. The endpoint
    (`/auth/resend-verification-by-email`) has existed the whole time and had no
    caller. Audit 2026-09-07, fixed 2026-09-08.

    The address is kept from the form so the member does not have to retype it, and
    the button reports only that a message was sent — the endpoint deliberately answers
    identically whether or not the address is registered, so that nobody can use it to
    discover who is a member.
  */
  const [pendingEmail, setPendingEmail] = useState('');
  const [isResending, setIsResending] = useState(false);
  const resendPending = useRef(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  async function resendVerification() {
    if (resendPending.current || !mounted.current || !pendingEmail) return;
    resendPending.current = true;
    setIsResending(true);
    setResendError(null);
    setResendNotice(null);
    try {
      await resendVerificationByEmail(pendingEmail);
      if (mounted.current) setResendNotice(t('register.resendSent'));
    } catch (err) {
      if (mounted.current) setResendError(describeApiError(err, t('register.resendFailed')));
    } finally {
      resendPending.current = false;
      if (mounted.current) setIsResending(false);
    }
  }
  // Set the moment the server has created the account, so the guard below stands down
  // BEFORE the redirect home. Without it a community that signs members in at
  // registration got "Discard your registration?" for an account that already existed
  // (audit 2026-09-07, A/F-02). Same pattern as new-post.tsx.
  const [registered, setRegistered] = useState(false);
  const { confirm, confirmDialog } = useConfirm();
  // Eight fields of typing should not vanish on a stray Back or swipe (audit 2026-09-05).
  useUnsavedChangesGuard({
    isDirty,
    isSaving: isLoading,
    hasSaved: Boolean(pendingMessage) || registered,
    confirm,
    title: t('register.unsavedTitle'),
    message: t('register.unsavedMessage'),
    discardLabel: t('register.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  async function onSubmit(data: RegisterFormValues) {
    if (submitting.current || !mounted.current) return;
    submitting.current = true;
    const isCurrentSession = captureSessionGuard();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setIsLoading(true);
    setGlobalError(null);
    let sessionPersistenceFailed = false;

    try {
      const response = await apiRegister({
        first_name: data.firstName.trim(),
        last_name: data.lastName.trim(),
        phone: data.phone.trim(),
        location: data.location.trim(),
        email: data.email.trim().toLowerCase(),
        password: data.password,
        password_confirmation: data.passwordConfirm,
        terms_accepted: data.termsAccepted,
        form_started_at: formStartedAt,
        ...(needsCode ? { invite_code: tidyInviteCode(data.inviteCode) } : {}),
      });
      // The server may have created the account, but a departed form or a newer
      // session decision must not be replaced by this delayed response.
      if (!mounted.current || !isCurrentSession()) return;
      const result = getRegistrationResult(response);

      if (!hasAuthSession(result)) {
        setPendingEmail(data.email.trim().toLowerCase());
        setPendingMessage(result.message ?? t('register.successDefaultMessage'));
        return;
      }

      const session: MfaSession = {
        success: true,
        access_token: result.access_token ?? result.token ?? '',
        refresh_token: result.refresh_token,
        token_type: result.token_type ?? 'Bearer',
        expires_in: result.expires_in ?? 0,
        user: result.user,
      };
      // Account creation has succeeded. Release the unsaved-form guard before
      // the provider completes persistence, community adoption and navigation.
      setRegistered(true);
      try {
        await completeSession(session);
      } catch (error) {
        sessionPersistenceFailed = true;
        throw error;
      }
    } catch (err) {
      if (!mounted.current || (!sessionPersistenceFailed && !isCurrentSession())) return;
      /**
       * 🔴 A timeout on THIS request must not claim the account was not created.
       *
       * Measured on a device 2026-08-22: the server created the account (`users` row 900019)
       * and the app said "Request timed out. Please check your connection." A member who
       * believes that and taps Create account again is told the address is already taken,
       * on their first ever interaction with the platform. The timeout itself is now much
       * longer (TIMEOUTS.API_REGISTER), but a slow network can still trip it, so the message
       * has to stay honest about what it does and does not know.
       *
       * `status === 0` is what the client uses for "never got an answer" (timeout or network),
       * as opposed to a real HTTP status the server chose.
       */
      if (sessionPersistenceFailed) {
        setGlobalError(t('register.sessionSaveFailed'));
      } else if (err instanceof ApiResponseError && err.status === 0) {
        setGlobalError(t('register.noAnswerFromServer'));
      } else if (err instanceof ApiResponseError) {
        const named = err.field ? FIELD_BY_API_NAME[err.field] : undefined;
        if (named) {
          setError(named, { type: 'server', message: err.message });
          if (named === 'inviteCode') {
            // The server has the last word. The code may have been used up since it was
            // checked, and this may be the first we hear that one is needed at all.
            setServerAskedForCode(true);
            codeCheck.refuse();
          }
          // Still the banner as well: the field may be off-screen, and this form is taller
          // than the screen — which is the whole reason the banner scrolls into view.
        }
        setGlobalError(err.message);
      } else {
        setGlobalError(t('errors.unableToRegister'));
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setIsLoading(false);
    }
  }

  const EyeToggle = ({ show, onToggle }: { show: boolean; onToggle: () => void }) => (
    <HeroButton
      isIconOnly
      size="md"
      variant="ghost"
      onPress={onToggle}
      accessibilityLabel={t('register.togglePassword')}
    >
      <Ionicons
        name={show ? 'eye-off-outline' : 'eye-outline'}
        size={20}
        color={theme.textMuted}
      />
    </HeroButton>
  );

  if (pendingMessage) {
    return (
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}
        className="flex-1 bg-background"
      >
        <View className="px-5 py-10">
          <HeroCard className="overflow-hidden" style={{ flexShrink: 0 }}>
            <HeroCard.Header className="items-center px-6 pt-8 pb-4">
              <View
                className="w-[72px] h-[72px] rounded-2xl items-center justify-center mb-4"
                style={{ backgroundColor: primary }}
                accessibilityRole="image"
                accessibilityLabel={t('register.successTitle')}
              >
                <Ionicons name="mail-unread-outline" size={30} color={contrastText(primary)} />
              </View>
              <HeroCard.Title className="text-2xl font-bold text-center">
                {t('register.successTitle')}
              </HeroCard.Title>
              <HeroCard.Description className="text-center mt-1">
                {t('register.successSubtitle')}
              </HeroCard.Description>
            </HeroCard.Header>
            <HeroCard.Body className="px-6 pb-6">
              <Alert status="success" accessibilityRole="alert">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description>{pendingMessage}</Alert.Description>
                </Alert.Content>
              </Alert>
              {resendNotice ? (
                <Alert status="success" accessibilityRole="alert" className="mt-4">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Description>{resendNotice}</Alert.Description>
                  </Alert.Content>
                </Alert>
              ) : null}
              {resendError ? (
                <Alert status="danger" accessibilityRole="alert" className="mt-4">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Description>{resendError}</Alert.Description>
                  </Alert.Content>
                </Alert>
              ) : null}

              <View className="mt-6 gap-3">
                <Text className="text-muted-foreground text-sm text-center">
                  {t('register.resendPrompt')}
                </Text>
                <Button
                  variant="outline"
                  fullWidth
                  disabled={isResending}
                  isLoading={isResending}
                  onPress={() => void resendVerification()}
                  accessibilityLabel={t('register.resendAction')}
                  testID="register-resend-verification"
                >
                  {isResending ? t('register.resendSending') : t('register.resendAction')}
                </Button>
                <Button
                  variant="outline"
                  fullWidth
                  onPress={() => authRouter.replace('/login')}
                  accessibilityLabel={t('register.signIn')}
                >
                  {t('register.signIn')}
                </Button>
              </View>
            </HeroCard.Body>
          </HeroCard>
        </View>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView
      className="flex-1 bg-background"
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}
        className="flex-grow"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View className="px-5 py-10">
          <HeroCard className="overflow-hidden" style={{ flexShrink: 0 }}>
            <HeroCard.Header className="items-center px-6 pt-8 pb-4">
              <View
                className="w-[72px] h-[72px] rounded-2xl items-center justify-center mb-4"
                style={{ backgroundColor: primary }}
                accessibilityRole="image"
                accessibilityLabel={t('common:appName')}
              >
                <Ionicons name="person-add-outline" size={30} color={contrastText(primary)} />
              </View>
              <HeroCard.Title className="text-2xl font-bold text-center">
                {t('register.title')}
              </HeroCard.Title>
              <HeroCard.Description className="text-center mt-1">
                {joining === 'closed' ? closedMessage : t('register.subtitle')}
              </HeroCard.Description>
            </HeroCard.Header>

            {joining === 'closed' ? null : <HeroCard.Body className="px-6 pb-6">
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

              {needsCode ? <InvitedByEmail needsCode /> : null}

              <View className="gap-1">
                {needsCode ? (
                  <Controller
                    control={control}
                    name="inviteCode"
                    render={({ field: { onChange, onBlur, value } }) => (
                      <Input
                        testID="register-invite-code"
                        label={t('register.inviteCode')}
                        value={value}
                        onChangeText={(next) => {
                          onChange(next);
                          codeCheck.forget();
                          // The banner was about the code that has just been changed.
                          if (errors.inviteCode) setGlobalError(null);
                        }}
                        onBlur={() => {
                          onBlur();
                          void checkInviteCode();
                        }}
                        error={errors.inviteCode?.message
                          ?? (codeCheck.state === 'refused' || codeCheck.state === 'unknown'
                            ? t(`register.inviteCodeAnswer.${codeCheck.state}`)
                            : undefined)}
                        helper={codeCheck.state === 'works'
                          ? t('register.inviteCodeAnswer.works')
                          : t('register.inviteCodeHelp')}
                        placeholder={t('register.inviteCodePlaceholder')}
                        autoCapitalize="characters"
                        autoComplete="off"
                        autoCorrect={false}
                        returnKeyType="next"
                        rightIcon={codeCheck.state === 'checking'
                          ? <Spinner size="sm" />
                          : codeCheck.state === 'works'
                            ? <Ionicons name="checkmark-circle" size={20} color={theme.success} />
                            : undefined}
                      />
                    )}
                  />
                ) : null}
                {needsCode && codeCheck.state === 'unknown' ? (
                  <Button variant="outline" size="sm" fullWidth className="mb-3" onPress={() => void checkInviteCode()}>
                    {t('common:buttons.retry')}
                  </Button>
                ) : null}

                <Controller
                  control={control}
                  name="firstName"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="register-first-name"
                      label={t('register.firstName')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.firstName?.message}
                      placeholder={t('register.firstNamePlaceholder')}
                      autoCapitalize="words"
                      returnKeyType="next"
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="lastName"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="register-last-name"
                      label={t('register.lastName')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.lastName?.message}
                      placeholder={t('register.lastNamePlaceholder')}
                      autoCapitalize="words"
                      returnKeyType="next"
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="phone"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="register-phone"
                      label={t('register.phone')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.phone?.message}
                      placeholder={t('register.phonePlaceholder')}
                      keyboardType="phone-pad"
                      autoComplete="tel"
                      returnKeyType="next"
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="location"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="register-location"
                      label={t('register.location')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.location?.message}
                      placeholder={t('register.locationPlaceholder')}
                      autoComplete="address-line1"
                      returnKeyType="next"
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="email"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="register-email"
                      label={t('register.email')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.email?.message}
                      placeholder={t('register.emailPlaceholder')}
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
                      testID="register-password"
                      label={t('register.password')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.password?.message}
                      helper={t('register.passwordPlaceholder')}
                      secureTextEntry={!showPassword}
                      autoComplete="new-password"
                      textContentType="newPassword"
                      returnKeyType="next"
                      rightIcon={
                        <EyeToggle
                          show={showPassword}
                          onToggle={() => setShowPassword((p) => !p)}
                        />
                      }
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="passwordConfirm"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <Input
                      testID="register-confirm-password"
                      label={t('register.confirmPassword')}
                      value={value}
                      onChangeText={onChange}
                      onBlur={onBlur}
                      error={errors.passwordConfirm?.message}
                      placeholder={t('register.confirmPasswordPlaceholder')}
                      secureTextEntry={!showConfirmPassword}
                      autoComplete="new-password"
                      textContentType="newPassword"
                      returnKeyType="done"
                      onSubmitEditing={isLoading || waitingForCode ? undefined : handleSubmit(onSubmit)}
                      rightIcon={
                        <EyeToggle
                          show={showConfirmPassword}
                          onToggle={() => setShowConfirmPassword((p) => !p)}
                        />
                      }
                    />
                  )}
                />

                <Controller
                  control={control}
                  name="termsAccepted"
                  render={({ field: { onChange, value } }) => (
                    <View className="mt-2 gap-1.5">
                      <Checkbox
                        testID="register-terms"
                        accessibilityLabel={t('register.termsAccepted')}
                        checked={value}
                        onPress={() => onChange(!value)}
                        label={t('register.termsAccepted')}
                      />
                      {errors.termsAccepted?.message ? (
                        <Text className="text-xs text-danger">{errors.termsAccepted.message}</Text>
                      ) : null}
                    </View>
                  )}
                />

                <View className="mt-6 gap-2">
                  <Button onPress={handleSubmit(onSubmit)} isLoading={isLoading} disabled={waitingForCode} accessibilityLabel={t('register.submit')} fullWidth>
                    {t('register.submit')}
                  </Button>
                  {waitingForCode ? (
                    <Text className="text-muted-foreground text-sm text-center">
                      {t('register.inviteCodeNeeded')}
                    </Text>
                  ) : null}
                </View>
              </View>
            </HeroCard.Body>}

            <HeroCard.Footer className="px-6 pb-6 pt-0">
              <View className="w-full items-center gap-2">
                <Text className="text-muted-foreground text-sm text-center">
                  {t('register.hasAccount')}
                </Text>
                <Button
                  variant="outline"
                  fullWidth
                  onPress={() => authRouter.push('/login')}
                  accessibilityLabel={t('register.signIn')}
                >
                  {t('register.signIn')}
                </Button>
                {/* Where a code is needed, the form itself opens with this. */}
                {needsCode ? null : <View className="mt-3 w-full"><InvitedByEmail /></View>}
              </View>
            </HeroCard.Footer>
          </HeroCard>
        </View>
      </ScrollView>
      {confirmDialog}
    </KeyboardAvoidingView>
  );
}
