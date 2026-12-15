import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';

import { T, useTheme } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { bucketLabel } from '@/lib/report';
import type { CustomerReport } from '@/lib/types';

/** Bars of what was spent per day or month (its width from the space it is given); read aloud as the peak and range. */
export function SpendBars({ series, currency, bucket, height = 120, color }: { series: CustomerReport['series']; currency: string; bucket: 'day' | 'month'; height?: number; color?: string }) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const peak = Math.max(0, ...series.map(point => point.spent));
  if (!peak || !series.length) {
    return (
      <T kind="small" muted style={{ paddingVertical: 16, textAlign: 'center' }}>
        Nothing delivered in this period yet.
      </T>
    );
  }
  const step = width / series.length;
  const bar = Math.max(2, step * 0.66);
  const first = bucketLabel(series[0]!.key, bucket);
  const last = bucketLabel(series.at(-1)!.key, bucket);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`Spent per ${bucket}, ${first} to ${last}. Highest ${formatMoney(peak, currency, { cents: false })}.`} testID="spend-bars">
      <View style={{ height }} onLayout={event => setWidth(event.nativeEvent.layout.width)}>
        {width ? (
          <Svg width={width} height={height}>
            <Line x1={0} x2={width} y1={height - 1} y2={height - 1} stroke={theme.line} strokeWidth={2} />
            {series.map((point, i) => {
              const h = (point.spent / peak) * (height - 6);
              return h > 0 ? <Rect key={point.key} x={i * step + (step - bar) / 2} y={height - 1 - h} width={bar} height={h} rx={Math.min(3, bar / 3)} fill={color ?? theme.pink} /> : null;
            })}
          </Svg>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
        <T kind="caption" muted>
          {first}
        </T>
        <T kind="caption" muted>
          Peak {formatMoney(peak, currency, { cents: false })}
        </T>
        <T kind="caption" muted>
          {last}
        </T>
      </View>
    </View>
  );
}

/** Every order of the period in one bar, split by how it ended, with each count. */
export function OutcomeBar({ orders }: { orders: CustomerReport['orders'] }) {
  const theme = useTheme();
  const parts = [
    { key: 'successful', label: 'Delivered', color: theme.good },
    { key: 'in_progress', label: 'On the way', color: theme.warn },
    { key: 'refunded', label: 'Refunded', color: theme.textSecondary },
    { key: 'failed', label: 'Failed', color: theme.bad },
  ] as const;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: theme.line }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {orders.total ? parts.map(part => (orders[part.key] ? <View key={part.key} style={{ flex: orders[part.key], backgroundColor: part.color }} /> : null)) : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 6 }}>
        {parts.map(part => (
          <View key={part.key} style={{ width: '50%', flexDirection: 'row', alignItems: 'center', gap: 8 }} accessible accessibilityLabel={`${part.label}: ${orders[part.key]}`}>
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: part.color }} />
            <T kind="small" muted>
              {part.label}
            </T>
            <T kind="small" style={{ fontFamily: 'Inter_700Bold' }}>
              {orders[part.key]}
            </T>
          </View>
        ))}
      </View>
    </View>
  );
}
