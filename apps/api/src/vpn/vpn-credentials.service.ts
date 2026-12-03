import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Encryption } from '../common/encryption.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { PrismaService } from '../database/prisma.service.js';
import { type LedgerMode, Prisma } from '../generated/prisma/client.js';
import { vpnExpiry } from '../suppliers/vpnresellers.adapter.js';

/** A new VPN password: 32 URL-safe characters (192 bits), within every supplier's 6 to 50 character rule. */
export const vpnPassword = () => randomBytes(24).toString('base64url');

/** What VPN usernames start with unless an admin gave the store its own. */
export const defaultVpnPrefix = 'bito';
/** A store's prefix: 2 to 10 lower-case letters and digits, starting with a letter (checked by the database too). */
export const vpnPrefixPattern = /^[a-z][a-z0-9]{1,9}$/;
/** The code's letters: capitals and digits, never 0, O, 1 or I, which are read wrongly. 32 of them, six a name. */
const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A new VPN username, `bito_7YUXFR`: the store's prefix, an underscore and six random characters. */
export function vpnUsername(prefix: string | null | undefined) {
  const start = prefix && vpnPrefixPattern.test(prefix) ? prefix : defaultVpnPrefix;
  const bytes = randomBytes(6);
  let code = '';
  for (const byte of bytes) code += codeAlphabet[byte % codeAlphabet.length];
  return `${start}_${code}`;
}

/** Asked whether a username is still free at the supplier before it is kept (live orders only). */
export type VpnUsernameCheck = (username: string) => Promise<boolean>;

export type PreparedVpnCredentials = {
  subscriptionId: string;
  username: string;
  password: string;
  expiresAt: Date;
  credentialVersion: number;
};

/**
 * Creates a VPN username and password before the first supplier request and stores the password in encrypted
 * `OrderDelivery` storage. Asking again for the same order returns the same values, which makes an uncertain supplier
 * create safe to reconcile or retry without inventing a second account or password.
 */
@Injectable()
export class VpnCredentialsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * `isFree` asks the supplier whether a name is free (live orders): a taken one is never kept, and a check that cannot
   * be answered keeps the name (a clash among a billion codes is not worth holding an order up for).
   */
  async prepare(orderId: string, isFree?: VpnUsernameCheck): Promise<PreparedVpnCredentials> {
    const existing = await this.read(orderId);
    if (existing) return existing;

    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { id: true, resellerId: true, mode: true, productId: true, supplierCode: true, supplierReference: true, status: true, store: { select: { vpnUsernamePrefix: true } } },
    });
    if (order.status !== 'processing') throw new Error('VPN credentials can only be prepared for a processing order');
    if (order.supplierCode !== 'vpnresellers') throw new Error('VPN credentials require the VPNresellers supplier');

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const username = vpnUsername(order.store?.vpnUsernamePrefix);
      if (isFree && !(await isFree(username).catch(() => true))) continue;
      const kept = await this.keep(order, username);
      if (kept) return kept;
    }
    throw new Error('No free VPN username was found');
  }

  /** Stores the username and a new password for the order; null when another order already has that username. */
  private async keep(order: { id: string; resellerId: string; mode: LedgerMode; productId: string; supplierCode: string }, username: string) {
    const password = vpnPassword();
    // The term starts when the paid order is first sent to the supplier; at least 30 full days (`vpnExpiry`).
    const expiresAt = vpnExpiry();
    const codeEncrypted = this.encryption().encrypt(password);
    try {
      await this.prisma.$transaction(async tx => {
        const delivery = await tx.orderDelivery.create({
          data: {
            orderId: order.id,
            kind: 'vpn_account',
            codeEncrypted,
            serial: username,
            details: { credential_version: '1' },
          },
        });
        await tx.vpnSubscription.create({
          data: {
            orderId: order.id,
            deliveryId: delivery.id,
            resellerId: order.resellerId,
            mode: order.mode,
            productId: order.productId,
            supplierCode: order.supplierCode,
            username,
            expiresAt,
          },
        });
      });
    } catch (error) {
      // A second worker may have won the unique order constraint (its committed credentials are authoritative), or
      // another order holds this username (a new one is tried).
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    }
    return this.read(order.id);
  }

  private async read(orderId: string): Promise<PreparedVpnCredentials | null> {
    const subscription = await this.prisma.vpnSubscription.findUnique({ where: { orderId }, include: { delivery: true } });
    if (!subscription) return null;
    if (subscription.delivery.kind !== 'vpn_account' || !subscription.delivery.serial || !subscription.delivery.codeEncrypted) {
      throw new Error('VPN credential delivery is incomplete');
    }
    return {
      subscriptionId: subscription.id,
      username: subscription.delivery.serial,
      password: this.encryption().decrypt(subscription.delivery.codeEncrypted),
      expiresAt: subscription.expiresAt ?? (() => { throw new Error('VPN provisioning expiry is missing'); })(),
      credentialVersion: subscription.credentialVersion,
    };
  }

  private encryption() {
    if (!this.config.ENCRYPTION_KEY) throw new Error('ENCRYPTION_KEY is not configured');
    return new Encryption(this.config.ENCRYPTION_KEY);
  }
}
