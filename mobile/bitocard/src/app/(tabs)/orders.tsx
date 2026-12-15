import { useInfiniteQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrandTile, networkBrand } from '@/components/brand-tile';
import { SkeletonList } from '@/components/skeleton';
import { Button, Notice, Segmented, T, useTheme } from '@/components/ui';
import { api } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { recipientOf, statusOf } from '@/lib/orders';
import type { Checkout, Page, StoreBrand } from '@/lib/types';

type Show = 'all' | 'progress' | 'delivered' | 'refunded';

const mobileCategories = new Set(['airtime', 'data', 'mobile_money']);

/** The order's brand to draw beside it: the API's own picture and colour, else the network's icon for airtime and data. */
function orderBrand(product: Checkout['product']): StoreBrand {
  const name = product.brand_name ?? product.brand;
  const fallback = mobileCategories.has(product.category) ? networkBrand(product.brand, name) : null;
  return {
    slug: product.brand,
    name,
    logo_url: product.logo_url ?? fallback?.logo_url ?? null,
    color: product.color ?? fallback?.color ?? null,
    initials: product.initials ?? name.slice(0, 2).toUpperCase(),
  };
}

/** Every order, newest first, filtered on the server (so every page is full); more load as the list ends. */
export default function OrdersTab() {
  const theme = useTheme();
  const [show, setShow] = useState<Show>('all');
  const orders = useInfiniteQuery({
    queryKey: ['orders', 'list', show],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ limit: '20' });
      if (show !== 'all') query.set('show', show);
      if (pageParam) query.set('starting_after', pageParam);
      return api<Page<Checkout>>(`/v1/store/checkouts?${query}`);
    },
    getNextPageParam: last => (last.has_more ? (last.data.at(-1)?.id ?? null) : null),
  });
  const items = orders.data?.pages.flatMap(page => page.data) ?? [];
  const more = () => {
    if (orders.hasNextPage && !orders.isFetchingNextPage && !orders.isFetchNextPageError) void orders.fetchNextPage();
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: theme.background }}>
      <FlatList
        testID="orders-list"
        data={items}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={orders.isRefetching} onRefresh={() => void orders.refetch()} />}
        onEndReached={more}
        onEndReachedThreshold={0.6}
        ListHeaderComponent={
          <View style={{ gap: 16, marginBottom: 6 }}>
            <T kind="title" accessibilityRole="header">
              Orders
            </T>
            <Segmented
              label="Show"
              value={show}
              onChange={setShow}
              options={[
                { key: 'all', label: 'All' },
                { key: 'progress', label: 'Sending' },
                { key: 'delivered', label: 'Delivered' },
                { key: 'refunded', label: 'Refunded' },
              ]}
            />
            {orders.isError ? <Notice tone="bad">Your orders could not be read. Pull down to try again.</Notice> : null}
          </View>
        }
        ListEmptyComponent={
          orders.isPending ? (
            <SkeletonList rows={5} label="Loading your orders" />
          ) : orders.isError ? undefined : (
            <View style={{ gap: 12, paddingTop: 24, alignItems: 'center' }}>
              <T kind="heading">No orders yet</T>
              <T muted style={{ textAlign: 'center' }}>
                Airtime, data and gift cards you buy show up here.
              </T>
              <Button label="Buy airtime" onPress={() => router.push({ pathname: '/mobile', params: { kind: 'airtime' } })} />
            </View>
          )
        }
        renderItem={({ item }) => {
          const status = statusOf(item.status);
          const color = { good: theme.good, warn: theme.warn, bad: theme.bad, neutral: theme.textSecondary }[status.tone];
          const to = recipientOf(item);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.product.name}, ${formatMoney(item.amount, item.currency)}, ${status.label}`}
              onPress={() => router.push({ pathname: '/order/[id]', params: { id: item.id } })}
              style={[styles.row, { backgroundColor: theme.card, borderColor: theme.line }]}>
              <BrandTile brand={orderBrand(item.product)} size={44} />
              <View style={{ flex: 1, gap: 2 }}>
                <T style={{ fontFamily: 'Inter_600SemiBold' }}>{item.product.name}</T>
                <T kind="small" muted>
                  {[to, new Date(item.created_at).toLocaleDateString()].filter(Boolean).join(' · ')}
                </T>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 2 }}>
                <T style={{ fontFamily: 'Inter_700Bold' }}>{formatMoney(item.amount, item.currency)}</T>
                <T kind="caption" color={color}>
                  {status.label}
                </T>
              </View>
            </Pressable>
          );
        }}
        ListFooterComponent={
          orders.isFetchingNextPage ? (
            <SkeletonList rows={1} label="Loading more orders" />
          ) : orders.hasNextPage ? (
            <View style={{ gap: 8, paddingTop: 4 }}>
              {orders.isFetchNextPageError ? <Notice tone="bad">More orders could not be read.</Notice> : null}
              <Button label="Load more" kind="secondary" onPress={() => void orders.fetchNextPage()} />
            </View>
          ) : items.length > 20 ? (
            <T kind="small" muted style={{ textAlign: 'center', paddingTop: 8 }}>
              {"That's every order."}
            </T>
          ) : undefined
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  list: { padding: 20, gap: 10, paddingBottom: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, borderWidth: 1 },
});
