/**
 * Keeps BitoCard's suppliers out of everything Helen reads and writes in SHQ. BitoCard ⇄ reseller ⇄ customer: a
 * reseller buys from BitoCard and never learns where BitoCard sources a product, so any supplier's name or code that
 * reached a record (an order's failure, an error's words) is replaced before Helen reads it, and again in her answer.
 *
 * Payment gateways resellers connect themselves are not suppliers to hide (they chose them), and neither is a supplier
 * the reseller connected with their own account (they know it).
 */
const gateways = new Set(['stripe', 'flutterwave', 'monnify', 'paystack', 'paypal']);
/** Codes that are ordinary words or BitoCard's own: never treated as a supplier's name. */
const ordinary = new Set(['stock', 'manual', 'sandbox', 'bitocard', 'own']);

export const supplierStandIn = 'BitoCard’s supplier';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The spellings of a supplier's name and code worth hiding: "Africa's Talking", "africas_talking", "africas talking". */
export function supplierTerms(suppliers: Array<{ code: string; name: string }>, keep: Iterable<string> = []) {
  const kept = new Set([...keep].map(item => item.toLowerCase()));
  const terms = new Set<string>();
  for (const supplier of suppliers) {
    const code = supplier.code.toLowerCase();
    if (gateways.has(code) || ordinary.has(code) || kept.has(code)) continue;
    for (const raw of [supplier.name, supplier.code, supplier.code.replace(/[_-]+/g, ' '), supplier.name.replace(/['’]/g, '')]) {
      const term = raw.trim();
      if (term.length >= 4 && !ordinary.has(term.toLowerCase())) terms.add(term);
    }
  }
  // Longest first, so "Africa's Talking" is replaced whole before "Africa".
  return [...terms].sort((a, b) => b.length - a.length);
}

/** A matcher for those terms: whole words, any case, apostrophes either way. */
export function supplierPattern(terms: string[]): RegExp | null {
  if (!terms.length) return null;
  const parts = terms.map(term => escape(term).replace(/['’]/g, "['’]?").replace(/\s+/g, '[\\s_-]+'));
  return new RegExp(`(?<![\\w])(?:${parts.join('|')})(?![\\w])`, 'gi');
}

export function scrubSuppliers(text: string, pattern: RegExp | null) {
  if (!pattern || !text) return text;
  return text.replace(pattern, supplierStandIn);
}
