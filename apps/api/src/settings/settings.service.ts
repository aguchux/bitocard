import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import type { Product } from '../products/product.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';

/**
 * Settings chain: BitoCard allows options per country; each reseller chooses among what their country allows.
 * Add new settings here, then seed or set their country options.
 */
export const optionDefinitions = {
  gift_card_payout: { values: ['wallet', 'bank'], description: 'Where customers receive money from gift cards they sell.' },
} as const;

/** Admin switches for gated features, and the scopes each can be set at. Off unless switched on, or `default: true`. */
export const switchDefinitions = {
  reserved_accounts: {
    scopes: ['global', 'country', 'reseller'],
    description: 'Live reserved bank accounts (top-ups by bank transfer), on top of the country offering them. In Nigeria the owner also needs a verified BVN.',
  },
  custom_domains: {
    scopes: ['global', 'country', 'reseller'],
    description: 'Resellers buy or connect their own domains for their stores, manage DNS and email setup in SHQ (Settings > Integrations > Domains must be set up).',
  },
  own_integrations: {
    scopes: ['global', 'country', 'reseller'],
    description: "Resellers connect their own supplier accounts (on plans with own integrations, for integrations offered in their country).",
  },
  own_payment_gateways: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "Resellers connect their own payment gateway (on plans with own payment gateways, for gateways offered in their country) and can choose it to collect their hosted stores' customer payments. Off, BitoCard's gateways collect and the money reaches their wallet.",
  },
  customer_app_bottom_bar_desktop: {
    scopes: ['global', 'country', 'reseller'],
    description: "Customers' account app uses the bottom tab bar on desktop too, instead of the side rail. A reseller's own choice for their store (SHQ Store) wins over this.",
  },
  customer_wallets: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description:
      "Store customers have a wallet: they top it up (card, mobile money, Flutterwave or their own bank account number) and buy only from it, never withdrawing. Off, they pay at checkout instead (any balance left can still be spent). On unless switched off.",
  },
  customer_foreign_wallets: {
    scopes: ['global', 'country'],
    description:
      "Customers of other countries may add a wallet in this market's currency (beside their US dollar and own country's wallets), top it up with this market's methods and move money into it. Off until holding the currency for others is cleared.",
  },
  gift_card_selling: {
    scopes: ['global', 'country'],
    description:
      "Customers of BitoCard's own stores sell their gift cards on each gift card's page; once the card is accepted, BitoCard credits the customer's wallet. Off until selling is cleared in the market.",
  },
  reseller_gift_card_buyback: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "Customers of resellers' stores sell their gift cards there too (with gift card selling on in the market): they get BitoCard's rate less the reseller's cut (their gift card markup, capped), which goes to the reseller's earnings once the card is accepted. Off until buy back is cleared.",
  },
  reseller_airtime_exchange: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "Customers of resellers' stores sell and buy unused airtime there too (with the airtime exchange on in the market): at BitoCard's rates less the reseller's cut when selling and plus it when buying (their airtime markup, capped per network), the cut going to the reseller's earnings. Off until cleared.",
  },
  airtime_exchange: {
    scopes: ['global', 'country'],
    description:
      "The airtime exchange on bitocard.com: customers sell unused airtime to BitoCard (sent to its collector lines, credited to their wallet after a hold) and buy airtime from the pool at a discount, with the pool shown to everyone. Off until the networks and lawyers have cleared it.",
  },
  gifts: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "Gifts: customers send airtime as a gift by link from their wallet (locked until claimed); the receiver signs in at the same store and claims it to their number. Unclaimed gifts return to the sender when they expire. Off until the gift terms are published.",
  },
  bank_deposits: {
    scopes: ['global', 'country'],
    description:
      "Bank deposits: customers top up their wallet by paying cash into, or transferring to, Golojan's own bank accounts for the market (set on Settings > Markets), then say they paid; finance checks the bank and credits what arrived. An alternative for markets whose payment gateways are off or not working.",
  },
  static_account_funding: {
    scopes: ['global', 'country'],
    description:
      "Funding in the market's own currency only by bank transfer to each customer's and reseller's own account number: card and gateway top-ups are not offered for it (US dollar wallets keep theirs), except Paystack where static_account_paystack is on and pawaPay where static_account_pawapay is on. Opening the account asks for the BVN and date of birth in Nigeria, a Ghanaian phone and date of birth in Ghana. On for Nigeria and Ghana.",
  },
  static_account_paystack: {
    scopes: ['global', 'country'],
    description:
      "Where funding in the market's own currency is through account numbers (static_account_funding), Paystack's payment page is offered beside them for customers' and resellers' top-ups, when Paystack is switched on in the market's payment methods. Other gateways stay off (pawaPay has its own switch, static_account_pawapay). On for Nigeria and Ghana.",
  },
  static_account_pawapay: {
    scopes: ['global', 'country'],
    description:
      "Where funding in the market's own currency is through account numbers (static_account_funding), pawaPay's mobile money payment page is offered beside them for customers' and resellers' top-ups, when pawaPay is switched on in the market's payment methods and its account takes deposits there. On for Ghana.",
  },
  paystack_bank_validation: {
    scopes: ['global', 'country'],
    description:
      "Paystack validates people with a bank account linked to their BVN before opening their account number (Nigeria, where Paystack is in the market's gateway order): the forms then also ask for the bank and account number, and the account opens only once Paystack's validation passes, which can take a while. Off: only the BVN is sent and the account opens at once.",
  },
  spin_rewards: {
    scopes: ['global', 'country', 'reseller'],
    description: "Spin and win: each store customer (one per person across every store) wins $1 in all, a random amount each spin and a few spins a day (admins may reset those who reached it), paid by BitoCard into their spin rewards and moved into their store wallet in US dollars or their own currency. Off until the promotion's terms are cleared.",
  },
  store_template_all_in_one: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description: 'Resellers can choose the All-in-one store template for a store. Stores already using it keep it. On unless switched off.',
  },
  store_template_topups: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description: 'Resellers can choose the Top-up and bills store template. Stores already using it keep it. On unless switched off.',
  },
  store_template_gift_cards: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description: 'Resellers can choose the Gift card shop store template. Stores already using it keep it. On unless switched off.',
  },
  store_template_single_product: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description: 'Resellers can choose the Single product store template. Stores already using it keep it. On unless switched off.',
  },
  store_template_vpn_shop: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description: 'Resellers can choose the VPN shop store template (it sells only once VPN is on sale in their market). Stores already using it keep it. On unless switched off.',
  },
  store_template_resale_shop: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description: "Resellers can choose the Resale shop store template (also needs the reseller's reseller_resale switch on and a verified account). Stores already using it keep it. On unless switched off.",
  },
  store_template_rdp_shop: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description: 'Resellers can choose the RDP shop store template (it sells only once RDP is on sale in their market). Stores already using it keep it. On unless switched off.',
  },
  reseller_two_step: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "Every member of the reseller's team must use two-step sign-in in SHQ (an authenticator app, an emailed code or a text message, from the methods their market allows), setting it up at their next sign-in. Off: two-step is each person's choice.",
  },
  shq_install_prompt: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "SHQ asks the reseller's team to install it as an app (home screen, full screen; iPhones need it for push notifications): at most three times, on separate visits at least an hour apart, never once installed. Off: no prompt, and the browser's own install bar is held back too.",
  },
  shq_store_guide: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description:
      "SHQ shows the reseller's owner and admins a short guide to creating their first store until they have one: at most three times each, at least 10 minutes apart, closing it or not. On unless switched off.",
  },
  shq_helen: {
    scopes: ['global', 'country', 'reseller'],
    default: true,
    description:
      "Helen answers the reseller's team in SHQ about their own account (orders, API calls and errors, webhooks, stores, disputes, the wallet for roles that see it) and offers her help when something goes wrong. She reads only that account and BitoCard's public documentation, never suppliers or costs. Needs Helen's model (Settings > Integrations > Helen). On unless switched off.",
  },
  phone_verification_required: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "Every store customer and every Seller HQ team member must confirm at least one mobile number (a code texted through the market's SMS providers) before using their account: until then only adding the number, their profile, email confirmation and signing out work. A reseller's switch covers their team and their stores' customers; bitocard.com's customers follow their country. Never asked where the market has no SMS provider. Off: confirming a number stays optional.",
  },
  storefront_install_prompt: {
    scopes: ['global', 'country'],
    description:
      "bitocard.com asks shoppers to install it as an app (home screen, full screen), on bitocard.com, for shoppers in this market: at most three times, on separate visits at least an hour apart, never once installed. Never on resellers' stores. Off: no prompt, and the browser's own install bar is held back too.",
  },
  classifieds: {
    scopes: ['global', 'country'],
    description: "Udozo's marketplace in this market: browsing at udozo.com/<country>, posting and chatting. Off until the marketplace terms are cleared there.",
  },
  classifieds_safe_pay: {
    scopes: ['global', 'country'],
    description: "Safe pay on Udozo: buyers pay from their wallet, Udozo holds the money until they confirm, then pays the seller. Needs classifieds on and the market's Safe pay fees set. Off until holding buyers' money is cleared there.",
  },
  classifieds_assistant: {
    scopes: ['global', 'country'],
    description: "Shop assistants (Anjio) on Udozo: finding listings, helping sellers post and answering questions. Needs classifieds on and an active shop assistant for the market.",
  },
  classifieds_resale: {
    scopes: ['global', 'country'],
    description:
      "B2B reselling: Udozo sellers can open their listings to resellers' stores (docs/BITOCARD_B2B_RESELLING_PLAN.md), with the discount and markup limit they choose inside Udozo's limits (Shop > Settings > Resale). Needs classifieds on and the reseller fee set there. Off until holding money for two parties is cleared.",
  },
  reseller_resale: {
    scopes: ['global', 'country', 'reseller'],
    description:
      "B2B reselling for resellers: a verified reseller with a Resale shop store browses Udozo suppliers' resale listings in their country, adds them to the store at their own price within the supplier's limits, and works with suppliers in a chat with deals (docs/BITOCARD_B2B_RESELLING_PLAN.md). Needs classifieds_resale open in the country. Every plan.",
  },
  virtual_cards: {
    scopes: ['global', 'country'],
    description:
      "Customers of BitoCard's own stores (bitocard.com and the app) get prepaid US dollar virtual cards, loaded from wallet money they could withdraw, once their identity check has passed. Needs the market's card programme and the card issuer set up. Off until cards are cleared in the market.",
  },
  reseller_virtual_cards: {
    scopes: ['country', 'reseller'],
    gate: 'market_and_reseller',
    description:
      "Customers of a verified reseller's hosted stores get virtual cards there too, under the store's name, loaded from their wallet at that store; the reseller earns their markup on the card fees. On only where it is switched on for the market AND for that reseller (on the reseller's page): switching a market on turns it on for no reseller. Needs the market's card programme. Off until the reseller terms cover cards.",
  },
  reseller_business_cards: {
    scopes: ['country', 'reseller'],
    gate: 'market_and_reseller',
    description:
      "A reseller whose business passed KYB gets virtual cards in the business's name for its own spending, loaded from the reseller wallet, in Seller HQ and through the API (/v1/cards). Never cards for the reseller's own customers. On only where it is switched on for the market AND for that reseller (on the reseller's page). Needs the market's card programme and the issuer's business cards.",
  },
  classifieds_install_prompt: {
    scopes: ['global', 'country'],
    description:
      "Udozo asks visitors in this market to install udozo.com as an app (home screen, full screen): at most three times, on separate visits at least an hour apart, never once installed. Off: no prompt, and the browser's own install bar is held back too.",
  },
} as const;

