import React, { useMemo } from 'react';
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColors } from '@/hooks/useColors';
import { type ApplicationWithDetails } from '@/context/DBContext';
import { calculateAppTaxAndNet } from '@/utils/calculations';
import { formatCurrency } from '@/utils/formatters';

// ── Types ─────────────────────────────────────────────────────────────────────

type LeaderEntry = {
  id: string;
  name: string;
  netProfit: number;
  soldCount: number;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function computeRankings(applications: ApplicationWithDetails[]): LeaderEntry[] {
  const map: Record<string, { name: string; netProfit: number; soldCount: number }> = {};

  for (const a of applications) {
    if (a.status !== 'Sold' && a.status !== 'Holding') continue;
    const key = String(a.user_id);
    const name = a.user_name;
    if (!map[key]) map[key] = { name, netProfit: 0, soldCount: 0 };
    const { netPL } = calculateAppTaxAndNet(a);
    map[key].netProfit += netPL;
    map[key].soldCount += 1;
  }

  return Object.entries(map)
    .map(([id, d]) => ({ id, ...d }))
    .sort((a, b) => b.netProfit - a.netProfit);
}

// ── Rank column ───────────────────────────────────────────────────────────────

function RankLabel({ rank, colors }: { rank: number; colors: ReturnType<typeof useColors> }) {
  return (
    <View style={badge.wrap}>
      <Text
        style={[
          badge.text,
          { color: rank === 1 ? colors.foreground : colors.mutedForeground },
        ]}
      >
        #{rank}
      </Text>
    </View>
  );
}

const badge = StyleSheet.create({
  wrap: { width: 26, alignItems: 'flex-start', justifyContent: 'center' },
  text: { fontSize: 13, fontFamily: 'GoogleSansFlex_600SemiBold', fontVariant: ['tabular-nums'] },
});

// ── Row ───────────────────────────────────────────────────────────────────────

function LeaderRow({
  entry,
  rank,
  isLast = false,
  colors,
}: {
  entry: LeaderEntry;
  rank: number;
  isLast?: boolean;
  colors: ReturnType<typeof useColors>;
}) {
  const isPos = entry.netProfit >= 0;

  return (
    <View
      style={[
        row.wrap,
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
      ]}
    >
      <RankLabel rank={rank} colors={colors} />

      <View style={row.info}>
        <Text style={[row.name, { color: colors.foreground }]} numberOfLines={1}>
          {entry.name}
        </Text>
        <Text style={[row.sub, { color: colors.mutedForeground }]}>
          {entry.soldCount} {entry.soldCount === 1 ? 'sale' : 'sales'}
        </Text>
      </View>
      <Text style={[row.profit, { color: isPos ? colors.positive : colors.negative }]}>
        {isPos ? '+' : ''}{formatCurrency(entry.netProfit)}
      </Text>
    </View>
  );
}

const CARD_PADDING_H = 18;

const row = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, paddingHorizontal: CARD_PADDING_H },
  info: { flex: 1 },
  name: { fontSize: 14.5, fontFamily: 'GoogleSansFlex_600SemiBold', letterSpacing: -0.1 },
  sub: { fontSize: 11.5, fontFamily: 'GoogleSansFlex_400Regular', marginTop: 1 },
  profit: { fontSize: 14.5, fontFamily: 'GoogleSansFlex_600SemiBold', letterSpacing: -0.2, fontVariant: ['tabular-nums'] },
});

// ── Main component ────────────────────────────────────────────────────────────

type Props = { applications: ApplicationWithDetails[]; searchQuery?: string };

export function Leaderboard({ applications, searchQuery = '' }: Props) {
  const colors = useColors();
  const router = useRouter();

  const rankings = useMemo(
    () => computeRankings(applications),
    [applications],
  );

  const filteredRankings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rankings;
    return rankings.filter((e) => e.name.toLowerCase().includes(q));
  }, [rankings, searchQuery]);

  const top5 = filteredRankings.slice(0, 5);
  const hasData = filteredRankings.length > 0;

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>

      {/* Header */}
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.foreground }]}>Leaderboard</Text>

        <TouchableOpacity
          onPress={() => router.push('/leaderboard')}
          style={styles.viewMoreBtn}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Text style={[styles.viewMoreText, { color: colors.mutedForeground }]}>
            See all
          </Text>
          <Feather name="chevron-right" size={14} color={colors.mutedForeground} />
        </TouchableOpacity>
      </View>

      {/* Content */}
      {!hasData ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>No rankings yet</Text>
          <Text style={[styles.emptySub, { color: colors.mutedForeground }]}>
            Appears once applications are marked as Sold
          </Text>
        </View>
      ) : (
        <View style={styles.list}>
          {top5.map((entry, i) => (
            <LeaderRow
              key={entry.id}
              entry={entry}
              rank={i + 1}
              isLast={i === top5.length - 1}
              colors={colors}
            />
          ))}
        </View>
      )}
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginTop: 0,
    marginBottom: 20,
    borderRadius: 16,
    borderWidth: 1,
    paddingTop: 16,
    paddingBottom: 6,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: CARD_PADDING_H,
    marginBottom: 6,
  },
  title: { fontSize: 17, fontFamily: 'GoogleSansFlex_600SemiBold', letterSpacing: -0.2 },

  viewMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
  },
  viewMoreText: {
    fontSize: 13,
    fontFamily: 'GoogleSansFlex_500Medium',
  },

  list: {},

  empty: { alignItems: 'center', paddingVertical: 24, paddingHorizontal: 24, gap: 4 },
  emptyTitle: { fontSize: 14.5, fontFamily: 'GoogleSansFlex_600SemiBold', letterSpacing: -0.2 },
  emptySub: { fontSize: 12.5, fontFamily: 'GoogleSansFlex_400Regular', textAlign: 'center', lineHeight: 18 },
});


