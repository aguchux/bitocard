/**
 * Buying any product the app has no screen of its own for (electricity and other bills, pay-TV, software, VPN, mobile
 * money), as bitocard.com's buy form does it. Free of React Native, so it runs under `node --test`.
 */
import { toMinor } from './money.ts';
import type { StoreProductDetail } from './types.ts';

/** bitocard.com's words for each category (`apps/api/src/storefront/layout.ts`). */
export const categoryLabels: Record<string, string> = {
  gift_cards: 'Gift cards',
  airtime: 'Airtime',
  data: 'Data',
  bills: 'Electricity and bills',
  pay_tv: 'Pay-TV',
  software: 'Software',
  vpn: 'VPN',
  rdp: 'RDP',
  mobile_money: 'Mobile money',
};

/** Production accepts at most 60 storefront products per page. Keep every mobile catalogue request on that contract. */
export const storeProductPageSize = 60;

/**
 * bitocard.com's gift card filters (`apps/storefront/components/store/catalogue.tsx`): the card's country (or `global`,
 * usable anywhere), its kind, how it is redeemed, its least rating, and the order.
 */
export type CatalogueFilters = { country?: string; gift_category?: string; redeemable?: string; rating_min?: number; sort?: 'name' | 'new' | 'rating' };

/** How many filters are on (the order is not counted). */
export const filterCount = (filters: CatalogueFilters) => [filters.country, filters.gift_category, filters.redeemable, filters.rating_min].filter(Boolean).length;

/** A storefront page for one category in the customer's market: the first, or from `offset`, matching words `q` and the filters. */
export function cataloguePath(category: string, market: string, currency?: string | null, more: { q?: string; offset?: number } & CatalogueFilters = {}) {
  const q = more.q?.trim().slice(0, 100);
  const params = [
    `category=${encodeURIComponent(category)}`,
    `market=${encodeURIComponent(market)}`,
    ...(currency ? [`currency=${encodeURIComponent(currency)}`] : []),
    ...(q ? [`q=${encodeURIComponent(q)}`] : []),
    ...(more.country ? [`country=${encodeURIComponent(more.country.toLowerCase())}`] : []),
    ...(more.gift_category ? [`gift_category=${encodeURIComponent(more.gift_category)}`] : []),
    ...(more.redeemable ? [`redeemable=${encodeURIComponent(more.redeemable)}`] : []),
    ...(more.rating_min ? [`rating_min=${more.rating_min}`] : []),
    `limit=${storeProductPageSize}`,
    `sort=${more.sort ?? 'popular'}`,
    ...(more.offset ? [`offset=${more.offset}`] : []),
  ];
  return `/v1/store/products?${params.join('&')}`;
}

/** The offset of the next page after those loaded, or undefined when the last said there is no more. */
export const nextOffset = (last: { data: unknown[]; has_more: boolean }, pages: { data: unknown[] }[]) =>
  last.has_more && last.data.length ? pages.reduce((total, page) => total + page.data.length, 0) : undefined;

/** Pages read at most by `allPages`: 20 × 60 products, far more than any market's airtime or data. */
export const maxCataloguePages = 20;

/**
 * Every page of a storefront list (the API gives at most 60 a page), so a screen that groups products, such as data
 * plans by network, never sees only the first page's (MTN Nigeria's 29 plans came after 59 other networks' on page one).
 */
export async function allPages<T>(path: string, load: (path: string) => Promise<{ data: T[]; has_more: boolean }>): Promise<{ data: T[]; has_more: boolean }> {
  const data: T[] = [];
  for (let page = 0; page < maxCataloguePages; page += 1) {
    const result = await load(page ? `${path}&offset=${data.length}` : path);
    data.push(...result.data);
    if (!result.has_more || !result.data.length) return { data, has_more: false };
  }
  return { data, has_more: true };
}

/** Several at a time: gift cards and software licences (up to 10). */
export const takesQuantity = (category: string) => category === 'gift_cards' || category === 'software';

/** Codes and licence keys are also emailed: to the account's email unless the customer names another. */
export const emailsCodes = (category: string) => category === 'gift_cards' || category === 'software';

/** Who a product goes to, and how the field asking for it reads. Null: nothing to ask. */
export function recipientField(type: string | null): { kind: 'phone' | 'account'; label: string; hint: string } | null {
  if (type === 'phone') return { kind: 'phone', label: 'Mobile number', hint: 'The number to send it to.' };
  if (type === 'smartcard') return { kind: 'account', label: 'Smartcard or IUC number', hint: 'We check it with the provider before you pay.' };
  if (type === 'meter') return { kind: 'account', label: 'Meter number', hint: 'We check it with the provider before you pay.' };
  if (type === 'account') return { kind: 'account', label: 'Account number', hint: 'We check it with the provider before you pay.' };
  return null;
}

/**
 * The face value to buy, in minor units: the value chosen from a fixed list, else the typed amount within the range;
 * else why not.
 */
export function faceValueOf(detail: Pick<StoreProductDetail, 'denominations' | 'range' | 'face_currency'>, chosen: number | null, typed: string): { value: number } | { problem: string } {
  if (detail.denominations?.length) return chosen && detail.denominations.includes(chosen) ? { value: chosen } : { problem: 'Choose a value.' };
  if (!detail.range) return { problem: 'This product cannot be bought here yet.' };
  const value = toMinor(typed, detail.face_currency);
  if (!value) return { problem: 'Enter an amount.' };
  if (value < detail.range.min || value > detail.range.max) return { problem: 'Enter an amount within the range shown.' };
  return { value };
}

/** What a meter or smartcard check said, as lines to confirm before paying (never the number itself twice). */
export function recipientLines(recipient: Record<string, string> | null | undefined): [string, string][] {
  if (!recipient) return [];
  const labels: [string, string][] = [
    ['account_name', 'Name on the account'],
    ['current_package', 'Current package'],
    ['address', 'Address'],
    ['tariff', 'Tariff'],
    ['outstanding_balance', 'Outstanding balance'],
  ];
  return labels.filter(([key]) => typeof recipient[key] === 'string' && recipient[key]!.trim()).map(([key, label]) => [label, recipient[key]!]);
}

/** Who the order is for, as the API takes it: a meter or smartcard (and an optional phone), a phone, or where codes go. */
export function recipientOf(params: { phone?: string; account?: string; transaction?: string; email?: string }) {
  const recipient: { phone?: string; account_number?: string; transaction_type?: 'change' | 'renew'; email?: string } = {};
  if (params.account) recipient.account_number = params.account;
  if (params.phone) recipient.phone = params.phone;
  if (params.transaction === 'renew' || params.transaction === 'change') recipient.transaction_type = params.transaction;
  if (params.email) recipient.email = params.email;
  return Object.keys(recipient).length ? recipient : undefined;
}
