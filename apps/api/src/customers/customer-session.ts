import { type CanActivate, createParamDecorator, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PrismaService } from '../database/prisma.service.js';
import { customerNeedsPhone, phoneVerificationRequired, ROUTE_PHONE_PENDING } from '../auth/phone-requirement.js';
import { ApiError } from '../common/errors/api-error.js';
import { customerSessionHeader, CustomersService, type CustomerWithStore } from './customers.service.js';
import { houseSubdomain, storeKey } from './store-key.js';

export type CustomerCaller = { customer: CustomerWithStore; sessionId: string };

type CustomerRequest = Request & { customer?: CustomerCaller };

export const customerSignInRequired = () => new ApiError(HttpStatus.UNAUTHORIZED, 'authentication_error', 'unauthenticated', 'Sign in to continue.');

/**
 * Store customers' routes: the store's server sends the customer's session token in the `BitoCard-Customer-Session`
 * header (it keeps the token in its own cookie; browsers never call the API with it), and names its store in
 * `BitoCard-Store` (none: bitocard.com). A session is only good at the store it was made at, except that a bitocard.com
 * account's session is also good on every published BitoCard country store (ng.bitocard.com…), which share its
 * accounts: there the customer shops in that store (`customer.store`, so it is the seller and its settings apply), while
 * the account itself (`customer.storeId`) stays bitocard.com's. Anything else is a 401.
 */
@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(
    private readonly customers: CustomersService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<CustomerRequest>();
    const session = await customerFor(this.customers, req);
    if (!session) throw customerSignInRequired();
    // Where a confirmed mobile number is required and this customer has none, only their account's own routes answer.
    const allowed = this.reflector.getAllAndOverride<boolean | undefined>(ROUTE_PHONE_PENDING, [context.getHandler(), context.getClass()]);
    if (!allowed && (await customerNeedsPhone(this.prisma, session.customer))) throw phoneVerificationRequired();
    req.customer = session;
    return true;
  }
}

/**
 * The customer a request's session belongs to at the store it names (see `CustomerGuard`), or null: for routes that
 * serve signed-out people too.
 */
export async function customerFor(customers: CustomersService, req: Request): Promise<CustomerCaller | null> {
  const token = req.get(customerSessionHeader);
  const session = token ? await customers.resolve(token) : null;
  if (!session) return null;
  const requested = storeKey(req) ?? houseSubdomain;
  if (session.customer.store.subdomain !== requested) {
    // A house account (bitocard.com's, or Udozo's) also shops at the stores that share its accounts.
    const shared = session.customer.store.subdomain === houseSubdomain ? await customers.sharedStore(requested) : null;
    if (!shared) return null;
    session.customer = { ...session.customer, store: shared };
  }
  return session;
}

/** The signed-in customer (routes behind `CustomerGuard`). */
export const CurrentCustomer = createParamDecorator((_data: unknown, context: ExecutionContext): CustomerCaller => {
  const req = context.switchToHttp().getRequest<CustomerRequest>();
  if (!req.customer) throw customerSignInRequired();
  return req.customer;
});
