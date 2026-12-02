import type { PrismaService } from '../database/prisma.service.js';
import type { Payment } from '../generated/prisma/client.js';
import type { LedgerService } from '../ledger/ledger.service.js';

/**
 * US dollar top-ups wait in a held account (`reseller_funding_held`, `customer_wallet_held`) before they can be spent.
 * Releasing one moves exactly its amount to the wallet, once: claimed on `payments.released_at` in the same
 * transaction as the entry. True when this call released it.
 */
export async function releaseHeldPayment(prisma: PrismaService, ledger: LedgerService, payment: Payment, description = 'US dollar top-up released from its hold') {
  const customer = Boolean(payment.customerId);
  const entry = await ledger.prepare({
    mode: payment.mode,
    type: 'funding_release',
    reference: `payment:${payment.id}:release`,
    resellerId: customer ? null : payment.resellerId,
    description,
    metadata: { payment_id: payment.id },
    lines: customer
      ? [
          { account: { kind: 'customer_wallet_held', currency: payment.currency, customerId: payment.customerId! }, debit: payment.amountMinor },
          { account: { kind: 'customer_wallet', currency: payment.currency, customerId: payment.customerId! }, credit: payment.amountMinor },
        ]
      : [
          { account: { kind: 'reseller_funding_held', currency: payment.currency, resellerId: payment.resellerId }, debit: payment.amountMinor },
          { account: { kind: 'reseller_funding', currency: payment.currency, resellerId: payment.resellerId }, credit: payment.amountMinor },
        ],
  });
  return prisma.$transaction(async tx => {
    const claimed = await tx.payment.updateMany({ where: { id: payment.id, releasedAt: null, heldUntil: { not: null } }, data: { releasedAt: new Date() } });
    if (claimed.count === 1) await ledger.write(tx, entry);
    return claimed.count === 1;
  });
}
