import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error.js';
import { PrismaService } from '../database/prisma.service.js';
import { type AccountKind, type HelenSuspect, type LedgerMode, Prisma } from '../generated/prisma/client.js';
import { LedgerService, type PreparedEntry } from '../ledger/ledger.service.js';

/**
 * What Helen takes from an account flagged for fraud: the holder's money at rest, spendable or still inside a hold. Never
 * what is in flight (held for an order, locked for a resale order, paying out, a checkout's payment): those finish or
 * fail first, and the account is not deleted while they are open.
 */
export const sweptKinds: Record<'customer' | 'reseller', AccountKind[]> = {
  customer: ['customer_wallet', 'customer_wallet_held', 'customer_withdrawable', 'spin_rewards'],
  reseller: ['reseller_funding', 'reseller_funding_held', 'reseller_earnings', 'reseller_earnings_held'],
};

/** Where money goes back to when an admin unblocks the account: a hold's money is given back released. */
const returnKind: Partial<Record<AccountKind, AccountKind>> = {
  customer_wallet_held: 'customer_wallet',
  reseller_funding_held: 'reseller_funding',
  reseller_earnings_held: 'reseller_earnings',
};

/** Signals that link an account to fraud already found (a number on the blocked list). */
export const fraudLinkSignals = ['blocked_number'];

/** Why an account counts as fraud: Helen's own verdict, or a link to fraud already found. Null when it does not. */
export function fraudReason(row: Pick<HelenSuspect, 'aiVerdict' | 'signals'>) {
  if (row.aiVerdict === 'fraud') return 'Helen’s verdict: fraud';
  const signals = Array.isArray(row.signals) ? (row.signals as Array<{ code?: string; label?: string }>) : [];
  const link = signals.find(item => item.code && fraudLinkSignals.includes(item.code));
  return link ? `Linked to fraud: ${link.label ?? link.code}` : null;
}

const secretKey = /hash|secret|encrypted|password|totp|recovery|fingerprint|token/i;

/** The account's details as plain JSON, without passwords, PINs, secrets or hashes. */
export function snapshot(value: unknown): Prisma.InputJsonValue {
  const walk = (item: unknown): unknown => {
    if (item === null || item === undefined) return null;
    if (typeof item === 'bigint') return item.toString();
    if (item instanceof Date) return item.toISOString();
    if (Array.isArray(item)) return item.map(walk);
    if (typeof item === 'object') {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).filter(([key]) => !secretKey.test(key)).map(([key, inner]) => [key, walk(inner)]));
    }
    return item;
  };
  return walk(value) as Prisma.InputJsonValue;
}

type Who = { email: string; name: string; metadata: Prisma.InputJsonValue };

/**
 * BitoCard's fraud reserve (`fraud_reserve`, one platform account per mode and currency). When Helen flags an account
 * for fraud and it holds money, every balance in `sweptKinds` is moved into the reserve in one entry per mode and
 * currency, with its own row in `fraud_reserve_credits` (the email and name as they were and a snapshot of the
 * account), so the account can then be deleted. Money still inside a hold is taken with its hold claimed (top-ups
 * marked released, earnings lots reversed) in the same transaction, so the jobs never release it again.
 */
