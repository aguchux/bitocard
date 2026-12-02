import type { SellOffer } from '@/lib/types';

/** What the customer has: photos of a physical card or its e-code, or either (no filter). */
export type CardForm = '' | 'physical' | 'ecode';

/** A card's category, as the buyer files it (its name when it has none). */
export const categoryOf = (offer: SellOffer) => offer.category?.trim() || offer.name;

const byName = (a: string, b: string) => a.localeCompare(b, 'en', { sensitivity: 'base' });

/** The categories BitoCard buys, each once, in reading order, narrowed to those matching `words`. */
export function sellCategories(offers: SellOffer[], words = '') {
  const counts = new Map<string, number>();
  for (const offer of offers) counts.set(categoryOf(offer), (counts.get(categoryOf(offer)) ?? 0) + 1);
  const wanted = words.trim().toLowerCase();
  return [...counts]
    .map(([name, cards]) => ({ name, cards }))
    .filter(item => !wanted || item.name.toLowerCase().includes(wanted))
    .sort((a, b) => byName(a.name, b.name));
}

/** The countries a category's cards are from (a card for any country is not one), in reading order. */
export function sellCountries(offers: SellOffer[], category: string) {
  const labels = new Map<string, string>();
  for (const offer of offers) if (categoryOf(offer) === category && offer.country) labels.set(offer.country, offer.country_label || offer.country);
  return [...labels].map(([code, label]) => ({ code, label })).sort((a, b) => byName(a.label, b.label));
}

/** A category's cards the customer can send in the form and from the country chosen (either form, or any country, always fits). */
export function sellCards(offers: SellOffer[], category: string, form: CardForm = '', country = '') {
  return offers.filter(offer => categoryOf(offer) === category && (!form || offer.form === form || offer.form === 'both') && (!country || !offer.country || offer.country === country));
}
