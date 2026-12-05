import { africanCountries } from '../kyc/catalogue.js';
import { rankedSmsProviders, smsRanking, type SmsProviderCode } from '../notifications/sms-providers.js';
import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { AuditService } from '../audit/audit.service.js';
import { mfaMethods } from '../auth/mfa-policy.js';
import { type Country, type CountryCategory, ProductCategory } from '../generated/prisma/client.js';

export const productCategories = Object.values(ProductCategory);

type CountryWithCategories = Country & { categories: CountryCategory[] };

const missing = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such country.');

/** Public view: what is open in a country, and the money rules its resellers work under. */
export function presentCountry(country: CountryWithCategories) {
  return {
    object: 'country' as const,
    code: country.code,
    name: country.name,
    currency: country.currency,
    reseller_signup: country.resellerSignup,
    reserved_accounts: country.reservedAccounts,
    /** Who checks identities here: BitoCard Verify (`bitocard`, across Africa) or Didit. */
    identity_provider: country.identityProvider as 'bitocard' | 'didit',
    phone_verification_available: country.smsProvider !== null,
    markup_cap_percent: country.markupCapPercent,
    payout_hold_days: country.payoutHoldDays,
    min_withdrawal_minor: Number(country.minWithdrawalMinor),
    categories: country.categories.filter(c => c.enabled).map(c => ({ category: c.category, customer_verification: c.customerVerification })),
  };
}

/** Spin and win's wheel has this many slots, each set by admins per market. */
export const spinSlotCount = 10;

/** Admin view: every setting. */
export function presentCountryAdmin(country: CountryWithCategories) {
  return {
    ...presentCountry(country),
    dva_gateway_priority: country.dvaGatewayPriority as Array<'paystack' | 'flutterwave'>,
    spin_daily_limit: country.spinDailyLimit,
    /** Spin and win: the wheel's 10 slots in the market's currency (minor units); empty means not available here. */
    spin_slots: country.spinSlots,
    /** Spin and win: what each customer can win in all here (minor units); null means not available here. */
    spin_total_minor: country.spinTotalMinor,
    public_spins_enabled: country.publicSpinsEnabled,
    public_spin_limit: country.publicSpinLimit,
    sms_provider: country.smsProvider as SmsProviderCode | null,
    /** Phone codes go through the first of these that is set up, then the next when one refuses. Empty: no phone codes here. */
    sms_providers: rankedSmsProviders(country),
    /** The two-step sign-in methods resellers based here may choose. */
    reseller_two_step_methods: country.resellerMfaMethods,
    /** The market’s reseller WhatsApp group invite link: admin only, never public. */
    whatsapp_group_url: country.whatsappGroupUrl,
    categories: country.categories
      .sort((a, b) => productCategories.indexOf(a.category) - productCategories.indexOf(b.category))
      .map(c => ({ category: c.category, enabled: c.enabled, customer_verification: c.customerVerification, taxable: c.taxable })),
  };
}

export type CountryUpdate = Partial<{
  name: string;
  reseller_signup: boolean;
  reserved_accounts: boolean;
  dva_gateway_priority: Array<'paystack' | 'flutterwave'>;
  identity_provider: 'bitocard' | 'didit';
  sms_provider: SmsProviderCode | null;
  sms_providers: SmsProviderCode[];
  markup_cap_percent: number;
  payout_hold_days: number;
  min_withdrawal_minor: number;
  spin_daily_limit: number;
  spin_slots: number[];
  spin_total_minor: number | null;
  public_spins_enabled: boolean;
  public_spin_limit: number;
  reseller_two_step_methods: Array<'authenticator' | 'email' | 'sms'>;
  whatsapp_group_url: string | null;
}>;

