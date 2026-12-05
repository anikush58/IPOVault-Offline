import React, { useState, useMemo, useEffect } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useTheme } from '@/context/ThemeContext';
import { ScoopedBottomSheet } from '@/components/ui/ScoopedBottomSheet';
import { PrimaryCTAButton } from '@/components/ui/PrimaryCTAButton';
import { useDB, type User, type BankAccount, type ApplicationWithDetails } from '@/context/DBContext';

type Props = {
  visible: boolean;
  filterUserIds: string[];
  filterBrokers: string[];
  filterYear: string | null;
  filterIpoNames: string[];
  filterBankNames?: string[];
  hideBank?: boolean;
  hideBroker?: boolean;
  customIpoNames?: string[];
  onFilterChange: (
    userIds: string[],
    brokers: string[],
    year: string | null,
    ipoNames: string[],
    bankNames?: string[]
  ) => void;
  onClose: () => void;
};

type PickerType = 'bank' | 'user' | 'broker' | 'year' | 'ipo' | null;

const DEFAULT_POPULAR_BANKS = [
  'Axis Bank',
  'Bank of Baroda',
  'Canara Bank',
  'HDFC Bank',
  'ICICI Bank',
  'IDFC FIRST Bank',
  'IndusInd Bank',
  'Kotak Mahindra Bank',
  'Punjab National Bank',
  'State Bank of India (SBI)',
  'Union Bank of India',
  'Yes Bank',
];

