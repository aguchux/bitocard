import { Redirect, router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SkeletonList } from '@/components/skeleton';
import { BrandTile } from '@/components/brand-tile';
import { Button, Card, Field, Notice, Page, Segmented, T } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { ApiError } from '@/lib/api';
import { categoryRoute, productRoute } from '@/lib/links';
import { formatMoney } from '@/lib/money';
import { categoryLabels } from '@/lib/products';
import { useCatalogue } from '@/lib/use-catalogue';

/** bitocard.com's menu groups that hold more than one category the app lists here (Bills: electricity and pay-TV). */
const groups: Record<string, string[]> = { bills: ['bills', 'pay_tv'] };

/**
 * What is on sale in a category (or the Bills group) in the customer's market, by brand, with a filter: electricity
 * and other bills, pay-TV, software, VPN. Gift cards and top-ups have their own tabs.
 */
export default function BrowseScreen() {
  const params = useLocalSearchParams<{ category?: string }>();
  const { customer } = useAccount();
  const country = customer?.country ?? 'NG';
  const asked = params.category ?? 'bills';
  const choices = groups[asked] ?? [asked];
  const [chosen, setChosen] = useState(choices[0]!);
  const category = choices.includes(chosen) ? chosen : choices[0]!;
  const [filter, setFilter] = useState('');
  const own = categoryRoute(category);
  // 60 at a time with Show more, searched by the API across the whole category.
  const catalogue = useCatalogue(category, country, customer?.currency, filter, own.pathname === '/browse');
  // Gift cards, airtime and data open their tabs.
  if (own.pathname !== '/browse') return <Redirect href={own as Href} />;

  const words = filter.trim();
  const shown = catalogue.products;
  return (
    <Page>
      <Stack.Screen options={{ title: choices.length > 1 ? 'Pay bills' : (categoryLabels[category] ?? 'Products') }} />
      {choices.length > 1 ? <Segmented label="What to pay" value={category} onChange={setChosen} options={choices.map(key => ({ key, label: key === 'bills' ? 'Electricity and bills' : (categoryLabels[key] ?? key) }))} /> : null}
      <Field label="Find" value={filter} onChangeText={setFilter} placeholder={category === 'pay_tv' ? 'DStv, GOtv…' : category === 'bills' ? 'Your electricity company…' : 'Search'} autoCorrect={false} />
      {catalogue.pending ? <SkeletonList rows={5} label="Loading products" /> : null}
      {catalogue.error && !catalogue.loaded ? <Notice tone="bad">{catalogue.error instanceof ApiError ? catalogue.error.message : 'These could not be loaded. Check your connection.'}</Notice> : null}
      {catalogue.loaded && shown.length === 0 ? <Notice>{words ? 'Nothing matches.' : 'Nothing on sale here in your country yet.'}</Notice> : null}
      {shown.map(product => (
        <Pressable key={product.id} accessibilityRole="button" accessibilityLabel={product.name} onPress={() => router.push(productRoute(product) as Href)}>
          <Card style={styles.row}>
            <BrandTile brand={product.brand} logo={product.logo_url} size={44} />
            <View style={{ flex: 1 }}>
              <T kind="label">{product.name}</T>
              <T kind="small" muted>
                {product.denomination_type === 'range' ? 'Any amount from ' : ''}
                {formatMoney(product.from, product.face_currency, { cents: false })}
                {product.denomination_type === 'fixed' && product.to > product.from ? ` to ${formatMoney(product.to, product.face_currency, { cents: false })}` : ''}
              </T>
            </View>
          </Card>
        </Pressable>
      ))}
      {catalogue.hasMore ? <Button kind="secondary" label="Show more" busy={catalogue.loadingMore} onPress={catalogue.more} icon={null} /> : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
