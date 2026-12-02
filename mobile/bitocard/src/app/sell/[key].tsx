import { useQuery } from '@tanstack/react-query';
import { Stack, useLocalSearchParams } from 'expo-router';

import { SellCardForm } from '@/components/sell-card-form';
import { SkeletonChips } from '@/components/skeleton';
import { Notice, Page } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { api } from '@/lib/api';
import type { SellOptions } from '@/lib/types';

/** Sell one gift card of BitoCard's catalogue: the kinds of it BitoCard buys, then the sell form. */
export default function SellCard() {
  const { key } = useLocalSearchParams<{ key: string }>();
  const { customer } = useAccount();
  const country = customer?.country ?? 'NG';
  const options = useQuery({ queryKey: ['sell-offers', key, country], queryFn: () => api<SellOptions>(`/v1/store/gift-card-sales/offers?product=${encodeURIComponent(key)}&country=${country}`) });

  return (
    <Page>
      <Stack.Screen options={{ title: 'Sell a gift card' }} />
      {options.isPending ? <SkeletonChips count={3} label="Loading what you can sell" /> : null}
      {options.isError ? <Notice tone="bad">What we pay could not be loaded. Check your connection.</Notice> : null}
      {options.data && !options.data.available ? <Notice>BitoCard does not buy this card right now.</Notice> : null}
      {options.data?.offers.length ? <SellCardForm offers={options.data.offers} /> : null}
    </Page>
  );
}
