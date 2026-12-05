import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';
import { getResponsiveDimensions, type ResponsiveDimensions } from '@/utils/responsive';

export type { ResponsiveDimensions };

/**
 * Reactive hook returning device-adaptive layout dimensions computed from
 * the current window width, height, and fontScale.
 */
export function useResponsiveDimensions(): ResponsiveDimensions {
  const { width, height, fontScale } = useWindowDimensions();

  return useMemo(
    () => getResponsiveDimensions({ width, height, fontScale }),
    [width, height, fontScale],
  );
}
