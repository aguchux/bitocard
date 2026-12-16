import { randomUUID } from 'node:crypto';
import { HttpStatus, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { CustomerWalletsService } from '../checkout/customer-wallets.js';
import { StoreSellers } from '../checkout/store-sellers.js';
import { ApiError } from '../common/errors/api-error.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Card, Cardholder, CardStatus, LedgerMode, Reseller } from '../generated/prisma/client.js';
import { IdentityService } from '../identity/identity.service.js';
import { InboxService } from '../notifications/inbox.service.js';
import { birthDateOf } from '../payments/payments.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { CardIssuers } from './card-issuers.js';
import { CardProgramsService, presentProgram, type ResolvedProgram } from './card-programs.js';
import { CardWebhooksService } from './card-webhooks.js';
import { cardReference, type CardholderInput, type CardIssuer, type IssuerCard, type IssuerCardholder, IssuerError } from './issuers/issuer.js';

/** Whoever is asking for a card: a store customer in their store's mode, and the seller the card is through. */
export type CardHolderContext = {
  customer: CustomerWithStore;
  mode: LedgerMode;
  seller: Reseller;
  house: boolean;
  country: string;
};

/** Why cards are not offered to this person now. */
export type CardsUnavailable =
  | 'cards_not_enabled'
  | 'store_not_verified'
  | 'store_wallets_off'
  | 'cards_not_offered'
  | 'issuer_not_configured'
  | 'issuer_in_sandbox'
  | 'issuer_adapter_not_built'
  | 'email_not_verified'
  | 'customer_verification_required'
  | 'country_required';

const unavailableText: Record<CardsUnavailable, string> = {
  cards_not_enabled: 'Virtual cards are not available here yet.',
  store_not_verified: 'Virtual cards are not available at this store yet.',
  store_wallets_off: 'Virtual cards need a wallet at this store, and this store has none.',
  cards_not_offered: 'Virtual cards are not offered in your country yet.',
  issuer_not_configured: 'Virtual cards are not available yet. Try again later.',
  issuer_in_sandbox: 'Virtual cards are not available yet. Try again later.',
  issuer_adapter_not_built: 'Virtual cards are not available yet. Try again later.',
  email_not_verified: 'Confirm your email first: enter the code we emailed you.',
  customer_verification_required: 'Verify your identity before getting a card.',
  country_required: 'Choose your country first, on your profile.',
};

const unavailable = (reason: CardsUnavailable) => new ApiError(HttpStatus.FORBIDDEN, 'permission_error', reason, unavailableText[reason]);
const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such card.');
const conflict = (code: string, message: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message);
const issuerBusy = () => new ApiError(HttpStatus.SERVICE_UNAVAILABLE, 'api_error', 'card_issuer_unavailable', 'We could not reach our card partner. Nothing has changed: try again in a moment.');

/** The ledger accounts a card's money is in. */
const moneyKinds = ['card_balance', 'card_authorised', 'card_funding_pending'] as const;
/** Cards that still count towards the holder's limit. */
const openStatuses: CardStatus[] = ['creating', 'active', 'frozen', 'terminating'];
/** Card details may be shown this many times a day per card. */
export const revealsPerDay = 10;
/** A card the issuer has not confirmed this long after asking is looked up by our reference. */
const readBackAfterMs = 30_000;
/** A card the issuer still has no record of this long after asking was never made. */
const neverMadeAfterMs = 30 * 60_000;

export class EnrolInput {
  consent!: boolean;
  date_of_birth?: string;
  id_type!: CardholderInput['idType'];
  id_number!: string;
  address_line1!: string;
  city!: string;
  state?: string;
  postal_code?: string;
}

/**
 * Virtual cards for store customers (phase 2 of docs/BITOCARD_VIRTUAL_CARDS_PLAN.md): who may have one, enrolling the
 * cardholder with the issuer, and each card's life (made, frozen, unfrozen, closed, archived, its details shown).
 * Money onto and off cards, and the card fees, come in phase 3: until then a card can only be closed while empty.
 *
 * Every issuer call follows "unclear is not failed": a definite refusal is recorded at once; anything unclear leaves
 * the card as it was (freeze, unfreeze) or waiting (`creating`, `terminating`) for the `cards` job and the issuer's
 * notifications to read it back by our reference. A card shows as active only once the issuer has confirmed it.
 */
@Injectable()
export class CardsService implements OnModuleInit {
  private readonly logger = new Logger('Cards');

  constructor(
    private readonly prisma: PrismaService,
    private readonly issuers: CardIssuers,
    private readonly programs: CardProgramsService,
    private readonly webhooks: CardWebhooksService,
    private readonly stores: StoreSellers,
    private readonly wallets: CustomerWalletsService,
    private readonly identity: IdentityService,
    private readonly settings: SettingsService,
    private readonly inbox: InboxService,
  ) {}

  onModuleInit() {
    // A card made, closed or expired: read it back from the issuer (the notification only names it).
    const readBack = async (notice: { issuerCardId: string | null; reference: string | null }, issuer: string) => {
      const card = await this.prisma.card.findFirst({
        where: { issuer, OR: [...(notice.issuerCardId ? [{ issuerCardId: notice.issuerCardId }] : []), ...(notice.reference ? [{ reference: notice.reference }] : [])] },
      });
      if (!card) return 'retry' as const;
      await this.readBack(card);
      return 'processed' as const;
    };
    this.webhooks.on('virtualcard.created', readBack);
    this.webhooks.on('virtualcard.terminated', readBack);
    this.webhooks.on('virtualcard.expiration', readBack);
    this.webhooks.on('virtualcard.regularized', readBack);
  }

  /** The customer's store, mode and seller. */
  async context(customer: CustomerWithStore): Promise<CardHolderContext> {
    const house = this.stores.isHouse(customer.store);
    const seller = house ? await this.stores.sellerFor(customer) : await this.prisma.reseller.findUniqueOrThrow({ where: { id: customer.store.resellerId } });
    return { customer, mode: this.stores.mode(customer.store), seller, house, country: customer.country ?? seller.country ?? '' };
  }

  /** Whether cards are offered to this person now, with the issuer and programme to use; else the first reason why not. */
  async availability(context: CardHolderContext): Promise<{ issuer: CardIssuer; program: ResolvedProgram; reason: null } | { issuer: null; program: ResolvedProgram | null; reason: CardsUnavailable }> {
    const no = (reason: CardsUnavailable, program: ResolvedProgram | null = null) => ({ issuer: null, program, reason }) as const;
    if (!context.country) return no('country_required');
    if (context.house) {
      if (!(await this.settings.isOn('virtual_cards', context.seller.id))) return no('cards_not_enabled');
    } else {
      if (!(await this.settings.isOn('reseller_virtual_cards', context.seller.id))) return no('cards_not_enabled');
      if (context.mode === 'live' && (context.seller.status !== 'active' || !context.seller.verifiedAt)) return no('store_not_verified');
      if (!(await this.wallets.enabled(context.seller, context.mode, context.customer.store))) return no('store_wallets_off');
    }
    const chosen = this.issuers.forNew(context.mode);
    if (!chosen.issuer) return no(chosen.unavailable);
    const program = await this.programs.resolve(chosen.issuer.code, context.country, context.mode);
    if (!program?.enabled) return no('cards_not_offered', program);
    if (!context.customer.emailVerifiedAt) return no('email_not_verified', program);
    if (context.mode === 'live' && !(await this.identity.isCustomerVerified(context.seller.id, context.mode, context.customer.id))) return no('customer_verification_required', program);
    return { issuer: chosen.issuer, program, reason: null };
  }

  private async ready(context: CardHolderContext) {
    const offered = await this.availability(context);
    if (!offered.issuer) throw unavailable(offered.reason);
    return offered;
  }

  /** Everything the cards screen needs: whether cards are offered, the fees, the holder's check and their cards. */
  async summary(context: CardHolderContext, { archived = false } = {}) {
    const offered = await this.availability(context);
    const cardholder = await this.cardholderOf(context);
    const where = { mode: context.mode, cardholder: { customerId: context.customer.id } };
    const [cards, archivedCount] = await Promise.all([
      this.prisma.card.findMany({ where: { ...where, ...(archived ? {} : { archivedAt: null }), status: { not: 'failed' } }, orderBy: { createdAt: 'desc' } }),
      this.prisma.card.count({ where: { ...where, archivedAt: { not: null } } }),
    ]);
    const money = await this.money(cards.map(card => card.id), context.mode);
    return {
      object: 'card_summary' as const,
      available: offered.reason === null,
      reason: offered.reason,
      reason_text: offered.reason ? unavailableText[offered.reason] : null,
      program: offered.program ? presentProgram(offered.program) : null,
      cardholder: cardholder ? presentCardholder(cardholder) : null,
      cards: cards.map(card => presentCard(card, money.get(card.id))),
      cards_left: offered.program ? Math.max(0, offered.program.maxCardsPerHolder - cards.filter(card => openStatuses.includes(card.status)).length) : 0,
      archived_count: archivedCount,
    };
  }

  private cardholderOf(context: CardHolderContext) {
    return this.prisma.cardholder.findFirst({ where: { ownerKind: 'customer', customerId: context.customer.id, mode: context.mode }, orderBy: { createdAt: 'desc' } });
  }

  /**
   * Enrols the customer with the issuer. Identity details go straight to the issuer and are never kept: BitoCard
   * keeps only the issuer's cardholder ID, the status and the reason. Live uses the name the identity check verified.
   * Asking again is harmless: an approved or pending holder is returned as it is (pending read again), a refused one
   * can try again with corrected details.
   */
  async enrol(context: CardHolderContext, input: EnrolInput) {
    const { issuer } = await this.ready(context);
    if (input.consent !== true) {
      throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'consent_required', 'Agree to your identity details being shared with our card partner to continue.', 'consent');
    }
    let holder = await this.cardholderOf(context);
    if (holder && holder.issuer === issuer.code && holder.status === 'pending' && holder.issuerCardholderId) holder = await this.refreshHolder(holder);
    if (holder && holder.issuer === issuer.code && (holder.status === 'approved' || (holder.status === 'pending' && holder.issuerCardholderId))) return presentCardholder(holder);
    if (holder?.status === 'suspended') throw conflict('cardholder_suspended', 'Cards are paused on your account. Contact support.');

    const customer = context.customer;
    const dateOfBirth = birthDateOf(input.date_of_birth ?? (customer.birthDate ? customer.birthDate.toISOString().slice(0, 10) : null), true)!;
    const name = context.mode === 'live' ? await this.identity.customerVerifiedName(context.seller.id, context.mode, customer.id) : customer.name;
    const [firstName, ...rest] = (name ?? customer.name ?? '').trim().split(/\s+/);
    if (!firstName || !rest.length) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'name_required', 'Your first and last name are needed: add them on your profile.', 'name');

    const id = randomUUID();
    const reference = cardReference('bc_vch', id);
    const row = holder
      ? await this.prisma.cardholder.update({ where: { id: holder.id }, data: { issuer: issuer.code, reference, status: 'pending', statusReason: null, issuerCardholderId: null, consentedAt: new Date() } })
      : await this.prisma.cardholder.create({
          data: { id, ownerKind: 'customer', customerId: customer.id, resellerId: context.seller.id, issuer: issuer.code, mode: context.mode, status: 'pending', reference, consentedAt: new Date() },
        });
    let answer: IssuerCardholder;
    try {
      answer = await issuer.enrol({
        reference,
        firstName,
        lastName: rest.join(' '),
        email: customer.email,
        phone: customer.phone ?? null,
        dateOfBirth: dateOfBirth.toISOString().slice(0, 10),
        country: context.country,
        address: { line1: input.address_line1, city: input.city, state: input.state ?? null, postalCode: input.postal_code ?? null, country: context.country },
        idType: input.id_type,
        idNumber: input.id_number,
      });
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      // Nothing about the person is kept, so an unclear answer is sent again by the person; issuers return the same
      // cardholder for the same details, so it is never enrolled twice.
      const reason = error.definite ? `Our card partner could not check these details: ${error.message.replace(/^\w+: (\d+ )?/, '')}` : 'We could not reach our card partner. Try again in a moment.';
      const updated = await this.prisma.cardholder.update({ where: { id: row.id }, data: { status: error.definite ? 'rejected' : 'pending', statusReason: reason.slice(0, 300) } });
      return presentCardholder(updated);
    }
    return presentCardholder(await this.applyHolder(row, answer));
  }

  private async refreshHolder(holder: Cardholder) {
    const issuer = this.issuers.byCode(holder.issuer);
    if (!issuer || !holder.issuerCardholderId) return holder;
    try {
      return await this.applyHolder(holder, await issuer.cardholder(holder.issuerCardholderId));
    } catch (error) {
      if (error instanceof IssuerError) return holder;
      throw error;
    }
  }

  private async applyHolder(holder: Cardholder, answer: IssuerCardholder) {
    const updated = await this.prisma.cardholder.update({ where: { id: holder.id }, data: { issuerCardholderId: answer.id, status: answer.status, statusReason: answer.reason?.slice(0, 300) ?? null } });
    if (holder.status !== updated.status && updated.customerId && updated.status !== 'pending') {
      const customer = await this.prisma.customer.findUnique({ where: { id: updated.customerId }, select: { storeId: true } });
      if (customer) {
        await this.inbox.customer({ customerId: updated.customerId, storeId: customer.storeId }, 'customer.card.holder_updated', {
          subject: `${updated.id}:${updated.reference}:${updated.status}`,
          title: updated.status === 'approved' ? 'You can get a virtual card now' : 'We could not approve you for a card',
          body: updated.status === 'approved' ? 'Your details were checked. Get your card from Cards.' : (updated.statusReason ?? 'Check your details and try again.'),
          link: '/account/cards',
          mode: updated.mode,
        });
      }
    }
    return updated;
  }

  /** Makes a new card. Shown only once the issuer confirms it; an unclear answer is read back by our reference. */
  async create(context: CardHolderContext, input: { label?: string }) {
    const { issuer, program } = await this.ready(context);
    let holder = await this.cardholderOf(context);
    if (holder?.status === 'pending') holder = await this.refreshHolder(holder);
    if (!holder || holder.issuer !== issuer.code || holder.status !== 'approved' || !holder.issuerCardholderId) {
      throw conflict(holder?.status === 'pending' ? 'cardholder_pending' : 'cardholder_required', holder?.status === 'pending' ? 'Your details are still being checked. Try again shortly.' : 'Add your details for the card first.');
    }
    const open = await this.prisma.card.count({ where: { cardholderId: holder.id, status: { in: openStatuses } } });
    if (open >= program.maxCardsPerHolder) throw conflict('card_limit_reached', `You can have ${program.maxCardsPerHolder} cards at a time. Close one first.`);

    const id = randomUUID();
    const card = await this.prisma.card.create({
      data: {
        id,
        cardholderId: holder.id,
        resellerId: context.seller.id,
        storeId: context.customer.storeId,
        mode: context.mode,
        issuer: issuer.code,
        reference: cardReference('bc_vc', id),
        status: 'creating',
        brand: program.brand,
        label: input.label?.trim() || null,
      },
    });
    const name = context.mode === 'live' ? await this.identity.customerVerifiedName(context.seller.id, context.mode, context.customer.id) : context.customer.name;
    try {
      const issued = await issuer.createCard({ cardholderId: holder.issuerCardholderId, reference: card.reference, nameOnCard: nameOnCard(name ?? context.customer.name), amountMinor: null });
      return this.present(await this.apply(card, issued));
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      if (error.definite) {
        const failed = await this.apply(card, null, `Our card partner could not make the card: ${error.message.replace(/^\w+: (\d+ )?/, '')}`);
        return this.present(failed);
      }
      this.logger.warn({ card: card.id, err: error.message }, 'Card creation unclear; reading it back later');
      return this.present(card);
    }
  }

  /** The holder's own card, in their mode. */
  private async own(context: CardHolderContext, id: string) {
    const card = await this.prisma.card.findFirst({ where: { id, mode: context.mode, cardholder: { customerId: context.customer.id } } });
    if (!card) throw notFound();
    return card;
  }

  async get(context: CardHolderContext, id: string) {
    let card = await this.own(context, id);
    if (card.status === 'creating' || card.status === 'terminating') card = await this.readBack(card);
    return this.present(card);
  }

  async rename(context: CardHolderContext, id: string, label: string | null) {
    const card = await this.own(context, id);
    return this.present(await this.prisma.card.update({ where: { id: card.id }, data: { label: label?.trim() || null } }));
  }

  /** Frozen at once by the holder; nothing changes if the issuer cannot be reached. */
  async freeze(context: CardHolderContext, id: string) {
    const card = await this.own(context, id);
    if (card.status === 'frozen') return this.present(card);
    if (card.status !== 'active') throw conflict('card_not_active', 'Only an active card can be frozen.');
    const answer = await this.call(card, issuer => issuer.freeze(card.issuerCardId!));
    return this.present(await this.apply(card, { ...answer, status: answer.status === 'active' ? 'frozen' : answer.status }, null, 'holder'));
  }

  async unfreeze(context: CardHolderContext, id: string) {
    const card = await this.own(context, id);
    if (card.status === 'active') return this.present(card);
    if (card.status !== 'frozen') throw conflict('card_not_frozen', 'This card is not frozen.');
    if (card.frozenBy && card.frozenBy !== 'holder') throw conflict('card_frozen_by_bitocard', 'We froze this card. Contact support to have it unfrozen.');
    const answer = await this.call(card, issuer => issuer.unfreeze(card.issuerCardId!));
    return this.present(await this.apply(card, answer));
  }

  /**
   * Closes the card for good. Until loads and unloads arrive (phase 3) only an empty card can be closed; then its
   * balance will be moved to the wallet first. An unclear answer leaves it `terminating` until it is read back.
   */
  async terminate(context: CardHolderContext, id: string) {
    const card = await this.own(context, id);
    if (card.status === 'terminated') return this.present(card);
    if (card.status !== 'active' && card.status !== 'frozen') throw conflict('card_not_active', 'This card cannot be closed now.');
    if (card.frozenBy && card.frozenBy !== 'holder') throw conflict('card_frozen_by_bitocard', 'We froze this card. Contact support to close it.');
    const money = (await this.money([card.id], card.mode)).get(card.id);
    if (money && (money.balance > 0n || money.pending > 0n || money.loading > 0n)) {
      throw conflict('card_has_balance', 'Move the money on this card to your wallet before closing it.');
    }
    const issuer = this.issuers.byCode(card.issuer);
    if (!issuer || !card.issuerCardId) throw issuerBusy();
    try {
      return this.present(await this.apply(card, await issuer.terminate(card.issuerCardId, 'Closed by the cardholder')));
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      if (error.definite) throw conflict('card_not_closed', `Our card partner could not close this card: ${error.message.replace(/^\w+: (\d+ )?/, '')}`);
      return this.present(await this.prisma.card.update({ where: { id: card.id }, data: { status: 'terminating' } }));
    }
  }

  /** Hides a closed, empty card from the holder's list, or shows it again. */
  async archive(context: CardHolderContext, id: string, archived: boolean) {
    const card = await this.own(context, id);
    if (archived && card.status !== 'terminated' && card.status !== 'failed') throw conflict('card_not_closed', 'Only a closed card can be archived.');
    return this.present(await this.prisma.card.update({ where: { id: card.id }, data: { archivedAt: archived ? (card.archivedAt ?? new Date()) : null } }));
  }

  /**
   * The card's details, for the holder's own device: a short-lived token from the issuer (its secure page), never the
   * details through BitoCard's servers (BitoCard's sandbox makes up test details). Each showing is recorded, limited
   * to `revealsPerDay` per card, and the holder is told.
   */
  async reveal(context: CardHolderContext, id: string, viewer: { ipHash: string | null; channel: string }) {
    const card = await this.own(context, id);
    if (card.status !== 'active' && card.status !== 'frozen') throw conflict('card_not_active', 'This card’s details cannot be shown.');
    const shown = await this.prisma.cardReveal.count({ where: { cardId: card.id, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } } });
    if (shown >= revealsPerDay) throw new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'rate_limit_error', 'reveal_limit_reached', `Card details can be shown ${revealsPerDay} times a day. Try again tomorrow.`);
    const token = await this.call(card, issuer => issuer.reveal(card.issuerCardId!));
    const reveal = await this.prisma.cardReveal.create({ data: { cardId: card.id, viewerKind: 'customer', viewerId: context.customer.id, channel: viewer.channel, ipHash: viewer.ipHash } });
    await this.inbox.customer({ customerId: context.customer.id, storeId: context.customer.storeId }, 'customer.security.card_revealed', {
      subject: reveal.id,
      title: `Card •••• ${card.last4} details shown`,
      body: 'Your virtual card’s details were just shown. If this was not you, freeze the card and change your password.',
      link: `/account/cards/${card.id}`,
      mode: card.mode,
    });
    return {
      object: 'card_reveal' as const,
      card_id: card.id,
      ...(token.kind === 'secure_view_url'
        ? { kind: token.kind, url: token.url }
        : { kind: token.kind, number: token.number, cvv: token.cvv, exp_month: token.expMonth, exp_year: token.expYear }),
      expires_at: token.expiresAt.toISOString(),
    };
  }

  /** The `cards` job: cards and holders waiting on the issuer are read back. Safe to run twice. */
  async job(now = new Date()) {
    const cards = await this.prisma.card.findMany({
      where: { status: { in: ['creating', 'terminating'] }, updatedAt: { lte: new Date(now.getTime() - readBackAfterMs) } },
      orderBy: { updatedAt: 'asc' },
      take: 50,
    });
    const outcome = { cards: 0, ready: 0, failed: 0, closed: 0, holders: 0 };
    for (const card of cards) {
      const after = await this.readBack(card, now).catch(error => {
        this.logger.error({ err: error, card: card.id }, 'Card read-back failed');
        return card;
      });
      outcome.cards += 1;
      if (after.status === 'active' && card.status === 'creating') outcome.ready += 1;
      if (after.status === 'failed') outcome.failed += 1;
      if (after.status === 'terminated' && card.status === 'terminating') outcome.closed += 1;
    }
    const holders = await this.prisma.cardholder.findMany({ where: { status: 'pending', issuerCardholderId: { not: null }, updatedAt: { lte: new Date(now.getTime() - readBackAfterMs) } }, take: 50 });
    for (const holder of holders) {
      const after = await this.refreshHolder(holder);
      if (after.status !== 'pending') outcome.holders += 1;
      else await this.prisma.cardholder.update({ where: { id: holder.id }, data: { updatedAt: new Date() } });
    }
    return outcome;
  }

  /** Reads a waiting card back from its issuer (by its ID, else our reference) and applies what the issuer says. */
  async readBack(card: Card, now = new Date()) {
    const issuer = this.issuers.byCode(card.issuer);
    if (!issuer) return card;
    let answer: IssuerCard | null;
    try {
      answer = card.issuerCardId ? await issuer.card(card.issuerCardId) : await issuer.findCardByReference(card.reference);
    } catch (error) {
      if (error instanceof IssuerError) return this.prisma.card.update({ where: { id: card.id }, data: { updatedAt: new Date() } });
      throw error;
    }
    if (!answer) {
      if (card.status === 'creating' && card.createdAt.getTime() < now.getTime() - neverMadeAfterMs) return this.apply(card, null, 'Our card partner never made this card.');
      return this.prisma.card.update({ where: { id: card.id }, data: { updatedAt: new Date() } });
    }
    return this.apply(card, answer);
  }

  /** Calls the issuer for an instant change: refused, or unclear (nothing changed), become clear errors. */
  private async call<T>(card: Card, run: (issuer: CardIssuer) => Promise<T>): Promise<T> {
    const issuer = this.issuers.byCode(card.issuer);
    if (!issuer || !card.issuerCardId) throw issuerBusy();
    try {
      return await run(issuer);
    } catch (error) {
      if (!(error instanceof IssuerError)) throw error;
      if (error.definite) throw conflict('card_change_refused', `Our card partner refused: ${error.message.replace(/^\w+: (\d+ )?/, '')}`);
      throw issuerBusy();
    }
  }

  /** Records what the issuer says about a card (or that it failed), and tells the holder when it is ready, failed or closed. */
  private async apply(card: Card, answer: IssuerCard | null, failure: string | null = null, frozenBy: string | null = null) {
    const status: CardStatus = answer ? answer.status : 'failed';
    const updated = await this.prisma.card.update({
      where: { id: card.id },
      data: {
        status,
        statusReason: (answer?.reason ?? failure)?.slice(0, 300) ?? null,
        ...(answer
          ? { issuerCardId: answer.id, brand: answer.brand ?? card.brand, last4: answer.last4 ?? card.last4, expMonth: answer.expMonth ?? card.expMonth, expYear: answer.expYear ?? card.expYear }
          : {}),
        frozenBy: status === 'frozen' ? (frozenBy ?? card.frozenBy ?? 'issuer') : null,
        ...(status === 'terminated' && !card.terminatedAt ? { terminatedAt: new Date() } : {}),
      },
    });
    if (updated.status !== card.status) await this.tell(card, updated);
    return updated;
  }

  private async tell(before: Card, card: Card) {
    const holder = await this.prisma.cardholder.findUnique({ where: { id: card.cardholderId }, select: { customerId: true, customer: { select: { storeId: true } } } });
    if (!holder?.customerId || !holder.customer) return;
    const to = { customerId: holder.customerId, storeId: holder.customer.storeId };
    const name = `•••• ${card.last4 ?? ''}`.trim();
    const link = `/account/cards/${card.id}`;
    if (card.status === 'active' && before.status === 'creating') {
      await this.inbox.customer(to, 'customer.card.ready', { subject: `${card.id}:ready`, title: `Your virtual card ${name} is ready`, body: 'Add money to it from your wallet to start spending.', link, mode: card.mode });
    } else if (card.status === 'failed') {
      await this.inbox.customer(to, 'customer.card.failed', { subject: `${card.id}:failed`, title: 'Your virtual card could not be made', body: card.statusReason ?? 'Try again, or contact support.', link: '/account/cards', mode: card.mode });
    } else if (card.status === 'frozen' && card.frozenBy !== 'holder') {
      await this.inbox.customer(to, 'customer.card.frozen', { subject: `${card.id}:frozen:${card.updatedAt.toISOString()}`, title: `Card ${name} frozen`, body: card.statusReason ?? 'Contact support to find out why.', link, mode: card.mode });
    } else if (card.status === 'terminated') {
      await this.inbox.customer(to, 'customer.card.terminated', { subject: `${card.id}:terminated`, title: `Card ${name} closed`, body: card.statusReason ?? 'This card can no longer be used.', link, mode: card.mode });
    }
  }

  /** Each card's money in the ledger (US cents): spendable, held by payments, and being loaded. */
  async money(cardIds: string[], mode: LedgerMode) {
    const rows = cardIds.length
      ? await this.prisma.ledgerAccount.findMany({ where: { mode, currency: 'USD', kind: { in: [...moneyKinds] }, ownerKey: { in: cardIds.map(id => `card:${id}`) } }, select: { kind: true, ownerKey: true, balanceMinor: true } })
      : [];
    const out = new Map<string, { balance: bigint; pending: bigint; loading: bigint }>();
    for (const id of cardIds) out.set(id, { balance: 0n, pending: 0n, loading: 0n });
    for (const row of rows) {
      const entry = out.get(row.ownerKey.slice('card:'.length))!;
      if (row.kind === 'card_balance') entry.balance = row.balanceMinor;
      else if (row.kind === 'card_authorised') entry.pending = row.balanceMinor;
      else entry.loading = row.balanceMinor;
    }
    return out;
  }

  private async present(card: Card) {
    return presentCard(card, (await this.money([card.id], card.mode)).get(card.id));
  }
}

