import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';

import { AddRewardCard } from '@/components/reward-card';
import { inter, T, useTheme } from '@/components/ui';
import { AddVirtualCard, VirtualCardFace } from '@/components/virtual-card';
import { type CardSummary, offersCards, openCards } from '@/lib/cards';
import { formatMoney } from '@/lib/money';
import type { SpinRewards, Wallet } from '@/lib/types';

/** One card on Home's slider: a wallet, or the spin rewards waiting to be moved into one. */
export type BalanceCard = { key: string; title: string; amount: string; label: string; action: { label: string; onPress: () => void }; secondary?: { label: string; onPress: () => void } };

/**
 * Every wallet (the home currency first), then spin rewards while there are some. Where virtual cards are offered the
 * blank card is Get a card, so Cash out moves onto each wallet card (`withCashOut`).
 */
export function balanceCards(wallet: Wallet | undefined, spins: SpinRewards | undefined, withCashOut = false): BalanceCard[] {
  const wallets = [...(wallet?.wallets ?? [])].sort((a, b) => Number(b.primary) - Number(a.primary));
  const cards: BalanceCard[] = wallets.map(item => {
    const amount = formatMoney(item.balance, item.currency);
    return {
      key: item.currency,
      title: `${item.currency} wallet`,
      amount,
      label: `${item.currency} wallet balance ${amount}`,
      action: { label: 'Add funds', onPress: () => router.push({ pathname: '/add-funds', params: { currency: item.currency } }) },
      ...(withCashOut ? { secondary: { label: 'Cash out', onPress: () => router.push({ pathname: '/cash-out', params: { currency: item.currency } }) } } : {}),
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

/**
 * Home's wallets and balances: a row slid with a finger, one card at a time, the next one peeking from the right. The
 * virtual cards the customer holds come after the wallets, then the blank card with a plus: Get a card where cards are
 * offered (the owner's decision, 16 December 2026), else Cash out.
 */
export function WalletCards({ wallet, spins, cards: summary, loading }: { wallet?: Wallet; spins?: SpinRewards; cards?: CardSummary; loading: boolean }) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const [current, setCurrent] = useState(0);
  const getCard = offersCards(summary);
  const cards = balanceCards(wallet, spins, getCard);
  const virtual = openCards(summary);
  // The blank card with a plus always ends the row, so there is always one to slide to.
  const count = cards.length + virtual.length + 1;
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
            <View style={styles.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel={`${card.action.label}, ${card.title}`} onPress={card.action.onPress} style={[styles.button, { backgroundColor: theme.pink }]}>
                <T kind="label" color="#ffffff" style={{ fontFamily: inter.bold }}>
                  {card.action.label}
                </T>
              </Pressable>
              {card.secondary ? (
                <Pressable accessibilityRole="button" accessibilityLabel={`${card.secondary.label}, ${card.title}`} onPress={card.secondary.onPress} style={[styles.button, styles.secondary]}>
                  <T kind="label" color="#ffffff" style={{ fontFamily: inter.bold }}>
                    {card.secondary.label}
                  </T>
                </Pressable>
              ) : null}
            </View>
          </View>
        ))}
        {virtual.map(card => (
          <VirtualCardFace key={card.id} card={card} width={cardWidth} onPress={() => router.push({ pathname: '/cards/[id]', params: { id: card.id } })} />
        ))}
        {getCard ? (
          <AddVirtualCard width={cardWidth} compact onPress={() => router.push(summary!.available && summary!.cards_left > 0 ? '/cards/new' : '/cards')} />
        ) : (
          <AddRewardCard width={cardWidth} compact onPress={() => router.push('/cash-out')} />
        )}
      </ScrollView>
      <View style={styles.dots} accessible accessibilityLabel={`Card ${Math.min(current, count - 1) + 1} of ${count}`}>
        {[...cards.map(card => card.key), ...virtual.map(card => card.id), 'blank'].map((key, index) => (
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
  actions: { flexDirection: 'row', gap: 10 },
  button: { flex: 1, minHeight: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  secondary: { backgroundColor: 'rgba(255,255,255,0.14)' },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 6 },
  dot: { height: 7, borderRadius: 4 },
});
