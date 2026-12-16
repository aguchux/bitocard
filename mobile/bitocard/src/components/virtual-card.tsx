import { CreditCard, Eye, Plus } from 'lucide-react-native';
import { Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { cardRatio, Face, toneColours } from '@/components/reward-card';
import { inter, T, useTheme } from '@/components/ui';
import { cardName, cardState, expiry, type VirtualCard } from '@/lib/cards';
import { formatMoney } from '@/lib/money';

/**
 * A virtual card drawn as a real card: its name, brand, the last four digits, expiry and balance. Never the full
 * number: that is shown only in the revealed view, from the card partner's token.
 */
export function VirtualCardFace({ card, width, onPress, onReveal, style }: { card: VirtualCard; width: number; onPress?: () => void; onReveal?: () => void; style?: ViewStyle }) {
  const state = cardState(card);
  const balance = formatMoney(card.balance, card.currency);
  const body = (
    <View testID={`virtual-card-${card.id}`} style={[styles.card, { width, height: width / cardRatio }, style]}>
      <Face id={card.id} width={width} />
      <View style={styles.top}>
        <T kind="small" color="#c9cde4" style={styles.brand} numberOfLines={1}>
          {cardName(card).toUpperCase()}
        </T>
        <View style={[styles.chip, { borderColor: toneColours[state.tone] }]}>
          <View style={[styles.dot, { backgroundColor: toneColours[state.tone] }]} />
          <T kind="small" color="#ffffff">
            {state.label}
          </T>
        </View>
      </View>
      <View style={styles.middle}>
        <View style={styles.emv} accessibilityElementsHidden importantForAccessibility="no">
          <View style={styles.emvLine} />
          <View style={[styles.emvLine, { width: 18 }]} />
        </View>
        {onReveal ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Show card details" hitSlop={10} onPress={onReveal} style={styles.eye}>
            <Eye color="#ffffff" size={20} />
          </Pressable>
        ) : null}
      </View>
      <T style={styles.number} color="#ffffff" accessibilityLabel={card.last4 ? `Card ending ${card.last4}` : 'Card number not ready yet'}>
        •••• •••• •••• {card.last4 ?? '••••'}
      </T>
      <View style={styles.bottom}>
        <View style={{ flex: 1 }}>
          <T kind="small" color="#c9cde4">
            BALANCE
          </T>
          <T kind="label" color="#ffffff" style={{ fontFamily: inter.bold }}>
            {balance}
          </T>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <T kind="small" color="#c9cde4">
            {expiry(card)}
          </T>
          <T kind="label" color="#ffffff" style={styles.network}>
            {card.brand.toUpperCase()}
          </T>
        </View>
      </View>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${cardName(card)} ending ${card.last4 ?? 'soon'}, ${balance}, ${state.label}`} onPress={onPress} style={({ pressed }) => pressed && { opacity: 0.85 }}>
      {body}
    </Pressable>
  );
}

/** The blank card with a plus: get a virtual card. It took the place of Cash out on Home's slider. */
export function AddVirtualCard({ width, onPress, compact }: { width: number; onPress: () => void; compact?: boolean }) {
  const theme = useTheme();
  return (
    <Pressable
      testID="get-card"
      accessibilityRole="button"
      accessibilityLabel="Get a virtual card"
      accessibilityHint="A US dollar card for paying online, loaded from your wallet"
      onPress={onPress}
      style={({ pressed }) => [styles.blank, { width, height: compact ? undefined : width / cardRatio, borderColor: theme.field, backgroundColor: theme.card }, pressed && { opacity: 0.8 }]}>
      <View style={[styles.plus, { backgroundColor: theme.pinkSoft }]}>
        <Plus color={theme.pink} size={26} />
      </View>
      <T kind="label" style={{ fontFamily: inter.bold }}>
        Get a card
      </T>
      <T kind="small" muted style={{ textAlign: 'center' }}>
        A US dollar virtual card for paying online, loaded from your wallet
      </T>
    </Pressable>
  );
}

/** A small card icon tile, for lists. */
export function CardIcon() {
  const theme = useTheme();
  return (
    <View style={[styles.icon, { backgroundColor: theme.pinkSoft }]}>
      <CreditCard color={theme.pink} size={20} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, padding: 18, justifyContent: 'space-between', overflow: 'hidden' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  brand: { letterSpacing: 1.5, fontFamily: inter.bold, flexShrink: 1 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  middle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  emv: { width: 40, height: 30, borderRadius: 6, backgroundColor: '#e8c36a', opacity: 0.85, padding: 6, gap: 5, justifyContent: 'center' },
  emvLine: { height: 2, width: 28, backgroundColor: '#8a6a1f', borderRadius: 1 },
  eye: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  number: { fontFamily: inter.semibold, fontSize: 19, letterSpacing: 2 },
  network: { fontFamily: inter.extrabold, letterSpacing: 1 },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', gap: 12 },
  blank: { borderRadius: 20, borderWidth: 2, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 18 },
  plus: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