export type OptionKey = keyof typeof optionDefinitions;
export type SwitchKey = keyof typeof switchDefinitions;
type SwitchScope = { countryCode?: string | null; resellerId?: string | null };

export const isOptionKey = (key: string): key is OptionKey => key in optionDefinitions;
export const isSwitchKey = (key: string): key is SwitchKey => key in switchDefinitions;
/** A switch's value where no admin has set it: off, unless its definition says `default: true`. */
/**
 * BitoCard Shop's and B2B reselling's switches, Udozo's since they left BitoCard (`docs/UDOZO_SPINOFF_PLAN.md`): never
 * listed to BitoCard's admins or resellers, whose instance answers their routes as unknown.
 */
export const udozoSwitches: ReadonlySet<SwitchKey> = new Set<SwitchKey>([
  'classifieds',
  'classifieds_safe_pay',
  'classifieds_assistant',
  'classifieds_install_prompt',
  'classifieds_resale',
  'reseller_resale',
  'store_template_resale_shop',
]);

/** The switches a product's admins and resellers see. */
export const switchKeysFor = (product: Product) =>
  (Object.keys(switchDefinitions) as SwitchKey[]).filter(key => product === 'udozo' || !udozoSwitches.has(key));

/** The switches BitoCard's admins and resellers see. */
export const bitocardSwitchKeys = switchKeysFor('bitocard');

