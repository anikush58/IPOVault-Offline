import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  AuthUserProfile,
  subscribeToAuthState,
  loginWithEmailPassword,
  registerWithEmailPassword,
  signInWithGoogleNative,
  sendPasswordReset,
  requestPasswordResetOtp as requestPasswordResetOtpService,
  verifyPasswordResetOtp as verifyPasswordResetOtpService,
  confirmPasswordResetWithOtp as confirmPasswordResetWithOtpService,
  RequestPasswordResetOtpResult,
  VerifyPasswordResetOtpResult,
  ConfirmPasswordResetResult,
  signOutFirebaseUser,
  updateUserProfileCloud,
  fetchUserProfileCloud,
  deleteCurrentUserAccount,
} from '@/services/auth/firebaseAuthService';
import { firebaseAuth } from '@/services/auth/firebaseConfig';
import { cancelDebouncedFirestoreSync } from '@/services/cloud/firestoreSyncService';
import { safeAsyncStorage } from '@/utils/safeAsyncStorage';
import { ensureBase64DataUrl, saveBase64ToLocalImage } from '@/utils/imageUtils';
import { userEntitlementService } from '@/services/user/userEntitlementService';
import {
  registerDevicePushTokenAsync,
  unregisterDevicePushTokenAsync,
} from '@/services/notifications/notificationEngine';

export type AuthUser = AuthUserProfile;