@Injectable()
export class FraudReserveService {
  private readonly logger = new Logger('FraudReserve');

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
  ) {}

  private ownerWhere(kind: 'customer' | 'reseller', subjectId: string) {
    return kind === 'customer' ? { customerId: subjectId } : { resellerId: subjectId };
  }

  /** The balances Helen would take, any mode. */
  async holdings(kind: 'customer' | 'reseller', subjectId: string) {
    return this.prisma.ledgerAccount.findMany({ where: { ...this.ownerWhere(kind, subjectId), kind: { in: sweptKinds[kind] }, balanceMinor: { gt: 0n } } });
  }

  /**
   * Whether the account holds money: a swept balance, or (customers) money on an open virtual card, which the cards
   * job returns to the wallet by closing the card once the account is closed for fraud, and which then follows the
   * rest into the reserve.
   */
  async holdsMoney(kind: 'customer' | 'reseller', subjectId: string) {
    if ((await this.holdings(kind, subjectId)).length > 0) return true;
    if (kind !== 'customer') return false;
    return (await this.prisma.card.count({ where: { status: { in: ['active', 'frozen', 'terminating'] }, balanceMinor: { gt: 0n }, cardholder: { customerId: subjectId } } })) > 0;
  }

  /** Who the account belongs to, as it is now: the email and name to log, and the account's details. */
  private async who(kind: 'customer' | 'reseller', subjectId: string): Promise<Who | null> {
    if (kind === 'customer') {
      const customer = await this.prisma.customer.findUnique({
        where: { id: subjectId },
        include: { phones: true, store: { select: { id: true, name: true, subdomain: true, resellerId: true } } },
      });
      if (!customer) return null;
      return { email: customer.email, name: customer.name, metadata: snapshot({ kind, customer }) };
    }
    const reseller = await this.prisma.reseller.findUnique({
      where: { id: subjectId },
      include: {
        members: { include: { user: { include: { phones: true, emails: true } } } },
        stores: { select: { id: true, name: true, subdomain: true, status: true } },
      },
    });
    if (!reseller) return null;
    const owner = reseller.members.find(member => member.role === 'owner')?.user ?? null;
    return { email: owner?.email ?? '', name: owner?.name ? `${reseller.name} (${owner.name})` : reseller.name, metadata: snapshot({ kind, reseller }) };
  }

  /**
   * Takes every balance the account holds into the reserve: one entry and one credit row per mode and currency.
   * Balances are read with their accounts locked, so exactly what is there moves. Returns the credits made (none when
   * the account holds nothing).
   */
  async sweep(row: { id: string | null; kind: string; subjectId: string }, reason: string, opts: { closureId?: string; description?: string } = {}) {
    const kind = row.kind as 'customer' | 'reseller';
    const accounts = await this.holdings(kind, row.subjectId);
    if (!accounts.length) return [];
    const who = await this.who(kind, row.subjectId);
    if (!who) return [];
    const groups = new Map<string, typeof accounts>();
    for (const account of accounts) {
      const key = `${account.mode}:${account.currency}`;
      groups.set(key, [...(groups.get(key) ?? []), account]);
    }
    const credits = [];
    for (const group of groups.values()) {
      const { mode, currency } = group[0];
      const reserveId = await this.ledger.accountId(mode, { kind: 'fraud_reserve', currency });
      const credit = await this.prisma.$transaction(async tx => {
        const balances = await this.ledger.lockBalances(tx, group.map(account => account.id));
        const sources = group.map(account => ({ account, amount: balances.get(account.id) ?? 0n })).filter(item => item.amount > 0n);
        const total = sources.reduce((sum, item) => sum + item.amount, 0n);
        if (total <= 0n) return null;
        const id = randomUUID();
        const reference = `fraud_reserve:${id}`;
        await this.claimHolds(tx, kind, row.subjectId, mode, currency, sources.map(item => item.account.kind), reference);
        const entry: PreparedEntry = {
          mode,
          type: 'fraud_reserve',
          reference,
          resellerId: kind === 'reseller' ? row.subjectId : null,
          description: opts.description ?? 'Moved to the fraud reserve: account flagged for fraud',
          metadata: { suspect_id: row.id, closure_id: opts.closureId ?? null, kind, subject_id: row.subjectId, reason },
          postings: [...sources.map(item => ({ accountId: item.account.id, kind: item.account.kind, amount: item.amount })), { accountId: reserveId, kind: 'fraud_reserve' as AccountKind, amount: -total }],
        };
        await this.ledger.write(tx, entry);
        return tx.fraudReserveCredit.create({
          data: {
            id,
            suspectId: row.id,
            closureId: opts.closureId ?? null,
            kind,
            subjectId: row.subjectId,
            mode,
            currency,
            amountMinor: total,
            sources: sources.map(item => ({ kind: item.account.kind, amount: item.amount.toString() })),
            email: who.email,
            accountName: who.name,
            metadata: who.metadata,
            reason,
            reference,
          },
        });
      });
      if (credit) credits.push(credit);
    }
    return credits;
  }

  /** A hold's money moves with the sweep, so its release can never run: held top-ups marked released, earnings lots reversed. */
  private async claimHolds(tx: Prisma.TransactionClient, kind: 'customer' | 'reseller', subjectId: string, mode: LedgerMode, currency: string, kinds: AccountKind[], reference: string) {
    const now = new Date();
    if (kinds.includes('customer_wallet_held') || kinds.includes('reseller_funding_held')) {
      await tx.payment.updateMany({
        where: { mode, currency, heldUntil: { not: null }, releasedAt: null, ...(kind === 'customer' ? { customerId: subjectId } : { resellerId: subjectId, customerId: null }) },
        data: { releasedAt: now },
      });
    }
    if (kinds.includes('reseller_earnings_held')) {
      await tx.earningsLot.updateMany({ where: { resellerId: subjectId, mode, currency, releasedAt: null }, data: { releasedAt: now, reversedAt: now } });
    }
    this.logger.log({ subjectId, mode, currency, reference }, 'Holds claimed for the fraud reserve');
  }

  /**
   * Gives the money back when an admin unblocks the account: each credit not yet returned, from the reserve to the
   * accounts it came from (a hold's money to the released account). Claimed on the row, so it is given back once.
   */
  async giveBack(suspectId: string, actorId: string | null, reason: string) {
    return this.giveBackWhere({ suspectId }, actorId, reason, 'Given back from the fraud reserve: account unblocked');
  }

  /** Gives back what was taken for a blocked-domain deletion that was spared or cleared before the account was deleted. */
  async giveBackClosure(closureId: string, actorId: string | null, reason: string) {
    return this.giveBackWhere({ closureId }, actorId, reason, 'Given back from the fraud reserve: account kept');
  }

  private async giveBackWhere(where: { suspectId: string } | { closureId: string }, actorId: string | null, reason: string, description: string) {
    const credits = await this.prisma.fraudReserveCredit.findMany({ where: { ...where, returnedAt: null } });
    let returned = 0;
    for (const credit of credits) {
      const kind = credit.kind as 'customer' | 'reseller';
      const sources = credit.sources as Array<{ kind: AccountKind; amount: string }>;
      const lines = [
        { account: { kind: 'fraud_reserve' as AccountKind, currency: credit.currency }, debit: credit.amountMinor },
        ...sources.map(source => ({
          account: { kind: returnKind[source.kind] ?? source.kind, currency: credit.currency, ...this.ownerWhere(kind, credit.subjectId) },
          credit: BigInt(source.amount),
        })),
      ];
      const entry = await this.ledger.prepare({
        mode: credit.mode,
        type: 'fraud_reserve_return',
        reference: `${credit.reference}:returned`,
        resellerId: kind === 'reseller' ? credit.subjectId : null,
        description,
        metadata: { credit_id: credit.id, suspect_id: credit.suspectId, closure_id: credit.closureId },
        lines,
      });
      await this.prisma.$transaction(async tx => {
        const claimed = await tx.fraudReserveCredit.updateMany({ where: { id: credit.id, returnedAt: null }, data: { returnedAt: new Date(), returnedById: actorId, returnReason: reason } });
        if (claimed.count === 1) {
          await this.ledger.write(tx, entry);
          returned += 1;
        }
      });
    }
    return returned;
  }

  /** What each suspect had taken, for the suspicious accounts list. */
  async bySuspect(suspectIds: string[]) {
    const rows = suspectIds.length ? await this.prisma.fraudReserveCredit.findMany({ where: { suspectId: { in: suspectIds } }, orderBy: { createdAt: 'asc' } }) : [];
    const map = new Map<string, Array<{ id: string; mode: LedgerMode; currency: string; amount: number; returned: boolean; created_at: string }>>();
    for (const row of rows) {
      const list = map.get(row.suspectId!) ?? [];
      list.push({ id: row.id, mode: row.mode, currency: row.currency, amount: Number(row.amountMinor), returned: Boolean(row.returnedAt), created_at: row.createdAt.toISOString() });
      map.set(row.suspectId!, list);
    }
    return map;
  }

  private present(row: Prisma.FraudReserveCreditGetPayload<object>, full = false) {
    return {
      object: 'fraud_reserve_credit' as const,
      id: row.id,
      suspect_id: row.suspectId,
      kind: row.kind,
      subject_id: row.subjectId,
      mode: row.mode,
      currency: row.currency,
      amount: Number(row.amountMinor),
      sources: (row.sources as Array<{ kind: string; amount: string }>).map(item => ({ kind: item.kind, amount: Number(item.amount) })),
      email: row.email,
      account_name: row.accountName,
      reason: row.reason,
      reference: row.reference,
      created_at: row.createdAt.toISOString(),
      returned_at: row.returnedAt?.toISOString() ?? null,
      return_reason: row.returnReason,
      link: row.kind === 'customer' ? `/storefront/customers/${row.subjectId}` : `/resellers/${row.subjectId}`,
      ...(full ? { metadata: row.metadata } : {}),
    };
  }

  /** The reserve's balances and its credit log, newest first (search by email, name or reference). */
  async list(filter: { mode?: LedgerMode; q?: string }) {
    const mode = filter.mode ?? 'live';
    const q = filter.q?.trim();
    const [balances, credits] = await Promise.all([
      this.prisma.ledgerAccount.findMany({ where: { kind: 'fraud_reserve', mode }, orderBy: { currency: 'asc' } }),
      this.prisma.fraudReserveCredit.findMany({
        where: { mode, ...(q ? { OR: [{ email: { contains: q, mode: 'insensitive' } }, { accountName: { contains: q, mode: 'insensitive' } }, { reference: { contains: q } }] } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    ]);
    return {
      object: 'fraud_reserve' as const,
      mode,
      balances: balances.map(row => ({ currency: row.currency, balance: Number(row.balanceMinor) })),
      data: credits.map(row => this.present(row)),
    };
  }

  /** One credit with the account's details as they were. */
  async get(id: string) {
    const row = await this.prisma.fraudReserveCredit.findUnique({ where: { id } });
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such fraud reserve credit.');
    return this.present(row, true);
  }
}
