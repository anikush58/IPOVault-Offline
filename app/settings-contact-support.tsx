import React, { useEffect, useState } from 'react';
import {
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Icon } from '@/components/ui/Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { ScreenHeader } from '@/components/ui/ScreenHeader';
import { FeedbackModal } from '@/components/ui/FeedbackModal';

export default function SettingsContactSupportScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const { openFeedback } = useLocalSearchParams<{ openFeedback?: string }>();

  const settingIconColor = isDark ? '#FFFFFF' : '#111827';
  const settingIconBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)';

  const [showInAppFeedbackModal, setShowInAppFeedbackModal] = useState(openFeedback === 'true');

  useEffect(() => {
    if (openFeedback === 'true') {
      setShowInAppFeedbackModal(true);
    }
  }, [openFeedback]);

  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  const handleEmailSupport = () => {
    Linking.openURL('mailto:support@ipovault.app?subject=IPOVault%20Support%20Inquiry');
  };

  const handleWhatsAppSupport = () => {
    Linking.openURL('https://wa.me/?text=Hello%20IPOVault%20Support');
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Contact Support"
        centerTitle
        showBack
        transparent
      />

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: topPad + 60 + 12,
          paddingBottom: insets.bottom + 40,
        }}
      >
        {/* Support Channels Card */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {/* In-App Support */}
          <TouchableOpacity
            style={[styles.row, { borderBottomColor: colors.border }]}
            activeOpacity={0.7}
            onPress={() => setShowInAppFeedbackModal(true)}
          >
            <View style={[styles.iconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="message-square" size={17} color={settingIconColor} />
            </View>
            <View style={styles.textWrap}>
              <Text style={[styles.rowTitle, { color: colors.foreground }]}>In-App Support</Text>
              <Text style={[styles.rowSub, { color: colors.mutedForeground }]}>
                Send us a message from within the app
              </Text>
            </View>
            <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
          </TouchableOpacity>

          {/* Email Support */}
          <TouchableOpacity
            style={[styles.row, { borderBottomColor: colors.border }]}
            activeOpacity={0.7}
            onPress={handleEmailSupport}
          >
            <View style={[styles.iconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="mail" size={17} color={settingIconColor} />
            </View>
            <View style={styles.textWrap}>
              <Text style={[styles.rowTitle, { color: colors.foreground }]}>Email Support</Text>
              <Text style={[styles.rowSub, { color: colors.mutedForeground }]}>
                support@ipovault.app
              </Text>
            </View>
            <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
          </TouchableOpacity>

          {/* WhatsApp Support */}
          <TouchableOpacity
            style={[styles.row, { borderBottomWidth: 0 }]}
            activeOpacity={0.7}
            onPress={handleWhatsAppSupport}
          >
            <View style={[styles.iconWrap, { backgroundColor: settingIconBg }]}>
              <Icon name="message-circle" size={17} color={settingIconColor} />
            </View>
            <View style={styles.textWrap}>
              <Text style={[styles.rowTitle, { color: colors.foreground }]}>WhatsApp Support</Text>
              <Text style={[styles.rowSub, { color: colors.mutedForeground }]}>
                Chat with our support team
              </Text>
            </View>
            <Icon name="chevron-right" size={16} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>

        {/* Quiet Native Footer Note */}
        <Text style={[styles.footerNote, { color: colors.mutedForeground }]}>
          Support hours: Mon – Sat, 9:00 AM – 6:00 PM IST. We usually reply within 24 hours — including screenshots helps us resolve issues faster.
        </Text>
      </ScrollView>

      <FeedbackModal
        visible={showInAppFeedbackModal}
        onClose={() => setShowInAppFeedbackModal(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  screenSubtitle: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginBottom: 16,
    paddingHorizontal: 4,
  },

  card: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    gap: 12,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textWrap: { flex: 1 },
  rowTitle: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_700Bold',
    letterSpacing: -0.2,
  },
  rowSub: {
    fontSize: 11.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },

  footerNote: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 17.5,
    paddingHorizontal: 6,
    marginTop: 14,
  },
});
