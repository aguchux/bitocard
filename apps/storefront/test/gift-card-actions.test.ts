import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { StoreNavigationGroup } from "@bitocard/api-client/storefront";
import { giftCardCount } from "@/components/app/gift-card-actions";
import { HomeActions } from "@/components/app/home-actions";
import { ProductCard } from "@/components/store/product-card";

// Home's Gift cards choice: Buy opens the catalogue's gift cards with how many are on sale; Sell opens them too where
// selling is open in the customer's country (they sell from a card's page), and is left out elsewhere. Nothing says Soon.
const group = (onSale: boolean, products: number) =>
  ({ key: "gift-cards", label: "Gift cards", on_sale: onSale, brands: [], categories: [{ object: "store_category", category: "gift_cards", label: "Gift cards", group: "gift-cards", icon_url: null, image_url: null, products, on_sale: onSale }] }) as unknown as StoreNavigationGroup;
// Airtime and data closed here, so only the gift cards can link.
const render = (value: StoreNavigationGroup | undefined, sellOpen = false) => renderToStaticMarkup(createElement(HomeActions, { giftCards: value, sellOpen, topUpOpen: false, exchangeOpen: false }));

describe("gift card actions", () => {
  test("buy links to the gift cards with the real count; sell is left out", () => {
    const html = render(group(true, 3631));
    expect(html).toContain('href="/account/catalog?group=gift-cards"');
    expect(html).toContain("3,631 cards");
    expect(html).not.toContain("Sell gift cards");
    expect(html).not.toContain("Soon");
  });

  test("where selling is open, Sell opens the Sell screen (the cards the store buys), never the cards on sale", () => {
    const html = render(group(true, 3631), true);
    expect(html).toContain('href="/account/sell"');
    expect(html).not.toContain("sell=1");
    expect(html).toContain("Sell gift cards");
  });

  test("nothing on sale: buying still opens the gift cards (an empty list there), nothing says Soon", () => {
    for (const value of [group(false, 0), undefined]) {
      const html = render(value);
      expect(html).toContain('href="/account/catalog?group=gift-cards"');
      expect(html).not.toContain("Soon");
    }
    expect(giftCardCount(undefined)).toBe(0);
  });
});

describe("Bitocard Gift and every product on Home", () => {
  const groups = ["bills", "software", "vpn", "rdp"].map(key => ({ key, label: key, on_sale: true, brands: [], categories: [] })) as unknown as StoreNavigationGroup[];
  const all = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(HomeActions, { giftCards: group(true, 10), groups, sellOpen: true, topUpOpen: true, exchangeOpen: true, ...props }));

  test("Bitocard Gift first where gifts are open, an ordinary tile like the rest, then a tile for every product", () => {
    const html = all({ giftsOpen: true });
    expect(html.indexOf("Bitocard Gift")).toBeLessThan(html.indexOf("Buy airtime"));
    expect(html).toContain('href="/account/gifts/new"');
    for (const title of ["Buy airtime", "Buy data", "Sell airtime", "Buy gift cards", "Sell gift cards", "Buy unused airtime", "Pay bills", "Pay TV", "Software", "VPN", "RDP", "All products"]) expect(html).toContain(title);
    expect(html.match(/<li>/g)).toHaveLength(13);
    expect(html.indexOf('href="/account/gifts/new"')).toBeLessThan(html.indexOf('href="/account/topup"'));
  });

  test("no gift tile while gifts are closed; a reseller's store says Send a gift, never Bitocard Gift", () => {
    expect(all({ giftsOpen: false })).not.toContain("/account/gifts/new");
    const reseller = all({ giftsOpen: true, bitoGift: false });
    expect(reseller).toContain("Send a gift");
    expect(reseller).not.toContain("Bitocard Gift");
  });
});

test("a product card can open its page on Sell", () => {
  const product = { key: "gift_cards:US:amazon-us", name: "Amazon US", description: null, category_label: "Gift cards", global: false, country_name: "United States", brand: { slug: "amazon", name: "Amazon", initials: "A", color: null, logo_url: null, image_url: null }, from: 1000, to: 1000, face_currency: "USD", price: null } as never;
  const html = renderToStaticMarkup(createElement(ProductCard, { product, base: "/account/p", search: "?sell=1" }));
  expect(html).toContain('href="/account/p/gift_cards%3AUS%3Aamazon-us?sell=1"');
  expect(html).toContain("$10");
});
