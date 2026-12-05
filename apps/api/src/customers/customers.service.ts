import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { PasswordsService } from '../auth/passwords.service.js';
import { normalisePhone } from '../auth/auth.service.js';
import { numericCode, randomToken, sameDigest, sha256 } from '../common/crypto.js';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import { type Country, type Customer, type CustomerCodePurpose, Prisma, type Store } from '../generated/prisma/client.js';
import { EmailService } from '../notifications/email.service.js';
import { SmsService } from '../notifications/sms.service.js';
import { customerCodeEmail } from '../notifications/templates.js';
import { houseSubdomain } from './store-key.js';
import { houseStoreId } from '../checkout/house-ids.js';
import { EmailDomainsService } from '../email-domains/email-domains.service.js';
import { rankedSmsProviders } from '../notifications/sms-providers.js';
import { customerNeedsPhone } from '../auth/phone-requirement.js';

const minute = 60 * 1000;
/** Customers stay signed in for 30 days on the store's own cookie. */
export const customerSessionMs = 30 * 24 * 60 * minute;
const touchEveryMs = 5 * minute;
const codeLifetimeMs = 30 * minute;
const resendAfterMs = minute;
const maxCodeAttempts = 5;
const maxFailedSignIns = 5;
const lockMs = 15 * minute;

/** The header a store's server sends the customer's session token in. */
export const customerSessionHeader = 'bitocard-customer-session';

export type CustomerWithStore = Customer & { store: Store & { reseller: { house: boolean } }; market?: Country | null };

const countryLocked = () => new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'country_locked', 'Your country is set for good: your wallet and payments are in its currency.', 'country');

/** `market` must be loaded when the customer has a country (`CustomersService.present` does it). */
/** A customer keeps up to five confirmed mobile numbers. */
export const maxPhones = 5;
const phoneInUse = () => new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'phone_in_use', 'Another account already uses this number.', 'phone');
const phoneLimit = () => new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'phone_limit', `You can have up to ${maxPhones} mobile numbers. Remove one first.`, 'phone');

export function presentCustomer(customer: Customer & { market?: Pick<Country, 'currency' | 'smsProvider' | 'smsProviders'> | null }) {
  return {
    object: 'customer' as const,
    id: customer.id,
    email: customer.email,
    name: customer.name,
    email_verified: customer.emailVerifiedAt !== null,
    phone: customer.phone,
    phone_verified: customer.phoneVerifiedAt !== null,
    phone_verification_available: Boolean(customer.market && rankedSmsProviders(customer.market).length),
    transaction_pin_set: Boolean(customer.transactionPinHash),
    /** Chosen at sign-up and then fixed: the wallet, checkouts and prices are in its currency. Null until chosen (older accounts). */
    country: customer.country,
    currency: customer.market?.currency ?? null,
    created_at: customer.createdAt.toISOString(),
  };
}

/**
 * The column names a P2002 unique-constraint violation names, from whichever shape Prisma's Postgres driver adapter
 * reports it in: `meta.target` (an array, or the constraint name as one string) or, with the driver adapter,
 * `meta.driverAdapterError.cause.constraint.fields`.
 */
function violatedFields(error: Prisma.PrismaClientKnownRequestError): string[] {
  const meta = error.meta as { target?: unknown; driverAdapterError?: { cause?: { constraint?: { fields?: unknown; index?: unknown } } } } | undefined;
  // The driver names the columns (PGlite) or only the index (Postgres: `customers_store_id_phone_key`); either says which.
  const constraint = meta?.driverAdapterError?.cause?.constraint;
  if (Array.isArray(constraint?.fields)) return constraint.fields.filter((field): field is string => typeof field === 'string');
  if (typeof constraint?.index === 'string') return [constraint.index];
  const target = meta?.target;
  if (Array.isArray(target)) return target.filter((field): field is string => typeof field === 'string');
  return typeof target === 'string' ? [target] : [];
}

const digest = (customerId: string, purpose: CustomerCodePurpose, code: string) => sha256(`customer:${purpose}:${customerId}:${code}`);
const signInFailed = () => new ApiError(HttpStatus.UNAUTHORIZED, 'authentication_error', 'invalid_credentials', 'The email or password is wrong.');
const codeInvalid = () => new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'code_invalid', 'That code is not valid. Check it or ask for a new one.', 'code');

