import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  LinearGradient as SvgLinearGradient,
  Path,
  Rect,
  Stop,
} from 'react-native-svg';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as SplashScreen from 'expo-splash-screen';
import defaultColors from '@/constants/colors';
import { useAuth } from '@/context/AuthContext';
import { AutoStatusBar } from '@/components/ui/AutoStatusBar';
import { IconButton } from '@/components/ui/IconButton';
import { PrimaryCTAButton } from '@/components/ui/PrimaryCTAButton';

type ResetStep = 'email' | 'otp' | 'password';
type AlertBannerState = { type: 'error' | 'success'; text: string } | null;

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function ColorfulKeyBadgeIcon({ size = 34 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <Defs>
        <SvgLinearGradient id="keyGrad" x1="5" y1="6" x2="31" y2="30" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor="#3B82F6" />
          <Stop offset="100%" stopColor="#4F46E5" />
        </SvgLinearGradient>
      </Defs>
      <Circle cx="13" cy="18" r="7.5" fill="url(#keyGrad)" />
      <Circle cx="12" cy="18" r="2.8" fill="#DBEAFE" />
      <Rect x="19" y="16" width="12.5" height="4" rx="2" fill="url(#keyGrad)" />
      <Rect x="24" y="19" width="3" height="4.5" rx="1.2" fill="#6366F1" />
      <Rect x="28.5" y="19" width="3" height="3.5" rx="1.2" fill="#4F46E5" />
      <Circle cx="28.5" cy="9.5" r="4.5" fill="#10B981" stroke="#FFFFFF" strokeWidth="1.8" />
    </Svg>
  );
}

function ColorfulMailBadgeIcon({ size = 34 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <Defs>
        <SvgLinearGradient id="mailBodyGrad" x1="4" y1="9" x2="30" y2="29" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor="#3B82F6" />
          <Stop offset="100%" stopColor="#4F46E5" />
        </SvgLinearGradient>
        <SvgLinearGradient id="mailFlapGrad" x1="18" y1="9" x2="18" y2="21" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor="#93C5FD" />
          <Stop offset="100%" stopColor="#60A5FA" />
        </SvgLinearGradient>
      </Defs>
      <Rect x="4" y="10" width="26" height="19" rx="5" fill="url(#mailBodyGrad)" />
      <Path
        d="M5.2 12.2L17 20.6L28.8 12.2"
        stroke="url(#mailFlapGrad)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx="28.5" cy="9.5" r="5" fill="#10B981" stroke="#FFFFFF" strokeWidth="2" />
    </Svg>
  );
}

function ColorfulShieldLockIcon({ size = 34 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <Defs>
        <SvgLinearGradient id="pwShieldGrad" x1="6" y1="4" x2="30" y2="33" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor="#10B981" />
          <Stop offset="100%" stopColor="#059669" />
        </SvgLinearGradient>
        <SvgLinearGradient id="pwLockGrad" x1="13" y1="12" x2="23" y2="25" gradientUnits="userSpaceOnUse">
          <Stop offset="0%" stopColor="#FFFFFF" />
          <Stop offset="100%" stopColor="#D1FAE5" />
        </SvgLinearGradient>
      </Defs>
      <Path
        d="M18 3.5L6.5 8.5V16.8C6.5 24.4 11.4 30.8 18 32.8C24.6 30.8 29.5 24.4 29.5 16.8V8.5L18 3.5Z"
        fill="url(#pwShieldGrad)"
      />
      <Path
        d="M15 16V14.2C15 12.4 16.3 11 18 11C19.7 11 21 12.4 21 14.2V16"
        stroke="#ECFDF5"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <Rect x="12.5" y="15.8" width="11" height="9" rx="2.8" fill="url(#pwLockGrad)" />
      <Circle cx="18" cy="19.8" r="1.4" fill="#059669" />
      <Circle cx="28.5" cy="9.5" r="4.5" fill="#3B82F6" stroke="#FFFFFF" strokeWidth="1.8" />
    </Svg>
  );
}

