import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { AddRewardCard } from '@/components/reward-card';
import { inter, T, useTheme } from '@/components/ui';
import { formatMoney } from '@/lib/money';
import type { SpinRewards, Wallet } from '@/lib/types';

/** One card on Home's slider: a wallet, or the spin rewards waiting to be moved into one. */
export type BalanceCard = { key: string; title: string; amount: string; label: string; action: { label: string; onPress: () => void } };

/** Every wallet (the home currency first), then spin rewards while there are some. */
export function balanceCards(wallet: Wallet | undefined, spins: SpinRewards | undefined): BalanceCard[] {
  const wallets = [...(wallet?.wallets ?? [])].sort((a, b) => Number(b.primary) - Number(a.primary));
  const cards: BalanceCard[] = wallets.map(item => {
    const amount = formatMoney(item.balance, item.currency);
    return {
      key: item.currency,
      title: `${item.currency} wallet`,
      amount,
      label: `${item.currency} wallet balance ${amount}`,
      action: { label: 'Add funds', onPress: () => router.push({ pathname: '/add-funds', params: { currency: item.currency } }) },
    };
  });
  const held = spins?.rewards.balances ?? [];
  if (held.length) {
    const amount = held.map(item => formatMoney(item.amount, item.currency)).join(' + ');
    cards.push({ key: 'spin', title: 'Spin rewards', amount, label: `Spin rewards ${amount}`, action: { label: 'Move to my wallet', onPress: () => router.push('/spin') } });
  }
  return cards;
}

const shades = ['#070f4c', '#2a1b5c', '#0b3326', '#3a1530', '#0b2a45'];
const gap = 12;
/** How much of the next card shows at the right, so it is plain there is more to slide to. */
const peek = 36;

/** Home's wallets and balances: a row slid with a finger, one card at a time, the next one peeking from the right. */
export function WalletCards({ wallet, spins, loading }: { wallet?: Wallet; spins?: SpinRewards; loading: boolean }) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [current, setCurrent] = useState(0);
  const cards = balanceCards(wallet, spins);
  // The blank card with a plus (cash out) always ends the row, so there is always one to slide to.
  const count = cards.length + 1;
  // The page has 20 points each side; the row runs to the screen's edges.
  const cardWidth = width - 40 - peek;
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => setCurrent(Math.round(event.nativeEvent.contentOffset.x / (cardWidth + gap)));

  if (!cards.length) {
    return (
      <View style={[styles.card, { backgroundColor: theme.navy }]} accessible accessibilityLabel="Your wallet">
        <T kind="label" color={theme.onNavySecondary}>
          Your wallet
        </T>
        <T kind="amount" color="#ffffff">
          {loading ? '…' : '—'}
        </T>
      </View>
    );
  }

  return (
    <View style={{ gap: 10 }}>
      <ScrollView
        horizontal
        testID="wallet-cards"
        showsHorizontalScrollIndicator={false}
        snapToInterval={cardWidth + gap}
        snapToAlignment="start"
        decelerationRate="fast"
        disableIntervalMomentum
        onMomentumScrollEnd={onScroll}
        style={styles.row}
        contentContainerStyle={styles.rowContent}>
        {cards.map((card, index) => (
          <View key={card.key} testID={`wallet-card-${card.key}`} style={[styles.card, { width: cardWidth, backgroundColor: shades[index % shades.length] }]}>
            <T kind="label" color={theme.onNavySecondary} accessible accessibilityLabel={card.label}>
              {card.title}
            </T>
            <T kind="amount" color="#ffffff" importantForAccessibility="no" accessibilityElementsHidden>
              {card.amount}
            </T>
            <Pressable accessibilityRole="button" accessibilityLabel={`${card.action.label}, ${card.title}`} onPress={card.action.onPress} style={[styles.button, { backgroundColor: theme.pink }]}>
              <T kind="label" color="#ffffff" style={{ fontFamily: inter.bold }}>
                {card.action.label}
              </T>
            </Pressable>
          </View>
        ))}
        <AddRewardCard width={cardWidth} compact onPress={() => router.push('/cash-out')} />
      </ScrollView>
      <View style={styles.dots} accessible accessibilityLabel={`Card ${Math.min(current, count - 1) + 1} of ${count}`}>
        {[...cards.map(card => card.key), 'cash-out'].map((key, index) => (
          <View key={key} style={[styles.dot, { backgroundColor: index === current ? theme.pink : theme.line, width: index === current ? 18 : 7 }]} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { marginHorizontal: -20 },
  rowContent: { paddingHorizontal: 20, gap },
  card: { borderRadius: 22, padding: 20, gap: 14 },
  button: { minHeight: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { height: 7, borderRadius: 4 },
});
