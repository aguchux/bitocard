/**
 * Why a logged API call ended as it did, and what to do about it, for SHQ's API logs. Written for the reseller's developer:
 * plain words, never BitoCard's internals (suppliers, costs, routing).
 */
export type RequestHint = { summary: string; cause: string; fix: string; retry: 'safe' | 'same_key' | 'no' | 'after_fix' };

const byCode: Record<string, Omit<RequestHint, 'summary'> & { summary?: string }> = {
  not_authenticated: {
    cause: 'The request had no valid credentials: the API key was missing, mistyped, revoked or expired.',
    fix: 'Send `Authorization: Bearer bc_test_…` with an active sandbox key from Developers > API keys.',
    retry: 'after_fix',
  },
  unauthenticated: {
    cause: 'The request had no valid credentials.',
    fix: 'Send `Authorization: Bearer <your API key>` with an active key.',
    retry: 'after_fix',
  },
  not_permitted: {
    cause: 'The key is valid but is not allowed to do this: it is missing a scope the endpoint needs, or the route is for dashboard sessions only.',
    fix: 'Create a key with the scope named in the message (Developers > API keys), or call this from Seller HQ.',
    retry: 'after_fix',
  },
  account_suspended: { cause: 'The reseller account is suspended, so its keys are refused.', fix: 'Contact BitoCard support.', retry: 'no' },
  reseller_suspended: { cause: 'The reseller account is suspended, so its keys are refused.', fix: 'Contact BitoCard support.', retry: 'no' },
  idempotency_key_required: {
    cause: 'Every POST needs an `Idempotency-Key` header, so a retry can never place the same order twice.',
    fix: 'Send a new random key (a UUID) with each new POST, and the same key when you retry that POST.',
    retry: 'after_fix',
  },
  idempotency_key_invalid: { cause: 'The `Idempotency-Key` header is not in an accepted format.', fix: 'Use a UUID or 8 to 255 letters, digits, dashes and underscores.', retry: 'after_fix' },
  idempotency_key_reused: {
    cause: 'This `Idempotency-Key` was already used with a different request body or endpoint in the last 24 hours.',
    fix: 'Use a new key for a new request; reuse a key only to retry exactly the same request.',
    retry: 'after_fix',
  },
  idempotency_in_progress: {
    cause: 'A request with the same `Idempotency-Key` is still being processed.',
    fix: 'Wait a moment and retry with the same key: you will get the first request’s answer.',
    retry: 'same_key',
  },
  rate_limited: { cause: 'Too many requests in a short time from this key.', fix: 'Slow down: wait for the `Retry-After` seconds, then retry with back-off.', retry: 'same_key' },
  parameter_missing: { cause: 'A required field was not sent.', fix: 'Add the field named in `param`. The API reference lists every required field.', retry: 'after_fix' },
  parameter_invalid: { cause: 'A field was sent with a value the API does not accept (wrong type, format or range).', fix: 'Correct the field named in `param`; the message says what is expected.', retry: 'after_fix' },
  resource_missing: {
    cause: 'The ID or route does not exist for this key: a typo, an object of the other mode (live and sandbox are separate), or another store’s object.',
    fix: 'Check the ID came from a sandbox response for this same key and store, and the path is spelled as in the reference.',
    retry: 'after_fix',
  },
  quote_expired: { cause: 'The quote’s 10 minutes passed before the order was placed.', fix: 'Create a new quote and place the order with it straight away.', retry: 'after_fix' },
  quote_used: { cause: 'This quote has already been turned into an order; each quote is used once.', fix: 'Read the existing order, or create a new quote for a new order.', retry: 'no' },
  insufficient_funds: {
    cause: 'The sandbox wallet does not hold enough to cover the wholesale cost of this order.',
    fix: 'Top up the sandbox wallet (Wallet > Top-ups in sandbox mode simulates payments), then retry.',
    retry: 'after_fix',
  },
  product_unavailable: { cause: 'This product cannot be sold to you now (not on sale in your market, or no offer for that value).', fix: 'Pick another product or value from GET /v1/catalogue/products.', retry: 'after_fix' },
  insufficient_stock: { cause: 'Not enough codes are in stock for that quantity.', fix: 'Lower the quantity or choose another product.', retry: 'after_fix' },
  amount_too_small: { cause: 'The amount is below the product’s minimum.', fix: 'Send an amount within the product’s range.', retry: 'after_fix' },
  currency_unsupported: { cause: 'The currency is not accepted for this product or account.', fix: 'Use your wallet’s currency.', retry: 'after_fix' },
  recipient_check_unavailable: { cause: 'The smartcard, meter or number could not be checked just now.', fix: 'Retry shortly; nothing was charged.', retry: 'safe' },
  markup_above_cap: { cause: 'The price is above the most your market allows over BitoCard’s price.', fix: 'Lower the markup or fixed price.', retry: 'after_fix' },
  price_below_cost: { cause: 'The price is below what the product costs you.', fix: 'Raise the price.', retry: 'after_fix' },
  mode_mismatch: { cause: 'The object belongs to the other mode (live and sandbox never mix).', fix: 'Use IDs from the same mode as your key.', retry: 'after_fix' },
  endpoint_exists: { cause: 'A webhook endpoint with this address already exists for the store and mode.', fix: 'Update the existing endpoint instead.', retry: 'no' },
  country_required: { cause: 'The account has no business country yet.', fix: 'Choose it in Seller HQ > Settings.', retry: 'after_fix' },
  phone_verification_required: { cause: 'A team member must confirm a mobile number before using the API.', fix: 'Confirm a number in Seller HQ > Settings > Profile.', retry: 'after_fix' },
  internal_error: { cause: 'Something went wrong on BitoCard’s side.', fix: 'Retry with the same Idempotency-Key; if it keeps failing, send support the Request ID.', retry: 'same_key' },
  service_unavailable: { cause: 'The service was briefly unavailable.', fix: 'Retry with the same Idempotency-Key after a short wait.', retry: 'same_key' },
};