/** Markets: which countries are open, their currency, money rules and the product categories sold there. */
@Injectable()
export class CountriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(onlyOpen: boolean) {
    return this.prisma.country.findMany({ where: onlyOpen ? { resellerSignup: true } : {}, include: { categories: true }, orderBy: { name: 'asc' } });
  }

  async get(code: string) {
    const country = await this.prisma.country.findUnique({ where: { code: code.toUpperCase() }, include: { categories: true } });
    if (!country) throw missing();
    return country;
  }

  async assertSignupOpen(code: string) {
    const country = await this.prisma.country.findUnique({ where: { code } });
    if (!country?.resellerSignup) {
      const open = await this.prisma.country.findMany({ where: { resellerSignup: true }, orderBy: { code: 'asc' } });
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        'invalid_request_error',
        'country_not_supported',
        `Reseller sign-up is open in ${open.map(c => c.code).join(', ') || 'no countries'} for now.`,
        'country',
      );
    }
    return country;
  }

  /** Adds a market, closed and with every category off until an admin opens it. */
  async create(actorId: string | null, input: { code: string; name: string; currency: string; min_withdrawal_minor: number }) {
    const code = input.code.toUpperCase();
    if (await this.prisma.country.findUnique({ where: { code } })) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'country_exists', 'This country already exists.', 'code');
    }
    const country = await this.prisma.country.create({
      data: {
        code,
        name: input.name,
        currency: input.currency.toUpperCase(),
        minWithdrawalMinor: BigInt(input.min_withdrawal_minor),
        identityProvider: africanCountries.has(code) ? 'bitocard' : 'didit',
        // African markets text phone codes through Termii, with Africa's Talking as the backup.
        ...(africanCountries.has(code) ? { smsProvider: 'termii', smsProviders: ['termii', 'africas_talking'] } : {}),
        // Money sent to a wallet is a payout: customers verify by default. BitoCard's own software is global: on everywhere.
        categories: { create: productCategories.map(category => ({ category, enabled: category === 'software', customerVerification: category === 'mobile_money' })) },
      },
      include: { categories: true },
    });
    // Its currency needs exchange rates (fetched for every currency with a setting) before anything is priced in it.
    await this.prisma.currencySetting.upsert({ where: { currency: country.currency }, create: { currency: country.currency }, update: {} });
    await this.audit.record({ actorId, action: 'country.created', targetType: 'country', targetId: code, after: country });
    return country;
  }

  async update(actorId: string | null, code: string, input: CountryUpdate) {
    const before = await this.get(code);
    if (input.spin_slots !== undefined && input.spin_slots.length !== 0 && input.spin_slots.length !== spinSlotCount) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', `Set all ${spinSlotCount} slots of the wheel, or none.`, 'spin_slots');
    }
    const slots = input.spin_slots ?? before.spinSlots;
    const total = input.spin_total_minor === undefined ? before.spinTotalMinor : input.spin_total_minor;
    if (slots.length && total !== null && total < Math.min(...slots)) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_invalid', 'What each customer can win in all must be at least the smallest slot.', 'spin_total_minor');
    }
    const country = await this.prisma.country.update({
      where: { code: before.code },
      data: {
        name: input.name,
        resellerSignup: input.reseller_signup,
        reservedAccounts: input.reserved_accounts,
        dvaGatewayPriority: input.dva_gateway_priority,
        identityProvider: input.identity_provider,
        ...smsRanking(input),
        markupCapPercent: input.markup_cap_percent,
        payoutHoldDays: input.payout_hold_days,
        spinDailyLimit: input.spin_daily_limit,
        spinSlots: input.spin_slots,
        spinTotalMinor: input.spin_total_minor,
        publicSpinsEnabled: input.public_spins_enabled,
        publicSpinLimit: input.public_spin_limit,
        whatsappGroupUrl: input.whatsapp_group_url,
        minWithdrawalMinor: input.min_withdrawal_minor === undefined ? undefined : BigInt(input.min_withdrawal_minor),
        // Kept in a fixed order, whatever order they were sent in.
        resellerMfaMethods: input.reseller_two_step_methods ? mfaMethods.filter(method => input.reseller_two_step_methods!.includes(method)) : undefined,
      },
      include: { categories: true },
    });
    await this.audit.record({ actorId, action: 'country.updated', targetType: 'country', targetId: country.code, before, after: country });
    return country;
  }

  async updateCategory(actorId: string | null, code: string, category: ProductCategory, input: { enabled?: boolean; customer_verification?: boolean; taxable?: boolean }) {
    const country = await this.get(code);
    const before = country.categories.find(c => c.category === category);
    const after = await this.prisma.countryCategory.upsert({
      where: { countryCode_category: { countryCode: country.code, category } },
      create: { countryCode: country.code, category, enabled: input.enabled ?? false, customerVerification: input.customer_verification ?? false, taxable: input.taxable ?? false },
      update: { enabled: input.enabled, customerVerification: input.customer_verification, taxable: input.taxable },
    });
    await this.audit.record({ actorId, action: 'country.category_updated', targetType: 'country', targetId: country.code, before, after });
    return this.get(country.code);
  }
}
