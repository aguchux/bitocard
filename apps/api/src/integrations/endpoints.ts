import type { AppConfig } from '../config/config.js';

/**
 * Live and sandbox addresses of the providers BitoCard calls, so an integration's Sandbox switch (Settings >
 * Integrations) picks the address by itself. An API address set to anything but the live default (an admin's own
 * value, or a test's fake) overrides both.
 *
 * Sandbox is for checking credentials before going live: an integration switched to its sandbox is never used for
 * BitoCard's live orders, syncs or payments (it serves BitoCard's own sandbox only), so sandbox products and payments
 * can never reach real customers or wallets.
 */
export type Environment = 'live' | 'sandbox';

type Address = { key: keyof AppConfig; live: string; sandbox: string };

const addresses: Record<string, Address[]> = {
  reloadly: [
    { key: 'RELOADLY_GIFTCARDS_URL', live: 'https://giftcards.reloadly.com', sandbox: 'https://giftcards-sandbox.reloadly.com' },
    { key: 'RELOADLY_TOPUPS_URL', live: 'https://topups.reloadly.com', sandbox: 'https://topups-sandbox.reloadly.com' },
  ],
  vtpass: [{ key: 'VTPASS_API_URL', live: 'https://vtpass.com/api', sandbox: 'https://sandbox.vtpass.com/api' }],
  zendit: [{ key: 'ZENDIT_API_URL', live: 'https://api.zendit.io/v1', sandbox: 'https://test-api.zendit.io/v1' }],
  pawapay: [{ key: 'PAWAPAY_API_URL', live: 'https://api.pawapay.io', sandbox: 'https://api.sandbox.pawapay.io' }],
  remita: [{ key: 'REMITA_API_URL', live: 'https://api-gateway.remita.net', sandbox: 'https://api-demo.systemspecsng.com/services/connect-gateway' }],
  africas_talking: [
    { key: 'AFRICAS_TALKING_API_URL', live: 'https://api.africastalking.com', sandbox: 'https://api.sandbox.africastalking.com' },
    { key: 'AFRICAS_TALKING_DATA_URL', live: 'https://bundles.africastalking.com', sandbox: 'https://bundles.sandbox.africastalking.com' },
  ],
  prestmit: [{ key: 'PRESTMIT_API_URL', live: 'https://api.prestmit.io/partners/v1', sandbox: 'https://dev-api.prestmit.io/partners/v1' }],
  monnify: [{ key: 'MONNIFY_API_URL', live: 'https://api.monnify.com', sandbox: 'https://sandbox.monnify.com' }],
  // Flutterwave test keys use the live address.
  flutterwave: [{ key: 'FLUTTERWAVE_API_URL', live: 'https://api.flutterwave.com/v3', sandbox: 'https://api.flutterwave.com/v3' }],
  // Stripe test keys (sk_test_…) use the live address too.
  stripe: [{ key: 'STRIPE_API_URL', live: 'https://api.stripe.com', sandbox: 'https://api.stripe.com' }],
  // Paystack test keys (sk_test_...) use the live address too.
  paystack: [{ key: 'PAYSTACK_API_URL', live: 'https://api.paystack.co', sandbox: 'https://api.paystack.co' }],
  paypal: [{ key: 'PAYPAL_API_URL', live: 'https://api-m.paypal.com', sandbox: 'https://api-m.sandbox.paypal.com' }],
  tremendous: [{ key: 'TREMENDOUS_API_URL', live: 'https://api.tremendous.com/api/v2', sandbox: 'https://testflight.tremendous.com/api/v2' }],
  // Bitnob's sandbox and production share one address; the credentials decide.
  bitnob: [{ key: 'BITNOB_API_URL', live: 'https://api.bitnob.com', sandbox: 'https://api.bitnob.com' }],
  // Kora's test keys (sk_test_…) use the live address too.
  kora_cards: [{ key: 'KORA_API_URL', live: 'https://api.korapay.com/merchant', sandbox: 'https://api.korapay.com/merchant' }],
};

