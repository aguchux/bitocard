import { Injectable } from '@nestjs/common';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';
import { SupplierAdapters } from '../suppliers/supplier-adapters.js';
import { detectNetworkByPrefix, networkBrand } from './network-prefixes.js';

export type DetectedNetwork = { brand: string; name: string | null; method: 'supplier' | 'prefix' };

/**
 * Which mobile network a phone number belongs to, for the top-up forms on bitocard.com and in the app, asked as the
 * number is typed: Africa's Talking's networks by prefix first (BitoCard's default airtime and data supplier, which
 * finds the network from the number itself), then Reloadly's lookup where the prefix cannot tell, else null (the
 * customer chooses). Its answer is in Africa's Talking's network names.
 */
@Injectable()
export class NetworkDetectionService {
  constructor(private readonly adapters: SupplierAdapters) {}

  /** E.164, or null for a number that is not a valid mobile number of the country (never thrown: this is best effort). */
  normalise(phone: string, country: string): string | null {
    const parsed = parsePhoneNumberFromString(phone, country.toUpperCase() as CountryCode);
    const type = parsed?.getType();
    if (!parsed?.isValid() || parsed.country !== country.toUpperCase() || (type !== 'MOBILE' && type !== 'FIXED_LINE_OR_MOBILE')) return null;
    return parsed.number;
  }

  async detect(phone: string, country: string): Promise<DetectedNetwork | null> {
    const e164 = this.normalise(phone, country);
    if (!e164) return null;
    const prefixGuess = detectNetworkByPrefix(e164, country);
    if (prefixGuess) return { brand: prefixGuess, name: null, method: 'prefix' };
    // Not in Africa's Talking's table (a new prefix, or a country it does not cover): Reloadly's own lookup.
    const supplierGuess = await this.adapters.get('reloadly').detectOperator?.(e164, country.toUpperCase()).catch(() => null);
    if (supplierGuess) return { brand: networkBrand(supplierGuess.brand), name: supplierGuess.name, method: 'supplier' };
    return null;
  }
}
