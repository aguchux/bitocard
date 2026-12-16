import { Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { inter, T, useTheme } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import { type Reward, rewardState } from '@/lib/withdrawals';

/** A payment card's shape (ISO/IEC 7810 ID-1). */
export const cardRatio = 1.586;

const faces = [
  ['#070f4c', '#2a1b5c'],
  ['#1a0b3d', '#5b1648'],
  ['#05203f', '#0b3a5c'],
  ['#2b0b2a', '#070f4c'],
] as const;

/** A card's face, picked from its id so it keeps its look. */
const faceOf = (id: string) => faces[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % faces.length];

export function Face({ id, width }: { id: string; width: number }) {
  const [from, to] = faceOf(id);
  const height = width / cardRatio;
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <LinearGradient id={`g${id}`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={from} />
          <Stop offset="1" stopColor={to} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width={width} height={height} rx="20" fill={`url(#g${id})`} />
      <Circle cx={width * 0.92} cy={height * 0.08} r={height * 0.62} fill="#ff2382" opacity={0.18} />
      <Circle cx={width * 0.98} cy={height * 0.9} r={height * 0.38} fill="#ffffff" opacity={0.05} />
    </Svg>
  );
}

export const toneColours = { good: '#34d399', warn: '#fbbf24', bad: '#f87171', muted: '#c9cde4' } as const;

/**
 * A cash-out drawn as a card: the amount, the masked email it was sent to and where it stands. It is the Tremendous
 * reward, not a card BitoCard issues, so it never shows a card number.
 */
export function RewardCard({ reward, width, onPress, style }: { reward: Reward; width: number; onPress?: () => void; style?: ViewStyle }) {
  const state = rewardState(reward);
  const amount = formatMoney(reward.amount, reward.currency);
  const body = (
    <View style={[styles.card, { width, height: width / cardRatio }, style]}>
      <Face id={reward.id} width={width} />
      <View style={styles.top}>
        <T kind="small" color="#c9cde4" style={styles.brand}>
          TREMENDOUS REWARD
        </T>
        <View style={[styles.chip, { borderColor: toneColours[state.tone] }]}>
          <View style={[styles.dot, { backgroundColor: toneColours[state.tone] }]} />
          <T kind="small" color="#ffffff">
            {state.label}
          </T>
        </View>
      </View>
      <View style={styles.emv} accessibilityElementsHidden importantForAccessibility="no">
        <View style={styles.emvLine} />
        <View style={[styles.emvLine, { width: 18 }]} />
      </View>
      <T style={styles.amount} color="#ffffff">
        {amount}
      </T>
      <View style={styles.bottom}>
        <View style={{ flex: 1 }}>
          <T kind="small" color="#c9cde4">
            SENT TO
          </T>
          <T kind="label" color="#ffffff" numberOfLines={1}>
            {reward.account?.detail ?? 'Your email'}
          </T>
        </View>
        <T kind="small" color="#c9cde4">
          {new Date(reward.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' })}
        </T>
      </View>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${amount} cash-out, ${state.label}`} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.85 }}>
      {body}
    </Pressable>
  );
}

/** The blank card with a plus: starts a cash-out. */
export function AddRewardCard({ width, onPress, compact }: { width: number; onPress: () => void; compact?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      testID="cash-out-card"
      accessibilityRole="button"
      accessibilityLabel="Cash out to a Visa or gift card"
      accessibilityHint="Withdraw wallet money as a Tremendous reward emailed to you"
      onPress={onPress}
      style={({ pressed }) => [styles.blank, { width, height: compact ? undefined : width / cardRatio, borderColor: theme.field, backgroundColor: theme.card }, pressed && { opacity: 0.8 }]}>
      <View style={[styles.plus, { backgroundColor: theme.pinkSoft }]}>
        <Plus color={theme.pink} size={26} />
      </View>
      <T kind="label" style={{ fontFamily: inter.bold }}>
        Cash out
      </T>
      <T kind="small" muted style={{ textAlign: 'center' }}>
        To a Visa or gift card, emailed to you through Tremendous
      </T>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, padding: 18, justifyContent: 'space-between', overflow: 'hidden' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  brand: { letterSpacing: 1.5, fontFamily: inter.bold },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  emv: { width: 40, height: 30, borderRadius: 6, backgroundColor: '#e8c36a', opacity: 0.85, padding: 6, gap: 5, justifyContent: 'center' },
  emvLine: { height: 2, width: 28, backgroundColor: '#8a6a1f', borderRadius: 1 },
  amount: { fontFamily: inter.extrabold, fontSize: 28, letterSpacing: 0.5 },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  blank: { borderRadius: 20, borderWidth: 2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 18 },
  plus: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
});
