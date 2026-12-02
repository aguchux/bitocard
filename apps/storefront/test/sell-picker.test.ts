// The Sell screen: only the cards the store buys, chosen by category (as the buyer files them), then optionally the
// card's form and country, then the card itself; a card for any country, or taking either form, always fits.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { GiftCardSellOffer } from "@bitocard/api-client/storefront";
import { sellCards, sellCategories, sellCountries } from "@/lib/sell-choices";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
vi.mock("@/lib/sell-actions", () => ({ quoteSale: async () => ({ ok: false, message: "", code: null }), simulateSale: async () => {} }));

const { SellPicker } = await import("@/components/store/sell-picker");

const card = (id: string, category: string, form: GiftCardSellOffer["form"], country: string | null, label = ""): GiftCardSellOffer => ({
  id,
  name: `${category} ${label || country || "any"} ${form}`,
  category,
  country,
  country_label: label || country || "Any",
  form,
  minimum: 10,
  maximum: 10_000,
  currency: "NGN",
  rate: 100_000,
  terms: null,
});

const offers = [
  card("1", "Amazon", "physical", "US", "USA"),
  card("2", "Amazon", "ecode", "GB", "UK"),
  card("3", "Amazon", "both", null),
  card("4", "iTunes", "ecode", "US", "USA"),
  card("5", "Steam", "both", "CA", "Canada"),
];

const { SellForm } = await import("@/components/store/sell-form");

describe("sell form opened from the Sell screen", () => {
  test("a card taking either form opens on its code when E-code was chosen, else on photos", () => {
    const either = offers[2]!;
    const asCode = renderToStaticMarkup(createElement(SellForm, { offers: [either], signedIn: true, back: "/account/sell", form: "ecode" }));
    expect(asCode).toContain("The card’s code");
    const asPhotos = renderToStaticMarkup(createElement(SellForm, { offers: [either], signedIn: true, back: "/account/sell" }));
    expect(asPhotos).toContain("Photos of the card");
  });
});

describe("sell choices", () => {
  test("categories once each, in reading order, with their cards", () => {
    expect(sellCategories(offers)).toEqual([
      { name: "Amazon", cards: 3 },
      { name: "iTunes", cards: 1 },
      { name: "Steam", cards: 1 },
    ]);
  });

  test("a category's countries, never a card for any country", () => {
    expect(sellCountries(offers, "Amazon")).toEqual([
      { code: "GB", label: "UK" },
      { code: "US", label: "USA" },
    ]);
  });

  test("form and country narrow the cards; either form and any country always fit", () => {
    expect(sellCards(offers, "Amazon").map(item => item.id)).toEqual(["1", "2", "3"]);
    expect(sellCards(offers, "Amazon", "ecode").map(item => item.id)).toEqual(["2", "3"]);
    expect(sellCards(offers, "Amazon", "", "US").map(item => item.id)).toEqual(["1", "3"]);
    expect(sellCards(offers, "Amazon", "physical", "GB").map(item => item.id)).toEqual(["3"]);
    expect(sellCards(offers, "Steam", "", "US")).toEqual([]);
  });

  test("the screen lists only the categories bought, and waits for one before listing cards", () => {
    const html = renderToStaticMarkup(createElement(SellPicker, { offers, signedIn: true }));
    expect(html).toContain("Gift card category");
    for (const name of ["Amazon", "iTunes", "Steam"]) expect(html).toContain(`>${name}</option>`);
    expect(html).toContain("Choose a category first");
    expect(html).not.toContain("See what you get");
  });
});
