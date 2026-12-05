import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
  ViewStyle,
} from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';

interface ScoopedBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxHeight?: string | number;
  height?: string | number;
  autoHeight?: boolean;
  style?: ViewStyle;
  showCloseButton?: boolean;
  overlay?: React.ReactNode;
}

const SHEET_SIDE_SPACING = 10;
const SHEET_RADIUS = 26;
const CLOSE_BUTTON_SIZE = 44;
const CLOSE_BUTTON_GAP = 20;

export function ScoopedBottomSheet({
  visible,
  onClose,
  children,
  maxHeight = '90%',
  height,
  autoHeight,
  style,
  showCloseButton = true,
  overlay,
}: ScoopedBottomSheetProps) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const { height: windowHeight } = useWindowDimensions();

  const isAuto = autoHeight ?? (height === undefined);

  const [, setMeasuredWidth] = useState(0);
  const [, setMeasuredHeight] = useState(0);

  const topClearance = Math.max(insets.top, 16) + (showCloseButton ? CLOSE_BUTTON_SIZE + CLOSE_BUTTON_GAP + 8 : 12);
  const maxAvailableSheetHeight = Math.max(240, windowHeight - topClearance);
  const innerBottomPad = Platform.OS === 'web' ? 0 : Math.max(insets.bottom - 12, 0);

  const resolvedTargetHeight = React.useMemo(() => {
    const raw = height ?? maxHeight;
    let target = Math.round(windowHeight * 0.9);
    if (typeof raw === 'number') {
      target = raw;
    } else if (typeof raw === 'string' && raw.endsWith('%')) {
      const pct = parseFloat(raw) / 100;
      if (!isNaN(pct) && pct > 0) {
        target = Math.round(windowHeight * pct);
      }
    }
    return Math.min(target, maxAvailableSheetHeight);
  }, [height, maxHeight, windowHeight, maxAvailableSheetHeight]);

  const handleClose = React.useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onClose();
  }, [onClose]);

  // Reset measured dimensions when sheet is dismissed so subsequent openings recalculate cleanly
  React.useEffect(() => {
    if (!visible) {
      setMeasuredWidth(0);
      setMeasuredHeight(0);
    }
  }, [visible]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={styles.modalOverlay}>
        {/* Blurred Background Backdrop */}
        <BlurView
          intensity={Platform.OS === 'ios' ? 35 : 24}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        {/* Deep Backdrop Dimming (guarantees contrast even if native blur is unavailable) */}
        <Pressable
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: isDark ? 'rgba(0, 0, 0, 0.70)' : 'rgba(0, 0, 0, 0.50)' },
          ]}
          onPress={handleClose}
        />

        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.keyboardAvoid,
            {
              paddingHorizontal: SHEET_SIDE_SPACING,
            },
          ]}
          pointerEvents="box-none"
        >
          {/* Centered Cross Icon 20px above the floating sheet */}
          {showCloseButton && (
            <View style={styles.closeBtnWrapper} pointerEvents="box-none">
              <TouchableOpacity
                onPress={handleClose}
                activeOpacity={0.82}
                hitSlop={8}
                accessibilityLabel="Close"
                accessibilityRole="button"
                style={[
                  styles.closeCircleBtn,
                  {
                    backgroundColor: isDark ? colors.card : '#FFFFFF',
                    borderColor: colors.border,
                  },
                ]}
              >
                <Icon name="x" size={20} color={colors.foreground} strokeWidth={2.1} />
              </TouchableOpacity>
            </View>
          )}

          {/* Floating Bottom Sheet Card */}
          <View
            onLayout={(e) => {
              const { width, height: h } = e.nativeEvent.layout;
              if (width > 0 && h > 0) {
                setMeasuredWidth(width);
                setMeasuredHeight(h);
              }
            }}
            style={[
              styles.sheetContainer,
              {
                backgroundColor: colors.background,
                borderColor: colors.border,
                paddingBottom: innerBottomPad,
              },
              isAuto
                ? { maxHeight: resolvedTargetHeight }
                : { height: resolvedTargetHeight, maxHeight: resolvedTargetHeight },
              style,
            ]}
          >
            {/* Sheet Content (Flex-bounded to never overflow or push CTAs off-screen) */}
            <View style={[styles.contentContainer, isAuto ? { flex: 0, flexShrink: 1 } : null]}>
              {children}
            </View>
          </View>
        </KeyboardAvoidingView>

        {overlay}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  keyboardAvoid: {
    width: '100%',
    justifyContent: 'flex-end',
    maxHeight: '100%',
  },
  closeBtnWrapper: {
    alignItems: 'center',
    marginBottom: CLOSE_BUTTON_GAP,
    zIndex: 20,
  },
  closeCircleBtn: {
    width: CLOSE_BUTTON_SIZE,
    height: CLOSE_BUTTON_SIZE,
    borderRadius: CLOSE_BUTTON_SIZE / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 6,
    elevation: 5,
  },
  sheetContainer: {
    width: '100%',
    borderTopLeftRadius: SHEET_RADIUS,
    borderTopRightRadius: SHEET_RADIUS,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.14,
    shadowRadius: 14,
    elevation: 10,
    display: 'flex',
    flexDirection: 'column',
  },
  contentContainer: {
    paddingTop: 18,
    width: '100%',
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
});