export const switchDefault = (key: SwitchKey): boolean => ('default' in switchDefinitions[key] ? Boolean(switchDefinitions[key].default) : false);
/** How a switch is gated: `market_and_reseller` needs both its market's and the reseller's own switch on. */
export const switchGate = (key: SwitchKey): string | null => ('gate' in switchDefinitions[key] ? String(switchDefinitions[key].gate) : null);

const unknownSetting = (param: string) => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such setting.', param);

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The reseller's effective options, with what their country allows and where each value comes from. */
  async effectiveOptions(resellerId: string) {
    const reseller = await this.prisma.reseller.findUniqueOrThrow({ where: { id: resellerId }, include: { options: true } });
    const countryOptions = reseller.country ? await this.prisma.countryOption.findMany({ where: { countryCode: reseller.country } }) : [];
    return Object.fromEntries(
      (Object.keys(optionDefinitions) as OptionKey[]).map(key => {
        const country = countryOptions.find(option => option.key === key);
        const choice = reseller.options.find(option => option.key === key)?.value;
        const allowed = country?.allowed ?? [];
        const value = choice && allowed.includes(choice) ? choice : (country?.defaultValue ?? null);
        return [key, { value, allowed, source: choice && allowed.includes(choice) ? 'reseller' : 'country_default' }];
      }),
    );
  }

  async setResellerOption(resellerId: string, key: string, value: string) {
    if (!isOptionKey(key)) throw unknownSetting('key');
    const effective = await this.effectiveOptions(resellerId);
    if (!effective[key].allowed.includes(value)) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'invalid_request_error',
        'option_not_allowed',
        effective[key].allowed.length ? `Choose one of: ${effective[key].allowed.join(', ')}.` : 'This setting is not available in your country yet.',
        'value',
      );
    }
    await this.prisma.resellerOption.upsert({ where: { resellerId_key: { resellerId, key } }, create: { resellerId, key, value }, update: { value } });
    return this.effectiveOptions(resellerId);
  }

  /** Admin: what a country allows. Reseller choices outside the new list fall back to the country default. */
  async setCountryOption(actorId: string | null, countryCode: string, key: string, allowed: string[], defaultValue: string) {
    if (!isOptionKey(key)) throw unknownSetting('key');
    const values: readonly string[] = optionDefinitions[key].values;
    const invalid = allowed.filter(value => !values.includes(value));
    if (invalid.length || allowed.length === 0) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', `allowed must be some of: ${values.join(', ')}.`, 'allowed');
    }
    if (!allowed.includes(defaultValue)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'default must be one of the allowed values.', 'default');
    }
    const code = countryCode.toUpperCase();
    if (!(await this.prisma.country.findUnique({ where: { code } }))) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such country.');
    const before = await this.prisma.countryOption.findUnique({ where: { countryCode_key: { countryCode: code, key } } });
    const after = await this.prisma.countryOption.upsert({
      where: { countryCode_key: { countryCode: code, key } },
      create: { countryCode: code, key, allowed, defaultValue },
      update: { allowed, defaultValue },
    });
    await this.audit.record({ actorId, action: 'country.option_updated', targetType: 'country', targetId: code, before, after });
    return { object: 'country_option' as const, country: code, key, allowed: after.allowed, default: after.defaultValue };
  }

  /**
   * Whether a switch is on for a reseller: their own switch, else their country's, else the global one, else its default.
   * A switch gated by market and reseller (`gate: 'market_and_reseller'`) is on only when it is switched on for both
   * their country and them: a market switched on turns it on for no reseller by itself.
   */
  async isOn(key: SwitchKey, resellerId: string) {
    const reseller = await this.prisma.reseller.findUniqueOrThrow({ where: { id: resellerId } });
    const rows = await this.prisma.featureSwitch.findMany({ where: { key } });
    const pick = (match: (row: (typeof rows)[number]) => boolean) => rows.find(match)?.enabled;
    if (switchGate(key) === 'market_and_reseller') {
      return pick(row => row.resellerId === resellerId) === true && reseller.country !== null && pick(row => row.countryCode === reseller.country) === true;
    }
    return (
      pick(row => row.resellerId === resellerId) ??
      pick(row => row.countryCode !== null && row.countryCode === reseller.country) ??
      pick(row => row.countryCode === null && row.resellerId === null) ??
      switchDefault(key)
    );
  }

  /**
   * A switch's value set at exactly one scope (a country, or a reseller), else null: nothing falls through. For rules
   * that must be set for each country on purpose.
   */
  async isSetFor(key: SwitchKey, scope: { countryCode?: string; resellerId?: string }) {
    const row = await this.prisma.featureSwitch.findFirst({ where: { key, countryCode: scope.countryCode ?? null, resellerId: scope.resellerId ?? null } });
    return row?.enabled ?? null;
  }

  /** A switch's global value alone (its global row, else its default): for switches whose global level means the feature itself. */
  async isOnGlobally(key: SwitchKey) {
    const row = await this.prisma.featureSwitch.findFirst({ where: { key, countryCode: null, resellerId: null } });
    return row?.enabled ?? switchDefault(key);
  }

  /** Whether a switch is on for a market as a whole: its country, else the global one, else its default. No reseller in mind. */
  async isOnForCountry(key: SwitchKey, countryCode: string) {
    const rows = await this.prisma.featureSwitch.findMany({ where: { key } });
    const pick = (match: (row: (typeof rows)[number]) => boolean) => rows.find(match)?.enabled;
    return pick(row => row.countryCode === countryCode) ?? pick(row => row.countryCode === null && row.resellerId === null) ?? switchDefault(key);
  }

  /** The switches this product's admins and resellers see. */
  shownSwitches() {
    return switchKeysFor(this.config.APP_PRODUCT);
  }

  async switchesFor(resellerId: string) {
    const keys = this.shownSwitches();
    return Object.fromEntries(await Promise.all(keys.map(async key => [key, await this.isOn(key, resellerId)] as const)));
  }

  /** Admin: set (true/false) or clear (null) a switch at one scope. */
  async setSwitch(actorId: string | null, key: string, scope: SwitchScope, enabled: boolean | null) {
    if (!isSwitchKey(key)) throw unknownSetting('key');
    const countryCode = scope.countryCode?.toUpperCase() ?? null;
    const resellerId = scope.resellerId ?? null;
    if (countryCode && resellerId) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'Choose a country or a reseller, not both.', 'reseller_id');
    }
    const level = resellerId ? 'reseller' : countryCode ? 'country' : 'global';
    const scopes: readonly string[] = switchDefinitions[key].scopes;
    if (!scopes.includes(level)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'scope_not_allowed', `${key} can only be set per ${scopes.join(' or ')}.`);
    }
    if (countryCode && !(await this.prisma.country.findUnique({ where: { code: countryCode } }))) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such country.', 'country_code');
    }
    if (resellerId && !(await this.prisma.reseller.findUnique({ where: { id: resellerId } }))) {
      throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such reseller.', 'reseller_id');
    }

    const before = await this.prisma.featureSwitch.findFirst({ where: { key, countryCode, resellerId } });
    let after = null;
    if (enabled === null) {
      if (before) await this.prisma.featureSwitch.delete({ where: { id: before.id } });
    } else if (before) {
      after = await this.prisma.featureSwitch.update({ where: { id: before.id }, data: { enabled } });
    } else {
      after = await this.prisma.featureSwitch.create({ data: { key, countryCode, resellerId, enabled } });
    }
    await this.audit.record({ actorId, action: enabled === null ? 'switch.cleared' : 'switch.set', targetType: 'switch', targetId: `${key}:${level}:${countryCode ?? resellerId ?? 'all'}`, before, after });
    return { object: 'switch' as const, key, scope: level, country_code: countryCode, reseller_id: resellerId, enabled };
  }

  async listSwitches() {
    const rows = await this.prisma.featureSwitch.findMany({ orderBy: [{ key: 'asc' }, { updatedAt: 'desc' }] });
    const shown = new Set<string>(this.shownSwitches());
    return {
      object: 'list' as const,
      /** Each switch's scopes, description and `default` (its value where nothing is set). */
      definitions: Object.fromEntries(this.shownSwitches().map(key => [key, { ...switchDefinitions[key], default: switchDefault(key) }])),
      data: rows.filter(row => shown.has(row.key)).map(row => ({
        object: 'switch' as const,
        key: row.key,
        scope: row.resellerId ? 'reseller' : row.countryCode ? 'country' : 'global',
        country_code: row.countryCode,
        reseller_id: row.resellerId,
        enabled: row.enabled,
      })),
    };
  }
}
