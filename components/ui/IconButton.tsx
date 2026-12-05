import React from 'react';
import {
  Pressable,
  StyleSheet,
  ViewStyle,
  PressableStateCallbackType,
} from 'react-native';
import { Icon, IconName } from '@/components/ui/Icon';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useResponsiveDimensions } from '@/hooks/useResponsiveDimensions';
import { DesignSystem } from '@/constants/DesignSystem';

export type IconButtonVariant = 'surface' | 'primary' | 'ghost' | 'destructive';
export type IconButtonSize = 'lg' | 'md' | 'sm';

export interface IconButtonProps {
  name: IconName | (string & {});
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  iconSize?: number;
  color?: string;
  round?: boolean;
  disabled?: boolean;
  haptic?: boolean;
  style?: ViewStyle | ((state: PressableStateCallbackType) => ViewStyle);
  onPress?: () => void;
  hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
  testID?: string;
}

export function IconButton({
  name,
  variant = 'surface',
  size = 'md',
  iconSize: customIconSize,
  color: customColor,
  round = true,
  disabled = false,
  haptic = true,
  style,
  onPress,
  hitSlop = 6,
  testID,
}: IconButtonProps) {
  const colors = useColors();
  const responsive = useResponsiveDimensions();

  const handlePress = () => {
    if (disabled) return;
    if (haptic) {
      Haptics.selectionAsync().catch(() => {});
    }
    onPress?.();
  };

  const getSpecs = (): { dimension: number; iconSize: number; radius: number; bg: string; border: string; iconColor: string } => {
    let dimension = responsive.header.iconBtnSize;
    let iconSize = customIconSize ?? (name === 'x' ? Math.round(dimension * 0.5) : responsive.header.iconBtnIconSize);

    if (size === 'lg') {
      dimension = responsive.scaleWidth(50);
      iconSize = customIconSize ?? (name === 'x' ? Math.round(dimension * 0.5) : Math.round(dimension * 0.44));
    } else if (size === 'sm') {
      dimension = responsive.scaleWidth(36);
      iconSize = customIconSize ?? (name === 'x' ? Math.round(dimension * 0.5) : Math.round(dimension * 0.44));
    }

    let radius: number = round ? dimension / 2 : DesignSystem.radius.sm;

    let bg = colors.card;
    let border = colors.border;
    let iconColor = colors.foreground;

    if (name === 'x' && (variant === 'primary' || variant === 'surface')) {
      iconSize = customIconSize ?? Math.round(dimension * 0.5);
      bg = colors.primary;
      border = 'transparent';
      iconColor = colors.primaryForeground;
    } else if (variant === 'primary') {
      bg = colors.primary + '18';
      border = colors.primary;
      iconColor = colors.primary;
    } else if (variant === 'ghost') {
      bg = 'transparent';
      border = 'transparent';
      iconColor = colors.foreground;
    } else if (variant === 'destructive') {
      bg = colors.destructiveBg;
      border = colors.destructive;
      iconColor = colors.destructive;
    }

    if (customColor) {
      iconColor = customColor;
    }

    return { dimension, iconSize, radius, bg, border, iconColor };
  };

  const specs = getSpecs();

  return (
    <Pressable
      testID={testID}
      onPress={handlePress}
      disabled={disabled}
      hitSlop={hitSlop}
      style={(state) => [
        styles.base,
        {
          width: specs.dimension,
          height: specs.dimension,
          borderRadius: specs.radius,
          backgroundColor: specs.bg,
          borderColor: specs.border,
          borderWidth: variant === 'ghost' ? 0 : 1,
          opacity: disabled ? 0.45 : state.pressed ? 0.78 : 1,
        },
        typeof style === 'function' ? style(state) : style,
      ]}
    >
      <Icon name={name as any} size={specs.iconSize} color={specs.iconColor} strokeWidth={2} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
