import { randomUUID } from 'node:crypto';
import { Body, Controller, HttpCode, HttpStatus, Injectable, Logger, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, StepUp } from '../auth/caller.js';
import { AuditService } from '../audit/audit.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { formatMoney } from '../notifications/templates.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import { DisputesService, disputeReference } from '../disputes/disputes.service.js';
import type { Card, CardDispute } from '../generated/prisma/client.js';
import { InboxService } from '../notifications/inbox.service.js';
import { ProductOnly } from '../products/product.js';
import { CardIssuers } from './card-issuers.js';
import { CardMoneyService, disputable } from './card-money.js';
import { type CardHolderContext, CardsService } from './cards.service.js';
import { type CardDisputeReason, cardReference, IssuerError } from './issuers/issuer.js';

export const cardDisputeReasons = ['unrecognised', 'not_received', 'duplicate', 'wrong_amount'] as const;

const reasonLabels: Record<CardDisputeReason, string> = {
  unrecognised: 'I don’t recognise this payment',
  not_received: 'I didn’t get what I paid for',
  duplicate: 'I was charged twice',
  wrong_amount: 'I was charged the wrong amount',
};

const minuteMs = 60_000;
/** A dispute not yet filed is tried again this often; a filed one is read back from the issuer this often. */
const fileRetryMs = 30 * minuteMs;
const checkEveryMs = 6 * 60 * minuteMs;

const conflict = (code: string, message: string, param?: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message, param);
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such card dispute.');

export function presentCardDispute(row: CardDispute, number: number | null) {
  return {
    object: 'card_dispute' as const,
    id: row.id,
    dispute_id: row.disputeId,
    dispute_reference: number === null ? null : disputeReference(number),
    transaction_id: row.transactionId,
    reason: row.reason,
    reason_label: reasonLabels[row.reason as CardDisputeReason] ?? row.reason,
    amount: Number(row.amountMinor),
    currency: 'USD',
    status: row.status,
    reference: row.reference,
    issuer_dispute_id: row.issuerDisputeId,
    fee: Number(row.feeMinor),
    holder_at_fault: row.holderAtFault,
    note: row.note,
    filed_at: row.filedAt?.toISOString() ?? null,
    decided_at: row.decidedAt?.toISOString() ?? null,
    created_at: row.createdAt.toISOString(),
  };
}

/**
 * Holders' disputes of card payments (docs/BITOCARD_VIRTUAL_CARDS_PLAN.md, section 13). The holder reports a payment
 * from its row; a dispute opens in the disputes module (BitoCard's at bitocard.com, the store's first at a reseller's)
 * and BitoCard files it with the issuer under our reference at once (tried again until the issuer answers clearly).
 * "I don't recognise this payment" also freezes the card (the holder can unfreeze it). The issuer decides: when it
 * rules for the holder the money comes back onto the card (a card refund), and the issuer's fee is passed on only when
 * the holder was at fault. Filed disputes are read back from the issuer by the `cards` job; finance can also record
 * the issuer's decision on the card's page.
 */
@Injectable()
export class CardDisputesService {
  private readonly logger = new Logger('CardDisputes');

  constructor(
    private readonly prisma: PrismaService,
    private readonly issuers: CardIssuers,
    private readonly cards: CardsService,
    private readonly cash: CardMoneyService,
    private readonly disputes: DisputesService,
    private readonly inbox: InboxService,
    private readonly audit: AuditService,
  ) {}

