"use server";

import type { StoreList, StoreProduct } from "@bitocard/api-client/storefront";
import { query, storeApi } from "@/lib/api";

type NetworkDetection = { object: "network_detection"; detected: boolean; brand?: string | null; product: StoreProduct | null };

export type NetworkGuess = { detected: boolean; product: StoreProduct | null };

/**
 * Which network a mobile number belongs to, and the matching airtime or data product on sale (the store's server
 * asks; browsers never call the API). `detected: false` asks the customer to choose a network themselves.
 */
export async function detectNetwork(phone: string, country: string, category: "airtime" | "data", currency?: string): Promise<NetworkGuess> {
  if (!phone.trim() || !/^[A-Za-z]{2}$/.test(country)) return { detected: false, product: null };
  const result = await storeApi<NetworkDetection>(`/v1/store/network-detect${query({ phone, country, category, currency })}`, { fresh: true });
  return result.ok ? { detected: result.data.detected, product: result.data.product } : { detected: false, product: null };
}

/** The API gives at most 60 products a page; at most this many pages are read (far more than any market's plans). */
const pageSize = 60;
const maxPages = 20;

/**
 * Every product of a category and country (one network's with `brand`), for the network picker (detection failed) and
 * data's bundle picker. Every page is read: with only the first, a network listed last (MTN Nigeria's 29 data plans,
 * after 59 of other networks) showed one plan.
 */
export async function topUpProducts(category: "airtime" | "data", country: string, currency?: string, brand?: string): Promise<StoreProduct[]> {
  const products: StoreProduct[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const result = await storeApi<StoreList<StoreProduct>>(`/v1/store/products${query({ category, country, currency, brand, limit: pageSize, offset: products.length || undefined })}`, { fresh: true });
    if (!result.ok) return products;
    products.push(...result.data.data);
    if (!result.data.has_more || !result.data.data.length) break;
  }
  return products;
}