/** Each integration's Sandbox switch. */
export const sandboxSwitches = {
  reloadly: 'RELOADLY_SANDBOX',
  vtpass: 'VTPASS_SANDBOX',
  zendit: 'ZENDIT_SANDBOX',
  pawapay: 'PAWAPAY_SANDBOX',
  remita: 'REMITA_SANDBOX',
  africas_talking: 'AFRICAS_TALKING_SANDBOX',
  prestmit: 'PRESTMIT_SANDBOX',
  monnify: 'MONNIFY_SANDBOX',
  flutterwave: 'FLUTTERWAVE_SANDBOX',
  stripe: 'STRIPE_SANDBOX',
  paystack: 'PAYSTACK_SANDBOX',
  paypal: 'PAYPAL_SANDBOX',
  tremendous: 'TREMENDOUS_SANDBOX',
  bitnob: 'BITNOB_SANDBOX',
  kora_cards: 'KORA_SANDBOX',
} as const satisfies Record<string, keyof AppConfig>;

type Config = Partial<Record<keyof AppConfig, unknown>>;

/**
 * Gateways that tell test from live by the key itself, at the same address: Flutterwave's FLWSECK_TEST-… and Stripe's
 * sk_test_…/rk_test_… keys. A test key must never be used for live payments, where test cards would credit real money.
 */
const testKeyPatterns: Record<string, RegExp> = { flutterwave: /^FLWSECK_TEST/i, stripe: /^(sk|rk)_test_/, paystack: /^sk_test_/ };

/** Whether the key is the gateway's test key (always false for gateways whose sandbox is a separate address). */
export function isTestKey(id: string, key: string | undefined) {
  return Boolean(key && testKeyPatterns[id]?.test(key));
}

/** Whether BitoCard's own account with this integration is switched to the provider's sandbox. */
export function inSandbox(config: Config, id: string) {
  if (
    id === 'remita' &&
    typeof config.REMITA_API_URL === 'string' &&
    URL.parse(config.REMITA_API_URL)?.hostname === 'api-demo.systemspecsng.com'
  ) return true;
  if (
    id === 'prestmit' &&
    typeof config.PRESTMIT_API_URL === 'string' &&
    URL.parse(config.PRESTMIT_API_URL)?.hostname === 'dev-api.prestmit.io'
  ) return true;
  const key = sandboxSwitches[id as keyof typeof sandboxSwitches];
  return Boolean(key && config[key] === true);
}

/** One provider address for an environment: an override when set, otherwise the live or sandbox address. */
function resolve(config: Config, address: Address, environment: Environment) {
  const set = config[address.key];
  if (address.key === 'PRESTMIT_API_URL' && typeof set === 'string') {
    const parsed = URL.parse(set);
    const host = parsed?.hostname;
    if (environment === 'sandbox' && (host === 'api.prestmit.io' || host === 'prestmit.com' || host === 'www.prestmit.com')) return address.sandbox;
    // Prestmit's partner API lives under /partners/v1; an address typed without it answers 404 to everything.
    if ((host === 'api.prestmit.io' || host === 'dev-api.prestmit.io') && parsed && !/^\/partners\/v1\/?$/.test(parsed.pathname)) {
      return `${parsed.origin}/partners/v1`;
    }
  }
  if (typeof set === 'string' && set !== address.live) return set;
  return environment === 'sandbox' ? address.sandbox : address.live;
}

/** An integration's main address in an environment (`providerUrl(config, 'pawapay', 'sandbox')`). */
export function providerUrl(config: Config, id: string, environment: Environment) {
  const [address] = addresses[id] ?? [];
  if (!address) throw new Error(`No addresses for ${id}`);
  return resolve(config, address, environment);
}

/** Every provider address in one environment, in the configuration's names (what credential checks read). */
export function urlsFor<T extends Config>(config: T, environment: Environment): T {
  const urls: Config = { ...config };
  for (const list of Object.values(addresses)) for (const address of list) urls[address.key] = resolve(config, address, environment);
  return urls as T;
}

/** BitoCard's own addresses: each integration in the environment its Sandbox switch says. */
export function ownUrls<T extends Config>(config: T): T {
  const urls: Config = { ...config };
  for (const [id, list] of Object.entries(addresses)) for (const address of list) urls[address.key] = resolve(config, address, inSandbox(config, id) ? 'sandbox' : 'live');
  return urls as T;
}
