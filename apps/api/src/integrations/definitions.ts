import type { AppConfig } from '../config/config.js';
import { supplierCredentialGroups, supplierCredentialKey } from './supplier-credentials.js';

/**
 * Settings an admin sets in the admin app (Settings > Integrations) instead of the environment, so the API can start
 * with only its required environment (database, encryption key, cron secret and the like) and services are connected
 * as BitoCard subscribes to them. Each field is named after the environment variable it replaces: an admin value wins,
 * the environment is the fallback (local development and tests), then the default in `config.ts`.
 *
 * Keep out of here anything the API needs before it can reach the database, or that protects admin access itself
 * (ALLOWED_ORIGINS, cookie settings, ADMIN_EMAIL_DOMAINS, ENCRYPTION_KEY, CRON_SECRET): a mistaken admin edit must
 * never be able to lock admins out or widen who can sign in.
 */
/** `data_plans`: Africa's Talking's bundles, one per line (`parseDataPlans`), edited in the admin app as rows. */
export type IntegrationKind = 'text' | 'url' | 'email' | 'number' | 'flag' | 'data_plans';

export type IntegrationField = {
  /** The environment variable it replaces (platform settings), or the supplier credential's name (`NEXWAY_API_KEY`). */
  key: string;
  label: string;
  /** Write-only: encrypted at rest and never returned (the API shows only the last four characters). */
  secret: boolean;
  kind: IntegrationKind;
  /** Needed for the integration to work; it shows as not connected until every required field has a value. */
  required: boolean;
  help?: string;
};

export type IntegrationGroup = {
  id: string;
  name: string;
  description: string;
  fields: IntegrationField[];
  webhookPath?: string;
  /** Platform services, or suppliers from the registry. */
  section: 'platform' | 'suppliers';
  /** False while the supplier's adapter is a stub: its credentials are stored for later and nothing uses them yet. */
  adapterReady: boolean;
};

const integrationKeyList = [
  'DASHBOARD_URL',
  'PAYMENT_RETURN_URL',
  'STOREFRONT_URL',
  'VERIFY_URL',
  'SHOP_URL',
  'ALERT_EMAIL',
  'EMAIL_FROM',
  'RESEND_API_KEY',
  'MAILERSEND_API_KEY',
  'TERMII_API_KEY',
  'TERMII_API_URL',
  'TERMII_SENDER_ID',
  'AFRICASTALKING_USERNAME',
  'AFRICASTALKING_API_KEY',
  'AFRICASTALKING_SENDER_ID',
  'AFRICASTALKING_API_URL',
  'WEB_PUSH_PUBLIC_KEY',
  'WEB_PUSH_PRIVATE_KEY',
  'WEB_PUSH_SUBJECT',
  'FCM_SERVICE_ACCOUNT',
  'FCM_API_URL',
  'APNS_KEY_ID',
  'APNS_TEAM_ID',
  'APNS_PRIVATE_KEY',
  'APNS_TOPIC',
  'APNS_SANDBOX',
  'APNS_API_URL',
  'APP_IOS_MIN_VERSION',
  'APP_IOS_LATEST_VERSION',
  'APP_IOS_STORE_URL',
  'APP_ANDROID_MIN_VERSION',
  'APP_ANDROID_LATEST_VERSION',
  'APP_ANDROID_STORE_URL',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'FLUTTERWAVE_SECRET_KEY',
  'FLUTTERWAVE_WEBHOOK_HASH',
  'FLUTTERWAVE_SANDBOX',
  'MONNIFY_API_KEY',
  'MONNIFY_SECRET_KEY',
  'MONNIFY_CONTRACT_CODE',
  'MONNIFY_API_URL',
  'MONNIFY_SANDBOX',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_SANDBOX',
  'STRIPE_TAX_CODE',
  'PAYSTACK_SECRET_KEY',
  'PAYSTACK_SANDBOX',
  'PAYPAL_CLIENT_ID',
  'PAYPAL_CLIENT_SECRET',
  'PAYPAL_WEBHOOK_ID',
  'PAYPAL_API_URL',
  'PAYPAL_SANDBOX',
  'TREMENDOUS_API_KEY',
  'TREMENDOUS_CAMPAIGN_ID',
  'TREMENDOUS_PRODUCTS',
  'TREMENDOUS_WEBHOOK_SECRET',
  'TREMENDOUS_API_URL',
  'TREMENDOUS_SANDBOX',
  'BITNOB_CLIENT_ID',
  'BITNOB_CLIENT_SECRET',
  'BITNOB_WEBHOOK_SECRET',
  'BITNOB_CARD_PROGRAM',
  'BITNOB_API_URL',
  'BITNOB_SANDBOX',
  'KORA_SECRET_KEY',
  'KORA_CARD_BRAND',
  'KORA_API_URL',
  'KORA_SANDBOX',
  'CARD_FLOAT_MIN_USD',
  'CHECKOUT_SANDBOX',
  'PAYMENT_TIMEOUT_MINUTES',
  'USD_FUNDING_HOLD_HOURS',
  'OPEN_EXCHANGE_RATES_APP_ID',
  'FX_MAX_AGE_MINUTES',
  'RELOADLY_CLIENT_ID',
  'RELOADLY_CLIENT_SECRET',
  'RELOADLY_SANDBOX',
  'RELOADLY_WEBHOOK_SECRET',
  'VTPASS_API_KEY',
  'VTPASS_PUBLIC_KEY',
  'VTPASS_SECRET_KEY',
  'VTPASS_API_URL',
  'VTPASS_SANDBOX',
  'VTPASS_CONTACT_PHONE',
  'VTPASS_COMMISSIONS',
  'ZENDIT_API_KEY',
  'ZENDIT_API_URL',
  'ZENDIT_SANDBOX',
  'ZENDIT_WEBHOOK_SECRET',
  'PAWAPAY_API_TOKEN',
  'PAWAPAY_API_URL',
  'PAWAPAY_SANDBOX',
  'PAWAPAY_PAYOUT_FEE_PERCENT',
  'PAWAPAY_CALLBACK_TOKEN',
  'VERCEL_API_TOKEN',
  'VERCEL_TEAM_ID',
  'VERCEL_STOREFRONT_PROJECT',
  'VERCEL_API_URL',
  'DOMAIN_MARGIN_PERCENT',
  'DOMAIN_TLDS',
  'DOMAIN_DNS_LOOKUP_URL',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ZONE_ID',
  'CLOUDFLARE_API_URL',
  'STORE_HOST_TARGET',
  'AFRICAS_TALKING_USERNAME',
  'AFRICAS_TALKING_API_KEY',
  'AFRICAS_TALKING_SANDBOX',
  'AFRICAS_TALKING_API_URL',
  'AFRICAS_TALKING_DATA_URL',
  'AFRICAS_TALKING_AIRTIME_DISCOUNT_PERCENT',
  'AFRICAS_TALKING_AIRTIME_COUNTRIES',
  'AFRICAS_TALKING_DATA_PRODUCT',
  'AFRICAS_TALKING_DATA_PLANS',
  'AFRICAS_TALKING_CALLBACK_TOKEN',
  'REMITA_SECRET_KEY',
  'REMITA_SANDBOX',
  'REMITA_API_URL',
  'REMITA_CONTACT_PHONE',
  'PRESTMIT_API_KEY',
  'PRESTMIT_API_SECRET',
  'PRESTMIT_WEBHOOK_SECRET',
  'PRESTMIT_SANDBOX',
  'PRESTMIT_API_URL',
  'PRESTMIT_SELL_MARGIN_PERCENT',
  'PRESTMIT_RESELLER_SPREAD_CAP_PERCENT',
  'PRESTMIT_ACCOUNT_PIN',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_API_URL',
  'ANTHROPIC_PRICES',
  'ANTHROPIC_WORKSPACE_ID',
  'OPENAI_API_KEY',
  'OPENAI_API_URL',
  'OPENAI_PRICES',
  'DEEPSEEK_API_KEY',
  'DEEPSEEK_API_URL',
  'DEEPSEEK_PRICES',
  'AI_BITOCARD_MODELS',
  'AI_MONTHLY_REPLIES',
  'HELEN_MODEL',
  'HELEN_EMBEDDINGS',
  'HELEN_INSTRUCTIONS',
  'MAX_STORES_PER_RESELLER',
  'USAGE_MARGIN_PERCENT',
  'GITHUB_REPO',
  'GITHUB_TOKEN',
  'GITHUB_WEBHOOK_SECRET',
  'GITHUB_API_URL',
  'DIDIT_API_KEY',
  'DIDIT_WORKFLOW_ID',
  'DIDIT_WEBHOOK_SECRET',
  'SPACES_KEY',
  'SPACES_SECRET',
  'SPACES_BUCKET',
  'SPACES_REGION',
  'SPACES_ENDPOINT',
  'SPACES_PUBLIC_URL',
  'SPACES_ROOT',
  'KYC_SPACES_KEY',
  'KYC_SPACES_SECRET',
  'KYC_SPACES_BUCKET',
  'KYC_SPACES_REGION',
  'KYC_SPACES_ENDPOINT',
  'KYC_SPACES_ROOT',
] as const satisfies ReadonlyArray<keyof AppConfig>;

