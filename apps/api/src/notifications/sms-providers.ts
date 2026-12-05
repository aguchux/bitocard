/** The SMS providers BitoCard can send phone codes through. */
export const smsProviderCodes = ['termii', 'africas_talking'] as const;
export type SmsProviderCode = (typeof smsProviderCodes)[number];

const known = (value: string): value is SmsProviderCode => (smsProviderCodes as readonly string[]).includes(value);

/** A market's SMS providers, first choice first (an older row with only `sms_provider` ranks it alone). */
export function rankedSmsProviders(country: { smsProvider: string | null; smsProviders?: string[] | null }): SmsProviderCode[] {
  const list = country.smsProviders?.length ? country.smsProviders : country.smsProvider ? [country.smsProvider] : [];
  return [...new Set(list)].filter(known);
}

/**
 * The columns an admin's change sets: `sms_providers` (the ranking) wins; `sms_provider` alone ranks that one provider
 * (null switches phone codes off). `sms_provider` always mirrors the first choice.
 */
export function smsRanking(input: { sms_provider?: SmsProviderCode | null; sms_providers?: SmsProviderCode[] }) {
  const ranking = input.sms_providers ?? (input.sms_provider === undefined ? undefined : input.sms_provider ? [input.sms_provider] : []);
  if (ranking === undefined) return {};
  const list = [...new Set(ranking)].filter(known);
  return { smsProviders: list, smsProvider: list[0] ?? null };
}
