import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { ShimmerGroup, ShimmerBlock } from '@/components/ui/Shimmer';

export function NotificationsSkeleton() {
  const colors = useColors();

  return (
    <ShimmerGroup>
      <View style={styles.container}>
        {[1, 2, 3, 4, 5].map((item) => (
          <View
            key={item}
            style={[styles.notifRow, { borderBottomColor: colors.border }]}
          >
            <ShimmerBlock width={20} height={20} borderRadius={10} />
            <View style={{ flex: 1, gap: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <ShimmerBlock width="60%" height={14} borderRadius={4} />
                <ShimmerBlock width={40} height={10} borderRadius={3} />
              </View>
              <ShimmerBlock width="95%" height={12} borderRadius={4} />
              <ShimmerBlock width="72%" height={12} borderRadius={4} />
            </View>
          </View>
        ))}
      </View>
    </ShimmerGroup>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingTop: 4,
  },
  notifRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
});