export type IntegrationKey = (typeof integrationKeyList)[number];
export const integrationKeys: readonly IntegrationKey[] = integrationKeyList;

/** The settings services read: the same names and types as AppConfig, with admin values applied. */
export type IntegrationConfig = Pick<AppConfig, IntegrationKey>;

const field = (key: string, label: string, options: Partial<Omit<IntegrationField, 'key' | 'label'>> = {}): IntegrationField => ({
  key,
  label,
  secret: false,
  kind: 'text',
  required: false,
  ...options,
});
const secret = (key: string, label: string, options: Partial<Omit<IntegrationField, 'key' | 'label'>> = {}) => field(key, label, { secret: true, required: true, ...options });

const platformGroups: Array<Omit<IntegrationGroup, 'section' | 'adapterReady'>> = [
  {
    id: 'general',
    name: 'Links and alerts',
    description: 'Where emails and payment pages send people back to, and where operational alerts go.',
    fields: [
      field('DASHBOARD_URL', 'Reseller dashboard address', { kind: 'url', help: 'Links in emails point here.' }),
      field('STOREFRONT_URL', 'Store address', { kind: 'url', help: 'BitoCard\'s store. Bundled brand logos are served from it (/brand-icons/). Default: https://bitocard.com' }),
      field('VERIFY_URL', 'BitoCard Verify address', { kind: 'url', help: 'Where people complete identity checks in Verify countries. Default: https://verify.bitocard.com' }),
      field('SHOP_URL', 'BitoCard Shop address', { kind: 'url', help: 'The classifieds marketplace. Customers signed in on bitocard.com are signed in there with one click. Default: https://shop.bitocard.com' }),
      field('PAYMENT_RETURN_URL', 'Payment return address', { kind: 'url', help: 'Where a payment page returns the payer when the caller gives none.' }),
      field('ALERT_EMAIL', 'Alerts email', { kind: 'email', help: 'Operational alerts, for example conversions paused.' }),
    ],
  },
  {
    id: 'email',
    name: 'Email',
    description: 'Sign-in codes, receipts and notices. Resend is tried first, then MailerSend. With neither, emails are only logged.',
    fields: [
      secret('RESEND_API_KEY', 'Resend API key', { required: false }),
      secret('MAILERSEND_API_KEY', 'MailerSend API key', { required: false }),
      field('EMAIL_FROM', 'Sender', { help: 'For example: BitoCard <no-reply@bitocard.com>. The domain must be verified with the email providers.' }),
    ],
  },
  {
    id: 'sms',
    name: 'SMS verification (Termii)',
    description: 'Select Termii for a country in Markets after connecting this integration.',
    fields: [
      secret('TERMII_API_KEY', 'API key', { help: 'Termii dashboard > API (sign up at termii.com).' }),
      field('TERMII_API_URL', 'API address', { kind: 'url', help: 'Account-specific; shown in the Termii dashboard.' }),
      field('TERMII_SENDER_ID', 'Sender ID'),
    ],
  },
  {
    id: 'sms_africas_talking',
    name: 'SMS verification (Africa’s Talking)',
    description: 'Select Africa’s Talking for a country in Markets after connecting this integration. Delivery reports: set Messaging > SMS > Callback URLs > Delivery Reports to https://api.bitocard.com/v1/webhooks/africas-talking/sms?token=<the Africa’s Talking callback token>.',
    fields: [
      field('AFRICASTALKING_USERNAME', 'Username', { required: true, help: 'Your app’s username in the Africa’s Talking dashboard (sandbox for its test account).' }),
      secret('AFRICASTALKING_API_KEY', 'API key'),
      field('AFRICASTALKING_SENDER_ID', 'Sender ID', { required: false, help: 'An approved alphanumeric sender ID or short code; leave empty for the shared one. In Nigeria, codes reach numbers on the do-not-disturb list only from a sender ID registered with Africa’s Talking for transactional messages.' }),
      field('AFRICASTALKING_API_URL', 'API address', { kind: 'url', required: false, help: 'Leave empty: the live address, or the sandbox one for the username sandbox.' }),
    ],
  },
  {
    id: 'web_push',
    name: 'Browser push',
    description:
      'Push notifications to the browsers people turn them on in (SHQ and the admin app). Switched off until both keys are set; generate a pair with npm run push:keys -w @bitocard/api. Changing the keys stops pushes to every registered browser until it is turned on again.',
    fields: [
      field('WEB_PUSH_PUBLIC_KEY', 'Public key (VAPID)', { required: true, help: 'The browser uses it to subscribe.' }),
      secret('WEB_PUSH_PRIVATE_KEY', 'Private key (VAPID)'),
      field('WEB_PUSH_SUBJECT', 'Contact', { help: 'A mailto: or https: address push services can contact. Default: mailto:support@bitocard.com' }),
    ],
  },
  {
    id: 'phone_push',
    name: 'Phone push (FCM and APNs)',
    description:
      'Notifications on BitoCard’s app: Firebase Cloud Messaging for Android and Apple Push Notification service for iPhones. Each is switched off until its keys are set; the app then registers the phone and gets the same notices as the inbox.',
    fields: [
      secret('FCM_SERVICE_ACCOUNT', 'Firebase service account (JSON)', {
        required: false,
        help: 'Firebase console > Project settings > Service accounts > Generate new private key: paste the whole JSON file.',
      }),
      field('FCM_API_URL', 'FCM address', { kind: 'url', help: 'Default: https://fcm.googleapis.com' }),
      field('APNS_KEY_ID', 'APNs key ID', { help: 'Certificates, Identifiers and Profiles > Keys: a key with Apple Push Notifications service enabled.' }),
      field('APNS_TEAM_ID', 'Team ID', { help: 'Apple Developer > Membership details.' }),
      secret('APNS_PRIVATE_KEY', 'APNs private key (.p8)', { required: false, help: 'The whole file, from -----BEGIN PRIVATE KEY----- to the end.' }),
      field('APNS_TOPIC', 'Bundle ID', { help: 'The app’s bundle ID: com.golojan.bitocard.ios.' }),
      field('APNS_SANDBOX', 'Development builds', { kind: 'flag', help: 'On: APNs’ development service (builds made for development). Off: production (TestFlight and the App Store).' }),
      field('APNS_API_URL', 'APNs address', { kind: 'url', help: 'Leave empty: chosen by Development builds.' }),
    ],
  },
  {
    id: 'mobile_app',
    name: 'Mobile app',
    description:
      'BitoCard’s iPhone and Android app asks GET /v1/app/config when it opens. Every app below the newest version is stopped until it updates. Leave a version empty to ask nobody. Set a newest version only after it is live in that store, and set the matching store page so Update can open it.',
    fields: [
      field('APP_IOS_MIN_VERSION', 'iPhone: lowest version allowed', { required: false, help: 'Legacy emergency floor. Three numbers, for example 1.0.0. The newest-version field already forces every older app to update.' }),
      field('APP_IOS_LATEST_VERSION', 'iPhone: newest version', { required: false, help: 'The version live on the App Store. Every older iPhone app is stopped until it updates.' }),
      field('APP_IOS_STORE_URL', 'App Store page', { kind: 'url', required: false, help: 'App Store Connect > your app > App Information: the App Store link.' }),
      field('APP_ANDROID_MIN_VERSION', 'Android: lowest version allowed', { required: false, help: 'Legacy emergency floor. The newest-version field already forces every older app to update.' }),
      field('APP_ANDROID_LATEST_VERSION', 'Android: newest version', { required: false, help: 'The version live on Google Play. Every older Android app is stopped until it updates.' }),
      field('APP_ANDROID_STORE_URL', 'Google Play page', { kind: 'url', required: false, help: 'https://play.google.com/store/apps/details?id=com.golojan.bitocard.android' }),
    ],
  },
  {
    id: 'file_storage',
    name: 'File storage (DigitalOcean Spaces)',
    description:
      'Logos, icons and images uploaded by admins and resellers. Browsers upload straight to the bucket with links signed for 10 minutes. The bucket needs a CORS rule allowing PUT from the admin app and SHQ. Uploads are switched off until the key, secret and bucket are set; image addresses can still be typed in.',
    fields: [
      field('SPACES_KEY', 'Access key', { required: true, help: 'A Spaces access key limited to this bucket (DigitalOcean > Spaces Object Storage > Access Keys).' }),
      secret('SPACES_SECRET', 'Secret key'),
      field('SPACES_BUCKET', 'Bucket', { required: true }),
      field('SPACES_REGION', 'Region', { help: 'For example nyc3 or sfo3. Default: nyc3' }),
      field('SPACES_ENDPOINT', 'API address', { kind: 'url', help: 'Default: https://<region>.digitaloceanspaces.com' }),
      field('SPACES_PUBLIC_URL', 'Public address', { kind: 'url', help: 'The CDN endpoint or custom domain files are served from, for example https://media.bitocard.com. Default: the bucket address.' }),
      field('SPACES_ROOT', 'Top folder', { help: 'Everything is stored under this folder, so environments can share a bucket. Default: bitocard' }),
    ],
  },
  {
    id: 'kyc_storage',
    name: 'Private files (DigitalOcean Spaces)',
    description:
      'BitoCard Verify’s ID photos, selfies, liveness frames and business documents, and the photos and PDFs people send in support chats. Use a private bucket of its own (never the public media bucket), in the US with the database. Files are encrypted by the API before they are stored and only ever read back through the API. Verify and chat cannot take files until the key, secret and bucket are set.',
    fields: [
      field('KYC_SPACES_KEY', 'Access key', { required: true, help: 'A Spaces access key limited to this private bucket (DigitalOcean > Spaces Object Storage > Access Keys).' }),
      secret('KYC_SPACES_SECRET', 'Secret key'),
      field('KYC_SPACES_BUCKET', 'Bucket', { required: true, help: 'A private bucket used for nothing else: no public files, no CDN, no CORS rule.' }),
      field('KYC_SPACES_REGION', 'Region', { help: 'Default: nyc3 (keep it in the US with the database).' }),
      field('KYC_SPACES_ENDPOINT', 'API address', { kind: 'url', help: 'Default: https://<region>.digitaloceanspaces.com' }),
      field('KYC_SPACES_ROOT', 'Top folder', { help: 'Default: bitocard' }),
    ],
  },
  {
    id: 'google',
    name: 'Google sign-in',
    description: 'Sign in with Google for resellers (never admins). Switched off until the client ID and secret are set.',
    fields: [
      field('GOOGLE_CLIENT_ID', 'Client ID', { required: true }),
      secret('GOOGLE_CLIENT_SECRET', 'Client secret'),
      field('GOOGLE_REDIRECT_URI', 'Redirect URI', { kind: 'url', help: 'Must match the Google Cloud console: https://api.bitocard.com/v1/auth/google/callback' }),
    ],
  },
  {
    id: 'flutterwave',
    name: 'Flutterwave',
    description: 'Payment pages (card, bank and mobile money) for wallet top-ups and customer checkout where offered in Settings > Markets, reserved accounts, payouts, BVN checks and offered exchange rates.',
    webhookPath: '/v1/webhooks/flutterwave',
    fields: [
      secret('FLUTTERWAVE_SECRET_KEY', 'Secret key'),
      secret('FLUTTERWAVE_WEBHOOK_HASH', 'Webhook secret hash', { help: 'The secret hash set under Webhooks in the Flutterwave dashboard.' }),
      field('FLUTTERWAVE_SANDBOX', 'Sandbox', {
        kind: 'flag',
        help: 'On: test the test secret key (FLWSECK_TEST-…) with Test connection; Flutterwave is not used for live payments. Off: live.',
      }),
    ],
  },
  {
    id: 'monnify',
    name: 'Monnify',
    description: 'Nigerian payment pages (card and bank transfer) for wallet top-ups and customer checkout where offered in Settings > Markets, and reserved accounts after Flutterwave.',
    webhookPath: '/v1/webhooks/monnify',
    fields: [
      secret('MONNIFY_API_KEY', 'API key'),
      secret('MONNIFY_SECRET_KEY', 'Secret key'),
      field('MONNIFY_CONTRACT_CODE', 'Contract code', { required: true }),
      field('MONNIFY_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: Monnify’s sandbox (https://sandbox.monnify.com) with sandbox keys, for Test connection only; Monnify is not used for live payments. Off: live.' }),
      field('MONNIFY_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch. Set only to use another address.' }),
    ],
  },
  {
    id: 'stripe',
    name: 'Stripe',
    description: 'Card payments (Stripe Checkout) for wallet top-ups and customer checkout, in the markets where an admin offers it (Settings > Markets).',
    webhookPath: '/v1/webhooks/stripe',
    fields: [
      secret('STRIPE_SECRET_KEY', 'Secret key', { help: 'Stripe dashboard > Developers > API keys. A restricted key needs Checkout Sessions and Refunds (write) and Balance (read).' }),
      secret('STRIPE_WEBHOOK_SECRET', 'Webhook signing secret', {
        help: 'Stripe dashboard > Developers > Webhooks: add the endpoint https://api.bitocard.com/v1/webhooks/stripe with checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed and checkout.session.expired, then copy its signing secret (whsec_…).',
      }),
      field('STRIPE_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: test the test secret key (sk_test_…) with Test connection; Stripe is not used for live payments. Off: live.' }),
      field('STRIPE_TAX_CODE', 'Default product tax code', {
        help: 'Rarely needed: BitoCard opts every payment out of Stripe Managed Payments, which otherwise refuses payments without a tax code. Software checkouts always send txcd_10202000 (downloadable software). This code is sent for everything else: wallet top-ups, gift cards, airtime and other products. Managed Payments only takes digital products (software, games, digital media, online services), so for those other payments the right fix is to turn Managed Payments off in Stripe, not to give them a digital-services code. Leave empty to send none.',
      }),
    ],
  },
  {
    id: 'paystack',
    name: 'Paystack',
    description: 'Payment pages (card, bank transfer, USSD and mobile money where local) for wallet top-ups and customer checkout in Nigeria, Ghana, Kenya and South Africa, where an admin offers it (Settings > Markets). A Paystack account takes its own country’s currency: offer it only in that market.',
    webhookPath: '/v1/webhooks/paystack',
    fields: [
      secret('PAYSTACK_SECRET_KEY', 'Secret key', {
        help: 'Paystack dashboard > Settings > API Keys & Webhooks. Also set the Live Webhook URL there to https://api.bitocard.com/v1/webhooks/paystack: Paystack signs its notifications with this key.',
      }),
      field('PAYSTACK_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: test the test secret key (sk_test_…) with Test connection; Paystack is not used for live payments. Off: live.' }),
    ],
  },
  {
    id: 'paypal',
    name: 'PayPal',
    description: 'PayPal’s payment page (a PayPal balance, or a card through PayPal) for wallet top-ups and customer checkout, in the markets where an admin offers it (Settings > Markets). PayPal takes none of the African markets’ currencies, so those payments are charged in US dollars at BitoCard’s rate.',
    webhookPath: '/v1/webhooks/paypal',
    fields: [
      field('PAYPAL_CLIENT_ID', 'Client ID', { required: true, help: 'PayPal developer dashboard > Apps & Credentials: the app’s Client ID (Live, or Sandbox with the Sandbox switch on).' }),
      secret('PAYPAL_CLIENT_SECRET', 'Secret', { help: 'The same app’s Secret (Secret key 1).' }),
      field('PAYPAL_WEBHOOK_ID', 'Webhook ID', {
        required: false,
        help: 'In the app, add the webhook https://api.bitocard.com/v1/webhooks/paypal with Checkout order approved and completed, and Payment capture completed, pending, denied and declined, then copy its Webhook ID here. Without it payments are still confirmed when the payer returns and by the payments job.',
      }),
      field('PAYPAL_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: the sandbox app’s Client ID and Secret, tested at PayPal’s sandbox with Test connection; PayPal is not used for live payments. Off: live.' }),
      field('PAYPAL_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch (api-m.paypal.com, or api-m.sandbox.paypal.com).' }),
    ],
  },
  {
    id: 'tremendous',
    name: 'Tremendous',
    description: 'Resellers’ withdrawals paid as a Tremendous reward, emailed to the owner’s own confirmed address, who chooses a Visa card, a gift card or another product the campaign offers. Paid from BitoCard’s prefunded Tremendous balance.',
    webhookPath: '/v1/webhooks/tremendous',
    fields: [
      secret('TREMENDOUS_API_KEY', 'API key', { help: 'Tremendous dashboard > Team settings > Developers > API keys (Production, or a Sandbox key with the Sandbox switch on).' }),
      field('TREMENDOUS_CAMPAIGN_ID', 'Campaign ID', {
        help: 'The campaign whose products the recipient chooses from (Campaigns in the dashboard: choose the Visa card, gift cards and other products to offer). Set this or Product IDs.',
      }),
      field('TREMENDOUS_PRODUCTS', 'Product IDs', { help: 'Optional: product IDs offered instead of the campaign’s, separated by commas (GET /products lists them; IDs differ between the sandbox and production).' }),
      secret('TREMENDOUS_WEBHOOK_SECRET', 'Webhook private key', {
        required: false,
        help: 'Make the webhook with POST /api/v2/webhooks { "url": "https://api.bitocard.com/v1/webhooks/tremendous" } and copy its private_key here. Without it payouts are still settled by the payments job.',
      }),
      field('TREMENDOUS_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: the sandbox key, tested at testflight.tremendous.com with Test connection; Tremendous is not used for live payouts. Off: live.' }),
      field('TREMENDOUS_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch (api.tremendous.com, or testflight.tremendous.com).' }),
    ],
  },
  {
    id: 'bitnob',
    name: 'Virtual cards (Bitnob)',
    description:
      'The card issuer behind BitoCard’s prepaid US dollar virtual cards: cardholders enrolled with Bitnob, cards made, loaded and unloaded from BitoCard’s prefunded Bitnob balance. Customers never see Bitnob’s name. Contracted through De-Golojan Technologies Ltd.',
    webhookPath: '/v1/webhooks/cards/bitnob',
    fields: [
      field('BITNOB_CLIENT_ID', 'Client ID', { help: 'Bitnob dashboard > Settings > API keys: the Business API’s CLIENT_ID (sandbox credentials with the Sandbox switch on).' }),
      secret('BITNOB_CLIENT_SECRET', 'Client secret', { help: 'The CLIENT_SECRET shown with the client ID. Every request is signed with it (HMAC-SHA256); it is never sent.' }),
      secret('BITNOB_WEBHOOK_SECRET', 'Webhook secret', {
        required: false,
        help: 'Bitnob dashboard > Webhooks: point it at https://api.bitocard.com/v1/webhooks/cards/bitnob and copy its secret (not the client secret). Without it notifications are refused and cards are settled by the cards job alone.',
      }),
      field('BITNOB_CARD_PROGRAM', 'Card programme', { help: 'prepaid, prepaid_platinum or prepaid_premium, as agreed with Bitnob. Platinum and premium show card details only through a secure link.' }),
      field('CARD_FLOAT_MIN_USD', 'Float alert (US$)', { kind: 'number', help: 'Below this balance at Bitnob, new cards and loads pause and finance is told.' }),
      field('BITNOB_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: sandbox credentials. BitoCard’s test mode then makes people’s cards at Bitnob’s sandbox (no real money; business cards stay on BitoCard’s own sandbox), and Bitnob is not used for live cards. Off: live. Bitnob’s sandbox and production share one address; one webhook address serves whichever is in use.' }),
      field('BITNOB_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default (api.bitnob.com, both environments).' }),
    ],
  },
  {
    id: 'kora_cards',
    name: 'Virtual cards (Kora)',
    description:
      'A second card issuer for BitoCard’s prepaid US dollar virtual cards (Korapay’s card issuing): cardholders checked by Kora, cards made, loaded and unloaded from BitoCard’s Kora issuing balance. Not used for new cards yet. Customers never see Kora’s name.',
    webhookPath: '/v1/webhooks/cards/kora',
    fields: [
      secret('KORA_SECRET_KEY', 'Secret key', {
        help: 'Kora dashboard > Settings > API Configuration: the secret key (sk_test_… with the Sandbox switch on, sk_live_… off). It also signs Kora’s notifications, so set the webhook URL there to https://api.bitocard.com/v1/webhooks/cards/kora.',
      }),
      field('KORA_CARD_BRAND', 'Card brand', { help: 'mastercard (Kora’s default) or visa, as agreed with Kora.' }),
      field('KORA_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: Kora’s test key, for Test connection and BitoCard’s test mode; Kora is not used for live cards. Off: the live key. Both share one address.' }),
      field('KORA_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default (api.korapay.com/merchant, both environments).' }),
    ],
  },
  {
    id: 'checkout',
    name: 'Customer checkout',
    description: 'Checkout on bitocard.com, and how long any payment page (customers’ and resellers’ top-ups and checkouts) may stay unpaid. The payment methods offered are set per market (Settings > Markets > Payment methods).',
    fields: [
      field('CHECKOUT_SANDBOX', 'Sandbox', {
        kind: 'flag',
        help: 'On: bitocard.com checkout runs in the sandbox, for trying it before launch: simulated payment pages, no real money, SANDBOX- codes. Off: live payments.',
      }),
      field('PAYMENT_TIMEOUT_MINUTES', 'Unpaid payment timeout (minutes)', {
        kind: 'number',
        help: 'A wallet top-up or checkout not paid within this time is closed as not completed, and its waiting notice goes away. 10 to 1440 (a day, the default). Stripe’s payment page expires with it (at least 30 minutes, Stripe’s minimum). Money paid after it closes is refunded, never credited, so allow time for bank transfers and USSD.',
      }),
      field('USD_FUNDING_HOLD_HOURS', 'US dollar funding hold (hours)', {
        kind: 'number',
        help: 'A US dollar top-up through a gateway (card or PayPal, resellers’ and customers’) is held this long before it can be spent, as card payments can be disputed. 0 to 720; 48 by default; 0 credits it at once. Changing it applies to new top-ups only.',
      }),
    ],
  },
  {
    id: 'exchange_rates',
    name: 'Exchange rates (Open Exchange Rates)',
    description: 'Reference rates, checked against Flutterwave’s offered rates.',
    fields: [
      secret('OPEN_EXCHANGE_RATES_APP_ID', 'App ID'),
      field('FX_MAX_AGE_MINUTES', 'Maximum rate age (minutes)', { kind: 'number', help: 'Older rates are not used; conversions pause until rates refresh.' }),
    ],
  },
  {
    id: 'reloadly',
    name: 'Reloadly',
    description: 'Gift cards, airtime and data. Without credentials it serves only the sandbox, never live orders.',
    webhookPath: '/v1/webhooks/reloadly',
    fields: [
      field('RELOADLY_CLIENT_ID', 'Client ID', { required: true, help: 'Reloadly dashboard > Developers > API settings. Test and live keys differ.' }),
      secret('RELOADLY_CLIENT_SECRET', 'Client secret'),
      field('RELOADLY_SANDBOX', 'Sandbox', {
        kind: 'flag',
        help: 'On: Reloadly’s sandbox with test credentials, for Test connection only; Reloadly is not synced or used for live orders. Off: live.',
      }),
      secret('RELOADLY_WEBHOOK_SECRET', 'Webhook signature secret', {
        required: false,
        help: 'Developers > Webhooks in the Reloadly dashboard. Subscribe to the gift card and airtime transaction status events. Without it, notifications are refused and orders are still checked on schedule.',
      }),
    ],
  },
  {
    id: 'vtpass',
    name: 'VTpass',
    description: 'Nigerian pay-TV, electricity, airtime and data, paid from BitoCard’s VTpass wallet in naira. Without credentials it serves only the sandbox, never live orders.',
    fields: [
      secret('VTPASS_API_KEY', 'API key'),
      secret('VTPASS_PUBLIC_KEY', 'Public key'),
      secret('VTPASS_SECRET_KEY', 'Secret key'),
      field('VTPASS_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: VTpass’s sandbox (https://sandbox.vtpass.com/api) with sandbox keys, for Test connection only; VTpass is not used for live orders. Off: live.' }),
      field('VTPASS_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch. Set only to use another address.' }),
      field('VTPASS_CONTACT_PHONE', 'Fallback phone number', { help: 'VTpass needs a phone number on every payment; used when the customer gave none.' }),
      field('VTPASS_COMMISSIONS', 'Commissions (%)', {
        required: false,
        help: 'The commission on your VTpass account per service (VTpass dashboard > Commissions), one per line or separated by semicolons: mtn 3; airtel 3.4; glo 4; etisalat 4; mtn-data 3; airtel-data 3; glo-data 4; glo-sme-data 4; etisalat-data 4 (etisalat is 9mobile), and pay-TV and electricity too (dstv 1.5; gotv 1.5; startimes 2; ikeja-electric 1). BitoCard’s cost is the amount less it, and that discount is split with resellers as Catalog > Pricing says; what each sale reports is kept for reconciliation. Airtime and data services without one are not synced (syncing them refuses until one is set); pay-TV and electricity without one cost face value.',
      }),
    ],
  },
  {
    id: 'zendit',
    name: 'Zendit',
    description: 'Gift cards worldwide, and mobile airtime, bundles and data by country. Without an API key it serves only the sandbox, never live orders.',
    webhookPath: '/v1/webhooks/zendit',
    fields: [
      secret('ZENDIT_API_KEY', 'API key', { help: 'Zendit console > Developers > API settings. Test mode and production keys differ.' }),
      field('ZENDIT_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: Zendit’s test mode (https://test-api.zendit.io/v1) with the test key, for Test connection only; Zendit is not synced or used for live orders. Off: live.' }),
      field('ZENDIT_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch. Set only to use another address.' }),
      secret('ZENDIT_WEBHOOK_SECRET', 'Webhook secret', {
        required: false,
        help: 'Choose a long random value. In the Zendit console webhook settings, add the header X-Webhook-Token with this secret as its value. Without it, notifications are refused and orders are still checked on schedule.',
      }),
    ],
  },
  {
    id: 'pawapay',
    name: 'pawaPay',
    description:
      'Mobile money top-ups: sends money to customers’ mobile money wallets in every country and provider enabled for payouts on the pawaPay account. Also takes mobile money payments (its payment page) for wallet top-ups and customer checkout where offered in Settings > Markets. Without a token it serves only the sandbox, never live orders.',
    webhookPath: '/v1/webhooks/pawapay?token=<callback token>',
    fields: [
      secret('PAWAPAY_API_TOKEN', 'API token', { help: 'pawaPay dashboard > System configuration > API tokens. Sandbox and production tokens differ.' }),
      field('PAWAPAY_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: pawaPay’s sandbox (https://api.sandbox.pawapay.io) with the sandbox token, for Test connection only; pawaPay is not synced or used for live orders. Off: live.' }),
      field('PAWAPAY_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch. Set only to use another address.' }),
      field('PAWAPAY_PAYOUT_FEE_PERCENT', 'Payout fee (%)', {
        required: true,
        help: 'The payout fee in your pawaPay agreement, for example 1.5. BitoCard’s cost is the amount sent plus this fee, so prices never fall below it. Syncing refuses until it is set.',
      }),
      secret('PAWAPAY_CALLBACK_TOKEN', 'Callback token', {
        required: false,
        help: 'Choose a long random value. In the pawaPay dashboard (System configuration > Callback URLs), set the payout callback to https://api.bitocard.com/v1/webhooks/pawapay?token= followed by this value, and the deposit callback to https://api.bitocard.com/v1/webhooks/pawapay-deposits?token= followed by the same value. Without it, callbacks are refused and payouts and payments are still checked on schedule.',
      }),
    ],
  },
  {
    id: 'africas_talking',
    name: 'Africa’s Talking',
    description:
      'Mobile airtime and data bundles paid from BitoCard’s Africa’s Talking wallet. Its published airtime discounts and Kenya, Nigeria and Uganda data packages are filled in below; change them to your account’s own schedule. Without the username and API key it serves only the sandbox, never live orders.',
    webhookPath: '/v1/webhooks/africas-talking?token=<callback token>',
    fields: [
      field('AFRICAS_TALKING_USERNAME', 'Username', { required: true, help: 'Your app’s username (Africa’s Talking dashboard > your team > the app). Its sandbox app’s username is always sandbox.' }),
      secret('AFRICAS_TALKING_API_KEY', 'API key', { help: 'The app’s Settings > API Key. Sandbox and live apps have different keys.' }),
      field('AFRICAS_TALKING_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: Africa’s Talking’s sandbox (api.sandbox.africastalking.com, username sandbox), for Test connection only; it is not synced or used for live orders. Off: live.' }),
      field('AFRICAS_TALKING_AIRTIME_DISCOUNT_PERCENT', 'Airtime discounts (%)', {
        required: true,
        help: 'The airtime discounts on your Africa’s Talking pricing schedule, one per line or separated by semicolons: a network in a country (NG mtn 1.8; NG airtel 2; NG glo 3; NG t2 3), a whole country (KE 4) or one number for everything else (3). Filled in with Africa’s Talking’s published lowest tier (South Africa has none there, so it is not synced until you add yours). The most specific wins and a network with none is not synced. The schedule raises the rates with monthly volume: set the tier your account is on and change them when it moves up. BitoCard’s cost is the amount less the discount; the discount each send reports is kept for reconciliation, so a different one is flagged. Syncing airtime refuses until one is set.',
      }),
      field('AFRICAS_TALKING_AIRTIME_COUNTRIES', 'Airtime countries', {
        required: false,
        help: 'Leave empty for the countries Africa’s Talking lists airtime as live in (KE, UG, TZ, NG, GH, ZA, ZM, RW, MW, ET; every one is stocked whichever market is synced, each country’s only for its own resellers and customers, never cross-border). Otherwise one per line or separated by semicolons: country, currency, smallest-largest amount, networks, for example KE KES 10-10000 safaricom,airtel,telkom.',
      }),
      field('AFRICAS_TALKING_DATA_PRODUCT', 'Mobile Data product', { required: false, help: 'The product name created in the dashboard (Mobile Data > Products). Data bundles are listed without it, but data orders are refused until it is set; Test connection then also checks the Mobile Data wallet.' }),
      field('AFRICAS_TALKING_DATA_PLANS', 'Data plans', {
        kind: 'data_plans',
        required: false,
        help: 'Filled in with Africa’s Talking’s published Kenya, Nigeria and Uganda packages; edit them to your account’s own schedule. As text, one per line or separated by semicolons: country, network, size, validity (Day, Week, BiWeek, Month or Quarterly), retail face price, then BitoCard’s cost, for example KE safaricom 1GB Month 299 250.',
      }),
      field('AFRICAS_TALKING_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch.' }),
      field('AFRICAS_TALKING_DATA_URL', 'Mobile Data address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch.' }),
      secret('AFRICAS_TALKING_CALLBACK_TOKEN', 'Callback token', {
        required: false,
        help: 'Choose a long random value. In the dashboard set the same address, https://api.bitocard.com/v1/webhooks/africas-talking?token= followed by this value, as the airtime status callback (Airtime > Airtime Callback URLs) and as the Mobile Data product’s notification callback (Payments > Mobile Data, the product named above). Leave Airtime’s validation callback off. Every callback is kept, encrypted, before it is answered. Without it, callbacks are refused and orders are still checked on schedule.',
      }),
    ],
  },
  {
    id: 'remita',
    name: 'Remita',
    description:
      'Remita Vending Bills: electricity tokens, cable TV, airtime, data and internet subscriptions, paid from BitoCard’s Remita balance, with meter, smartcard and account checks. Without the secret key it serves only the sandbox, never live orders. Remita sends no order updates: orders are checked on schedule.',
    fields: [
      secret('REMITA_SECRET_KEY', 'Secret key', { help: 'RemitaConnect (connect.remita.net) > API keys: the Secret Key. Test and production keys differ; production also needs Vending subscribed and approved, and BitoCard’s server IP addresses whitelisted by Remita.' }),
      field('REMITA_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: Remita’s demo gateway (api-demo.systemspecsng.com) with the test key, for Test connection only; Remita is not synced or used for live orders. Off: live (api-gateway.remita.net).' }),
      field('REMITA_CONTACT_PHONE', 'Contact phone', { required: false, help: 'Sent with electricity and TV payments when the customer gave no phone number, for example 08011111111.' }),
      field('REMITA_API_URL', 'API address override', { kind: 'url', help: 'Leave blank to follow the Sandbox switch. The RemitaConnect sandbox host is also accepted with or without /services/connect-gateway.' }),
    ],
  },
  {
    id: 'prestmit',
    name: 'Prestmit',
    description:
      'Gift cards both ways: customers sell theirs to Prestmit (paid into BitoCard’s Prestmit wallet in naira, credited to them less BitoCard’s margin once approved), and Prestmit is a gift card supplier, its cards bought from the prefunded Naira wallet. Neither runs live without the key and secret. Sandbox: Prestmit’s sandbox cards for BitoCard’s sandbox only.',
    webhookPath: '/v1/webhooks/prestmit',
    fields: [
      secret('PRESTMIT_API_KEY', 'API key', { help: 'Prestmit console > Developers > API keys (console.prestmit.io/developers; the sandbox’s at sandbox.prestmit.io/developers). API access is asked for from sales@prestmit.com.' }),
      secret('PRESTMIT_API_SECRET', 'API secret', { help: 'The key’s secret, which signs every request (API-Hash). Shown once when the key is made.' }),
      secret('PRESTMIT_WEBHOOK_SECRET', 'Webhook secret', { required: false, help: 'Developers > Webhooks: the signing secret of the webhook pointing at the address above. Without it trades are still checked on schedule.' }),
      field('PRESTMIT_SELL_MARGIN_PERCENT', 'Margin (%)', { required: true, help: 'What BitoCard keeps of what Prestmit pays for each card, from 0 to 50, for example 5. A card may have its own (PATCH /v1/admin/gift-card-sales/offers/:id). Customers see their rate after it. Nobody can sell until it is set.' }),
      field('PRESTMIT_RESELLER_SPREAD_CAP_PERCENT', 'Resellers’ cut cap (%)', { required: false, help: 'On resellers’ stores (the reseller_gift_card_buyback switch), the most a reseller keeps of BitoCard’s rate when their customers sell a card, from 0 to 50; their cut is their gift card markup up to this. Unset: 10.' }),
      secret('PRESTMIT_ACCOUNT_PIN', 'Account PIN', { required: false, help: 'Prestmit console > Settings > Security: the account PIN, sent with every gift card bought from Prestmit (currentAccountPIN), which Prestmit says will become required. Withdrawal 2FA must be off on the account: an API purchase cannot wait for a code.' }),
      field('PRESTMIT_SANDBOX', 'Sandbox', { kind: 'flag', help: 'On: Prestmit’s sandbox (dev-api.prestmit.io) for Test connection and the cards shown in BitoCard’s sandbox, where sales are simulated. Off: live (api.prestmit.io).' }),
      field('PRESTMIT_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default: the address follows the Sandbox switch.' }),
    ],
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    description: 'Claude models for support bots that run on BitoCard’s keys (every store, within its free allowance). Stores using their own Anthropic key never use this one. Test connection lists the models the key can use.',
    fields: [
      secret('ANTHROPIC_API_KEY', 'API key', { help: 'Anthropic Console > Settings > API keys.' }),
      field('ANTHROPIC_WORKSPACE_ID', 'Workspace ID', { required: false, help: 'Only for a key not made inside a workspace (Anthropic then asks which workspace each request is for): Anthropic Console > Settings > Workspaces, the workspace’s ID (wrkspc_…). Leave empty for a key made inside a workspace.' }),
      field('ANTHROPIC_PRICES', 'Prices', { required: false, help: 'For usage costs: one model per line or separated by semicolons, with its input, output and cached-input price in US dollars per million tokens, for example claude-haiku-5-5 1 5 0.1. Without a price, usage is counted but costs show as 0.' }),
      field('ANTHROPIC_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default (https://api.anthropic.com).' }),
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    description: 'OpenAI models for support bots that run on BitoCard’s keys (every store, within its free allowance). Stores using their own OpenAI key never use this one. Test connection lists the models the key can use.',
    fields: [
      secret('OPENAI_API_KEY', 'API key', { help: 'OpenAI Platform > API keys (a project key).' }),
      field('OPENAI_PRICES', 'Prices', { required: false, help: 'For usage costs: model, input, output and cached-input price in US dollars per million tokens, one per line or separated by semicolons.' }),
      field('OPENAI_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default (https://api.openai.com).' }),
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    description: 'DeepSeek models for support bots that run on BitoCard’s keys (every store, within its free allowance). DeepSeek processes data in China: take advice before offering it on BitoCard’s keys. Test connection lists the models the key can use.',
    fields: [
      secret('DEEPSEEK_API_KEY', 'API key', { help: 'DeepSeek Platform > API keys.' }),
      field('DEEPSEEK_PRICES', 'Prices', { required: false, help: 'For usage costs: model, input, output and cached-input price in US dollars per million tokens, one per line or separated by semicolons.' }),
      field('DEEPSEEK_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default (https://api.deepseek.com).' }),
    ],
  },
  {
    id: 'support_ai',
    name: 'Support assistant',
    description: 'How support bots run on BitoCard’s keys: the models every store may choose, and how many bot replies each store gets free a month. Past the allowance, each reply is charged to the reseller’s wallet at cost plus the usage margin (Reseller limits and usage); a store can choose to hand chats to people instead.',
    fields: [
      field('AI_BITOCARD_MODELS', 'Models on BitoCard’s keys', { help: 'provider:model, separated by commas, for example anthropic:claude-haiku-5-5, openai:gpt-5-mini, deepseek:deepseek-chat. Cheaper models keep the allowance affordable.' }),
      field('AI_MONTHLY_REPLIES', 'Free bot replies a month per store', { kind: 'number', help: 'Every store’s allowance on BitoCard’s keys. Default: 2000. Stores on their own keys have no BitoCard limit.' }),
    ],
  },
  {
    id: 'helen',
    name: 'Helen (internal assistant)',
    description: 'Helen answers BitoCard’s admins and team: in Support > Helen, and on any ticket or chat where an admin writes @Helen. She reads an index of BitoCard’s data and guides (built every 10 minutes; never codes, keys, secrets or document numbers), and each admin sees only what their roles allow. She runs on BitoCard’s Anthropic or OpenAI key, set above.',
    fields: [
      field('HELEN_MODEL', 'Model', { help: 'provider:model, for example anthropic:claude-sonnet-5-5 or openai:gpt-5-mini. Empty: Helen is off.' }),
      field('HELEN_EMBEDDINGS', 'Embedding model', { help: 'openai:text-embedding-3-small (default) searches by meaning as well as words, on BitoCard’s OpenAI key; none searches by words only. Changing it embeds the index again.' }),
      field('HELEN_INSTRUCTIONS', 'Extra guidance', { help: 'Anything Helen should know or do that the guides do not say (it cannot override her rules).' }),
    ],
  },
  {
    id: 'reseller_limits',
    name: 'Reseller limits and usage',
    description: 'Every reseller may use every feature and integration (within each market’s switches). These are the ceilings and the margin BitoCard sets for everyone; a reseller’s own store ceiling is set on their page.',
    fields: [
      field('MAX_STORES_PER_RESELLER', 'Stores per reseller', { kind: 'number', help: 'How many stores each reseller may run unless their page sets their own. Default: 1.' }),
      field('USAGE_MARGIN_PERCENT', 'Usage margin (%)', { kind: 'number', help: 'BitoCard’s margin over its cost on usage charged as it happens: AI replies past the allowance and mobile money deposit fees. Default: 10.' }),
    ],
  },
  {
    id: 'github',
    name: 'Engineering (GitHub)',
    description: 'Where support tickets escalated to engineering become issues, with no personal data. When an issue is closed, its ticket comes back to BitoCard to confirm the fix. Test connection reads the repository.',
    webhookPath: '/v1/webhooks/github',
    fields: [
      field('GITHUB_REPO', 'Repository', { required: true, help: 'owner/name, for example golojan/bitocard.' }),
      secret('GITHUB_TOKEN', 'Access token', { help: 'GitHub > Settings > Developer settings > Fine-grained tokens: only this repository, Issues read and write.' }),
      secret('GITHUB_WEBHOOK_SECRET', 'Webhook secret', { required: false, help: 'In the repository: Settings > Webhooks > Add webhook, payload URL https://api.bitocard.com/v1/webhooks/github, content type application/json, this secret, the Issues event. Without it, closed issues are not reported back.' }),
      field('GITHUB_API_URL', 'API address override', { kind: 'url', help: 'Leave as the default (https://api.github.com).' }),
    ],
  },
  {
    id: 'domains',
    name: 'Domains (Vercel)',
    description:
      'Resellers buy .com domains for their stores (Vercel’s registrar, paid from their wallet at Vercel’s price plus the margin below) or connect domains they own; the storefront serves each store on its domain with HTTPS, and domains on Vercel’s DNS are edited in SHQ. Also switch on Custom domains in Feature switches.',
    fields: [
      secret('VERCEL_API_TOKEN', 'API token', { help: 'Vercel > Account settings > Tokens: a token scoped to the team that owns the storefront project. It buys and renews domains on the team’s card.' }),
      field('VERCEL_TEAM_ID', 'Team ID', { required: false, help: 'Vercel > Team settings > General: the Team ID (team_…). Leave empty for a personal account.' }),
      field('VERCEL_STOREFRONT_PROJECT', 'Storefront project', { required: true, help: 'The storefront’s Vercel project ID (prj_…) or name: reseller domains are added to it.' }),
      field('DOMAIN_MARGIN_PERCENT', 'Margin (%)', {
        required: true,
        help: 'BitoCard’s margin on domain registrations and renewals, in percent of Vercel’s price, for example 20 (0 for none). Shown to resellers in the price. Until it is set, domains can only be connected, not bought.',
      }),
      field('DOMAIN_TLDS', 'Endings sold', { required: false, help: 'Comma separated, for example com. Vercel cannot register country endings such as .ng or .co.uk (resellers can still connect those).' }),
      field('VERCEL_API_URL', 'API address', { kind: 'url', required: false, help: 'Default: https://api.vercel.com' }),
      field('DOMAIN_DNS_LOOKUP_URL', 'DNS lookup address', { kind: 'url', required: false, help: 'DNS over HTTPS (JSON) used to read a domain’s records before its nameservers move. Default: https://cloudflare-dns.com/dns-query' }),
    ],
  },
  {
    id: 'store_hosts',
    name: 'Store addresses (Cloudflare)',
    description:
      'Each reseller store’s address, <subdomain>.bitocard.com (<subdomain>.udozo.com on Udozo), set up when it is created or renamed: a DNS-only CNAME in the site’s Cloudflare zone pointing to Vercel, and the address on the storefront project (with the Vercel settings in Domains), which issues its HTTPS. Stores waiting for these settings are set up by the domains job.',
    fields: [
      secret('CLOUDFLARE_API_TOKEN', 'API token', { help: 'Cloudflare > My Profile > API Tokens > Create Token, “Edit zone DNS” template, limited to the bitocard.com zone (udozo.com on Udozo) (Zone: DNS: Edit, and Zone: Zone: Read).' }),
      field('CLOUDFLARE_ZONE_ID', 'Zone ID', { required: true, help: 'Cloudflare > bitocard.com (udozo.com on Udozo) > Overview, API section: the Zone ID.' }),
      field('STORE_HOST_TARGET', 'Record target', { required: false, help: 'Where each store’s CNAME points. Default: cname.vercel-dns.com' }),
      field('CLOUDFLARE_API_URL', 'API address', { kind: 'url', required: false, help: 'Default: https://api.cloudflare.com/client/v4' }),
    ],
  },
  {
    id: 'didit',
    name: 'Didit identity checks',
    description: 'Reseller owners everywhere, and customers outside Nigeria. Switched off until the API key and workflow are set.',
    webhookPath: '/v1/webhooks/didit',
    fields: [
      secret('DIDIT_API_KEY', 'API key'),
      field('DIDIT_WORKFLOW_ID', 'Workflow ID', { required: true, help: 'The workflow with document, liveness and face match.' }),
      secret('DIDIT_WEBHOOK_SECRET', 'Webhook secret', { help: 'The webhook destination’s secret_shared_key (Didit console > API & Webhooks).' }),
    ],
  },
];

