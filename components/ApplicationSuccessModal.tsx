import React from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { formatCurrency } from '@/utils/formatters';

interface ApplicationSuccessModalProps {
  visible: boolean;
  submittedCount: number;
  submittedIpoName: string;
  submittedLots: number;
  submittedAmount: number;
  alreadyActiveCount?: number;
  onDone: () => void;
}

/**
 * Confirmation modal displayed after IPO applications are saved locally.
 */
export function ApplicationSuccessModal({
  visible,
  submittedCount,
  submittedIpoName,
  submittedLots,
  submittedAmount,
  alreadyActiveCount = 0,
  onDone,
}: ApplicationSuccessModalProps) {
  const colors = useColors();
  const isDark = useColorScheme() === 'dark';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDone}
    >
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onDone} />
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View
            style={[
              styles.iconHalo,
              { backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#DCFCE7' },
            ]}
          >
            <View style={styles.iconCircle}>
              <Feather name="check" size={28} color="#FFFFFF" />
            </View>
          </View>

          <Text style={[styles.title, { color: colors.foreground }]}>
            Applications Recorded
          </Text>
          <Text style={[styles.subtitle, { color: colors.mutedForeground }]}>
            <Text style={{ color: colors.foreground, fontFamily: 'GoogleSansFlex_700Bold' }}>
              {submittedCount}
            </Text>{' '}
            {submittedCount === 1 ? 'application' : 'applications'} saved for
          </Text>
          <Text style={[styles.ipoName, { color: colors.primary }]} numberOfLines={2}>
            {submittedIpoName}
          </Text>

          {alreadyActiveCount > 0 && (
            <View style={[styles.noteRow, { backgroundColor: colors.surface, borderColor: colors.border, marginBottom: 12 }]}>
              <Feather name="check-circle" size={13} color={colors.mutedForeground} />
              <Text style={[styles.noteText, { color: colors.mutedForeground }]}>
                {alreadyActiveCount} {alreadyActiveCount === 1 ? 'applicant already had' : 'applicants already had'} an active entry.
              </Text>
            </View>
          )}

          <View style={[styles.statsBox, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.statItem}>
              <Text style={[styles.statVal, { color: colors.foreground }]}>{submittedCount}</Text>
              <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>Applicants</Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
            <View style={styles.statItem}>
              <Text style={[styles.statVal, { color: colors.foreground }]}>{submittedLots}</Text>
              <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>Total Lots</Text>
            </View>
            <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
            <View style={styles.statItem}>
              <Text style={[styles.statVal, { color: colors.foreground }]}>
                {formatCurrency(submittedAmount)}
              </Text>
              <Text style={[styles.statLabel, { color: colors.mutedForeground }]}>Total Value</Text>
            </View>
          </View>

          <View style={[styles.noteRow, { backgroundColor: colors.surface, borderColor: colors.border, marginBottom: 20 }]}>
            <Feather name="info" size={13} color={colors.mutedForeground} style={{ marginTop: 1 }} />
            <Text style={[styles.noteText, { color: colors.mutedForeground }]}>
              Saved for tracking only. Submit your actual bid via your broker or bank ASBA.
            </Text>
          </View>

          <TouchableOpacity
            activeOpacity={0.85}
            onPress={onDone}
            style={[styles.doneBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={[styles.doneBtnText, { color: colors.primaryForeground }]}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 10,
  },
  iconHalo: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  iconCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
  title: {
    fontSize: 20,
    fontFamily: 'GoogleSansFlex_700Bold',
    textAlign: 'center',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_400Regular',
    textAlign: 'center',
    lineHeight: 18,
  },
  ipoName: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 16,
  },
  statsBox: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginBottom: 12,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
  },
  statVal: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
  statLabel: {
    fontSize: 10,
    fontFamily: 'GoogleSansFlex_500Medium',
    marginTop: 2,
  },
  statDivider: {
    width: 1,
    height: 24,
  },
  noteRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  noteText: {
    flex: 1,
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    lineHeight: 17,
  },
  doneBtn: {
    width: '100%',
    height: 48,
    borderRadius: 9999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  doneBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_700Bold',
  },
});
