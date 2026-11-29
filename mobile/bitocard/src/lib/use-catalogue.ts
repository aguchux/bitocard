import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { api } from '@/lib/api';
import { cataloguePath, nextOffset, type CatalogueFilters } from '@/lib/products';
import type { Page, StoreProduct } from '@/lib/types';

/** How long typing must pause before the words are searched. */
const searchDelayMs = 350;

/**
 * A category's products in the customer's market, 60 at a time with `more()` for the next page, and searched by the
 * API (`q`) across the whole catalogue, never only the pages already loaded (a market has about 1,700 gift cards).
 */
export function useCatalogue(category: string, market: string, currency: string | null | undefined, words: string, enabled = true, filters: CatalogueFilters = {}) {
  const [q, setQ] = useState(words.trim());
  useEffect(() => {
    const timer = setTimeout(() => setQ(words.trim()), searchDelayMs);
    return () => clearTimeout(timer);
  }, [words]);

  const query = useInfiniteQuery({
    queryKey: ['products', category, market, currency, q, filters],
    enabled,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api<Page<StoreProduct>>(cataloguePath(category, market, currency, { ...filters, q, offset: pageParam })),
    getNextPageParam: (last, pages) => nextOffset(last, pages),
  });
  return {
    products: query.data?.pages.flatMap(page => page.data) ?? [],
    loaded: Boolean(query.data),
    pending: query.isPending,
    error: query.error,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    more: () => {
      if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
    },
  };
}
