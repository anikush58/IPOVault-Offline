import React, { useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import {
  GoogleSansFlex_400Regular,
  GoogleSansFlex_500Medium,
  GoogleSansFlex_600SemiBold,
  GoogleSansFlex_700Bold,
} from '@expo-google-fonts/google-sans-flex';
import { SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk';
import {
  SpaceMono_400Regular,
  SpaceMono_700Bold,
} from '@expo-google-fonts/space-mono';
import { Feather } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { enableFreeze } from 'react-native-screens';
import { DBProvider, useDB } from '@/context/DBContext';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ThemeProvider, useTheme } from '@/context/ThemeContext';
import { DialogProvider } from '@/context/DialogContext';
import { CompareProvider } from '@/context/CompareContext';
import { NotificationProvider } from '@/context/NotificationContext';
import { AdProvider } from '@/context/AdContext';
import { AppExperienceProvider } from '@/context/AppExperienceContext';
import { adManager } from '@/services/ads/adManager';
import {
  setupNotificationPresentation,
  setupNotificationChannels,
  setupNotificationResponseListener,
  setupForegroundNotificationReceivedListener,
  setupPushTokenRefreshListener,
} from '@/services/notifications/notificationEngine';

enableFreeze(true);
SplashScreen.preventAutoHideAsync().catch(() => {});

const queryClient = new QueryClient();

function RootLayoutNav() {
  const { resolvedScheme } = useTheme();
  const { user, isLoading: isAuthLoading } = useAuth();
  const { isLoading: isDbLoading } = useDB();
  const router = useRouter();
  const prevUserRef = useRef<typeof user>(undefined);
  const splashHiddenRef = useRef(false);

  const isAuthReady = !isAuthLoading;
  const isDbReady = !isDbLoading;

  // Handle subsequent explicit logout transition cleanly (never trigger while auth is resolving)
  useEffect(() => {
    if (!isAuthReady) return;
    if (prevUserRef.current && !user) {
      router.replace('/auth');
    }
    prevUserRef.current = user;
  }, [user, isAuthReady, router]);

  useEffect(() => {
    setupNotificationPresentation();
    setupNotificationChannels();
    const responseSub = setupNotificationResponseListener(router);
    const receivedSub = setupForegroundNotificationReceivedListener();
    const tokenRefreshSub = setupPushTokenRefreshListener(user?.uid);
    return () => {
      responseSub?.remove?.();
      receivedSub?.remove?.();
      tokenRefreshSub?.remove?.();
    };
  }, [router, user?.uid]);

  // Keep splash screen visible until both Firebase Auth and local SQLite DB are ready
  useEffect(() => {
    if (splashHiddenRef.current) return;
    if (isAuthReady && isDbReady) {
      splashHiddenRef.current = true;
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [isAuthReady, isDbReady]);

  // Bounded safety timeout + cold-start AdManager init
  useEffect(() => {
    adManager.init().catch(() => {});
    const safetyTimer = setTimeout(() => {
      if (!splashHiddenRef.current) {
        splashHiddenRef.current = true;
        SplashScreen.hideAsync().catch(() => {});
      }
    }, 4000);
    return () => clearTimeout(safetyTimer);
  }, []);

  const isDark = resolvedScheme === 'dark';
  const bgColor = isDark ? '#090A0F' : '#F8F8FA';

  return (
    <>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'fade',
          animationDuration: 200,
          contentStyle: { backgroundColor: bgColor },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="applications" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="ipos" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="ipo-details" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="ipo-compare" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="ipo-calendar" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="watchlist" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="users" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="banks" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="auth" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="reset-password" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="auth/callback" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="allotment-checker" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="allotment-history" options={{ headerShown: false, animation: 'slide_from_right' }} />
        <Stack.Screen name="notifications" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="leaderboard" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="new-ipos" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="backend-ipo-details" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="analytics-dashboard" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="privacy-security" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="privacy-policy" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="help-center" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="bulk-apply" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="settings-account" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="pro-details" options={{ headerShown: false, animation: 'fade' }} />
        <Stack.Screen name="broker-callback" options={{ headerShown: false, animation: 'fade' }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontsError] = useFonts({
    GoogleSansFlex: GoogleSansFlex_400Regular,
    GoogleSansFlex_400Regular,
    GoogleSansFlex_500Medium,
    GoogleSansFlex_600SemiBold,
    GoogleSansFlex_700Bold,
    SpaceGrotesk_700Bold,
    SpaceMono: SpaceMono_400Regular,
    SpaceMono_400Regular,
    SpaceMono_700Bold,
    ...Feather.font,
  });
  const [fontTimeout, setFontTimeout] = useState(false);

  useEffect(() => {
    // Bounded safety timeout: mount root tree even if custom fonts stall
    const timer = setTimeout(() => {
      setFontTimeout(true);
    }, 2500);
    return () => clearTimeout(timer);
  }, []);

  const ready = fontsLoaded || !!fontsError || fontTimeout;

  if (!ready) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <ThemeProvider>
          <DialogProvider>
            <QueryClientProvider client={queryClient}>
              <GestureHandlerRootView style={{ flex: 1 }}>
                <AuthProvider>
                  <DBProvider>
                    <NotificationProvider>
                      <CompareProvider>
                        <AppExperienceProvider>
                          <AdProvider>
                            <RootLayoutNav />
                          </AdProvider>
                        </AppExperienceProvider>
                      </CompareProvider>
                    </NotificationProvider>
                  </DBProvider>
                </AuthProvider>
              </GestureHandlerRootView>
            </QueryClientProvider>
          </DialogProvider>
        </ThemeProvider>
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}