const statusText: Record<number, string> = {
  400: 'Bad request',
  401: 'Not authenticated',
  402: 'Payment needed',
  403: 'Not permitted',
  404: 'Not found',
  409: 'Conflict',
  422: 'Unprocessable',
  429: 'Too many requests',
};

/** The explanation shown beside a logged call. */
export function explainRequest(log: { status: number; errorCode: string | null; errorMessage: string | null; errorParam: string | null; replayed: boolean; method: string }): RequestHint {
  if (log.status < 400) {
    return {
      summary: log.replayed ? 'Replayed: this answer was stored from the first request with the same Idempotency-Key.' : 'Succeeded.',
      cause: log.replayed ? 'You sent a POST again with an Idempotency-Key already used, so nothing new happened.' : 'The request was accepted.',
      fix: log.method === 'POST' && !log.replayed ? 'Nothing to do. Keep the object’s ID and follow its outcome (GET it, or listen for its webhook events).' : 'Nothing to do.',
      retry: 'no',
    };
  }
  const known = log.errorCode ? byCode[log.errorCode] : undefined;
  const label = statusText[log.status] ?? (log.status >= 500 ? 'Server error' : `HTTP ${log.status}`);
  const summary = `${label}${log.errorCode ? `: ${log.errorCode}` : ''}${log.errorParam ? ` (${log.errorParam})` : ''}`;
  if (known) return { summary: known.summary ?? summary, cause: known.cause, fix: known.fix, retry: known.retry };
  if (log.status >= 500) return { summary, cause: 'Something went wrong on BitoCard’s side.', fix: 'Retry with the same Idempotency-Key; if it keeps failing, contact support with the Request ID.', retry: 'same_key' };
  return {
    summary,
    cause: log.errorMessage ?? 'The API refused the request.',
    fix: log.errorParam ? `Check the field \`${log.errorParam}\` against the API reference, then retry.` : 'Read the message, correct the request and retry.',
    retry: log.status === 429 ? 'same_key' : 'after_fix',
  };
}
