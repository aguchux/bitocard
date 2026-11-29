/**
 * The contact picker's rules: phone-book entries become the customer's own country's numbers (only those can be
 * topped up), in E.164 for matching and in the national format for the field. Free of React Native, so it runs under
 * `node --test`.
 */
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/min';

export type PhoneBookEntry = { id?: string; name?: string | null; phoneNumbers?: { number?: string | null }[] | null };
export type ContactNumber = { key: string; name: string; e164: string; national: string };

/** One number of the country, or null (another country's, too short, or not a phone number). */
export function countryNumber(raw: string, country: string): { e164: string; national: string } | null {
  // `00` before a country code is how many phone books write `+`.
  const text = raw.trim().replace(/^00(?=[1-9])/, '+');
  const parsed = parsePhoneNumberFromString(text, country.toUpperCase() as CountryCode);
  if (!parsed || !parsed.isValid() || parsed.country !== country.toUpperCase()) return null;
  return { e164: parsed.number, national: parsed.formatNational() };
}

/** Every contact's numbers of the country, each name and number once, by name. */
export function contactNumbers(entries: PhoneBookEntry[], country: string): ContactNumber[] {
  const seen = new Set<string>();
  const out: ContactNumber[] = [];
  for (const entry of entries) {
    const name = entry.name?.trim() || 'No name';
    for (const phone of entry.phoneNumbers ?? []) {
      const number = phone.number ? countryNumber(phone.number, country) : null;
      if (!number) continue;
      const key = `${name}\u0000${number.e164}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, name, ...number });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.e164.localeCompare(b.e164));
}

/** Contacts whose name or number holds what was typed (digits matched without spaces). */
export function findContacts(list: ContactNumber[], words: string) {
  const text = words.trim().toLowerCase();
  if (!text) return list;
  const digits = text.replace(/\D/g, '');
  return list.filter(item => item.name.toLowerCase().includes(text) || (digits.length >= 3 && (item.e164.includes(digits) || item.national.replace(/\D/g, '').includes(digits))));
}

/** The distinct E.164 numbers, in parts of `size` (the API takes at most 1,000 a request). */
export function numberBatches(list: ContactNumber[], size = 1000) {
  const numbers = [...new Set(list.map(item => item.e164))];
  const batches: string[][] = [];
  for (let start = 0; start < numbers.length; start += size) batches.push(numbers.slice(start, start + size));
  return batches;
}
