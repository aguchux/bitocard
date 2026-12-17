/**
 * Where to sign up with each integration's provider and where to find its credentials, shown on its card in the admin
 * app (Settings > Integrations) and, for those resellers can connect, in SHQ (Integrations). Keyed by integration id:
 * platform groups, registry suppliers and reseller connectables share ids, so one entry serves all three.
 *
 * Every integration needs a short description (on its definition) and at least one link here, unless it is internal
 * (`internalIntegrations`: settings of BitoCard's own with no provider account). Links are the provider's own pages,
 * https only; a test checks both. Check a link still works when a provider redesigns its dashboard.
 */

export type IntegrationLink = { label: string; url: string };

/** Integrations without an outside provider account: nothing to sign up for. */
export const internalIntegrations = new Set(['general', 'web_push', 'checkout', 'support_ai', 'helen', 'reseller_limits', 'mobile_app']);

const signUp = (url: string): IntegrationLink => ({ label: 'Sign up', url });
const keys = (url: string, label = 'Get API keys'): IntegrationLink => ({ label, url });
const docs = (url: string): IntegrationLink => ({ label: 'API docs', url });
const site = (url: string): IntegrationLink => ({ label: 'Website', url });

export const integrationLinks: Record<string, IntegrationLink[]> = {
  // Platform services.
  email: [
    { label: 'Resend: sign up', url: 'https://resend.com/signup' },
    { label: 'Resend: API keys', url: 'https://resend.com/api-keys' },
    { label: 'MailerSend: sign up', url: 'https://www.mailersend.com/signup' },
    { label: 'MailerSend: API tokens', url: 'https://app.mailersend.com/api-tokens' },
  ],
  sms: [site('https://termii.com/'), docs('https://developers.termii.com/')],
  sms_africas_talking: [signUp('https://account.africastalking.com/auth/register'), keys('https://account.africastalking.com/apps', 'Apps and API keys'), docs('https://developers.africastalking.com/docs/sms/sending')],
  kyc_storage: [signUp('https://cloud.digitalocean.com/registrations/new'), keys('https://cloud.digitalocean.com/spaces/access_keys', 'Spaces access keys'), docs('https://docs.digitalocean.com/products/spaces/how-to/manage-access/')],
  file_storage: [signUp('https://cloud.digitalocean.com/registrations/new'), keys('https://cloud.digitalocean.com/spaces/access_keys', 'Spaces access keys'), docs('https://docs.digitalocean.com/products/spaces/')],
  phone_push: [
    { label: 'Firebase: service accounts', url: 'https://console.firebase.google.com/project/_/settings/serviceaccounts/adminsdk' },
    { label: 'FCM docs', url: 'https://firebase.google.com/docs/cloud-messaging/send/v1-api' },
    { label: 'Apple: keys', url: 'https://developer.apple.com/account/resources/authkeys/list' },
    { label: 'APNs docs', url: 'https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns' },
  ],
  google: [keys('https://console.cloud.google.com/apis/credentials', 'Google Cloud credentials'), docs('https://developers.google.com/identity/protocols/oauth2/web-server')],
  flutterwave: [signUp('https://app.flutterwave.com/register'), keys('https://app.flutterwave.com/dashboard/settings/apis'), docs('https://developer.flutterwave.com/')],
  stripe: [signUp('https://dashboard.stripe.com/register'), keys('https://dashboard.stripe.com/apikeys'), { label: 'Webhooks', url: 'https://dashboard.stripe.com/webhooks' }, docs('https://docs.stripe.com/api/checkout/sessions')],
  paystack: [signUp('https://dashboard.paystack.com/#/signup'), keys('https://dashboard.paystack.com/#/settings/developers', 'API keys and webhooks'), docs('https://paystack.com/docs/api/transaction/')],
  paypal: [signUp('https://www.paypal.com/bizsignup/'), keys('https://developer.paypal.com/dashboard/applications/live', 'Apps & Credentials'), docs('https://developer.paypal.com/docs/api/orders/v2/')],
  bitnob: [signUp('https://bitnob.com'), docs('https://www.bitnob.dev/docs/card-issuing/card-issuance'), { label: 'Authentication', url: 'https://www.bitnob.dev/api-reference/authentication/authentication' }],
  kora_cards: [signUp('https://merchants.korapay.com/auth/signup'), docs('https://developers.korapay.com/docs/issue-virtual-cards'), { label: 'Webhooks', url: 'https://developers.korapay.com/docs/webhooks' }],
  tremendous: [signUp('https://app.tremendous.com/signup'), keys('https://app.tremendous.com/team/developers', 'API keys'), docs('https://developers.tremendous.com/reference/create-order')],
  monnify: [signUp('https://app.monnify.com/create-account'), keys('https://app.monnify.com/developer'), docs('https://developers.monnify.com/')],
  exchange_rates: [signUp('https://openexchangerates.org/signup'), keys('https://openexchangerates.org/account/app-ids', 'Get an App ID'), docs('https://docs.openexchangerates.org/')],
  didit: [signUp('https://business.didit.me/'), docs('https://docs.didit.me/')],

  // Suppliers with a built adapter (also connectable by resellers).
  reloadly: [signUp('https://www.reloadly.com/registration'), docs('https://developers.reloadly.com/')],
  vtpass: [signUp('https://www.vtpass.com/register'), { label: 'Sandbox sign up', url: 'https://sandbox.vtpass.com/register' }, docs('https://www.vtpass.com/documentation/')],
  store_hosts: [signUp('https://dash.cloudflare.com/sign-up'), keys('https://dash.cloudflare.com/profile/api-tokens', 'API tokens'), docs('https://developers.cloudflare.com/api/resources/dns/subresources/records/')],
  domains: [signUp('https://vercel.com/signup'), keys('https://vercel.com/account/settings/tokens', 'Access tokens'), docs('https://vercel.com/docs/domains/registrar-api')],
  pawapay: [signUp('https://www.pawapay.io/'), { label: 'Sandbox sign up', url: 'https://dashboard.sandbox.pawapay.io/' }, docs('https://docs.pawapay.io/v2/docs/payouts')],
  zendit: [signUp('https://zendit.io/'), keys('https://console.zendit.io/', 'Zendit console'), docs('https://developers.zendit.io/api/')],

  // Registry suppliers whose adapter is not built yet.
  quickteller: [site('https://www.quickteller.com/'), { label: 'Developer portal', url: 'https://developer.interswitchgroup.com/' }],
  hubtel: [site('https://hubtel.com/'), { label: 'Developer portal', url: 'https://developers.hubtel.com/' }],
  korba: [site('https://xchange.korba365.com/')],
  ipay_elipa: [site('https://ipayafrica.com/'), { label: 'Developer portal', url: 'https://dev.ipayafrica.com/' }],
  nexway: [site('https://www.nexway.com/')],
  vpnresellers: [site('https://www.vpnresellers.com/'), docs('https://api.vpnresellers.com/docs/v4_1/')],
  ingram_micro: [site('https://www.ingrammicro.com/'), { label: 'Developer portal', url: 'https://developer.ingrammicro.com/' }],
  td_synnex: [site('https://www.tdsynnex.com/')],
  pax8: [site('https://www.pax8.com/'), { label: 'Developer portal', url: 'https://devx.pax8.com/' }],
  also: [site('https://www.also.com/')],
  prestmit: [signUp('https://prestmit.io/developers'), keys('https://console.prestmit.io/developers', 'Developers: API keys and webhooks'), docs('https://documentation.prestmit.io/')],
  cardtonic: [site('https://cardtonic.com/')],
  github: [signUp('https://github.com/signup'), keys('https://github.com/settings/personal-access-tokens', 'Fine-grained tokens'), docs('https://docs.github.com/en/rest/issues/issues')],
  anthropic: [signUp('https://console.anthropic.com/'), keys('https://console.anthropic.com/settings/keys', 'API keys'), docs('https://docs.anthropic.com/en/api/messages')],
  openai: [signUp('https://platform.openai.com/signup'), keys('https://platform.openai.com/api-keys', 'API keys'), docs('https://platform.openai.com/docs/api-reference/chat')],
  deepseek: [signUp('https://platform.deepseek.com/'), keys('https://platform.deepseek.com/api_keys', 'API keys'), docs('https://api-docs.deepseek.com/')],
  remita: [signUp('https://connect.remita.net/auth/register'), keys('https://connect.remita.net', 'RemitaConnect API keys'), docs('https://api.remita.net/')],
  africas_talking: [signUp('https://account.africastalking.com/auth/register'), keys('https://account.africastalking.com/apps', 'Apps and API keys'), docs('https://developers.africastalking.com/docs/airtime/sending'), { label: 'Mobile data docs', url: 'https://developers.africastalking.com/docs/data/overview' }],
  cellulant: [site('https://www.cellulant.io/'), { label: 'Developer portal', url: 'https://dev-portal.tingg.africa/' }],
  techlink_gh: [site('https://business.techlinkgh.com/')],
  kingflexy_gh: [site('https://kingflexygh.com/')],
  tupay: [site('https://tupay.africa/')],

};

export const linksFor = (id: string) => integrationLinks[id] ?? [];