/** The name embossed (printed) on the card: letters and spaces, capitals, at most 26 characters (the card networks' limit). */
export function nameOnCard(name: string) {
  return (
    name
      .normalize('NFKD')
      .replace(/[^A-Za-z\s'-]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase()
      .slice(0, 26)
      .trim() || 'CARDHOLDER'
  );
}

export function presentCardholder(holder: Cardholder) {
  return {
    object: 'cardholder' as const,
    id: holder.id,
    status: holder.status,
    status_reason: holder.statusReason,
    // A pending holder with no answer from the issuer may send their details again.
    can_retry: holder.status === 'rejected' || (holder.status === 'pending' && !holder.issuerCardholderId),
    created_at: holder.createdAt.toISOString(),
  };
}

export function presentCard(card: Card, money: { balance: bigint; pending: bigint; loading: bigint } = { balance: 0n, pending: 0n, loading: 0n }) {
  const empty = money.balance === 0n && money.pending === 0n && money.loading === 0n;
  const byHolder = !card.frozenBy || card.frozenBy === 'holder';
  return {
    object: 'card' as const,
    id: card.id,
    status: card.status,
    status_reason: card.statusReason,
    brand: card.brand,
    last4: card.last4,
    exp_month: card.expMonth,
    exp_year: card.expYear,
    label: card.label,
    currency: card.currency,
    balance: Number(money.balance),
    pending: Number(money.pending),
    loading: Number(money.loading),
    frozen_by: card.status === 'frozen' ? (card.frozenBy === 'holder' ? 'you' : 'bitocard') : null,
    can_freeze: card.status === 'active',
    can_unfreeze: card.status === 'frozen' && byHolder,
    can_reveal: card.status === 'active' || card.status === 'frozen',
    can_terminate: (card.status === 'active' || card.status === 'frozen') && byHolder && empty,
    can_archive: (card.status === 'terminated' || card.status === 'failed') && !card.archivedAt,
    archived: Boolean(card.archivedAt),
    created_at: card.createdAt.toISOString(),
    terminated_at: card.terminatedAt?.toISOString() ?? null,
  };
}
