import React from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { ScreenHeader } from '@/components/ui/ScreenHeader';

export default function PrivacySecurityScreen() {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  const settingIconColor = isDark ? '#FFFFFF' : '#111827';
  const settingIconBg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)';

  const securityFeatures = [
    {
      icon: 'hard-drive',
      iconBg: settingIconBg,
      iconColor: settingIconColor,
      title: 'Local-First Database',
      description:
        'All sensitive records including PAN numbers, Demat accounts, and IPO applications remain strictly on your device inside an isolated SQLite database.',
    },
    {
      icon: 'shield',
      iconBg: settingIconBg,
      iconColor: settingIconColor,
      title: 'Zero Financial Data Tracking',
      description:
        'IPOVault never shares PAN numbers, Demat IDs, bank balances, or IPO bid histories with ad networks or data brokers. Early Access and Pro modes run completely ad-free.',
    },
    {
      icon: 'lock',
      iconBg: settingIconBg,
      iconColor: settingIconColor,
      title: 'Automatic Encrypted Cloud Sync',
      description:
        'When signed in, your portfolio backs up over TLS encryption to Firebase Cloud Firestore under user-scoped security rules for seamless cross-device restore.',
    },
    {
      icon: 'key',
      iconBg: settingIconBg,
      iconColor: settingIconColor,
      title: 'No Banking Credentials Required',
      description:
        'We never ask for or store your net banking passwords, UPI PINs, trading passwords, or OTPs. All ASBA and UPI bids are authorized through your official bank/broker app.',
    },
    {
      icon: 'trash-2',
      iconBg: settingIconBg,
      iconColor: settingIconColor,
      title: 'Instant Data Wipe & Portability',
      description:
        'You have absolute ownership of your data. Export your records as JSON or Excel (.xlsx), or permanently delete everything with one tap.',
    },
  ];

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Privacy & Security"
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
        {/* Security Pillars */}
        <Text style={[styles.sectionHeader, { color: colors.mutedForeground }]}>SECURITY ARCHITECTURE</Text>
        <View style={[styles.groupedCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
          {securityFeatures.map((item, idx) => (
            <View
              key={idx}
              style={[
                styles.featureRow,
                idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
              ]}
            >
              <View style={[styles.featureIconWrap, { backgroundColor: item.iconBg }]}>
                <Feather name={item.icon as any} size={17} color={item.iconColor} />
              </View>
              <View style={styles.featureTextCol}>
                <Text style={[styles.featureTitle, { color: colors.foreground }]}>{item.title}</Text>
                <Text style={[styles.featureDesc, { color: colors.mutedForeground }]}>
                  {item.description}
                </Text>
              </View>
            </View>
          ))}
        </View>

        {/* Allotment Query Notice */}
        <Text style={[styles.sectionHeader, { color: colors.mutedForeground, paddingTop: 20 }]}>REGISTRAR QUERIES</Text>
        <View style={[styles.groupedCard, { backgroundColor: colors.card, borderColor: colors.border, padding: 16 }]}>
          <Text style={[styles.featureTitle, { color: colors.foreground }]}>
            Official Registrar Matching
          </Text>
          <Text style={[styles.featureDesc, { color: colors.mutedForeground, marginTop: 4 }]}>
            When you check allotment status, your PAN is transmitted directly to official SEBI-registered registrar servers (MUFG, KFintech, Bigshare) over HTTPS to fetch your allotment result. Queries are never stored or logged externally.
          </Text>
        </View>

        {/* Action button to view full policy */}
        <View style={{ marginTop: 16 }}>
          <TouchableOpacity
            style={[styles.policyBtn, { backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1 }]}
            activeOpacity={0.7}
            onPress={() => router.push('/privacy-policy')}
          >
            <Text style={[styles.policyBtnText, { color: colors.foreground }]}>Read Full Privacy Policy</Text>
            <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  sectionHeader: {
    fontSize: 11,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: 0.8,
    paddingHorizontal: 4,
    paddingTop: 4,
    paddingBottom: 8,
  },
  groupedCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  featureRow: {
    padding: 15,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  featureIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureTextCol: {
    flex: 1,
  },
  featureTitle: {
    fontSize: 14.5,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
  featureDesc: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 3,
    lineHeight: 17.5,
  },
  policyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
  },
  policyBtnText: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
  },
});