/** Suppliers with a built adapter, whose groups live with the platform settings above. */
const builtSuppliers = new Set(['reloadly', 'vtpass', 'zendit', 'pawapay', 'africas_talking', 'remita', 'prestmit']);
/** Credential groups whose adapter transport is implemented. They stay unavailable until their Supplier row and markets are enabled. */
const builtCredentialSuppliers = new Set(['vpnresellers']);

export const integrationGroups: IntegrationGroup[] = [
  ...platformGroups.map(group => ({ ...group, section: builtSuppliers.has(group.id) ? ('suppliers' as const) : ('platform' as const), adapterReady: true })),
  ...supplierCredentialGroups.map(group => ({
    id: group.code,
    name: group.name,
    description: group.description,
    section: 'suppliers' as const,
    adapterReady: builtCredentialSuppliers.has(group.code),
    fields: [
      ...group.fields.map(item => ({ key: supplierCredentialKey(group.code, item.suffix), label: item.label, secret: item.secret, kind: item.kind, required: item.required, help: item.help })),
      {
        key: supplierCredentialKey(group.code, 'SANDBOX'),
        label: 'Sandbox',
        secret: false,
        kind: 'flag' as const,
        required: false,
        help: `On: the credentials saved are ${group.name}’s sandbox ones. Kept for when BitoCard’s adapter is built, which will then use the sandbox address.`,
      },
    ],
  })),
];

export const integrationFields = new Map(integrationGroups.flatMap(group => group.fields.map(item => [item.key, item] as const)));

/** Platform settings: named after environment variables, read through `IntegrationsService.config`. */
export const isPlatformKey = (key: string): key is IntegrationKey => (integrationKeys as readonly string[]).includes(key);
