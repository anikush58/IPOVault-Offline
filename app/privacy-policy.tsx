import React, { useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { ScreenHeader } from '@/components/ui/ScreenHeader';

export default function PrivacyPolicyScreen() {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const insets = useSafeAreaInsets();
  const topPad = Platform.OS === 'web' ? 20 : insets.top;

  const [expandedSection, setExpandedSection] = useState<number | null>(null);

  const sections = [
    {
      id: 1,
      title: '1. Information We Store Locally',
      content:
        'IPOVault is designed as a local-first application. When you add users, Demat accounts, or log IPO applications, this data is saved directly on your device inside an offline SQLite database. We do not automatically send your PAN numbers, bank details, or bidding volumes to any central server.',
    },
    {
      id: 2,
      title: '2. Allotment Queries & Registrars',
      content:
        'When you use the Allotment Checker feature, your PAN or Application Number is temporarily sent via encrypted HTTPS request directly to the corresponding official registrar (such as MUFG, KFin Technologies, Bigshare Services, Skyline, Purva Sharegistry). These queries are strictly used to retrieve allotment results and are not retained by IPOVault.',
    },
    {
      id: 3,
      title: '3. Automatic Encrypted Cloud Backup',
      content:
        'When you sign in with Email or Google, your profiles, IPO listings, applications, bank balances, and allotment records automatically synchronize over encrypted HTTPS/TLS to your personal backup in Firebase Cloud Firestore. Access is restricted by security rules tied exclusively to your authenticated user ID, and device push tokens (when enabled) are stored only to deliver IPO & allotment alerts.',
    },
    {
      id: 4,
      title: '4. Advertising & Data Protection',
      content:
        'We do not sell, rent, or disclose your personal or financial data to data brokers, lenders, or third parties under any circumstances. While Early Access or Pro is active, ads are disabled. When Free-tier advertisements are shown via Google AdMob, consent is handled under Google UMP standards and NO PAN numbers, bank details, portfolio values, Demat client IDs, or personal identity records are ever shared with advertising networks.',
    },
    {
      id: 5,
      title: '5. Data Ownership & Account Deletion',
      content:
        'You have full control over your data. You can export your data anytime as a JSON backup, Excel workbook (.xlsx), or PDF portfolio report, or delete your entire account and all associated cloud and local records permanently using the "Delete Account" feature in Account Settings.',
    },
    {
      id: 6,
      title: '6. Security Standards',
      content:
        'We implement industry-standard practices, including local file sandboxing, TLS 1.3 encrypted transport for cloud sync, and strict authorization protocols to protect your information.',
    },
    {
      id: 7,
      title: '7. Policy Updates & Contact',
      content:
        'We may update this Privacy Policy to reflect app enhancements or regulatory changes. If you have any questions or feedback regarding our privacy practices, please contact us at privacy@ipovault.app.',
    },
  ];

  const toggleSection = (id: number) => {
    setExpandedSection(expandedSection === id ? null : id);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHeader
        title="Privacy Policy"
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
        <Text style={[styles.effectiveDate, { color: colors.mutedForeground }]}>
          Effective November 2026
        </Text>

        {/* Policy Sections */}
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border, overflow: 'hidden' }]}>
          {sections.map((sec, idx) => {
            const isOpen = expandedSection === sec.id;
            return (
              <View
                key={sec.id}
                style={idx > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border } : undefined}
              >
                <TouchableOpacity
                  style={styles.policyHeaderRow}
                  activeOpacity={0.7}
                  onPress={() => toggleSection(sec.id)}
                >
                  <Text style={[styles.policySectionTitle, { color: colors.foreground }]}>{sec.title}</Text>
                  <Feather
                    name={isOpen ? 'chevron-up' : 'chevron-down'}
                    size={18}
                    color={colors.mutedForeground}
                  />
                </TouchableOpacity>

                {isOpen && (
                  <View style={styles.policyBody}>
                    <Text style={[styles.policyContentText, { color: colors.mutedForeground }]}>
                      {sec.content}
                    </Text>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
  },
  effectiveDate: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_500Medium',
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  policyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  policySectionTitle: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    flex: 1,
    paddingRight: 10,
  },
  policyBody: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    paddingTop: 2,
  },
  policyContentText: {
    fontSize: 12.5,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 18,
  },
});
