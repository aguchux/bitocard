import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ChartColumn, ChevronRight } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { SpendBars } from '@/components/report-charts';
import { SkeletonText } from '@/components/skeleton';
import { inter, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import type { AccountSummary, CustomerReport } from '@/lib/types';

/**
 * Home's orders card: what the customer spent, their orders, those on the way and delivered this month as three
 * tiles, and the last 30 days' spend as bars. The whole card opens their report.
 */
export function OrdersCard() {
  const theme = useTheme();
  const summary = useQuery({ queryKey: ['account-summary'], queryFn: () => api<AccountSummary>('/v1/store/account/summary') });
  const recent = useQuery({ queryKey: ['report', '30d'], queryFn: () => api<CustomerReport>('/v1/store/account/report?period=30d') });
  const figures = summary.data;
  const [spent, ...others] = figures?.orders_total ?? [];
  const tiles = figures
    ? [
        { label: 'Orders', value: figures.orders.total, soft: theme.pinkSoft, ink: theme.pinkText },
        { label: 'On the way', value: figures.orders.in_progress, soft: theme.warnSoft, ink: theme.warn },
        { label: 'This month', value: figures.delivered_this_month, soft: theme.goodSoft, ink: theme.good },
      ]
    : [];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Your orders. Open your report"
      onPress={() => router.push('/report')}
      style={({ pressed }) => [styles.card, { backgroundColor: theme.card, borderColor: theme.line, opacity: pressed ? 0.9 : 1 }]}>
      <View style={styles.top}>
        <View style={[styles.icon, { backgroundColor: theme.pinkSoft }]}>
          <ChartColumn size={20} color={theme.pinkText} />
        </View>
        <View style={{ flex: 1 }}>
          <T kind="heading" accessibilityRole="header">
            Your orders
          </T>
          <T kind="caption" muted>
            Spent on delivered orders
          </T>
        </View>
        <View style={styles.link}>
          <T kind="label" color={theme.pinkText}>
            Report
          </T>
          <ChevronRight size={18} color={theme.pinkText} />
        </View>
      </View>

      {figures ? (
        <>
          <T style={styles.amount} numberOfLines={1} adjustsFontSizeToFit>
            {spent ? formatMoney(spent.amount, spent.currency, { cents: false }) : '—'}
          </T>
          {others.length ? (
            <T kind="caption" muted>
              + {others.length} other {others.length === 1 ? 'currency' : 'currencies'}
            </T>
          ) : null}
          <View style={styles.tiles}>
            {tiles.map(tile => (
              <View key={tile.label} style={[styles.tile, { backgroundColor: tile.soft }]} accessible accessibilityLabel={`${tile.label}: ${tile.value}`}>
                <T style={[styles.tileValue, { color: tile.ink }]}>{tile.value}</T>
                <T kind="caption" muted numberOfLines={1}>
                  {tile.label}
                </T>
              </View>
            ))}
          </View>
        </>
      ) : summary.isError ? (
        <T muted>Could not be read just now.</T>
      ) : (
        <SkeletonText lines={2} label="Loading your orders" />
      )}

      {recent.data && recent.data.series.some(point => point.spent > 0) ? (
        <View style={{ gap: 4 }}>
          <T kind="caption" muted>
            Last 30 days
          </T>
          <SpendBars series={recent.data.series} currency={recent.data.currency} bucket="day" height={56} />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, borderWidth: 1, padding: 16, gap: 12 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  amount: { fontFamily: inter.extrabold, fontSize: 30, lineHeight: 36, letterSpacing: -0.5 },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 12, gap: 2 },
  tileValue: { fontFamily: inter.extrabold, fontSize: 22, lineHeight: 28 },
});
