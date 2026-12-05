import { HttpStatus, SetMetadata } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import type { PrismaService } from '../database/prisma.service.js';
import type { Country } from '../generated/prisma/client.js';
import { rankedSmsProviders } from '../notifications/sms-providers.js';
import { switchDefault } from '../settings/settings.service.js';

/**
 * Confirming a mobile number, required where admins switch `phone_verification_required` on (global, country or
 * reseller; off by default). Until a store customer or a Seller HQ team member has a confirmed number, only routes marked
 * `@AllowPhonePending()` answer them (their account, adding and confirming the number, email confirmation, signing out);
 * every other route is `phone_verification_required` (403). Never asked where the market has no SMS provider, since the
 * number could not be confirmed there.
 */
export const ROUTE_PHONE_PENDING = 'bitocard:phone-pending';
export const AllowPhonePending = () => SetMetadata(ROUTE_PHONE_PENDING, true);

export const phoneVerificationRequired = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'phone_verification_required', 'Confirm your mobile number to continue.', 'phone');

const key = 'phone_verification_required' as const;

/** The switch for a reseller (their own, else their country's, else global, else off), or for a market with no reseller. */
async function switchOn(prisma: PrismaService, scope: { resellerId?: string | null; country: string | null }) {
  const rows = await prisma.featureSwitch.findMany({ where: { key } });
  const pick = (match: (row: (typeof rows)[number]) => boolean) => rows.find(match)?.enabled;
  return (
    (scope.resellerId ? pick(row => row.resellerId === scope.resellerId) : undefined) ??
    (scope.country ? pick(row => row.countryCode === scope.country) : undefined) ??
    pick(row => row.countryCode === null && row.resellerId === null) ??
    switchDefault(key)
  );
}

const textsCodes = (market: Pick<Country, 'smsProvider' | 'smsProviders'> | null | undefined) => Boolean(market && rankedSmsProviders(market).length);

type PhoneCustomer = {
  phoneVerifiedAt: Date | null;
  country: string | null;
  market?: Pick<Country, 'smsProvider' | 'smsProviders'> | null;
  store: { resellerId: string; reseller: { house: boolean } };
};

/**
 * Whether a store customer must still confirm a number: none confirmed, a country chosen (numbers are from it) that texts
 * codes, and the switch on (bitocard.com's customers by their country, a reseller's store's by the reseller).
 */
export async function customerNeedsPhone(prisma: PrismaService, customer: PhoneCustomer) {
  if (customer.phoneVerifiedAt || !customer.country || !textsCodes(customer.market)) return false;
  return switchOn(prisma, customer.store.reseller.house ? { country: customer.country } : { resellerId: customer.store.resellerId, country: customer.country });
}

/**
 * Whether a Seller HQ person must still confirm a number, acting for a reseller account (their numbers are from its
 * country): none confirmed, the country texts codes, and the switch on for that reseller. Without an account chosen
 * (onboarding) nothing is asked yet.
 */
export async function personNeedsPhone(prisma: PrismaService, userId: string, resellerId: string | null) {
  if (!resellerId) return false;
  const [user, numbers] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { phoneVerifiedAt: true } }),
    prisma.userPhone.count({ where: { userId, realm: 'reseller' } }),
  ]);
  if (user?.phoneVerifiedAt || numbers > 0) return false;
  const reseller = await prisma.reseller.findUnique({ where: { id: resellerId }, select: { country: true, house: true, countryRef: { select: { smsProvider: true, smsProviders: true } } } });
  if (!reseller || reseller.house || !textsCodes(reseller.countryRef)) return false;
  return switchOn(prisma, { resellerId, country: reseller.country });
}