export type AuthContextType = {
  user: AuthUser | null;
  session: { user: AuthUser } | null;
  isLoading: boolean;
  signInWithEmail: (email: string, pass: string) => Promise<{ user?: AuthUser | null; error: string | null }>;
  signUpWithEmail: (email: string, pass: string, fullName?: string) => Promise<{ user?: AuthUser | null; error: string | null }>;
  signInWithGoogle: () => Promise<{ user?: AuthUser | null; error: string | null }>;
  resetPassword: (email: string) => Promise<{ error: string | null }>;
  requestPasswordResetOtp: (email: string) => Promise<RequestPasswordResetOtpResult>;
  verifyPasswordResetOtp: (challengeToken: string, otp: string) => Promise<VerifyPasswordResetOtpResult>;
  confirmPasswordResetWithOtp: (resetToken: string, newPassword: string) => Promise<ConfirmPasswordResetResult>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<{ success: boolean; error: string | null }>;
  updateProfile: (displayName?: string, avatarUri?: string | null) => Promise<{ success: boolean; error: string | null }>;
  syncProfileFromCloud: (targetUid?: string) => Promise<{ displayName?: string | null; avatarUri?: string | null } | null>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const DEFAULT_AUTH_VALUE: AuthContextType = {
  user: null,
  session: null,
  isLoading: false,
  signInWithEmail: async () => ({ user: null, error: 'Auth not initialized' }),
  signUpWithEmail: async () => ({ user: null, error: 'Auth not initialized' }),
  signInWithGoogle: async () => ({ user: null, error: 'Auth not initialized' }),
  resetPassword: async () => ({ error: 'Auth not initialized' }),
  requestPasswordResetOtp: async () => ({
    sent: false,
    challengeToken: null,
    expiresInSeconds: 0,
    cooldownSeconds: 0,
    error: 'Auth not initialized',
  }),
  verifyPasswordResetOtp: async () => ({
    verified: false,
    email: null,
    resetToken: null,
    expiresInSeconds: 0,
    error: 'Auth not initialized',
  }),
  confirmPasswordResetWithOtp: async () => ({
    success: false,
    email: null,
    error: 'Auth not initialized',
  }),
  signOut: async () => {},
  deleteAccount: async () => ({ success: false, error: 'Auth not initialized' }),
  updateProfile: async () => ({ success: true, error: null }),
  syncProfileFromCloud: async () => null,
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const syncProfileFromCloud = async (
    targetUid?: string
  ): Promise<{ displayName?: string | null; avatarUri?: string | null } | null> => {
    const uid = targetUid || user?.uid || firebaseAuth.currentUser?.uid;
    if (!uid) return null;

    try {
      const [cloudProfile, localUsername, localAvatar] = await Promise.all([
        fetchUserProfileCloud(uid),
        safeAsyncStorage.getItem('@ipovault_username'),
        safeAsyncStorage.getItem('@ipovault_avatar_uri'),
      ]);

      let hydratedName: string | null = null;
      let hydratedAvatar: string | null = null;

      // 1. Reconcile Username / Display Name
      if (cloudProfile?.displayName && cloudProfile.displayName.trim()) {
        const cloudName = cloudProfile.displayName.trim();
        await safeAsyncStorage.setItem('@ipovault_username', cloudName);
        hydratedName = cloudName;
        setUser((prev) => (prev ? { ...prev, displayName: cloudName } : prev));
      } else if (localUsername && localUsername.trim()) {
        // Device has a local custom username that hasn't made it to the cloud yet -> sync it up!
        hydratedName = localUsername.trim();
        setUser((prev) => (prev ? { ...prev, displayName: hydratedName } : prev));
        updateUserProfileCloud({ displayName: hydratedName }).catch(() => {});
      } else if (firebaseAuth.currentUser?.displayName) {
        const authName = firebaseAuth.currentUser.displayName.trim();
        await safeAsyncStorage.setItem('@ipovault_username', authName);
        hydratedName = authName;
        setUser((prev) => (prev ? { ...prev, displayName: authName } : prev));
      }

      // 2. Reconcile Avatar
      if (cloudProfile?.avatarUrl && cloudProfile.avatarUrl.trim()) {
        const cloudAvatar = cloudProfile.avatarUrl.trim();
        if (!localAvatar || localAvatar !== cloudAvatar) {
          if (cloudAvatar.startsWith('data:')) {
            const savedLocalPath = await saveBase64ToLocalImage(cloudAvatar, 'avatar', uid);
            const pathUri = savedLocalPath || cloudAvatar;
            await safeAsyncStorage.setItem('@ipovault_avatar_uri', pathUri);
            hydratedAvatar = pathUri;
          } else {
            await safeAsyncStorage.setItem('@ipovault_avatar_uri', cloudAvatar);
            hydratedAvatar = cloudAvatar;
          }
        } else {
          hydratedAvatar = localAvatar;
        }
        setUser((prev) => (prev ? { ...prev, photoURL: hydratedAvatar || cloudAvatar } : prev));
      } else if (localAvatar && localAvatar.trim()) {
        // Device has a local avatar that hasn't made it to the cloud yet -> sync it up!
        hydratedAvatar = localAvatar.trim();
        ensureBase64DataUrl(hydratedAvatar).then((dataUrl) => {
          if (
            dataUrl &&
            (dataUrl.startsWith('data:') ||
              dataUrl.startsWith('http://') ||
              dataUrl.startsWith('https://'))
          ) {
            updateUserProfileCloud({ avatarDataUrl: dataUrl }).catch(() => {});
          }
        });
      }

      if (cloudProfile?.isPro) {
        userEntitlementService
          .recordProUser({
            uid,
            email: cloudProfile.email,
            username: cloudProfile.displayName || cloudProfile.username,
          })
          .catch(() => {});
      }

      return { displayName: hydratedName, avatarUri: hydratedAvatar };
    } catch (err) {
      console.warn('[AuthContext] Error syncing profile from cloud:', err);
      return null;
    }
  };

  useEffect(() => {
    let isMounted = true;

    // Safety fallback timer: unblock app startup if onAuthStateChanged is delayed, offline, or remounting
    const fallbackTimer = setTimeout(() => {
      if (isMounted) {
        const current = firebaseAuth.currentUser;
        if (current) {
          setUser({
            id: current.uid,
            uid: current.uid,
            email: current.email,
            displayName: current.displayName,
            photoURL: current.photoURL,
          });
        }
        setIsLoading(false);
      }
    }, 2500);

    const unsubscribe = subscribeToAuthState((authUser) => {
      clearTimeout(fallbackTimer);
      if (isMounted) {
        setUser(authUser);
        setIsLoading(false);
        if (authUser?.uid) {
          userEntitlementService.handleUserChange(
            authUser.uid,
            authUser.email,
            authUser.displayName
          );
          syncProfileFromCloud(authUser.uid).catch((e) => {
            if (__DEV__) console.warn('[AuthContext] syncProfileFromCloud error:', e);
          });
          registerDevicePushTokenAsync(authUser.uid, true).catch((e) => {
            if (__DEV__) console.warn('[AuthContext] registerDevicePushTokenAsync error:', e);
          });
        } else {
          userEntitlementService.handleUserChange(null);
        }
      }
    });

    return () => {
      isMounted = false;
      clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, []);

  const signInWithEmail = async (email: string, pass: string) => {
    const res = await loginWithEmailPassword(email, pass);
    if (res.user) {
      setUser(res.user);
      userEntitlementService.handleUserChange(
        res.user.uid,
        res.user.email || null,
        res.user.displayName
      );
      // Hydrate cloud profile in the background so Firestore reconnects never stall login navigation
      syncProfileFromCloud(res.user.uid).catch((syncErr) => {
        if (__DEV__) console.warn('[AuthContext] Background sign-in profile sync error:', syncErr);
      });
    }
    return { user: res.user, error: res.error };
  };

  const signUpWithEmail = async (email: string, pass: string, fullName?: string) => {
    const res = await registerWithEmailPassword(email, pass, fullName);
    if (res.user) {
      setUser(res.user);
      userEntitlementService.handleUserChange(
        res.user.uid,
        res.user.email || null,
        res.user.displayName
      );
      if (fullName && fullName.trim()) {
        const trimmed = fullName.trim();
        await safeAsyncStorage.setItem('@ipovault_username', trimmed);
        await updateUserProfileCloud({ displayName: trimmed }).catch(() => {});
      }
    }
    return { user: res.user, error: res.error };
  };

  const signInWithGoogle = async () => {
    const res = await signInWithGoogleNative();
    if (res.user) {
      setUser(res.user);
      userEntitlementService.handleUserChange(
        res.user.uid,
        res.user.email || null,
        res.user.displayName
      );
      // Hydrate cloud profile in the background so Firestore reconnects never stall Google sign-in navigation
      syncProfileFromCloud(res.user.uid).catch((syncErr) => {
        if (__DEV__) console.warn('[AuthContext] Background Google profile sync error:', syncErr);
      });
    }
    return { user: res.user, error: res.error };
  };

  const resetPassword = async (email: string) => {
    const res = await sendPasswordReset(email);
    return { error: res.error };
  };

  const requestPasswordResetOtp = async (email: string) => {
    return requestPasswordResetOtpService(email);
  };

  const verifyPasswordResetOtp = async (challengeToken: string, otp: string) => {
    return verifyPasswordResetOtpService(challengeToken, otp);
  };

  const confirmPasswordResetWithOtp = async (
    resetToken: string,
    newPassword: string,
  ) => {
    return confirmPasswordResetWithOtpService(resetToken, newPassword);
  };

  const signOut = async () => {
    cancelDebouncedFirestoreSync();
    const uid = user?.uid;
    if (uid) {
      await Promise.race([
        unregisterDevicePushTokenAsync(uid).catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 300)),
      ]);
    }
    await Promise.all([
      safeAsyncStorage.removeItem('@ipovault_username'),
      safeAsyncStorage.removeItem('@ipovault_avatar_uri'),
      userEntitlementService.handleSignOut(),
      Promise.race([
        signOutFirebaseUser().catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 550)),
      ]),
    ]).catch(() => {});
    setUser(null);
  };

  const updateProfile = async (
    displayName?: string,
    avatarUri?: string | null
  ): Promise<{ success: boolean; error: string | null }> => {
    try {
      const activeUid = user?.uid || firebaseAuth.currentUser?.uid;

      // 1. Handle Display Name locally
      if (displayName !== undefined) {
        const trimmed = displayName ? displayName.trim() : '';
        if (trimmed) {
          await safeAsyncStorage.setItem('@ipovault_username', trimmed);
          setUser((prev) => (prev ? { ...prev, displayName: trimmed } : prev));
        } else {
          await safeAsyncStorage.removeItem('@ipovault_username');
        }
      }

      // 2. Handle Avatar locally & ensure Base64 data URL for cloud
      let avatarDataUrl: string | null | undefined = undefined;
      if (avatarUri !== undefined) {
        if (avatarUri === null) {
          await safeAsyncStorage.removeItem('@ipovault_avatar_uri');
          avatarDataUrl = null;
          setUser((prev) => (prev ? { ...prev, photoURL: null } : prev));
        } else if (avatarUri.trim()) {
          const rawUri = avatarUri.trim();
          const convertedDataUrl = await ensureBase64DataUrl(rawUri);
          avatarDataUrl = convertedDataUrl || rawUri;

          if (rawUri.startsWith('file://') || rawUri.startsWith('content://')) {
            const uid = activeUid || 'user';
            const persistentLocal = await saveBase64ToLocalImage(avatarDataUrl, 'avatar', uid);
            const savedUri = persistentLocal || rawUri;
            await safeAsyncStorage.setItem('@ipovault_avatar_uri', savedUri);
            setUser((prev) => (prev ? { ...prev, photoURL: savedUri } : prev));
          } else {
            await safeAsyncStorage.setItem('@ipovault_avatar_uri', rawUri);
            setUser((prev) => (prev ? { ...prev, photoURL: rawUri } : prev));
          }
        }
      }

      // 3. Sync to Cloud (Firebase Auth + Firestore)
      if (activeUid) {
        const cloudRes = await updateUserProfileCloud({
          displayName,
          avatarDataUrl,
        });
        return cloudRes;
      }

      return { success: true, error: null };
    } catch (err: any) {
      console.error('[AuthContext] updateProfile error:', err);
      return { success: false, error: err?.message || 'Failed to update profile' };
    }
  };

  const deleteAccount = async (): Promise<{ success: boolean; error: string | null }> => {
    try {
      setIsLoading(true);
      // 1. Unregister device push token before session terminates
      if (user?.uid) {
        await unregisterDevicePushTokenAsync(user.uid).catch(() => {});
      }
      // 2. Cancel any pending debounced sync operations
      cancelDebouncedFirestoreSync();
      // 3. Clear cached entitlement state
      await userEntitlementService.handleSignOut().catch(() => {});

      // 4. Perform atomic server & Firebase identity deletion
      const res = await deleteCurrentUserAccount();
      if (res.success) {
        setUser(null);
      }
      return res;
    } catch (err: any) {
      console.error('[AuthContext] deleteAccount error:', err);
      return { success: false, error: err?.message || 'Failed to delete account' };
    } finally {
      setIsLoading(false);
    }
  };

  const session = user ? { user } : null;

  const value = {
    user,
    session,
    isLoading,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    resetPassword,
    requestPasswordResetOtp,
    verifyPasswordResetOtp,
    confirmPasswordResetWithOtp,
    signOut,
    deleteAccount,
    updateProfile,
    syncProfileFromCloud,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    return DEFAULT_AUTH_VALUE;
  }
  return context;
}
