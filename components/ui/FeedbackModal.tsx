import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { doc, setDoc } from 'firebase/firestore';
import * as Haptics from 'expo-haptics';
import { Icon } from '@/components/ui/Icon';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { useDialog } from '@/context/DialogContext';
import { useAuth } from '@/context/AuthContext';
import { useAppExperience } from '@/context/AppExperienceContext';
import { firestore } from '@/services/auth/firebaseConfig';
import { getFirebaseAuthToken } from '@/services/auth/firebaseAuthService';
import { ApiClient } from '@/services/api/ApiClient';
import { ENDPOINTS } from '@/services/api/Endpoints';
import { API_BASE_URL } from '@/constants/apiConfig';

const feedbackApiClient = new ApiClient({ baseUrl: API_BASE_URL });

export interface FeedbackModalProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
}

/** Shared modal for sending in-app feedback to the backend and mirroring to Firestore. */
export function FeedbackModal({
  visible,
  onClose,
  title = 'In-App Message',
  subtitle = 'Describe your issue, feedback, or feature request:',
}: FeedbackModalProps) {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const { showSuccess, showError } = useDialog();
  const { user: authUser } = useAuth();
  const { isLaunchPromo } = useAppExperience();

  const [feedbackText, setFeedbackText] = useState('');
  const [sending, setSending] = useState(false);

  const handleClose = () => {
    if (!sending) onClose();
  };

  const handleSubmit = async () => {
    const trimmed = feedbackText.trim();
    if (!trimmed || sending) return;

    setSending(true);
    try {
      const token = await getFirebaseAuthToken();
      if (!token) {
        showError('Sign In Required', 'Please sign in to send feedback to our team.');
        return;
      }

      await feedbackApiClient.post(
        ENDPOINTS.USER_FEEDBACK,
        {
          message: trimmed,
          platform: Platform.OS,
          appVersion: '1.0.0',
          isLaunchPromo,
        },
        {
          Authorization: `Bearer ${token}`,
        },
      );

      // Keep best-effort Firestore copy in user's private subcollection
      if (authUser?.uid) {
        const feedbackId = `fb_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const feedbackRef = doc(firestore, `users/${authUser.uid}/feedback/${feedbackId}`);
        setDoc(feedbackRef, {
          id: feedbackId,
          uid: authUser.uid,
          email: authUser.email || null,
          message: trimmed,
          isLaunchPromo,
          appVersion: '1.0.0',
          platform: Platform.OS,
          createdAt: new Date().toISOString(),
        }).catch(() => {});
      }

      setFeedbackText('');
      onClose();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showSuccess('Message Sent', 'Thank you for your feedback. Our team will review your message.');
    } catch (err: any) {
      const msg =
        (typeof err?.message === 'string' && err.message.trim()) ||
        'Unable to send your message right now. Please check your connection and try again.';
      showError('Failed to Send', msg);
    } finally {
      setSending(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <Pressable style={styles.modalOverlay} onPress={handleClose}>
        <Pressable
          style={[styles.modalCard, { backgroundColor: colors.card, borderColor: colors.border }]}
          onPress={() => {}}
        >
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>{title}</Text>
            <TouchableOpacity disabled={sending} onPress={handleClose} hitSlop={8}>
              <Icon name="x" size={18} color={colors.mutedForeground} />
            </TouchableOpacity>
          </View>

          <Text style={[styles.modalSub, { color: colors.mutedForeground }]}>{subtitle}</Text>

          <TextInput
            value={feedbackText}
            onChangeText={setFeedbackText}
            editable={!sending}
            placeholder="Type your message here..."
            placeholderTextColor={colors.mutedForeground}
            multiline
            numberOfLines={4}
            style={[
              styles.textArea,
              {
                backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
                borderColor: colors.border,
                color: colors.foreground,
              },
            ]}
          />

          <View style={{ gap: 10, marginTop: 14 }}>
            <TouchableOpacity
              style={[
                styles.primaryBtn,
                { backgroundColor: colors.primary, opacity: feedbackText.trim() && !sending ? 1 : 0.6 },
              ]}
              activeOpacity={0.85}
              disabled={!feedbackText.trim() || sending}
              onPress={handleSubmit}
            >
              {sending ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <ActivityIndicator size="small" color={colors.primaryForeground} />
                  <Text style={[styles.primaryBtnText, { color: colors.primaryForeground }]}>Sending...</Text>
                </View>
              ) : (
                <Text style={[styles.primaryBtnText, { color: colors.primaryForeground }]}>Send Message</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
                  borderColor: colors.border,
                  opacity: sending ? 0.5 : 1,
                },
              ]}
              activeOpacity={0.8}
              disabled={sending}
              onPress={handleClose}
            >
              <Text style={[styles.secondaryBtnText, { color: colors.foreground }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '94%',
    maxWidth: 400,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  modalTitle: { fontSize: 17, fontFamily: 'GoogleSansFlex_700Bold' },
  modalSub: { fontSize: 13, fontFamily: 'GoogleSansFlex_400Regular', marginBottom: 12 },
  textArea: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    height: 110,
    textAlignVertical: 'top',
    fontSize: 13.5,
    fontFamily: 'GoogleSansFlex_400Regular',
  },
  primaryBtn: {
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { fontSize: 14.5, fontFamily: 'GoogleSansFlex_700Bold' },
  secondaryBtn: {
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: { fontSize: 14, fontFamily: 'GoogleSansFlex_600SemiBold' },
});