  /** The holder disputes a payment on their card. */
  async open(context: CardHolderContext, cardId: string, transactionId: string, input: { reason: CardDisputeReason; message: string }) {
    const card = await this.cards.own(context, cardId);
    const row = await this.prisma.cardTransaction.findFirst({ where: { id: transactionId, cardId: card.id } });
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such payment on this card.', 'transaction');
    if (await this.prisma.cardDispute.findUnique({ where: { transactionId: row.id } })) throw conflict('dispute_exists', 'You have already disputed this payment.');
    const settled = new Set((await this.prisma.cardTransaction.findMany({ where: { cardId: card.id, kind: 'settlement', parentId: row.id }, select: { parentId: true } })).map(item => item.parentId!));
    if (!disputable(row, settled)) throw conflict('not_disputable', 'This payment cannot be disputed: only money taken from the card in the last 120 days can be.');

    const id = randomUUID();
    const amount = formatMoney(row.amountMinor, 'USD');
    const dispute = await this.disputes.openForCard({
      resellerId: card.resellerId,
      mode: card.mode,
      storeId: card.storeId,
      customer: { id: context.customer.id, name: context.customer.name },
      subject: `${reasonLabels[input.reason]}: ${row.merchantName ?? 'card payment'}, ${amount} (card •••• ${card.last4 ?? ''})`.trim(),
      message: input.message,
    });
    let created: CardDispute;
    try {
      created = await this.prisma.cardDispute.create({
        data: { id, cardId: card.id, transactionId: row.id, disputeId: dispute.id, mode: card.mode, reason: input.reason, amountMinor: row.amountMinor, reference: cardReference('bc_vcd', id), nextCheckAt: new Date() },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw conflict('dispute_exists', 'You have already disputed this payment.');
      throw error;
    }
    let frozen = false;
    if (input.reason === 'unrecognised' && card.status === 'active') {
      frozen = await this.cards
        .freeze(context, card.id)
        .then(() => true)
        .catch(() => false);
      if (frozen) await this.disputes.cardNote(dispute.id, 'We froze your card so it cannot be used while we look into this. Unfreeze it from your cards if you find you made the payment, or close it to move its money to your wallet and get a new card.');
    }
    const filed = await this.file(created);
    return { ...presentCardDispute(filed, dispute.number), card_frozen: frozen };
  }

  /**
   * Files a dispute not yet filed with the issuer, under our reference (so a repeat finds the same one). A clear
   * refusal is kept for finance to look at; an unclear answer is tried again by the job.
   */
  async file(row: CardDispute): Promise<CardDispute> {
    if (row.status !== 'open') return row;
    const card = await this.prisma.card.findUniqueOrThrow({ where: { id: row.cardId } });
    const transaction = await this.prisma.cardTransaction.findUniqueOrThrow({ where: { id: row.transactionId } });
    const issuer = this.issuers.byCode(card.issuer);
    if (!issuer || !card.issuerCardId) return this.prisma.cardDispute.update({ where: { id: row.id }, data: { nextCheckAt: new Date(Date.now() + fileRetryMs) } });
    try {
      const answer = await issuer.fileDispute(card.issuerCardId, { issuerTransactionId: transaction.issuerTransactionId, reference: row.reference, reason: row.reason as CardDisputeReason, amountMinor: row.amountMinor, note: reasonLabels[row.reason as CardDisputeReason] });
      const claimed = await this.prisma.cardDispute.updateMany({
        where: { id: row.id, status: 'open' },
        data: { status: 'filed', issuerDisputeId: answer.id, filedAt: new Date(), nextCheckAt: new Date(Date.now() + checkEveryMs), note: null },
      });
      if (claimed.count) await this.disputes.cardNote(row.disputeId, 'We have filed your dispute with our card partner. They decide it after hearing from the merchant, which can take several weeks; we will tell you the outcome here.');
      const filed = await this.prisma.cardDispute.findUniqueOrThrow({ where: { id: row.id } });
      if (answer.status !== 'filed') return this.settle(filed, answer.status, { holderAtFault: false, feeMinor: 0n, note: answer.reason ?? null, actorId: null });
      return filed;
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      if (!error.definite) return this.prisma.cardDispute.update({ where: { id: row.id }, data: { nextCheckAt: new Date(Date.now() + fileRetryMs) } });
      const after = await this.prisma.cardDispute.update({ where: { id: row.id }, data: { note: `The card partner refused it: ${error.message.replace(/^\w+: (\d+ )?/, '')}`.slice(0, 300), nextCheckAt: null } });
      await this.inbox.admins('admin.card.dispute', {
        subject: `dispute-refused:${row.id}`,
        title: `A card dispute could not be filed`,
        body: `${after.note} Check it on the card's page and file it again, or decide it.`,
        link: `/orders/cards/${row.cardId}`,
        mode: row.mode,
      });
      return after;
    }
  }

  /**
   * The decision, once (claimed on the open status): won puts the disputed amount back on the card (a card refund
   * from the float, as the issuer credits it); lost passes the issuer's fee on only when the holder was at fault, and
   * never more than the card holds. The holder is told on the dispute.
   */
  private async settle(row: CardDispute, outcome: 'won' | 'lost', input: { holderAtFault: boolean; feeMinor: bigint; note: string | null; actorId: string | null }) {
    const claimed = await this.prisma.cardDispute.updateMany({
      where: { id: row.id, status: { in: ['open', 'filed'] } },
      data: { status: outcome, decidedAt: new Date(), holderAtFault: outcome === 'lost' && input.holderAtFault, nextCheckAt: null, note: input.note?.slice(0, 500) ?? row.note },
    });
    if (!claimed.count) return this.prisma.cardDispute.findUniqueOrThrow({ where: { id: row.id } });
    const card = await this.prisma.card.findUniqueOrThrow({ where: { id: row.cardId } });
    const base = { cardId: card.issuerCardId ?? '', merchantAmountMinor: null, merchantCurrency: null, merchantCountry: null, mcc: null, declineReason: null, parentId: null, at: new Date() };
    let fee = 0n;
    if (outcome === 'won') {
      await this.cash.applyTransaction(card, { ...base, id: `dispute:${row.id}`, kind: 'refund', status: 'settled', amountMinor: row.amountMinor, merchantName: 'Dispute refund' });
    } else if (input.holderAtFault && input.feeMinor > 0n) {
      const held = (await this.cards.money([card.id], card.mode)).get(card.id)?.balance ?? 0n;
      fee = input.feeMinor < held ? input.feeMinor : held;
      if (fee > 0n) await this.cash.applyTransaction(card, { ...base, id: `dispute_fee:${row.id}`, kind: 'fee', status: 'settled', amountMinor: fee, merchantName: 'Dispute fee' });
    }
    const after = await this.prisma.cardDispute.update({ where: { id: row.id }, data: { feeMinor: fee } });
    const amount = formatMoney(row.amountMinor, 'USD');
    const message =
      outcome === 'won'
        ? `Our card partner decided in your favour: ${amount} is back on your card${card.status === 'terminated' ? ', and from there in your US dollar wallet' : ''}.`
        : `Our card partner decided against this dispute, so the payment stands.${fee > 0n ? ` Their dispute fee of ${formatMoney(fee, 'USD')} was taken from the card, as the payment was found to be yours.` : ''}${input.note ? ` ${input.note}` : ''}`;
    await this.disputes.cardDecided(row.disputeId, outcome === 'won' ? 'card_refunded' : 'card_declined', outcome === 'won' ? row.amountMinor : 0n, message);
    return after;
  }

  /** Finance records the issuer's decision (BitoCard's sandbox has no issuer to make one). */
  async decide(actor: string | null, id: string, input: { outcome: 'won' | 'lost'; holder_at_fault?: boolean; fee?: number; note: string }) {
    const row = await this.prisma.cardDispute.findUnique({ where: { id } });
    if (!row) throw notFound();
    if (row.status !== 'open' && row.status !== 'filed') throw conflict('dispute_decided', 'This card dispute has already been decided.');
    const after = await this.settle(row, input.outcome, { holderAtFault: input.holder_at_fault ?? false, feeMinor: BigInt(input.fee ?? 0), note: input.note.trim(), actorId: actor });
    if (after.decidedAt?.getTime() !== row.decidedAt?.getTime()) {
      await this.audit.record({ actorId: actor, action: 'card.dispute_decided', targetType: 'card', targetId: row.cardId, before: { status: row.status }, after: { dispute: row.id, outcome: input.outcome, holder_at_fault: after.holderAtFault, fee: Number(after.feeMinor), note: input.note.trim() } });
    }
    return this.present(after);
  }

  /** Finance or operations file a dispute again (one the issuer refused, or not yet filed). */
  async fileAgain(actor: string | null, id: string) {
    const row = await this.prisma.cardDispute.findUnique({ where: { id } });
    if (!row) throw notFound();
    if (row.status !== 'open') throw conflict('dispute_filed', row.status === 'filed' ? 'This dispute is already filed.' : 'This card dispute has already been decided.');
    const after = await this.file(row);
    await this.audit.record({ actorId: actor, action: 'card.dispute_filed', targetType: 'card', targetId: row.cardId, before: { status: row.status }, after: { dispute: row.id, status: after.status, note: after.note } });
    return this.present(after);
  }

  async present(row: CardDispute) {
    const dispute = await this.prisma.dispute.findUnique({ where: { id: row.disputeId }, select: { number: true } });
    return presentCardDispute(row, dispute?.number ?? null);
  }

  /** A card's disputes, newest first, for its admin page. */
  async forCard(card: Pick<Card, 'id'>) {
    const rows = await this.prisma.cardDispute.findMany({ where: { cardId: card.id }, orderBy: { createdAt: 'desc' } });
    const numbers = new Map((await this.prisma.dispute.findMany({ where: { id: { in: rows.map(row => row.disputeId) } }, select: { id: true, number: true } })).map(row => [row.id, row.number]));
    return rows.map(row => presentCardDispute(row, numbers.get(row.disputeId) ?? null));
  }

  /** The `cards` job's part: disputes to file again, and filed ones to read back from the issuer. Safe to run twice. */
  async job(now = new Date()) {
    const due = await this.prisma.cardDispute.findMany({ where: { status: { in: ['open', 'filed'] }, nextCheckAt: { lte: now } }, orderBy: { nextCheckAt: 'asc' }, take: 50 });
    const outcome = { filed: 0, decided: 0 };
    for (const row of due) {
      try {
        if (row.status === 'open') {
          if ((await this.file(row)).status !== 'open') outcome.filed += 1;
          continue;
        }
        const card = await this.prisma.card.findUniqueOrThrow({ where: { id: row.cardId } });
        const issuer = this.issuers.byCode(card.issuer);
        if (!issuer || !card.issuerCardId || !row.issuerDisputeId) continue;
        const answer = await issuer.dispute(card.issuerCardId, row.issuerDisputeId);
        if (answer.status === 'filed') {
          await this.prisma.cardDispute.update({ where: { id: row.id }, data: { nextCheckAt: new Date(now.getTime() + checkEveryMs) } });
          continue;
        }
        await this.settle(row, answer.status, { holderAtFault: false, feeMinor: 0n, note: answer.reason, actorId: null });
        outcome.decided += 1;
      } catch (error) {
        this.logger.warn({ err: error, dispute: row.id }, 'Card dispute check failed');
        await this.prisma.cardDispute.update({ where: { id: row.id }, data: { nextCheckAt: new Date(now.getTime() + fileRetryMs) } }).catch(() => undefined);
      }
    }
    return outcome;
  }
}

class DecideCardDisputeDto {
  @IsIn(['won', 'lost']) outcome!: 'won' | 'lost';
  /** Lost because the payment was the holder's own: the issuer's fee is passed on (no more than the card holds). */
  @IsOptional() @IsBoolean() holder_at_fault?: boolean;
  /** The issuer's dispute fee to pass on, in US cents. */
  @IsOptional() @IsInt() @Min(0) @Max(10_000) fee?: number;
  @IsString() @Length(3, 500) note!: string;
}

/** Admin: card disputes on a card's page. Finance records the issuer's decision (after step-up); finance or operations file one again. */
@ApiExcludeController()
@RealmOnly('admin')
@Controller('admin/cards/disputes')
@ProductOnly('bitocard')
export class AdminCardDisputesController {
  constructor(private readonly disputes: CardDisputesService) {}

  @AdminRoles('finance', 'operations')
  @Post(':id/file')
  @HttpCode(HttpStatus.OK)
  file(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string) {
    return this.disputes.fileAgain(adminId(caller), id);
  }

  @AdminRoles('finance')
  @StepUp()
  @Post(':id/decide')
  @HttpCode(HttpStatus.OK)
  decide(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: DecideCardDisputeDto) {
    return this.disputes.decide(adminId(caller), id, body);
  }
}
