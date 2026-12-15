import { useMutation, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowDownLeft, ArrowUpRight, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { OutcomeBar, SpendBars } from '@/components/report-charts';
import { SkeletonDetail } from '@/components/skeleton';
import { Button, Card, inter, Notice, Segmented, T, useBottomSpace, useTheme } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { statusOf } from '@/lib/orders';
import { openReportPdf, percent, reportPeriods } from '@/lib/report';
import type { CustomerReport, ReportPeriod } from '@/lib/types';

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const sum = (list: Array<{ amount: number; currency: string }>, currency: string) => (list.length ? list.map(item => formatMoney(item.amount, item.currency, { cents: false })).join(' + ') : formatMoney(0, currency, { cents: false }));

/**
 * The customer's report, as bitocard.com's /account/report: their figures since they joined (or a recent period),
 * spend per day or month, how their orders ended, categories and products, money in and out of their wallets and the
 * latest of each, with Download PDF (opened in the phone's browser).
 */
export default function ReportScreen() {
  const theme = useTheme();
  const bottom = useBottomSpace();
  const [period, setPeriod] = useState<ReportPeriod>('all');
  const report = useQuery({ queryKey: ['report', period], queryFn: () => api<CustomerReport>(`/v1/store/account/report?period=${period}`) });
  const pdf = useMutation({ mutationFn: () => openReportPdf(period) });
  const data = report.data;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.background }}
      contentContainerStyle={[styles.page, { paddingBottom: bottom }]}
      refreshControl={<RefreshControl refreshing={report.isRefetching} onRefresh={() => void report.refetch()} />}>
      <Segmented label="Period" value={period} onChange={setPeriod} options={reportPeriods} />
      {data ? (
        <T kind="small" muted>
          {data.period.label}: {date(data.period.from)} to {date(data.period.to)}
          {data.mode === 'test' ? ' · test orders' : ''}
        </T>
      ) : null}

      <Button label="Download PDF" kind="accent" onPress={() => pdf.mutate()} busy={pdf.isPending} />
      {pdf.isError ? <Notice tone="bad">{pdf.error instanceof ApiError ? pdf.error.message : 'Your report could not be opened. Check your connection.'}</Notice> : null}

      {report.isError ? <Notice tone="bad">Your report could not be read. Pull down to try again.</Notice> : null}
      {report.isPending ? <SkeletonDetail label="Loading your report" /> : null}

      {data ? (
        <>
          <View style={styles.grid}>
            <Tile label="Spent" value={sum(data.spent, data.currency)} note="Delivered orders" tint={theme.pinkSoft} ink={theme.pinkText} />
            <Tile label="Orders" value={String(data.orders.total)} note={data.orders.in_progress ? `${data.orders.in_progress} on the way` : undefined} tint={theme.card} ink={theme.text} />
            <Tile label="Delivered" value={String(data.orders.successful)} note={`Success rate ${percent(data.success_rate_bps)}`} tint={theme.goodSoft} ink={theme.good} />
            <Tile label="Average order" value={data.average_order ? formatMoney(data.average_order.amount, data.average_order.currency, { cents: false }) : '—'} tint={theme.card} ink={theme.text} />
            <Tile label="Refunded" value={String(data.orders.refunded)} note={data.refunded.length ? sum(data.refunded, data.currency) : undefined} tint={theme.card} ink={theme.text} />
            <Tile label="Failed" value={String(data.orders.failed)} note="Payments not completed" tint={theme.badSoft} ink={theme.bad} />
          </View>

          <Card>
            <T kind="heading" accessibilityRole="header">
              Spent per {data.period.bucket}
            </T>
            <SpendBars series={data.series} currency={data.currency} bucket={data.period.bucket} />
          </Card>

          <Card>
            <T kind="heading" accessibilityRole="header">
              How your orders ended
            </T>
            <OutcomeBar orders={data.orders} />
          </Card>

          <Card>
            <T kind="heading" accessibilityRole="header">
              What you bought
            </T>
            {data.categories.length ? (
              data.categories.map(category => {
                const top = Math.max(1, ...data.categories.map(item => item.amount));
                return (
                  <View key={category.category} style={{ gap: 6 }}>
                    <View style={styles.row}>
                      <T style={{ flex: 1, fontFamily: inter.semibold }}>{category.label}</T>
                      <T kind="small" muted>
                        {category.count} ·{' '}
                      </T>
                      <T kind="small" style={{ fontFamily: inter.bold }}>
                        {formatMoney(category.amount, category.currency, { cents: false })}
                      </T>
                    </View>
                    <View style={[styles.track, { backgroundColor: theme.line }]}>
                      <View style={[styles.fill, { width: `${Math.max(3, (category.amount / top) * 100)}%`, backgroundColor: theme.navy }]} />
                    </View>
                  </View>
                );
              })
            ) : (
              <T kind="small" muted>
                Nothing delivered in this period yet.
              </T>
            )}
          </Card>

          {data.top_products.length ? (
            <Card>
              <T kind="heading" accessibilityRole="header">
                Most bought
              </T>
              {data.top_products.map((product, i) => (
                <View key={product.name} style={styles.row}>
                  <T kind="small" muted style={{ width: 20 }}>
                    {i + 1}.
                  </T>
                  <T style={{ flex: 1 }} numberOfLines={1}>
                    {product.name}
                  </T>
                  <T kind="small" muted>
                    {product.count}×{' '}
                  </T>
                  <T kind="small" style={{ fontFamily: inter.bold }}>
                    {formatMoney(product.amount, product.currency, { cents: false })}
                  </T>
                </View>
              ))}
            </Card>
          ) : null}

          <Card>
            <T kind="heading" accessibilityRole="header">
              Your wallets
            </T>
            <T kind="small" muted>
              In {sum(data.wallet.in, data.currency)} · out {sum(data.wallet.out, data.currency)}
              {data.wallet.balances.length ? ` · balance now ${sum(data.wallet.balances, data.currency)}` : ''}
            </T>
            {data.wallet.by_type.map(row => (
              <View key={`${row.label}:${row.direction}:${row.currency}`} style={styles.row} accessible accessibilityLabel={`${row.label}, ${row.direction === 'in' ? 'in' : 'out'}, ${formatMoney(row.amount, row.currency)}`}>
                {row.direction === 'in' ? <ArrowDownLeft size={16} color={theme.good} /> : <ArrowUpRight size={16} color={theme.warn} />}
                <T style={{ flex: 1 }}>{row.label}</T>
                <T kind="small" muted>
                  {row.count}×{' '}
                </T>
                <T kind="small" style={{ fontFamily: inter.bold }} color={row.direction === 'in' ? theme.good : undefined}>
                  {row.direction === 'in' ? '+' : '−'}
                  {formatMoney(row.amount, row.currency, { cents: false })}
                </T>
              </View>
            ))}
          </Card>

          <Card>
            <View style={styles.row}>
              <T kind="heading" accessibilityRole="header" style={{ flex: 1 }}>
                Orders ({data.order_list.total})
              </T>
              <Pressable accessibilityRole="link" onPress={() => router.push('/orders')} style={styles.more}>
                <T kind="label" color={theme.pinkText}>
                  All orders
                </T>
                <ChevronRight size={16} color={theme.pinkText} />
              </Pressable>
            </View>
            {data.order_list.data.length ? (
              data.order_list.data.map(order => {
                const status = statusOf(order.status as Parameters<typeof statusOf>[0]);
                return (
                  <Pressable key={order.id} accessibilityRole="button" accessibilityLabel={`${order.product}, ${formatMoney(order.amount, order.currency)}, ${status.label}`} onPress={() => router.push({ pathname: '/order/[id]', params: { id: order.id } })} style={[styles.order, { borderTopColor: theme.line }]}>
                    <View style={{ flex: 1 }}>
                      <T style={{ fontFamily: inter.semibold }} numberOfLines={1}>
                        {order.product}
                      </T>
                      <T kind="caption" muted>
                        {[order.recipient, date(order.created_at)].filter(Boolean).join(' · ')}
                      </T>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <T kind="small" style={{ fontFamily: inter.bold }}>
                        {formatMoney(order.amount, order.currency)}
                      </T>
                      <T kind="caption" color={{ good: theme.good, warn: theme.warn, bad: theme.bad, neutral: theme.textSecondary }[status.tone]}>
                        {status.label}
                      </T>
                    </View>
                  </Pressable>
                );
              })
            ) : (
              <T kind="small" muted>
                No orders in this period.
              </T>
            )}
            {data.order_list.total > data.order_list.data.length ? (
              <T kind="caption" muted>
                The newest {data.order_list.data.length}; the PDF has every one.
              </T>
            ) : null}
          </Card>
        </>
      ) : null}
    </ScrollView>
  );
}

function Tile({ label, value, note, tint, ink }: { label: string; value: string; note?: string; tint: string; ink: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.tile, { backgroundColor: tint, borderColor: theme.line }]} accessible accessibilityLabel={`${label}: ${value}${note ? `, ${note}` : ''}`}>
      <T kind="caption" muted>
        {label}
      </T>
      <T style={[styles.tileValue, { color: ink }]} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </T>
      {note ? (
        <T kind="caption" muted numberOfLines={1}>
          {note}
        </T>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 14 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { flexBasis: '47%', flexGrow: 1, borderRadius: 16, borderWidth: 1, padding: 12, gap: 2 },
  tileValue: { fontFamily: inter.extrabold, fontSize: 22, lineHeight: 28 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  track: { height: 8, borderRadius: 4 },
  fill: { height: 8, borderRadius: 4 },
  more: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  order: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 10, borderTopWidth: 1 },
});