/**
 * Storefront customers: accounts at one store only, owned by the store's reseller (BitoCard's own for bitocard.com).
 * Email and password, with the email confirmed by a 6-digit code before checkout. The store's server holds the session
 * token in its own cookie and sends it to the API in a header; only a hash of it is stored. Codes are emailed under
 * the store's name, single use, 30 minutes, 5 attempts, one resend a minute. Five wrong passwords lock the account for
 * 15 minutes.
 */
/** Where a bitocard.com customer signed up: the website or the mobile app (it sends `BitoCard-App`). */
export type SignupChannel = 'web' | 'app';

export interface SignupHooks {
  /** Who invited them: the referral code's customer, else (no code) the sender of the gift they signed up through. */
  referrer(code: string | undefined, giftToken?: string): Promise<string | null>;
  emailConfirmed(customerId: string): Promise<void>;
}

@Injectable()
export class CustomersService {
  private signupHooks: SignupHooks | null = null;

  /** Promotions: who a referral code names at sign-up, and the bonuses once the email is confirmed (registered at start-up). */
  onSignup(hooks: SignupHooks) {
    this.signupHooks = hooks;
  }

  private readonly logger = new Logger('Customers');

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordsService,
    private readonly email: EmailService,
    private readonly sms: SmsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly emailDomains: EmailDomainsService,
  ) {}

  /** The customer signed in with this token, or null (ended, expired or suspended). */
  async resolve(token: string): Promise<{ customer: CustomerWithStore; sessionId: string } | null> {
    const session = await this.prisma.customerSession.findUnique({ where: { tokenHash: sha256(token) }, include: { customer: { include: { store: { include: { reseller: { select: { house: true } } } }, market: true } } } });
    if (!session || session.revokedAt || session.expiresAt <= new Date() || session.customer.status !== 'active' || session.customer.deletedAt) return null;
    if (Date.now() - session.lastSeenAt.getTime() > touchEveryMs) await this.prisma.customerSession.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    return { customer: session.customer, sessionId: session.id };
  }

  /** The customer of a live session found by its ID (a signed link naming it), with the same checks as `resolve`. */
  async bySession(sessionId: string): Promise<CustomerWithStore | null> {
    const session = await this.prisma.customerSession.findUnique({ where: { id: sessionId }, include: { customer: { include: { store: { include: { reseller: { select: { house: true } } } }, market: true } } } });
    if (!session || session.revokedAt || session.expiresAt <= new Date() || session.customer.status !== 'active' || session.customer.deletedAt) return null;
    return session.customer;
  }

  /** Stores sharing the house store's accounts, by subdomain, briefly (Udozo: asked on every signed-in request to one). */
  private readonly sharedStores = new Map<string, { store: CustomerWithStore['store'] | null; until: number }>();

  /**
   * The published store at this subdomain where accounts of the house store (bitocard.com, or Udozo's marketplace)
   * work too, or null. BitoCard: none (its country stores are retired; bitocard.com is the one store). Udozo: every
   * published store whose reseller is not suspended, so one Udozo account works on udozo.com and every reseller's store
   * (docs/UDOZO_SPINOFF_PLAN.md, step 3).
   */
  async sharedStore(subdomain: string): Promise<CustomerWithStore['store'] | null> {
    if (this.config.APP_PRODUCT !== 'udozo') return null;
    const cached = this.sharedStores.get(subdomain);
    if (cached && cached.until > Date.now()) return cached.store;
    const found = subdomain === houseSubdomain ? null : await this.prisma.store.findUnique({ where: { subdomain }, include: { reseller: { select: { house: true, status: true } } } });
    const store = found && found.status === 'published' && found.reseller.status !== 'suspended' ? found : null;
    this.sharedStores.set(subdomain, { store, until: Date.now() + 60_000 });
    return store;
  }

  /** A new 30-day session (sign-in, sign-up, and the handoff from another of BitoCard's sites). */
  async startSession(customerId: string) {
    const token = `bcc_${randomToken()}`;
    const expiresAt = new Date(Date.now() + customerSessionMs);
    await this.prisma.customerSession.create({ data: { customerId, tokenHash: sha256(token), expiresAt } });
    return { token, expires_at: expiresAt.toISOString() };
  }

  /** The customer as the API shows them, with their country's currency. */
  async present(customer: Customer & { market?: Country | null }) {
    const market = customer.market ?? (customer.country ? await this.prisma.country.findUnique({ where: { code: customer.country } }) : null);
    return presentCustomer({ ...customer, market });
  }

  /**
   * The signed-in customer's own view: as `present`, plus whether they must still confirm a mobile number before
   * anything but their account works (`phone_verification_required` switched on, none confirmed, codes texted there).
   */
  async describe(customer: CustomerWithStore) {
    const market = customer.market ?? (customer.country ? await this.prisma.country.findUnique({ where: { code: customer.country } }) : null);
    return { ...presentCustomer({ ...customer, market }), phone_verification_required: await customerNeedsPhone(this.prisma, { ...customer, market }) };
  }

  /**
   * The country a new customer is fixed to: on bitocard.com the one they chose (a BitoCard market), on a reseller's
   * store the reseller's (whatever was sent).
   */
  private async signupCountry(store: Store & { reseller: { house: boolean } }, asked: string | undefined) {
    if (!store.reseller.house) {
      const reseller = await this.prisma.reseller.findUniqueOrThrow({ where: { id: store.resellerId }, select: { country: true } });
      return reseller.country;
    }
    if (!asked) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'parameter_missing', 'Choose your country.', 'country');
    return this.marketCode(asked);
  }

  /** A BitoCard market's code, or `market_unavailable`. */
  private async marketCode(asked: string) {
    const country = await this.prisma.country.findUnique({ where: { code: asked.toUpperCase() } });
    if (!country) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'market_unavailable', 'BitoCard does not sell in this country yet.', 'country');
    return country.code;
  }

  /**
   * `phone`, when sent, is validated and normalised exactly as `addPhone` does (a mobile number from the account's own
   * country, in E.164), but stored unverified: no code is sent at sign-up, so the customer confirms it later from
   * their account, as any other number they add.
   */
  async signup(
    store: Store & { reseller: { house: boolean } },
    input: { email: string; name: string; password: string; country?: string; phone?: string; referral_code?: string; gift_token?: string },
    channel: SignupChannel = 'web',
  ) {
    const email = input.email.trim().toLowerCase();
    // Throwaway inboxes an admin has blocked cannot open an account at any store.
    await this.emailDomains.assertAllowed(email);
    const country = await this.signupCountry(store, input.country);
    await this.passwords.assertAcceptable(input.password);
    const phone = input.phone ? normalisePhone(input.phone, country) : null;
    let customer: Customer;
    try {
      // bitocard.com keeps where they signed up and who invited them (promotions); resellers' stores keep neither.
      const house = store.id === houseStoreId;
      const referredById = house ? await this.signupHooks?.referrer(input.referral_code, input.gift_token) : null;
      customer = await this.prisma.customer.create({
        data: { storeId: store.id, email, name: input.name.trim(), country, phone, passwordHash: await this.passwords.hash(input.password), signupChannel: house ? channel : null, referredById: referredById ?? null },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        if (violatedFields(error).some(field => field.includes('phone'))) {
          throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'phone_in_use', 'Another account already uses this number.', 'phone');
        }
        throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'email_taken', 'An account with this email already exists. Sign in instead.', 'email');
      }
      throw error;
    }
    await this.sendCode(customer, store, 'email_verification').catch(error => this.logger.warn({ err: error, customerId: customer.id }, 'Could not send the confirmation code'));
    return { customer: await this.present(customer), session: await this.startSession(customer.id) };
  }

  async signin(store: Store, input: { email: string; password: string }) {
    const customer = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email: input.email.trim().toLowerCase() } } });
    const ok = await this.passwords.verify(customer?.passwordHash ?? null, input.password);
    if (customer?.lockedUntil && customer.lockedUntil > new Date()) {
      // Only someone who knows the password learns the account is locked (as for resellers), so a lock never reveals
      // that an account exists.
      if (ok) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'account_locked', 'Too many wrong attempts. Try again in 15 minutes, or reset your password.');
      throw signInFailed();
    }
    if (!customer || !ok || customer.status !== 'active' || customer.deletedAt) {
      if (customer) await this.recordFailedSignIn(customer.id);
      throw signInFailed();
    }
    // A blocked throwaway email domain is a real block: its accounts cannot sign in either.
    await this.emailDomains.assertAllowed(customer.email);
    await this.prisma.customer.update({ where: { id: customer.id }, data: { failedSignIns: 0, lockedUntil: null, lastSignInAt: new Date() } });
    return { customer: await this.present(customer), session: await this.startSession(customer.id) };
  }

  /** Counts a wrong password (or two-step code) atomically (parallel guesses each count) and locks the account at the limit. */
  async recordFailedSignIn(customerId: string) {
    const { failedSignIns } = await this.prisma.customer.update({ where: { id: customerId }, data: { failedSignIns: { increment: 1 } }, select: { failedSignIns: true } });
    if (failedSignIns < maxFailedSignIns) return;
    await this.prisma.customer.updateMany({
      where: { id: customerId, failedSignIns: { gte: maxFailedSignIns } },
      data: { failedSignIns: 0, lockedUntil: new Date(Date.now() + lockMs) },
    });
  }

  async signout(sessionId: string) {
    await this.prisma.customerSession.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    return { object: 'signed_out' as const };
  }

  /**
   * Changes the name, and sets the country once for an account from before it was asked (bitocard.com only: a
   * reseller's store is the reseller's country). A country already set never changes (`country_locked`): the wallet
   * and its money are in that country's currency.
   */
  async updateProfile(customer: CustomerWithStore, input: { name?: string; country?: string }) {
    if (input.country !== undefined) {
      const code = await this.marketCode(input.country);
      if (customer.country !== code) {
        if (customer.country || !customer.store.reseller.house) throw countryLocked();
        const set = await this.prisma.customer.updateMany({ where: { id: customer.id, country: null }, data: { country: code } });
        if (set.count === 0) throw countryLocked();
      }
    }
    const updated = await this.prisma.customer.update({ where: { id: customer.id }, data: { name: input.name?.trim() }, include: { market: true } });
    return presentCustomer(updated);
  }

  /** Needs the current password (wrong ones count towards the sign-in lockout); signs out the customer's other sessions. */
  async changePassword(customer: Customer, sessionId: string, input: { current_password: string; password: string }) {
    // An account without a password sets one with "Forgot password" first.
    if (!customer.passwordHash) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'password_not_set', 'Your account has no password yet. Set one with "Forgot password" first.');
    }
    if (customer.lockedUntil && customer.lockedUntil > new Date()) {
      throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'account_locked', 'Too many wrong attempts. Try again in 15 minutes, or reset your password.');
    }
    if (!(await this.passwords.verify(customer.passwordHash, input.current_password))) {
      await this.recordFailedSignIn(customer.id);
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'password_incorrect', 'Your current password is wrong.', 'current_password');
    }
    await this.passwords.assertAcceptable(input.password);
    await this.prisma.$transaction([
      this.prisma.customer.update({ where: { id: customer.id }, data: { passwordHash: await this.passwords.hash(input.password) } }),
      this.prisma.customerSession.updateMany({ where: { customerId: customer.id, revokedAt: null, id: { not: sessionId } }, data: { revokedAt: new Date() } }),
    ]);
    return this.present(customer);
  }

  // -- Codes -----------------------------------------------------------------------------------------------------

  private async sendCode(customer: Customer, store: Store, purpose: 'email_verification' | 'password_reset') {
    const latest = await this.prisma.customerCode.findFirst({ where: { customerId: customer.id, purpose, consumedAt: null }, orderBy: { createdAt: 'desc' } });
    if (latest && Date.now() - latest.createdAt.getTime() < resendAfterMs) {
      throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'code_recently_sent', 'A code was just sent. Wait a minute before asking for another.');
    }
    const code = numericCode();
    await this.prisma.$transaction([
      this.prisma.customerCode.updateMany({ where: { customerId: customer.id, purpose, consumedAt: null }, data: { consumedAt: new Date() } }),
      this.prisma.customerCode.create({ data: { customerId: customer.id, purpose, codeHash: digest(customer.id, purpose, code), expiresAt: new Date(Date.now() + codeLifetimeMs) } }),
    ]);
    try {
      const message = customerCodeEmail(customer.email, { store: store.name, code, purpose });
      await this.email.send(message, { resellerId: store.resellerId, name: store.name });
    } catch (error) {
      // Not sent: cancel it so another can be asked for at once.
      await this.prisma.customerCode.updateMany({ where: { customerId: customer.id, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
      throw error;
    }
  }

  /**
   * A new 6-digit code for a purpose (the latest replaces any earlier), sent by the caller. At most one a minute
   * (`code_recently_sent`) and ten a day (`code_daily_limit`).
   */
  async issueCode(customer: Customer, purpose: CustomerCodePurpose, target: string, lifetimeMs = codeLifetimeMs) {
    const latest = await this.prisma.customerCode.findFirst({ where: { customerId: customer.id, purpose, consumedAt: null }, orderBy: { createdAt: 'desc' } });
    if (latest && Date.now() - latest.createdAt.getTime() < resendAfterMs) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'code_recently_sent', 'A code was just sent. Wait a minute before asking for another.');
    const sentToday = await this.prisma.customerCode.count({ where: { customerId: customer.id, purpose, createdAt: { gt: new Date(Date.now() - 24 * 60 * minute) } } });
    if (sentToday >= 10) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'code_daily_limit', 'Too many codes were sent today. Try again tomorrow.');
    const code = numericCode();
    await this.prisma.$transaction([
      this.prisma.customerCode.updateMany({ where: { customerId: customer.id, purpose, consumedAt: null }, data: { consumedAt: new Date() } }),
      this.prisma.customerCode.create({ data: { customerId: customer.id, purpose, target, codeHash: digest(customer.id, purpose, code), expiresAt: new Date(Date.now() + lifetimeMs) } }),
    ]);
    return code;
  }

  /** Withdraws an unsent code (its delivery failed), so another can be asked for at once. */
  async cancelCode(customerId: string, purpose: CustomerCodePurpose) {
    await this.prisma.customerCode.updateMany({ where: { customerId, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
  }

  /** Uses a code (5 attempts, claimed before comparing); returns what it was sent to. */
  async consumeCode(customer: Customer, purpose: CustomerCodePurpose, code: string) {
    const record = await this.prisma.customerCode.findFirst({ where: { customerId: customer.id, purpose, consumedAt: null }, orderBy: { createdAt: 'desc' } });
    if (!record) throw codeInvalid();
    if (record.expiresAt <= new Date()) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'code_expired', 'That code has expired. Ask for a new one.', 'code');
    // Claim an attempt before comparing, in one statement, so parallel guesses can never get past the limit.
    const attempt = await this.prisma.customerCode.updateMany({
      where: { id: record.id, consumedAt: null, attempts: { lt: maxCodeAttempts } },
      data: { attempts: { increment: 1 } },
    });
    if (attempt.count === 0) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'code_attempts_exceeded', 'Too many wrong attempts. Ask for a new code.', 'code');
    if (!sameDigest(record.codeHash, digest(customer.id, purpose, code))) throw codeInvalid();
    const consumed = await this.prisma.customerCode.updateMany({ where: { id: record.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count === 0) throw codeInvalid();
    return record.target;
  }

  /**
   * Sends a code to a number. Confirmed, it joins the customer's numbers (up to five): through `POST …/phone` it becomes
   * the default at once (the single-number flow), through `POST …/phones` only when there is no confirmed default yet.
   * The default stays in place until the new number is confirmed.
   */
  async addPhone(customer: Customer & { store?: Pick<Store, 'platform'> }, raw: string, { another = false } = {}) {
    // A number from the customer's own country only (normalisePhone refuses others, and asks for the country first).
    const phone = normalisePhone(raw, customer.country);
    if (await this.phoneTaken(customer, phone)) throw phoneInUse();
    if (another) {
      if (await this.prisma.customerPhone.findFirst({ where: { customerId: customer.id, phone } })) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'phone_already_added', 'This number is already on your account.', 'phone');
      if (await this.prisma.customerPhone.count({ where: { customerId: customer.id } }) >= maxPhones) throw phoneLimit();
    }
    const purpose: CustomerCodePurpose = 'phone_verification';
    const latest = await this.prisma.customerCode.findFirst({ where: { customerId: customer.id, purpose, consumedAt: null }, orderBy: { createdAt: 'desc' } });
    if (latest && Date.now() - latest.createdAt.getTime() < resendAfterMs) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'code_recently_sent', 'A code was just sent. Wait a minute before asking for another.');
    const sentToday = await this.prisma.customerCode.count({ where: { customerId: customer.id, purpose, createdAt: { gt: new Date(Date.now() - 24 * 60 * minute) } } });
    if (sentToday >= 10) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'code_daily_limit', 'Too many codes were sent today. Try again tomorrow.');
    const code = numericCode();
    await this.prisma.$transaction([
      this.prisma.customerCode.updateMany({ where: { customerId: customer.id, purpose, consumedAt: null }, data: { consumedAt: new Date() } }),
      this.prisma.customerCode.create({ data: { customerId: customer.id, purpose, target: phone, codeHash: digest(customer.id, purpose, code), expiresAt: new Date(Date.now() + codeLifetimeMs) } }),
    ]);
    try {
      await this.sms.sendForCountry(customer.country, { to: phone, text: `Your BitoCard code is ${code}. It expires in 30 minutes. Never share it.` });
    } catch (error) {
      await this.prisma.customerCode.updateMany({ where: { customerId: customer.id, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
      if (error instanceof ApiError) throw error;
      this.logger.error({ err: error }, 'Could not send the customer phone confirmation code');
      throw new ApiError(HttpStatus.BAD_GATEWAY, 'api_error', 'sms_delivery_failed', 'We could not send the text message. Check the number and try again.');
    }
    return { object: 'notice' as const, message: `A code is on its way to ${phone}.`, phone };
  }

  /** Confirms the number the last code went to. `makeDefault` (the single-number flow) makes it the default too. */
  async verifyPhone(customer: Customer, code: string, { makeDefault = true } = {}) {
    const phone = await this.consumeCode(customer, 'phone_verification', code);
    if (!phone) throw codeInvalid();
    if (await this.phoneTaken(customer, phone)) throw phoneInUse();
    const now = new Date();
    try {
      const updated = await this.prisma.$transaction(async tx => {
        const current = await tx.customer.findUniqueOrThrow({ where: { id: customer.id } });
        const existing = await tx.customerPhone.findFirst({ where: { customerId: customer.id, phone } });
        if (!existing) {
          if (await tx.customerPhone.count({ where: { customerId: customer.id } }) >= maxPhones) throw phoneLimit();
          await tx.customerPhone.create({ data: { customerId: customer.id, storeId: customer.storeId, phone, verifiedAt: now } });
        }
        const asDefault = makeDefault || !current.phone || !current.phoneVerifiedAt || current.phone === phone;
        return asDefault
          ? tx.customer.update({ where: { id: customer.id }, data: { phone, phoneVerifiedAt: now }, include: { market: true } })
          : tx.customer.findUniqueOrThrow({ where: { id: customer.id }, include: { market: true } });
      });
      return presentCustomer(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw phoneInUse();
      throw error;
    }
  }

  /** Another account at the store has the number as its default (confirmed or not) or among its confirmed numbers. */
  private async phoneTaken(customer: Pick<Customer, 'id' | 'storeId'>, phone: string) {
    const [asDefault, listed] = await Promise.all([
      this.prisma.customer.findFirst({ where: { storeId: customer.storeId, phone, id: { not: customer.id } }, select: { id: true } }),
      this.prisma.customerPhone.findFirst({ where: { storeId: customer.storeId, phone, customerId: { not: customer.id } }, select: { id: true } }),
    ]);
    return Boolean(asDefault || listed);
  }

  /** The customer's confirmed numbers, the default first. */
  async listPhones(customer: Pick<Customer, 'id'>) {
    const current = await this.prisma.customer.findUniqueOrThrow({ where: { id: customer.id }, include: { phones: { orderBy: { createdAt: 'asc' } } } });
    const defaultPhone = current.phoneVerifiedAt ? current.phone : null;
    const data = current.phones
      .map(item => ({ object: 'customer_phone' as const, phone: item.phone, default: item.phone === defaultPhone, verified_at: item.verifiedAt.toISOString() }))
      .sort((a, b) => Number(b.default) - Number(a.default));
    return { object: 'list' as const, data, limit: maxPhones, default: defaultPhone, unconfirmed: current.phone && !current.phoneVerifiedAt ? current.phone : null };
  }

  /** Whether the number (in E.164) is one of the customer's confirmed numbers. */
  async ownsPhone(customer: Pick<Customer, 'id'>, phone: string) {
    return Boolean(await this.prisma.customerPhone.findFirst({ where: { customerId: customer.id, phone }, select: { id: true } }));
  }

  async makeDefaultPhone(customer: Customer, raw: string) {
    const phone = normalisePhone(raw, customer.country);
    const listed = await this.prisma.customerPhone.findFirst({ where: { customerId: customer.id, phone } });
    if (!listed) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'Add and confirm that number first.', 'phone');
    if (await this.phoneTaken(customer, phone)) throw phoneInUse();
    try {
      await this.prisma.customer.update({ where: { id: customer.id }, data: { phone, phoneVerifiedAt: listed.verifiedAt } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw phoneInUse();
      throw error;
    }
    return this.listPhones(customer);
  }

  async removePhone(customer: Customer, raw: string) {
    const phone = normalisePhone(raw, customer.country);
    const current = await this.prisma.customer.findUniqueOrThrow({ where: { id: customer.id } });
    if (current.phone === phone && current.phoneVerifiedAt) {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'default_phone', 'Make another number your default before removing this one.', 'phone');
    }
    const removed = await this.prisma.customerPhone.deleteMany({ where: { customerId: customer.id, phone } });
    if (!removed.count) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'That number is not on your account.', 'phone');
    return this.listPhones(customer);
  }

  async resendVerification(customer: CustomerWithStore) {
    if (customer.emailVerifiedAt) return this.present(customer);
    await this.sendCode(customer, customer.store, 'email_verification');
    return this.present(customer);
  }

  /**
   * An account whose email was never confirmed (mistyped at sign-up, or the address gets no mail) moves to another
   * address, and a new code goes there; codes sent to the old address stop working. Once confirmed it cannot be changed
   * here (`email_already_confirmed`). The same address again just sends a new code.
   */
  async changeUnconfirmedEmail(customer: CustomerWithStore, raw: string) {
    if (customer.emailVerifiedAt) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'email_already_confirmed', 'Your email is already confirmed.', 'email');
    const email = raw.trim().toLowerCase();
    if (email === customer.email) return this.resendVerification(customer);
    await this.emailDomains.assertAllowed(email);
    let updated: Customer & { market: Country | null };
    try {
      updated = await this.prisma.customer.update({ where: { id: customer.id }, data: { email }, include: { market: true } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'email_taken', 'An account with this email already exists. Sign in with it instead.', 'email');
      }
      throw error;
    }
    await this.prisma.customerCode.updateMany({ where: { customerId: customer.id, purpose: 'email_verification', consumedAt: null }, data: { consumedAt: new Date() } });
    await this.sendCode(updated, customer.store, 'email_verification');
    return presentCustomer(updated);
  }

  async verifyEmail(customer: Customer, code: string) {
    if (customer.emailVerifiedAt) return this.present(customer);
    await this.consumeCode(customer, 'email_verification', code);
    const updated = await this.prisma.customer.update({ where: { id: customer.id }, data: { emailVerifiedAt: new Date() }, include: { market: true } });
    await this.signupHooks?.emailConfirmed(customer.id);
    return presentCustomer(updated);
  }

  /** Always answers the same, so it never reveals whether an account exists. */
  async forgotPassword(store: Store, emailAddress: string) {
    const customer = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email: emailAddress.trim().toLowerCase() } } });
    if (customer?.status === 'active') {
      await this.sendCode(customer, store, 'password_reset').catch(error => {
        if (!(error instanceof ApiError)) this.logger.warn({ err: error, customerId: customer.id }, 'Could not send the reset code');
      });
    }
    return { object: 'password_reset' as const, sent: true };
  }

  /** Sets a new password with the emailed code, confirms the email (the code proved it), and signs out everywhere else. */
  async resetPassword(store: Store, input: { email: string; code: string; password: string }) {
    const customer = await this.prisma.customer.findUnique({ where: { storeId_email: { storeId: store.id, email: input.email.trim().toLowerCase() } } });
    if (!customer || customer.status !== 'active') throw codeInvalid();
    // Check the new password first, so a refused one does not use up the emailed code.
    await this.passwords.assertAcceptable(input.password);
    await this.consumeCode(customer, 'password_reset', input.code);
    const updated = await this.prisma.$transaction(async tx => {
      await tx.customerSession.updateMany({ where: { customerId: customer.id, revokedAt: null }, data: { revokedAt: new Date() } });
      return tx.customer.update({
        where: { id: customer.id },
        data: { passwordHash: await this.passwords.hash(input.password), failedSignIns: 0, lockedUntil: null, emailVerifiedAt: customer.emailVerifiedAt ?? new Date() },
      });
    });
    if (!customer.emailVerifiedAt) await this.signupHooks?.emailConfirmed(customer.id);
    return { customer: await this.present(updated), session: await this.startSession(customer.id) };
  }
}
