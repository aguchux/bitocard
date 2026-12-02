import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { SlidersHorizontal, X } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonTiles } from '@/components/skeleton';
import { CardArt } from '@/components/brand-tile';
import { filterLabels, GiftCardFilters, useGiftCardFacets } from '@/components/gift-card-filters';
import { Button, Card, Field, inter, Notice, Page, Segmented, T, useTheme } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import { saleStatusOf } from '@/lib/gift-cards';
import { formatMoney } from '@/lib/money';
import { filterCount, type CatalogueFilters } from '@/lib/products';
import type { GiftCardSale } from '@/lib/types';
import { useCatalogue } from '@/lib/use-catalogue';

/**
 * Gift cards: Buy (the cards on sale, by brand) or Sell (never the cards on sale: a way into the Sell screen, which lists
 * only the cards BitoCard buys, and the customer's own sales).
 */
export default function GiftCardsTab() {
  const theme = useTheme();
  const { customer } = useAccount();
  const country = customer?.country ?? 'NG';
  const currency = customer?.currency ?? 'NGN';
  // Buy or Sell follows Home's tile (`?mode=`) until the customer switches it here.
  const params = useLocalSearchParams<{ mode?: string }>();
  const asked = params.mode === 'sell' ? 'sell' : 'buy';
  const [picked, setPicked] = useState<{ asked: string; mode: 'buy' | 'sell' } | null>(null);
  const mode = picked && picked.asked === asked ? picked.mode : asked;
  const setMode = (next: 'buy' | 'sell') => setPicked({ asked, mode: next });
  const [words, setWords] = useState('');
  const [filters, setFilters] = useState<CatalogueFilters>({});
  const [filtering, setFiltering] = useState(false);
  const { facets, countries } = useGiftCardFacets(country);
  const chips = filterLabels(filters, facets, countries);
  const count = filterCount(filters);
  // 60 at a time with Show more, and searched and filtered by the API across every card (a market has about 1,700).
  const catalogue = useCatalogue('gift_cards', country, currency, words, mode === 'buy', filters);
  const sales = useQuery({ queryKey: ['gift-card-sales'], enabled: mode === 'sell', queryFn: () => api<{ data: GiftCardSale[] }>('/v1/store/gift-card-sales') });
  const shown = catalogue.products;

  return (
    <Page header={false}>
      <T kind="title" accessibilityRole="header">
        Gift cards
      </T>
      <Segmented
        label="Buy or sell"
        value={mode}
        onChange={setMode}
        options={[
          { key: 'buy', label: 'Buy' },
          { key: 'sell', label: 'Sell' },
        ]}
      />
      {mode === 'sell' ? (
        <Card>
          <T kind="heading">Sell a gift card</T>
          <T muted>Choose from the cards we buy, add its value and its photos or code, and see exactly what you get. Paid into your wallet once the card is checked and accepted.</T>
          <Button kind="accent" label="Sell a gift card" onPress={() => router.push('/sell')} />
        </Card>
      ) : null}
      {mode === 'buy' ? (
      <>
      <Field
        label="Find a gift card"
        value={words}
        onChangeText={setWords}
        placeholder="Amazon, Apple, Steam…"
        autoCorrect={false}
        action={{ label: count ? `Filters, ${count} on` : 'Filters', icon: SlidersHorizontal, onPress: () => setFiltering(true) }}
      />
      {chips.length ? (
        <View style={styles.chips}>
          {chips.map(chip => (
            <Pressable key={chip.key} accessibilityRole="button" accessibilityLabel={`Remove filter ${chip.label}`} onPress={() => setFilters(current => ({ ...current, [chip.key]: undefined }))} style={[styles.chip, { backgroundColor: theme.pinkSoft }]}>
              <T kind="small" color={theme.pinkText} style={{ fontFamily: inter.semibold }}>
                {chip.label}
              </T>
              <X size={14} color={theme.pinkText} />
            </Pressable>
          ))}
          <Pressable accessibilityRole="button" onPress={() => setFilters({})} style={styles.chip} hitSlop={6}>
            <T kind="small" color={theme.textSecondary} style={{ fontFamily: inter.semibold }}>
              Clear all
            </T>
          </Pressable>
        </View>
      ) : null}
      <GiftCardFilters
        visible={filtering}
        value={filters}
        market={country}
        onClose={() => setFiltering(false)}
        onApply={next => {
          setFilters(next);
          setFiltering(false);
        }}
      />
      <T kind="small" muted>
        Codes are delivered in the app and by email, usually in seconds.
      </T>
      </>
      ) : null}

      {mode === 'sell' && sales.data?.data.length ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <T kind="heading" style={{ flex: 1 }}>
              Your sales
            </T>
            <Pressable accessibilityRole="button" onPress={() => router.push('/sold')} hitSlop={8}>
              <T kind="label" color={theme.pinkText}>
                See all
              </T>
            </Pressable>
          </View>
          {sales.data.data.slice(0, 5).map(sale => {
            const status = saleStatusOf(sale.status);
            return (
              <Pressable key={sale.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/sale/[id]', params: { id: sale.id } })}>
                <Card style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T style={{ fontFamily: inter.semibold }}>{sale.card.name}</T>
                    <T kind="small" color={{ good: theme.good, warn: theme.warn, bad: theme.bad }[status.tone]}>
                      {status.label}
                    </T>
                  </View>
                  <T style={{ fontFamily: inter.bold }}>{formatMoney(sale.paid ?? sale.quoted, sale.currency)}</T>
                </Card>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {mode === 'buy' ? (
        <>
          {catalogue.pending ? <SkeletonTiles count={6} label="Loading gift cards" /> : null}
          {catalogue.error && !catalogue.loaded ? <Notice tone="bad">The gift cards could not be loaded. Check your connection.</Notice> : null}
          {catalogue.loaded && shown.length === 0 ? <T muted>{count || words.trim() ? 'No gift card matches. Try fewer filters.' : 'No gift card matches.'}</T> : null}
          <View style={styles.grid}>
            {shown.map(product => (
              <Pressable
                key={product.id}
                accessibilityRole="button"
                accessibilityLabel={product.name}
                onPress={() => router.push({ pathname: '/gift-card/[key]', params: { key: product.key } })}
                style={[styles.card, { backgroundColor: theme.card, borderColor: theme.line }]}>
                <CardArt brand={product.brand} logo={product.logo_url} />
                <T style={{ fontFamily: inter.semibold }} numberOfLines={2}>
                  {product.name}
                </T>
                <T kind="small" muted>
                  From {formatMoney(product.from, product.face_currency, { cents: false })}
                </T>
              </Pressable>
            ))}
          </View>
          {catalogue.hasMore ? <Button kind="secondary" label="Show more gift cards" busy={catalogue.loadingMore} onPress={catalogue.more} icon={null} /> : null}
        </>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: -8 },
  chip: { minHeight: 34, borderRadius: 17, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6 },
  card: { width: '47%', flexGrow: 1, maxWidth: '50%', borderRadius: 18, borderWidth: 1, padding: 10, gap: 8 },
});
