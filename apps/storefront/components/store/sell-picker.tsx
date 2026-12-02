"use client";

import { useId, useState } from "react";
import type { GiftCardSellOffer } from "@bitocard/api-client/storefront";
import { SellForm } from "@/components/store/sell-form";
import { money } from "@/lib/money";
import { type CardForm, sellCards, sellCategories, sellCountries } from "@/lib/sell-choices";

const selectClass =
  "mt-1.5 block min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 font-semibold text-navy-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/30 disabled:bg-slate-50 disabled:text-slate-400";

/**
 * The Sell screen's choices, as the buyer files its cards: the category (Amazon, iTunes, Steam…), optionally whether it
 * is a physical card or an e-code and its country, then the exact card. Only cards the store buys are listed; the chosen
 * card's form (value, photos or code, the payout, Sell) follows.
 */
export function SellPicker({ offers, signedIn, sandbox = false, back = "/account/sell" }: { offers: GiftCardSellOffer[]; signedIn: boolean; sandbox?: boolean; back?: string }) {
  const id = useId();
  const categories = sellCategories(offers);
  const [category, setCategory] = useState("");
  const [form, setForm] = useState<CardForm>("");
  const [country, setCountry] = useState("");
  const [offerId, setOfferId] = useState("");
  const countries = category ? sellCountries(offers, category) : [];
  const cards = category ? sellCards(offers, category, form, country) : [];
  const offer = cards.find(card => card.id === offerId) ?? (cards.length === 1 ? cards[0] : undefined);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-category`} className="block text-sm font-semibold">
            Gift card category
          </label>
          <select
            id={`${id}-category`}
            value={category}
            onChange={event => {
              setCategory(event.target.value);
              setCountry("");
              setOfferId("");
            }}
            className={selectClass}
          >
            <option value="">Select a category</option>
            {categories.map(item => (
              <option key={item.name} value={item.name}>
                {item.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-form`} className="block text-sm font-semibold">
            Card form <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <select
            id={`${id}-form`}
            value={form}
            onChange={event => {
              setForm(event.target.value as CardForm);
              setOfferId("");
            }}
            className={selectClass}
          >
            <option value="">Any</option>
            <option value="physical">Physical card</option>
            <option value="ecode">E-code</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-country`} className="block text-sm font-semibold">
            Card country <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <select
            id={`${id}-country`}
            value={country}
            disabled={!countries.length}
            onChange={event => {
              setCountry(event.target.value);
              setOfferId("");
            }}
            className={selectClass}
          >
            <option value="">Any</option>
            {countries.map(item => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor={`${id}-card`} className="block text-sm font-semibold">
            Gift card
          </label>
          <select id={`${id}-card`} value={offer?.id ?? ""} disabled={!cards.length} onChange={event => setOfferId(event.target.value)} className={selectClass}>
            <option value="">{!category ? "Choose a category first" : cards.length ? "Select the card" : "None matches: try Any"}</option>
            {cards.map(card => (
              <option key={card.id} value={card.id}>
                {card.name} · {money(card.rate, card.currency)} per 1
              </option>
            ))}
          </select>
        </div>
      </div>

      {offer ? (
        <div className="border-t border-slate-100 pt-1">
          <SellForm key={`${offer.id}-${form}`} offers={[offer]} signedIn={signedIn} back={back} sandbox={sandbox} form={form || undefined} />
        </div>
      ) : null}
    </div>
  );
}
