import { Injectable, Logger } from '@nestjs/common';
import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';
import { SupplierAdapters } from '../suppliers/supplier-adapters.js';
import { detectNetworkByPrefix, networkBrand } from './network-prefixes.js';

export type DetectedNetwork = { brand: string; name: string | null; method: 'supplier' | 'prefix'; agreed: number };

/** How long one supplier's lookup may take before the answer goes without it. */
const lookupTimeoutMs = 4_000;
/** Answers are kept a while: forms ask again as the number is edited, and a network rarely changes. */
const cacheMs = 60 * 60_000;
const cacheSize = 2_000;

/** Each supplier's lookup counts double the prefix table: it knows numbers that moved to another network. */
const lookupWeight = 2;
const prefixWeight = 1;

/**
 * Which mobile network a phone number belongs to, for the top-up forms on bitocard.com and in the app, asked as the
 * number is typed. Every source is asked at once and the majority wins, so one wrong answer is outvoted:
 * - each of BitoCard's suppliers that can look a number up (Reloadly's operator lookup, pawaPay's provider
 *   prediction), counting double, as they know numbers moved to another network;
 * - Africa's Talking's networks by prefix (BitoCard's default airtime and data supplier, which finds the network from
 *   the number itself).
 * A tie goes to the earliest supplier asked, then the prefix. Answers are in Africa's Talking's network names. Null
 * when nothing can tell (the customer chooses). Never throws: a supplier that fails or is slow is left out.
 */
@Injectable()
export class NetworkDetectionService {
  private readonly logger = new Logger(NetworkDetectionService.name);
  private readonly cache = new Map<string, { at: number; value: DetectedNetwork | null }>();

  constructor(private readonly adapters: SupplierAdapters) {}

  /** E.164, or null for a number that is not a valid mobile number of the country (never thrown: this is best effort). */
  normalise(phone: string, country: string): string | null {
    const parsed = parsePhoneNumberFromString(phone, country.toUpperCase() as CountryCode);
    const type = parsed?.getType();
    if (!parsed?.isValid() || parsed.country !== country.toUpperCase() || (type !== 'MOBILE' && type !== 'FIXED_LINE_OR_MOBILE')) return null;
    return parsed.number;
  }

  async detect(phone: string, country: string): Promise<DetectedNetwork | null> {
    const code = country.toUpperCase();
    const e164 = this.normalise(phone, code);
    if (!e164) return null;
    const key = `${code}:${e164}`;
    const kept = this.cache.get(key);
    if (kept && Date.now() - kept.at < cacheMs) return kept.value;
    const value = await this.resolve(e164, code);
    if (this.cache.size >= cacheSize) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  private async resolve(e164: string, country: string): Promise<DetectedNetwork | null> {
    const lookups = this.adapters.all().filter(adapter => adapter.detectOperator);
    const answers = await Promise.all(
      lookups.map(adapter =>
        within(adapter.detectOperator!(e164, country), lookupTimeoutMs).catch((error: Error) => {
          this.logger.warn({ supplier: adapter.code, err: error.message }, 'Network lookup failed');
          return null;
        }),
      ),
    );
    const votes: Array<{ brand: string; name: string | null; weight: number; method: 'supplier' | 'prefix' }> = [];
    for (const answer of answers) if (answer) votes.push({ brand: networkBrand(answer.brand), name: answer.name, weight: lookupWeight, method: 'supplier' });
    const prefix = detectNetworkByPrefix(e164, country);
    if (prefix) votes.push({ brand: prefix, name: null, weight: prefixWeight, method: 'prefix' });
    if (!votes.length) return null;

    const scores = new Map<string, number>();
    for (const vote of votes) scores.set(vote.brand, (scores.get(vote.brand) ?? 0) + vote.weight);
    const best = Math.max(...scores.values());
    // The first vote (suppliers in order, then the prefix) with the best score wins a tie.
    const winner = votes.find(vote => scores.get(vote.brand) === best)!;
    const agreed = votes.filter(vote => vote.brand === winner.brand).length;
    if (scores.size > 1) this.logger.log({ country, votes: votes.map(vote => `${vote.method}:${vote.brand}`), chosen: winner.brand }, 'Network sources disagreed');
    const lookup = votes.find(vote => vote.brand === winner.brand && vote.method === 'supplier');
    return { brand: winner.brand, name: lookup?.name ?? null, method: lookup ? 'supplier' : 'prefix', agreed };
  }
}

function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