export default function ResetPasswordScreen() {
  const colors = defaultColors.light;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isSmallScreen = windowHeight < 720;
  const isNarrow = windowWidth < 360;

  const params = useLocalSearchParams<{
    email?: string;
    challengeToken?: string;
    expiresInSeconds?: string;
    cooldownSeconds?: string;
  }>();

  const {
    requestPasswordResetOtp,
    verifyPasswordResetOtp,
    confirmPasswordResetWithOtp,
  } = useAuth();

  const initialEmail = typeof params.email === 'string' ? params.email.trim() : '';
  const initialChallenge =
    typeof params.challengeToken === 'string' ? params.challengeToken.trim() : '';

  const [step, setStep] = useState<ResetStep>(() =>
    initialEmail && initialChallenge ? 'otp' : 'email',
  );
  const [email, setEmail] = useState<string>(initialEmail);
  const [challengeToken, setChallengeToken] = useState<string>(initialChallenge);
  const [resetToken, setResetToken] = useState<string>('');
  const [verifiedEmail, setVerifiedEmail] = useState<string>(initialEmail);

  const [otpDigits, setOtpDigits] = useState<string>('');
  const [otpError, setOtpError] = useState<boolean>(false);
  const [newPassword, setNewPassword] = useState<string>('');
  const [confirmPassword, setConfirmPassword] = useState<string>('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [alertBanner, setAlertBanner] = useState<AlertBannerState>(null);
  const [busy, setBusy] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);

  const [resendCooldown, setResendCooldown] = useState<number>(() => {
    const parsed = Number(params.cooldownSeconds);
    return initialChallenge && Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  });
  const [expirySeconds, setExpirySeconds] = useState<number>(() => {
    const parsed = Number(params.expiresInSeconds);
    return initialChallenge && Number.isFinite(parsed) && parsed > 0 ? parsed : 300;
  });

  const otpInputRef = useRef<TextInput>(null);
  const isMountedRef = useRef(true);
  const autoVerifyLockRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    SplashScreen.hideAsync().catch(() => {});
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Sync cooldown & expiry countdowns while waiting on OTP step
  useEffect(() => {
    if (step !== 'otp') return;
    if (resendCooldown <= 0 && expirySeconds <= 0) return;

    const timer = setTimeout(() => {
      if (resendCooldown > 0) {
        setResendCooldown((prev) => Math.max(0, prev - 1));
      }
      if (expirySeconds > 0) {
        setExpirySeconds((prev) => Math.max(0, prev - 1));
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [step, resendCooldown, expirySeconds]);

  // Auto-focus OTP input cleanly when arriving at OTP step
  useEffect(() => {
    if (step === 'otp') {
      const focusTimer = setTimeout(() => {
        otpInputRef.current?.focus();
      }, 220);
      return () => clearTimeout(focusTimer);
    }
  }, [step]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/auth');
    }
  };

  const handleRequestOtp = async (targetEmailOverride?: string) => {
    const isResend = Boolean(targetEmailOverride);
    const targetEmail = (targetEmailOverride ?? email).trim();
    if (!targetEmail) {
      setAlertBanner({ type: 'error', text: 'Please enter your registered email address.' });
      return;
    }

    setAlertBanner(null);
    setOtpError(false);
    setBusy(true);
    setStatusLabel(isResend ? 'Resending code…' : 'Sending code…');

    try {
      const res = await requestPasswordResetOtp(targetEmail);
      if (!isMountedRef.current) return;

      if (res.error || !res.challengeToken) {
        setAlertBanner({ type: 'error', text: res.error || 'Failed to send 6-digit OTP.' });
        return;
      }

      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } catch {}

      setEmail(targetEmail);
      setChallengeToken(res.challengeToken);
      setOtpDigits('');
      setOtpError(false);
      setExpirySeconds(res.expiresInSeconds || 300);
      setResendCooldown(res.cooldownSeconds || 45);
      autoVerifyLockRef.current = false;
      setStep('otp');

      if (isResend) {
        setAlertBanner({ type: 'success', text: 'New 6-digit OTP sent to your email.' });
      }
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setAlertBanner({ type: 'error', text: err?.message || 'Unable to send 6-digit OTP.' });
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
        setStatusLabel(null);
      }
    }
  };

  const handleVerifyOtp = useCallback(
    async (codeOverride?: string) => {
      const cleanCode = (codeOverride ?? otpDigits).replace(/\D/g, '').trim();
      if (cleanCode.length !== 6) {
        setOtpError(true);
        setAlertBanner({ type: 'error', text: 'Please enter the 6-digit OTP from your email.' });
        return;
      }
      if (!challengeToken) {
        setOtpError(true);
        setAlertBanner({ type: 'error', text: 'Session expired. Please request a new OTP.' });
        setStep('email');
        return;
      }

      setAlertBanner(null);
      setOtpError(false);
      setBusy(true);
      setStatusLabel('Verifying…');

      try {
        const res = await verifyPasswordResetOtp(challengeToken, cleanCode);
        if (!isMountedRef.current) return;

        if (!res.verified || !res.resetToken) {
          setOtpError(true);
          setAlertBanner({ type: 'error', text: res.error || 'Incorrect OTP. Please try again.' });
          try {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          } catch {}
          return;
        }

        try {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        } catch {}

        setOtpError(false);
        setResetToken(res.resetToken);
        setVerifiedEmail(res.email || email.trim());
        setStep('password');
      } catch (err: any) {
        if (!isMountedRef.current) return;
        setOtpError(true);
        setAlertBanner({ type: 'error', text: err?.message || 'Unable to verify OTP. Please try again.' });
      } finally {
        if (isMountedRef.current) {
          setBusy(false);
          setStatusLabel(null);
        }
      }
    },
    [challengeToken, email, otpDigits, verifyPasswordResetOtp],
  );

  const handleOtpChange = (rawText: string) => {
    const cleaned = rawText.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length > otpDigits.length) {
      try {
        Haptics.selectionAsync();
      } catch {}
    }
    setOtpDigits(cleaned);
    if (otpError) {
      setOtpError(false);
    }
    if (alertBanner) {
      setAlertBanner(null);
    }

    if (cleaned.length === 6 && !busy && !autoVerifyLockRef.current) {
      autoVerifyLockRef.current = true;
      handleVerifyOtp(cleaned).finally(() => {
        autoVerifyLockRef.current = false;
      });
    }
  };

  const handleConfirmPassword = async () => {
    setAlertBanner(null);
    if (newPassword.length < 6) {
      setAlertBanner({ type: 'error', text: 'Password must be at least 6 characters long.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setAlertBanner({ type: 'error', text: 'Passwords do not match. Please verify both fields.' });
      return;
    }

    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}

    setBusy(true);
    setStatusLabel('Updating password…');

    try {
      const confirmRes = await confirmPasswordResetWithOtp(resetToken, newPassword);
      if (!isMountedRef.current) return;

      if (!confirmRes.success) {
        setAlertBanner({ type: 'error', text: confirmRes.error || 'Failed to update password.' });
        return;
      }

      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}

      const targetEmail = (confirmRes.email || verifiedEmail || email).trim();
      try {
        if (router.canGoBack()) {
          router.dismissAll();
        }
      } catch {}
      router.replace({
        pathname: '/auth',
        params: {
          prefillEmail: targetEmail,
          passwordUpdated: '1',
        },
      } as any);
    } catch (err: any) {
      if (!isMountedRef.current) return;
      setAlertBanner({ type: 'error', text: err?.message || 'Failed to update password. Please try again.' });
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
        setStatusLabel(null);
      }
    }
  };

  const topPad = Platform.OS === 'web' ? 24 : insets.top;
  const otpBoxSize = isNarrow ? 42 : 48;
  const otpActionGap = isNarrow ? 8 : 12;
  const fallbackActionRowWidth = Math.max(200, Math.min(420, windowWidth - 48));
  const [measuredActionRowWidth, setMeasuredActionRowWidth] = useState<number | null>(null);
  const halfActionWidth = Math.max(
    100,
    ((measuredActionRowWidth ?? fallbackActionRowWidth) - otpActionGap) / 2,
  );

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <AutoStatusBar backgroundColor="#F9FBFE" />

      <Image
        source={require('@/assets/images/auth-bg.png')}
        style={StyleSheet.absoluteFillObject}
        resizeMode="cover"
      />

      <View style={[styles.topBar, { top: topPad + 8 }]}>
        <IconButton
          name="arrow-left"
          onPress={handleBack}
          color={colors.foreground}
        />
        <View style={styles.stepPillRow}>
          {(['email', 'otp', 'password'] as const).map((stepKey, idx) => {
            const activeIdx = step === 'email' ? 0 : step === 'otp' ? 1 : 2;
            const isComplete = idx < activeIdx;
            const isCurrent = idx === activeIdx;
            return (
              <View
                key={stepKey}
                style={[
                  styles.stepPill,
                  {
                    width: isCurrent ? 22 : 8,
                    backgroundColor: isComplete
                      ? '#10B981'
                      : isCurrent
                        ? colors.foreground
                        : '#CBD5E1',
                  },
                ]}
              />
            );
          })}
        </View>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingTop: topPad + (isSmallScreen ? 64 : 84) },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
          <View style={styles.headerBlock}>
            <View
              style={[
                styles.heroBadge,
                {
                  backgroundColor:
                    step === 'password'
                      ? 'rgba(16, 185, 129, 0.12)'
                      : 'rgba(59, 130, 246, 0.12)',
                },
              ]}
            >
              {step === 'otp' ? (
                <ColorfulMailBadgeIcon size={32} />
              ) : step === 'password' ? (
                <ColorfulShieldLockIcon size={32} />
              ) : (
                <ColorfulKeyBadgeIcon size={32} />
              )}
            </View>

            <Text style={[styles.title, { color: colors.foreground }, isNarrow && { fontSize: 22 }]}>
              {step === 'email'
                ? 'Reset Password'
                : step === 'otp'
                  ? 'Enter OTP'
                  : 'Create New Password'}
            </Text>

            {step === 'otp' ? (
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                Enter the 6-digit verification code sent to{'\n'}
                <Text style={{ fontFamily: 'GoogleSansFlex_600SemiBold', color: colors.foreground }}>
                  {email}
                </Text>
              </Text>
            ) : (
              <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
                {step === 'email'
                  ? 'Enter your registered email address. You will receive a 6-digit OTP to reset your password.'
                  : 'Choose a new password for your IPOVault account.'}
              </Text>
            )}
          </View>

          {alertBanner && (
            <View
              style={[
                styles.alertBanner,
                {
                  backgroundColor: alertBanner.type === 'success' ? '#10B981' : '#EF4444',
                  borderColor: alertBanner.type === 'success' ? '#059669' : '#DC2626',
                },
              ]}
            >
              <Text style={styles.alertBannerText}>{alertBanner.text}</Text>
            </View>
          )}

          {step === 'email' && (
            <View style={styles.section}>
              <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                EMAIL ADDRESS
              </Text>
              <View style={[styles.inputWrap, { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0', marginBottom: 18 }]}>
                <Feather name="mail" size={18} color={colors.mutedForeground} style={styles.inputIcon} />
                <TextInput
                  style={[styles.textInput, { color: colors.foreground }]}
                  placeholder="name@example.com"
                  placeholderTextColor={colors.mutedForeground}
                  value={email}
                  onChangeText={(text) => {
                    setEmail(text);
                    if (alertBanner) setAlertBanner(null);
                  }}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
              </View>

              <PrimaryCTAButton
                title={statusLabel || 'Send Code'}
                onPress={() => handleRequestOtp()}
                loading={busy}
                disabled={busy || !email.trim()}
              />
            </View>
          )}

          {step === 'otp' && (
            <View style={styles.section}>
              {/* Hidden native OTP input overlaid cleanly over 6 tactile boxes */}
              <Pressable
                onPress={() => otpInputRef.current?.focus()}
                style={styles.otpWrapper}
              >
                <View style={[styles.otpBoxesRow, isNarrow && { gap: 6 }]} pointerEvents="none">
                  {Array.from({ length: 6 }).map((_, idx) => {
                    const char = otpDigits[idx] || '';
                    const isFocused =
                      !busy &&
                      (idx === otpDigits.length || (otpDigits.length === 6 && idx === 5));
                    return (
                      <View
                        key={idx}
                        style={[
                          styles.otpBox,
                          {
                            width: otpBoxSize,
                            height: otpBoxSize + 8,
                            backgroundColor: otpError && char ? '#FEF2F2' : '#FFFFFF',
                            borderColor: otpError
                              ? '#EF4444'
                              : char
                                ? '#10B981'
                                : isFocused
                                  ? colors.foreground
                                  : '#E2E8F0',
                            borderWidth: otpError || isFocused || char ? 1.8 : 1,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.otpDigitText,
                            { color: otpError ? '#DC2626' : colors.foreground },
                          ]}
                        >
                          {char}
                        </Text>
                      </View>
                    );
                  })}
                </View>

                <TextInput
                  ref={otpInputRef}
                  value={otpDigits}
                  onChangeText={handleOtpChange}
                  keyboardType="number-pad"
                  maxLength={6}
                  textContentType="oneTimeCode"
                  autoComplete="sms-otp"
                  caretHidden
                  style={styles.hiddenOtpInput}
                  accessibilityLabel="6-digit verification code"
                />
              </Pressable>

              <Text
                style={[
                  styles.expiryText,
                  { color: expirySeconds > 0 ? colors.mutedForeground : '#DC2626' },
                ]}
              >
                {expirySeconds > 0
                  ? `Code expires in ${formatCountdown(expirySeconds)}`
                  : 'Code expired — please request a new one'}
              </Text>

              <TouchableOpacity
                onPress={() => handleRequestOtp(email)}
                disabled={resendCooldown > 0 || busy}
                style={styles.resendTextBtn}
                hitSlop={10}
                activeOpacity={0.75}
              >
                <Text
                  style={[
                    styles.resendTextLabel,
                    {
                      color:
                        resendCooldown > 0 || busy
                          ? colors.mutedForeground
                          : colors.primary,
                    },
                  ]}
                >
                  {resendCooldown > 0
                    ? `Resend OTP (${resendCooldown}s)`
                    : 'Resend OTP'}
                </Text>
              </TouchableOpacity>

              <View
                style={[styles.otpActionRow, { gap: otpActionGap }]}
                onLayout={(event) => {
                  const layoutWidth = event.nativeEvent.layout.width;
                  if (
                    layoutWidth > 0 &&
                    (measuredActionRowWidth === null ||
                      Math.abs(layoutWidth - measuredActionRowWidth) > 0.5)
                  ) {
                    setMeasuredActionRowWidth(layoutWidth);
                  }
                }}
              >
                <TouchableOpacity
                  onPress={() => {
                    setAlertBanner(null);
                    setOtpError(false);
                    setOtpDigits('');
                    setStep('email');
                  }}
                  style={[
                    styles.halfSecondaryCtaBtn,
                    isNarrow && { paddingHorizontal: 8 },
                    {
                      width: halfActionWidth,
                      borderColor: 'rgba(15, 23, 42, 0.35)',
                    },
                  ]}
                  activeOpacity={0.85}
                >
                  <Text
                    style={[
                      styles.halfSecondaryCtaText,
                      { color: colors.foreground },
                      isNarrow && { fontSize: 13.5 },
                    ]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                  >
                    Change Email
                  </Text>
                </TouchableOpacity>

                <PrimaryCTAButton
                  style={{ width: halfActionWidth }}
                  contentStyle={{
                    width: '100%',
                    height: 50,
                    paddingHorizontal: isNarrow ? 8 : 14,
                  }}
                  textStyle={[styles.halfPrimaryCtaText, isNarrow && { fontSize: 13.5 }]}
                  title={statusLabel || 'Verify Code'}
                  onPress={() => handleVerifyOtp()}
                  loading={busy}
                  disabled={busy || otpDigits.length !== 6}
                />
              </View>
            </View>
          )}

          {step === 'password' && (
            <View style={styles.section}>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                  NEW PASSWORD
                </Text>
                <View style={[styles.inputWrap, { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }]}>
                  <Feather name="lock" size={18} color={colors.mutedForeground} style={styles.inputIcon} />
                  <TextInput
                    style={[styles.textInput, { color: colors.foreground }]}
                    placeholder="Enter new password"
                    placeholderTextColor={colors.mutedForeground}
                    value={newPassword}
                    onChangeText={(text) => {
                      setNewPassword(text);
                      if (alertBanner) setAlertBanner(null);
                    }}
                    secureTextEntry={!showNewPassword}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    onPress={() => setShowNewPassword((prev) => !prev)}
                    hitSlop={10}
                    style={styles.eyeButton}
                  >
                    <Feather
                      name={showNewPassword ? 'eye-off' : 'eye'}
                      size={18}
                      color={colors.mutedForeground}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={[styles.fieldGroup, { marginBottom: 24 }]}>
                <Text style={[styles.fieldLabel, { color: colors.mutedForeground }]}>
                  CONFIRM PASSWORD
                </Text>
                <View style={[styles.inputWrap, { backgroundColor: '#FFFFFF', borderColor: '#E2E8F0' }]}>
                  <Feather name="lock" size={18} color={colors.mutedForeground} style={styles.inputIcon} />
                  <TextInput
                    style={[styles.textInput, { color: colors.foreground }]}
                    placeholder="Confirm new password"
                    placeholderTextColor={colors.mutedForeground}
                    value={confirmPassword}
                    onChangeText={(text) => {
                      setConfirmPassword(text);
                      if (alertBanner) setAlertBanner(null);
                    }}
                    secureTextEntry={!showConfirmPassword}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    onPress={() => setShowConfirmPassword((prev) => !prev)}
                    hitSlop={10}
                    style={styles.eyeButton}
                  >
                    <Feather
                      name={showConfirmPassword ? 'eye-off' : 'eye'}
                      size={18}
                      color={colors.mutedForeground}
                    />
                  </TouchableOpacity>
                </View>
              </View>

              <PrimaryCTAButton
                title={statusLabel || 'Update Password'}
                onPress={handleConfirmPassword}
                loading={busy}
                disabled={busy}
              />
            </View>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    position: 'absolute',
    left: 20,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    zIndex: 10,
  },
  stepPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepPill: {
    height: 6,
    borderRadius: 9999,
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingBottom: 48,
    alignItems: 'center',
  },
  card: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
  },
  headerBlock: {
    alignItems: 'center',
    marginBottom: 24,
  },
  heroBadge: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 25,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.5,
    textAlign: 'center',
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 20,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  section: {
    width: '100%',
  },
  alertBanner: {
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
    maxWidth: '100%',
  },
  alertBannerText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    textAlign: 'center',
    lineHeight: 18,
  },
  otpWrapper: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  otpBoxesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  otpBox: {
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  otpDigitText: {
    fontSize: 22,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  hiddenOtpInput: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.015,
    color: 'transparent',
    fontSize: 16,
  },
  expiryText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_500Medium',
    textAlign: 'center',
  },
  resendTextBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 22,
    paddingVertical: 6,
  },
  resendTextLabel: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  otpActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
  },
  halfSecondaryCtaBtn: {
    height: 50,
    borderRadius: 9999,
    borderWidth: 1.5,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  halfSecondaryCtaText: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.2,
  },
  halfPrimaryCtaText: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.2,
  },
  fieldGroup: {
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.8,
    marginBottom: 7,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 52,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
  },
  inputIcon: {
    marginRight: 11,
  },
  textInput: {
    flex: 1,
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    height: '100%',
  },
  eyeButton: {
    padding: 6,
  },
});
