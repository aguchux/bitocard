import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SellCardForm } from '@/components/sell-card-form';
import { SkeletonChips } from '@/components/skeleton';
import { Chip, Field, Notice, Page, Segmented, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { type CardForm, sellCards, sellCategories, sellCountries } from '@/lib/sell-choices';
import type { SellOptions } from '@/lib/types';

/**
 * Sell a gift card: only the cards BitoCard buys (never the cards on sale), chosen as the buyer files them: the
 * category (Amazon, iTunes, Steam…), optionally whether it is a physical card or an e-code and its country, then the
 * exact card, then its value, photos or code, the exact payout and Sell.
 */
export default function SellGiftCard() {
  const theme = useTheme();
  const { customer } = useAccount();
  const country = customer?.country ?? 'NG';
  const options = useQuery({ queryKey: ['sell-offers', 'all', country], queryFn: () => api<SellOptions>(`/v1/store/gift-card-sales/offers?country=${country}`) });
  const offers = options.data?.offers ?? [];
  const [words, setWords] = useState('');
  const [category, setCategory] = useState('');
  const [form, setForm] = useState<CardForm>('');
  const [from, setFrom] = useState('');
  const [offerId, setOfferId] = useState('');
  const categories = sellCategories(offers, words);
  const countries = category ? sellCountries(offers, category) : [];
  const cards = category ? sellCards(offers, category, form, from) : [];
  const offer = cards.find(card => card.id === offerId) ?? (cards.length === 1 ? cards[0] : undefined);

  const chooseCategory = (name: string) => {
    setCategory(name);
    setFrom('');
    setOfferId('');
  };

  return (
    <Page>
      <Stack.Screen options={{ title: 'Sell a gift card' }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <T muted style={{ flex: 1 }}>
          Choose your card. You are paid into your wallet once it is checked and accepted.
        </T>
        <Pressable accessibilityRole="button" onPress={() => router.push('/sold')} hitSlop={8}>
          <T kind="label" color={theme.pinkText}>
            Your sales
          </T>
        </Pressable>
      </View>
      {options.isPending ? <SkeletonChips count={6} label="Loading the cards we buy" /> : null}
      {options.isError ? <Notice tone="bad">The cards we buy could not be loaded. Check your connection.</Notice> : null}
      {options.data && !options.data.available ? <Notice>Selling gift cards is not open for your account yet. Check back soon.</Notice> : null}

      {offers.length ? (
        category ? (
          <View style={{ gap: 8 }}>
            <T kind="label">Gift card category</T>
            <View style={styles.row}>
              <Chip ring selected label={category} onPress={() => chooseCategory('')} />
              <Pressable accessibilityRole="button" onPress={() => chooseCategory('')} hitSlop={8}>
                <T kind="label" color={theme.pinkText}>
                  Change
                </T>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            <Field label="Gift card category" value={words} onChangeText={setWords} placeholder="Amazon, iTunes, Steam…" autoCorrect={false} />
            <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel="Gift card category">
              {categories.map(item => (
                <Chip key={item.name} selected={false} label={item.name} onPress={() => chooseCategory(item.name)} />
              ))}
            </View>
            {!categories.length ? <T muted>No category matches. Try fewer letters.</T> : null}
          </View>
        )
      ) : null}

      {category ? (
        <>
          <Segmented
            label="Card form"
            value={form || 'any'}
            onChange={key => {
              setForm(key === 'any' ? '' : key);
              setOfferId('');
            }}
            options={[
              { key: 'any', label: 'Any form' },
              { key: 'physical', label: 'Physical' },
              { key: 'ecode', label: 'E-code' },
            ]}
          />
          {countries.length > 1 ? (
            <View style={{ gap: 8 }}>
              <T kind="label">Card country</T>
              <View style={styles.wrap} accessibilityRole="radiogroup" accessibilityLabel="Card country">
                <Chip selected={!from} label="Any" onPress={() => (setFrom(''), setOfferId(''))} />
                {countries.map(item => (
                  <Chip key={item.code} selected={from === item.code} label={item.label} onPress={() => (setFrom(item.code), setOfferId(''))} />
                ))}
              </View>
            </View>
          ) : null}
          <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Gift card">
            <T kind="label">Gift card</T>
            {cards.map(card => (
              <Chip key={card.id} ring selected={card.id === offer?.id} label={`${card.name} · ${formatMoney(card.rate, card.currency)} per 1`} onPress={() => setOfferId(card.id)} />
            ))}
            {!cards.length ? <T muted>None matches. Choose Any form or Any country.</T> : null}
          </View>
        </>
      ) : null}

      {offer ? <SellCardForm key={`${offer.id}-${form}`} offers={[offer]} form={form || null} /> : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});