export function FilterSheet({
  visible,
  filterUserIds,
  filterBrokers,
  filterYear,
  filterIpoNames,
  filterBankNames = [],
  hideBank = false,
  hideBroker = false,
  customIpoNames,
  onFilterChange,
  onClose,
}: Props) {
  const colors = useColors();
  const { resolvedScheme } = useTheme();
  const isDark = resolvedScheme === 'dark';
  const { users, applications, bankAccounts } = useDB();

  const [activePicker, setActivePicker] = useState<PickerType>(null);
  const [pickerSearch, setPickerSearch] = useState('');

  useEffect(() => {
    if (!visible) {
      setActivePicker(null);
      setPickerSearch('');
    }
  }, [visible]);

  const activeUsers = useMemo(() => users.filter((u: User) => u.archived !== 1), [users]);
  const brokers = useMemo(
    () => [...new Set(activeUsers.map((u: User) => u.broker).filter((b): b is string => Boolean(b)))].sort(),
    [activeUsers]
  );
  const banks = useMemo(
    () =>
      [
        ...new Set([
          ...DEFAULT_POPULAR_BANKS,
          ...activeUsers.map((u: User) => u.bank_name),
          ...bankAccounts.map((b: BankAccount) => b.bank_name),
          ...applications.map((a: ApplicationWithDetails) => a.user_bank_name),
          ...applications.map((a: ApplicationWithDetails) => (a as any).bank_name),
        ]),
      ]
        .filter((b): b is string => Boolean(b && typeof b === 'string' && b.trim().length > 0))
        .map((b) => b.trim())
        .filter((b, idx, self) => self.findIndex((x) => x.toLowerCase() === b.toLowerCase()) === idx)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })),
    [activeUsers, bankAccounts, applications]
  );

  const defaultIpoNames = useMemo(
    () => [...new Set(applications.map((a) => a.ipo_name).filter((name): name is string => Boolean(name)))].sort(),
    [applications]
  );

  const ipoNames = customIpoNames ?? defaultIpoNames;

  const currentYear = new Date().getFullYear().toString();
  const years = useMemo(
    () =>
      [
        ...new Set([
          currentYear,
          ...applications
            .map((a) => (a.open_date ? (a.open_date.match(/\d{4}/)?.[0] || null) : null))
            .filter((y): y is string => y !== null),
        ]),
      ].sort((a, b) => b.localeCompare(a)),
    [applications, currentYear]
  );

  const activeCount =
    filterUserIds.length +
    filterBrokers.length +
    (filterYear ? 1 : 0) +
    filterIpoNames.length +
    filterBankNames.length;

  const bankLabel =
    filterBankNames.length === 0
      ? 'All'
      : filterBankNames.length === 1
      ? filterBankNames[0]
      : `${filterBankNames.length} selected`;

  const userLabel =
    filterUserIds.length === 0
      ? 'All'
      : filterUserIds.length === 1
      ? activeUsers.find((u) => u.id === filterUserIds[0])?.name || '1 selected'
      : `${filterUserIds.length} selected`;

  const brokerLabel =
    filterBrokers.length === 0
      ? 'All'
      : filterBrokers.length === 1
      ? filterBrokers[0]
      : `${filterBrokers.length} selected`;

  const yearLabel = filterYear ? filterYear : 'All';

  const ipoLabel =
    filterIpoNames.length === 0
      ? 'All'
      : filterIpoNames.length === 1
      ? filterIpoNames[0]
      : `${filterIpoNames.length} selected`;

  const openPicker = (type: PickerType) => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setPickerSearch('');
    setActivePicker(type);
  };

  const handleClearAll = () => {
    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    } catch {}
    onFilterChange([], [], null, [], []);
  };

  const handleApply = () => {
    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {}
    onClose();
  };

  const filterRows: {
    key: Exclude<PickerType, null>;
    label: string;
    value: string;
    active: boolean;
    icon: React.ComponentProps<typeof Feather>['name'];
  }[] = [
    {
      key: 'user',
      label: 'Applicant',
      value: userLabel,
      active: filterUserIds.length > 0,
      icon: 'users',
    },
    ...(!hideBank
      ? [
          {
            key: 'bank' as const,
            label: 'Bank',
            value: bankLabel,
            active: filterBankNames.length > 0,
            icon: 'credit-card' as const,
          },
        ]
      : []),
    ...(!hideBroker
      ? [
          {
            key: 'broker' as const,
            label: 'Broker',
            value: brokerLabel,
            active: filterBrokers.length > 0,
            icon: 'briefcase' as const,
          },
        ]
      : []),
    {
      key: 'year',
      label: 'Year',
      value: yearLabel,
      active: Boolean(filterYear),
      icon: 'calendar',
    },
    {
      key: 'ipo',
      label: 'IPO',
      value: ipoLabel,
      active: filterIpoNames.length > 0,
      icon: 'trending-up',
    },
  ];

  const renderPickerTitle = () => {
    switch (activePicker) {
      case 'bank':
        return 'Bank';
      case 'user':
        return 'Applicant';
      case 'broker':
        return 'Broker';
      case 'year':
        return 'Year';
      case 'ipo':
        return 'IPO';
      default:
        return 'Filters';
    }
  };

  const renderOptionRow = (
    key: string,
    title: string,
    selected: boolean,
    onPress: () => void,
    isLast: boolean,
    subtitle?: string
  ) => (
    <TouchableOpacity
      key={key}
      onPress={onPress}
      activeOpacity={0.72}
      style={[
        styles.optionRow,
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
      ]}
    >
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text
          style={[
            styles.optionLabel,
            {
              color: colors.foreground,
              fontFamily: selected ? 'GoogleSansFlex_600SemiBold' : 'GoogleSansFlex_500Medium',
            },
          ]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.optionSub, { color: colors.mutedForeground }]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {selected ? <Feather name="check" size={17} color={colors.foreground} /> : null}
    </TouchableOpacity>
  );

  const renderPickerList = () => {
    if (activePicker === 'bank') {
      const filtered = banks.filter((b) => b.toLowerCase().includes(pickerSearch.toLowerCase()));
      return (
        <>
          {renderOptionRow(
            '__all_banks',
            'All Banks',
            filterBankNames.length === 0,
            () => {
              onFilterChange(filterUserIds, filterBrokers, filterYear, filterIpoNames, []);
              try {
                Haptics.selectionAsync();
              } catch {}
            },
            filtered.length === 0
          )}
          {filtered.map((b, idx) => {
            const selected = filterBankNames.some((x) => x.trim().toLowerCase() === b.trim().toLowerCase());
            return renderOptionRow(
              b,
              b,
              selected,
              () => {
                const next = selected
                  ? filterBankNames.filter((x) => x.trim().toLowerCase() !== b.trim().toLowerCase())
                  : [...filterBankNames, b];
                onFilterChange(filterUserIds, filterBrokers, filterYear, filterIpoNames, next);
                try {
                  Haptics.selectionAsync();
                } catch {}
              },
              idx === filtered.length - 1
            );
          })}
        </>
      );
    }

    if (activePicker === 'user') {
      const filtered = activeUsers.filter(
        (u) =>
          u.name.toLowerCase().includes(pickerSearch.toLowerCase()) ||
          (u.broker || '').toLowerCase().includes(pickerSearch.toLowerCase())
      );
      return (
        <>
          {renderOptionRow(
            '__all_users',
            'All Applicants',
            filterUserIds.length === 0,
            () => {
              onFilterChange([], filterBrokers, filterYear, filterIpoNames, filterBankNames);
              try {
                Haptics.selectionAsync();
              } catch {}
            },
            filtered.length === 0
          )}
          {filtered.map((u, idx) => {
            const selected = filterUserIds.includes(u.id);
            return renderOptionRow(
              u.id,
              u.name,
              selected,
              () => {
                const next = selected ? filterUserIds.filter((x) => x !== u.id) : [...filterUserIds, u.id];
                onFilterChange(next, filterBrokers, filterYear, filterIpoNames, filterBankNames);
                try {
                  Haptics.selectionAsync();
                } catch {}
              },
              idx === filtered.length - 1,
              u.broker || undefined
            );
          })}
        </>
      );
    }

    if (activePicker === 'broker') {
      const filtered = brokers.filter((b) => b.toLowerCase().includes(pickerSearch.toLowerCase()));
      return (
        <>
          {renderOptionRow(
            '__all_brokers',
            'All Brokers',
            filterBrokers.length === 0,
            () => {
              onFilterChange(filterUserIds, [], filterYear, filterIpoNames, filterBankNames);
              try {
                Haptics.selectionAsync();
              } catch {}
            },
            filtered.length === 0
          )}
          {filtered.map((b, idx) => {
            const selected = filterBrokers.includes(b);
            return renderOptionRow(
              b,
              b,
              selected,
              () => {
                const next = selected ? filterBrokers.filter((x) => x !== b) : [...filterBrokers, b];
                onFilterChange(filterUserIds, next, filterYear, filterIpoNames, filterBankNames);
                try {
                  Haptics.selectionAsync();
                } catch {}
              },
              idx === filtered.length - 1
            );
          })}
        </>
      );
    }

    if (activePicker === 'year') {
      return (
        <>
          {renderOptionRow(
            '__all_years',
            'All Years',
            !filterYear,
            () => {
              onFilterChange(filterUserIds, filterBrokers, null, filterIpoNames, filterBankNames);
              try {
                Haptics.selectionAsync();
              } catch {}
            },
            years.length === 0
          )}
          {years.map((y, idx) =>
            renderOptionRow(
              y,
              y,
              filterYear === y,
              () => {
                onFilterChange(filterUserIds, filterBrokers, y, filterIpoNames, filterBankNames);
                try {
                  Haptics.selectionAsync();
                } catch {}
              },
              idx === years.length - 1
            )
          )}
        </>
      );
    }

    if (activePicker === 'ipo') {
      const filtered = ipoNames.filter((name) => name.toLowerCase().includes(pickerSearch.toLowerCase()));
      return (
        <>
          {renderOptionRow(
            '__all_ipos',
            'All IPOs',
            filterIpoNames.length === 0,
            () => {
              onFilterChange(filterUserIds, filterBrokers, filterYear, [], filterBankNames);
              try {
                Haptics.selectionAsync();
              } catch {}
            },
            filtered.length === 0
          )}
          {filtered.map((name, idx) => {
            const selected = filterIpoNames.includes(name);
            return renderOptionRow(
              name,
              name,
              selected,
              () => {
                const next = selected ? filterIpoNames.filter((x) => x !== name) : [...filterIpoNames, name];
                onFilterChange(filterUserIds, filterBrokers, filterYear, next, filterBankNames);
                try {
                  Haptics.selectionAsync();
                } catch {}
              },
              idx === filtered.length - 1
            );
          })}
        </>
      );
    }

    return null;
  };

  return (
    <ScoopedBottomSheet visible={visible} onClose={onClose} maxHeight="84%">
      {/* Sheet Header */}
      <View style={styles.header}>
        {activePicker ? (
          <TouchableOpacity
            onPress={() => setActivePicker(null)}
            style={styles.backRow}
            activeOpacity={0.7}
            hitSlop={8}
          >
            <Feather name="chevron-left" size={20} color={colors.foreground} />
            <Text style={[styles.title, { color: colors.foreground }]}>{renderPickerTitle()}</Text>
          </TouchableOpacity>
        ) : (
          <Text style={[styles.title, { color: colors.foreground }]}>Filters</Text>
        )}

        {!activePicker && activeCount > 0 ? (
          <TouchableOpacity onPress={handleClearAll} activeOpacity={0.7} hitSlop={8}>
            <Text style={[styles.resetText, { color: colors.mutedForeground }]}>Reset</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {activePicker ? (
        <>
          {activePicker !== 'year' && (
            <View
              style={[
                styles.searchBox,
                {
                  borderColor: colors.border,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#F1F5F9',
                },
              ]}
            >
              <Feather name="search" size={15} color={colors.mutedForeground} />
              <TextInput
                placeholder={`Search ${renderPickerTitle().toLowerCase()}…`}
                placeholderTextColor={colors.mutedForeground}
                value={pickerSearch}
                onChangeText={setPickerSearch}
                style={[styles.searchInput, { color: colors.foreground }]}
              />
              {pickerSearch.length > 0 && (
                <TouchableOpacity onPress={() => setPickerSearch('')} hitSlop={8}>
                  <Feather name="x" size={15} color={colors.mutedForeground} />
                </TouchableOpacity>
              )}
            </View>
          )}

          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={{ flexShrink: 1, flexGrow: 0, maxHeight: 380 }}
            contentContainerStyle={styles.pickerScroll}
            showsVerticalScrollIndicator={false}
          >
            {renderPickerList()}
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            <PrimaryCTAButton onPress={() => setActivePicker(null)} title="Done" />
          </View>
        </>
      ) : (
        <>
          <ScrollView
            style={{ flexShrink: 1, flexGrow: 0 }}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            <View style={[styles.groupedCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              {filterRows.map((row, idx) => {
                const isLast = idx === filterRows.length - 1;
                return (
                  <TouchableOpacity
                    key={row.key}
                    onPress={() => openPicker(row.key)}
                    activeOpacity={0.72}
                    style={[
                      styles.filterRow,
                      !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
                    ]}
                  >
                    <View style={styles.iconSlot}>
                      <Feather name={row.icon} size={17} color={colors.foreground} />
                    </View>
                    <Text style={[styles.rowLabel, { color: colors.foreground }]}>{row.label}</Text>
                    <Text
                      style={[
                        styles.rowValue,
                        { color: row.active ? colors.foreground : colors.mutedForeground },
                      ]}
                      numberOfLines={1}
                    >
                      {row.value}
                    </Text>
                    <Feather name="chevron-right" size={16} color={colors.mutedForeground} />
                  </TouchableOpacity>
                );
              })}
            </View>
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: colors.border }]}>
            <PrimaryCTAButton
              onPress={handleApply}
              title={activeCount > 0 ? `Apply (${activeCount})` : 'Apply Filters'}
            />
          </View>
        </>
      )}
    </ScoopedBottomSheet>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 2,
    paddingBottom: 12,
  },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 18,
    fontFamily: 'GoogleSansFlex_600SemiBold',
    letterSpacing: -0.3,
  },
  resetText: {
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  groupedCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    minHeight: 52,
    gap: 12,
  },
  iconSlot: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: {
    fontSize: 15,
    fontFamily: 'GoogleSansFlex_500Medium',
  },
  rowValue: {
    flex: 1,
    textAlign: 'right',
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_400Regular',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    marginHorizontal: 20,
    height: 42,
    marginBottom: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: 'GoogleSansFlex_400Regular',
    padding: 0,
    includeFontPadding: false,
  },
  pickerScroll: {
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingVertical: 10,
  },
  optionLabel: {
    fontSize: 15,
  },
  optionSub: {
    fontSize: 12,
    fontFamily: 'GoogleSansFlex_400Regular',
    marginTop: 1,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 20 : 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
