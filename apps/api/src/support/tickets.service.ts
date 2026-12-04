import { inStoreOrAccount } from '../stores/store-scope.js';
import { HttpStatus, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { houseRootId, HouseService } from '../checkout/house.service.js';
import { StoreSellers } from '../checkout/store-sellers.js';
import { ApiError } from '../common/errors/api-error.js';
import type { CustomerWithStore } from '../customers/customers.service.js';
import { PrismaService } from '../database/prisma.service.js';
import { asUuid, customerIdsMatching, like, referenceNumber, resellerIdsMatching, searchWords, userIdsMatching } from '../database/search.js';
import type { LedgerMode, Prisma, SupportBot, SupportTicket, SupportTicketMessage } from '../generated/prisma/client.js';
import type { Tx } from '../ledger/ledger.service.js';
import { InboxService } from '../notifications/inbox.service.js';
import { EventsService } from '../webhooks/events.service.js';
import type { EventType } from '../webhooks/events.js';
import { helenId, helenName, mentionsHelen } from '../helen/prompt.js';
import { bodyColumns, type MessageBody, textOf } from './rich-text.js';

export const ticketCategories = ['order', 'payment', 'account', 'product', 'technical', 'other'] as const;
export const ticketStatuses = ['open', 'pending', 'resolved'] as const;
export const ticketQueues = ['reseller', 'bitocard'] as const;
export const ticketPriorities = ['low', 'normal', 'high', 'urgent'] as const;
export const ticketVisibilities = ['all', 'staff'] as const;
export const ticketSources = ['form', 'api', 'chat', 'bot', 'staff'] as const;
/** BitoCard's teams a ticket can be handed to (admin roles). */
export const ticketTeams = ['support', 'operations', 'finance'] as const;
export type TicketTeam = (typeof ticketTeams)[number];

export type TicketCategory = (typeof ticketCategories)[number];
export type TicketStatus = (typeof ticketStatuses)[number];
export type TicketQueue = (typeof ticketQueues)[number];
export type TicketPriority = (typeof ticketPriorities)[number];
export type TicketVisibility = (typeof ticketVisibilities)[number];
export type TicketSource = (typeof ticketSources)[number];
type Audience = 'customer' | 'reseller' | 'admin';
type TicketWithMessages = SupportTicket & { messages: SupportTicketMessage[] };
type TicketEvent = Extract<EventType, `support_ticket.${string}`>;
export type TicketAuthor = { kind: 'customer' | 'reseller' | 'bitocard' | 'bot' | 'system'; id: string | null; name: string | null; avatar?: string | null };

/** At most this many unresolved tickets per customer, so a store's queue cannot be flooded. */
export const maxOpenCustomerTickets = 10;

const notFound = () => new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such ticket.');
const conflict = (code: string, message: string, param?: string) => new ApiError(HttpStatus.CONFLICT, 'conflict_error', code, message, param);
const invalid = (code: string, message: string, param?: string) => new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', code, message, param);

export const ticketReference = (number: number) => `T-${String(number).padStart(6, '0')}`;
const system: TicketAuthor = { kind: 'system', id: null, name: null };

/**
 * Who reads a message. The requester reads only what is meant for everyone. Staff notes on a customer's ticket are for
 * the store and BitoCard; on a reseller's own ticket they are BitoCard's alone.
 */
function visibleTo(ticket: SupportTicket, audience: Audience) {
  return (message: SupportTicketMessage) => {
    if (message.draft && audience === 'customer') return false;
    // BitoCard's own: messages to and from Helen, and her drafts.
    if (message.visibility === 'bitocard') return audience === 'admin';
    if (message.visibility === 'all') return true;
    if (audience === 'admin') return true;
    return audience === 'reseller' && ticket.requester === 'customer';
  };
}

function presentMessage(message: SupportTicketMessage, audience: Audience) {
  return {
    id: message.id,
    author: message.author,
    // Customers see who answered by role (and a bot by its name), never staff names.
    author_name: audience === 'customer' && message.author !== 'customer' && message.author !== 'bot' ? null : message.authorName,
    author_avatar_url: message.author === 'bot' ? message.authorAvatarUrl : null,
    visibility: message.visibility,
    body: message.body,
    body_html: message.bodyHtml,
    ...(audience === 'customer' ? {} : { draft: message.draft }),
    created_at: message.createdAt.toISOString(),
  };
}

/** A ticket as each party sees it. Customers see its state and the messages meant for them, never staff notes. */
export function presentTicket(ticket: TicketWithMessages, audience: Audience) {
  const messages = ticket.messages.filter(visibleTo(ticket, audience)).map(message => presentMessage(message, audience));
  if (audience === 'customer') {
    return {
      object: 'support_ticket' as const,
      id: ticket.id,
      reference: ticketReference(ticket.number),
      status: ticket.status as TicketStatus,
      category: ticket.category as TicketCategory,
      subject: ticket.subject,
      checkout_id: ticket.checkoutId,
      created_at: ticket.createdAt.toISOString(),
      updated_at: ticket.updatedAt.toISOString(),
      resolved_at: ticket.resolvedAt?.toISOString() ?? null,
      messages,
    };
  }
  return {
    object: 'support_ticket' as const,
    id: ticket.id,
    reference: ticketReference(ticket.number),
    mode: ticket.mode,
    requester: ticket.requester as 'customer' | 'reseller',
    queue: ticket.queue as TicketQueue,
    status: ticket.status as TicketStatus,
    category: ticket.category as TicketCategory,
    priority: ticket.priority as TicketPriority,
    subject: ticket.subject,
    source: ticket.source as TicketSource,
    store_id: ticket.storeId,
    customer_id: ticket.customerId,
    customer_reference: ticket.customerReference,
    order_id: ticket.orderId,
    checkout_id: ticket.checkoutId,
    // An admin assignee is BitoCard's business: resellers see only their own team's.
    assignee_id: audience === 'reseller' && ticket.queue === 'bitocard' ? null : ticket.assigneeId,
    // Each side sees only its own people: BitoCard its admins, the reseller its team.
    tagged_ids: audience === 'admin' ? ticket.taggedAdminIds : ticket.taggedMemberIds,
    escalated_at: ticket.escalatedAt?.toISOString() ?? null,
    resolved_at: ticket.resolvedAt?.toISOString() ?? null,
    last_message_at: ticket.lastMessageAt.toISOString(),
    created_at: ticket.createdAt.toISOString(),
    updated_at: ticket.updatedAt.toISOString(),
    ...(audience === 'admin'
      ? { teams: ticket.teams as TicketTeam[], opened_by_id: ticket.openedById, reseller_id: ticket.resellerId, github_issue: ticket.githubIssueNumber ? { number: ticket.githubIssueNumber, url: ticket.githubIssueUrl, state: ticket.githubIssueState } : null }
      : {}),
    messages,
  };
}

/** A ticket in a list and in its events: no messages. */
export function presentTicketSummary(ticket: SupportTicket, audience: Exclude<Audience, 'customer'>) {
  const presented: Partial<ReturnType<typeof presentTicket>> = presentTicket({ ...ticket, messages: [] }, audience);
  delete presented.messages;
  return presented;
}

export function presentCustomerTicketSummary(ticket: SupportTicket) {
  const presented: Partial<ReturnType<typeof presentTicket>> = presentTicket({ ...ticket, messages: [] }, 'customer');
  delete presented.messages;
  return presented;
}

type Page = { limit?: number; starting_after?: string };

/**
 * Support tickets. A store customer asks their store; the store answers, resolves, or passes the ticket to BitoCard. A
 * reseller's own questions go to BitoCard. At BitoCard's own store, BitoCard is the store. `status` says whose turn it
 * is: `open` (whoever answers), `pending` (the requester); a requester's reply reopens a resolved ticket.
 */
@Injectable()
export class TicketsService {
  /** Set by the assistants: told when a requester opens a ticket or writes on one. */
  private requesterListener: ((ticket: SupportTicket) => void) | null = null;

  onRequesterMessage(listener: (ticket: SupportTicket) => void) {
    this.requesterListener = listener;
  }

  /** Set by Helen: told when an admin asks her with @Helen on a ticket. */
  private helenListener: ((ticketId: string, asker: TicketAuthor, question: string) => void) | null = null;

  onHelenMention(listener: (ticketId: string, asker: TicketAuthor, question: string) => void) {
    this.helenListener = listener;
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly sellers: StoreSellers,
    private readonly house: HouseService,
    private readonly inbox: InboxService,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  private load(where: Prisma.SupportTicketWhereInput) {
    return this.prisma.supportTicket.findFirst({ where, include: { messages: { orderBy: { createdAt: 'asc' } } } });
  }

  // -- Store customers ---------------------------------------------------------------------------------------------

  /** A customer asks their store (bitocard.com: BitoCard). Optionally about one of their orders. */
  async openForCustomer(customer: CustomerWithStore, input: { subject: string; category: TicketCategory; message: MessageBody; checkout_id?: string }, source: TicketSource = 'form', author?: TicketAuthor) {
    const checkout = input.checkout_id ? await this.prisma.checkout.findUnique({ where: { id: input.checkout_id } }) : null;
    if (input.checkout_id && (!checkout || checkout.customerId !== customer.id)) throw invalid('parameter_invalid', 'Choose one of your orders.', 'checkout_id');
    const open = await this.prisma.supportTicket.count({ where: { customerId: customer.id, status: { not: 'resolved' } } });
    if (open >= maxOpenCustomerTickets) throw conflict('too_many_tickets', `You have ${open} tickets still open. Reply on one of them, or wait for an answer, before opening another.`);
    const house = customer.store.reseller.house;
    const resellerId = checkout?.resellerId ?? (house ? (customer.country ? (await this.house.resellerFor(customer.country)).id : houseRootId) : customer.store.resellerId);
    const ticket = await this.create(
      {
        resellerId,
        mode: checkout?.mode ?? this.sellers.mode(customer.store),
        requester: 'customer',
        // At BitoCard's own store, BitoCard is the store.
        queue: house ? 'bitocard' : 'reseller',
        category: input.category,
        subject: input.subject,
        storeId: customer.storeId,
        customerId: customer.id,
        orderId: checkout?.orderId ?? null,
        checkoutId: checkout?.id ?? null,
        source,
      },
      author ?? { kind: 'customer', id: customer.id, name: customer.name },
      input.message,
    );
    if (house) await this.tellAdmins(ticket, 'admin.support.ticket_created', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    else await this.tellReseller(ticket, 'support.ticket_created', 'A customer opened a support ticket', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    this.requesterListener?.(ticket);
    return presentTicket(ticket, 'customer');
  }

  async listForCustomer(customer: CustomerWithStore, page: Page & { status?: TicketStatus }) {
    const limit = page.limit ?? 25;
    const rows = await this.prisma.supportTicket.findMany({
      where: { customerId: customer.id, status: page.status },
      orderBy: [{ lastMessageAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(page.starting_after ? { cursor: { id: page.starting_after }, skip: 1 } : {}),
    });
    return { object: 'list' as const, data: rows.slice(0, limit).map(presentCustomerTicketSummary), has_more: rows.length > limit };
  }

  async getForCustomer(customer: CustomerWithStore, id: string) {
    const ticket = await this.load({ id, customerId: customer.id });
    if (!ticket) throw notFound();
    return presentTicket(ticket, 'customer');
  }

  /** The customer replies: it is the store's (or BitoCard's) turn again, and a resolved ticket reopens. */
  async replyAsCustomer(customer: CustomerWithStore, id: string, body: MessageBody) {
    const ticket = await this.load({ id, customerId: customer.id });
    if (!ticket) throw notFound();
    await this.requesterReplied(ticket, { kind: 'customer', id: customer.id, name: customer.name }, body);
    return presentTicket((await this.load({ id }))!, 'customer');
  }

  /** The customer is satisfied: the ticket is resolved. */
  async closeAsCustomer(customer: CustomerWithStore, id: string) {
    const ticket = await this.load({ id, customerId: customer.id });
    if (!ticket) throw notFound();
    if (ticket.status !== 'resolved') {
      await this.transition(id, { status: { not: 'resolved' } }, { status: 'resolved', resolvedAt: new Date() }, ['support_ticket.updated'], { author: system, body: 'The customer closed this ticket.', visibility: 'all' });
    }
    return presentTicket((await this.load({ id }))!, 'customer');
  }

  // -- Resellers ---------------------------------------------------------------------------------------------------

  /**
   * The reseller opens a ticket: their own question to BitoCard (`requester: reseller`), or one for a customer on their
   * own systems to track (`requester: customer`, with their reference), which they answer and can pass to BitoCard.
   */
  async openForReseller(
    resellerId: string,
    mode: LedgerMode,
    author: TicketAuthor,
    input: {
      requester: 'reseller' | 'customer';
      subject: string;
      category: TicketCategory;
      message: MessageBody;
      order_id?: string;
      customer_reference?: string;
      customer_id?: string;
      priority?: TicketPriority;
      assignee_id?: string | null;
      tagged_ids?: string[];
    },
    source: TicketSource,
  ) {
    const own = input.requester === 'reseller';
    const order = input.order_id ? await this.prisma.order.findFirst({ where: { id: input.order_id, resellerId, mode } }) : null;
    if (input.order_id && !order) throw invalid('parameter_invalid', 'No such order in this account and mode.', 'order_id');
    if (own && input.customer_reference) throw invalid('parameter_invalid', 'A customer reference is only for your customers’ tickets.', 'customer_reference');
    if (own && input.customer_id) throw invalid('parameter_invalid', 'A customer is only for your customers’ tickets.', 'customer_id');
    if (own && (input.assignee_id || input.tagged_ids?.length)) throw invalid('parameter_invalid', 'BitoCard answers your own tickets: tag your team on your customers’ tickets.', input.assignee_id ? 'assignee_id' : 'tagged_ids');
    // A customer of one of the reseller's stores, in this mode (a sandbox store's customers are sandbox customers).
    const storeCustomer = input.customer_id
      ? await this.prisma.customer.findFirst({ where: { id: input.customer_id, deletedAt: null, store: { resellerId } }, include: { store: { include: { reseller: { select: { house: true } } } } } })
      : null;
    if (input.customer_id && (!storeCustomer || this.sellers.mode(storeCustomer.store) !== mode)) throw invalid('parameter_invalid', 'Choose one of your stores’ customers in this mode.', 'customer_id');
    if (input.assignee_id) await this.requireMember(resellerId, input.assignee_id, 'assignee_id');
    const tagged = await this.members(resellerId, input.tagged_ids);
    const checkout = order?.customerId ? await this.prisma.checkout.findFirst({ where: { orderId: order.id } }) : null;
    const ticket = await this.create(
      {
        resellerId,
        mode,
        requester: input.requester,
        queue: own ? 'bitocard' : 'reseller',
        category: input.category,
        priority: input.priority ?? 'normal',
        subject: input.subject,
        userId: own ? author.id : null,
        customerReference: own ? null : (input.customer_reference ?? order?.customerReference ?? null),
        customerId: storeCustomer?.id ?? checkout?.customerId ?? null,
        storeId: storeCustomer?.storeId ?? checkout?.storeId ?? null,
        checkoutId: checkout?.id ?? null,
        orderId: order?.id ?? null,
        // Opened by the store for a customer of theirs (a call, WhatsApp): the customer reads and answers it.
        source: storeCustomer && source === 'form' ? 'staff' : source,
        assigneeId: own ? null : (input.assignee_id ?? null),
        taggedMemberIds: tagged,
      },
      author,
      input.message,
      'all',
    );
    if (own) {
      await this.tellAdmins(ticket, 'admin.support.ticket_created', `${ticketReference(ticket.number)}: ${ticket.subject}`);
      this.requesterListener?.(ticket);
    }
    if (storeCustomer) await this.tellCustomer(ticket, 'customer.support.ticket_replied', 'We opened a support ticket for you');
    await this.tellMembers(ticket, { userIds: [...tagged, ...(input.assignee_id ? [input.assignee_id] : [])] }, author.id);
    return presentTicket(ticket, 'reseller');
  }

  /**
   * Customers of the reseller's stores in this mode to open a ticket for, found as they type (name, email or phone; two
   * characters at least). At most 10.
   */
  async findStoreCustomers(resellerId: string, mode: LedgerMode, words: string) {
    const q = searchWords(words);
    if (!q || q.length < 2) return { object: 'list' as const, data: [] };
    const customers = await this.prisma.customer.findMany({
      where: { deletedAt: null, store: { resellerId }, OR: [{ email: like(q) }, { name: like(q) }, { phone: like(q) }] },
      include: { store: { include: { reseller: { select: { house: true } } } } },
      orderBy: [{ lastSignInAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
      take: 30,
    });
    return {
      object: 'list' as const,
      data: customers
        .filter(customer => this.sellers.mode(customer.store) === mode)
        .slice(0, 10)
        .map(customer => ({ object: 'customer' as const, kind: 'customer' as const, id: customer.id, name: customer.name, email: customer.email, phone: customer.phone, country: customer.country, status: customer.status, store: { id: customer.store.id, name: customer.store.name, reseller_name: null } })),
    };
  }

  /** The reseller's team, to assign and tag on tickets. */
  async teamMembers(resellerId: string) {
    const members = await this.prisma.resellerMember.findMany({ where: { resellerId, user: { status: 'active' } }, include: { user: { select: { id: true, name: true, email: true } } }, orderBy: { createdAt: 'asc' } });
    return { object: 'list' as const, data: members.map(member => ({ object: 'team_member' as const, id: member.user.id, name: member.user.name, email: member.user.email, roles: [member.role as string] })) };
  }

  private async requireMember(resellerId: string, userId: string, param: string) {
    const member = await this.prisma.resellerMember.findFirst({ where: { resellerId, userId } });
    if (!member) throw invalid('parameter_invalid', 'Choose a member of your team.', param);
  }

  /** The team members given, each one checked to be on the reseller's team (no repeats). */
  private async members(resellerId: string, ids: readonly string[] | undefined) {
    const unique = [...new Set(ids ?? [])];
    if (!unique.length) return [];
    const found = await this.prisma.resellerMember.findMany({ where: { resellerId, userId: { in: unique } }, select: { userId: true } });
    if (found.length !== unique.length) throw invalid('parameter_invalid', 'Tag only members of your team.', 'tagged_ids');
    return unique;
  }

  /** The reseller's team members a ticket was just handed to are told (never the person who did it). */
  private tellMembers(ticket: SupportTicket, to: { userIds: readonly string[] }, actorId: string | null) {
    const userIds = [...new Set(to.userIds)].filter(id => id !== actorId);
    if (!userIds.length) return Promise.resolve();
    return this.inbox.membersTagged(ticket.resellerId, 'support.ticket_assigned', { subject: `${ticket.id}:${Date.now()}`, title: 'A support ticket was handed to you', body: `${ticketReference(ticket.number)}: ${ticket.subject}`, link: `/support/${ticket.id}`, mode: ticket.mode }, userIds);
  }

  async listForReseller(resellerId: string, mode: LedgerMode, filter: Page & { status?: TicketStatus; queue?: TicketQueue; requester?: 'customer' | 'reseller'; q?: string; assigned?: 'me' }, storeId?: string, me?: string) {
    const q = searchWords(filter.q);
    const mine: Prisma.SupportTicketWhereInput[] = filter.assigned === 'me' && me ? [{ queue: 'reseller', OR: [{ assigneeId: me }, { taggedMemberIds: { has: me } }] }] : [];
    return this.page({ AND: [{ resellerId, mode, status: filter.status, queue: filter.queue, requester: filter.requester, ...inStoreOrAccount(storeId) }, ...mine, ...(q ? [await this.matching(q, resellerId)] : [])] }, filter, 'reseller');
  }

  /**
   * Tickets matching what was typed: the reference (`T-000123`), the subject, the reseller's customer reference, or the
   * customer's or team member's name, email or phone (and, for BitoCard, the business).
   */
  private async matching(q: string, resellerId?: string): Promise<Prisma.SupportTicketWhereInput> {
    const number = referenceNumber(q, 'T');
    return {
      OR: [
        ...(number !== undefined ? [{ number }] : []),
        ...(asUuid(q) ? [{ id: asUuid(q) }, { orderId: asUuid(q) }, { customerId: asUuid(q) }] : []),
        { subject: like(q) },
        { customerReference: like(q) },
        { customerId: { in: await customerIdsMatching(this.prisma, q, resellerId) } },
        { userId: { in: await userIdsMatching(this.prisma, q, 'reseller') } },
        ...(resellerId ? [] : [{ resellerId: { in: await resellerIdsMatching(this.prisma, q) } }]),
      ],
    };
  }

  async getForReseller(resellerId: string, mode: LedgerMode, id: string) {
    return presentTicket(await this.owned(resellerId, mode, id), 'reseller');
  }

  private async owned(resellerId: string, mode: LedgerMode, id: string) {
    const ticket = await this.load({ id, resellerId, mode });
    if (!ticket) throw notFound();
    return ticket;
  }

  /**
   * The reseller writes. On their own ticket they are the requester (BitoCard's turn next). On a customer's ticket they
   * answer (`all`, the customer's turn next while the ticket is theirs) or add a note for their team and BitoCard
   * (`staff`).
   */
  async replyAsReseller(resellerId: string, mode: LedgerMode, id: string, author: TicketAuthor, input: { body: MessageBody; visibility?: TicketVisibility }) {
    const ticket = await this.owned(resellerId, mode, id);
    const visibility = input.visibility ?? 'all';
    if (ticket.requester === 'reseller') {
      if (visibility === 'staff') throw invalid('parameter_invalid', 'Staff notes are for your customers’ tickets.', 'visibility');
      await this.requesterReplied(ticket, author, input.body);
      return presentTicket((await this.load({ id }))!, 'reseller');
    }
    if (ticket.status === 'resolved') throw conflict('ticket_resolved', 'This ticket is resolved. It reopens when the customer replies.');
    await this.staffReplied(ticket, author, input.body, visibility, ticket.queue === 'reseller');
    if (visibility === 'all') await this.tellCustomer(ticket, 'customer.support.ticket_replied', 'The store replied to your ticket');
    if (ticket.queue === 'bitocard') await this.tellAdmins(ticket, 'admin.support.ticket_replied', `The store wrote on ${ticketReference(ticket.number)}`);
    return presentTicket((await this.load({ id }))!, 'reseller');
  }

  /** The reseller passes a customer's ticket to BitoCard, with a note for BitoCard on what they found. */
  async escalate(resellerId: string, mode: LedgerMode, id: string, author: TicketAuthor, input: { note: MessageBody }) {
    const ticket = await this.owned(resellerId, mode, id);
    if (ticket.requester !== 'customer' || ticket.queue !== 'reseller') throw conflict('ticket_not_yours', 'Only a customer’s ticket you are answering can be passed to BitoCard.');
    const claimed = await this.transition(
      id,
      { queue: 'reseller', status: { not: 'resolved' } },
      { queue: 'bitocard', status: 'open', escalatedAt: new Date(), assigneeId: null },
      ['support_ticket.updated'],
      { author, body: input.note, visibility: 'staff' },
    );
    if (!claimed) throw conflict('ticket_not_yours', 'Only an unresolved ticket you are answering can be passed to BitoCard.');
    const after = (await this.load({ id }))!;
    await this.tellAdmins(after, 'admin.support.ticket_created', `Passed by the store: ${ticketReference(after.number)}: ${after.subject}`);
    return presentTicket(after, 'reseller');
  }

  /** The reseller resolves a ticket they answer, or their own ticket to BitoCard once they have their answer. */
  async resolveAsReseller(resellerId: string, mode: LedgerMode, id: string, author: TicketAuthor, input: { note?: MessageBody }) {
    const ticket = await this.owned(resellerId, mode, id);
    if (ticket.requester === 'customer' && ticket.queue !== 'reseller') throw conflict('ticket_not_yours', 'BitoCard is answering this ticket: it resolves it.');
    const message = input.note && textOf(input.note).trim() ? { author, body: input.note, visibility: 'all' as const } : undefined;
    const claimed = await this.transition(id, { status: { not: 'resolved' } }, { status: 'resolved', resolvedAt: new Date() }, ['support_ticket.updated'], message);
    if (!claimed) throw conflict('ticket_resolved', 'This ticket is already resolved.');
    const after = (await this.load({ id }))!;
    if (after.requester === 'customer') await this.tellCustomer(after, 'customer.support.ticket_resolved', 'Your support ticket is resolved');
    return presentTicket(after, 'reseller');
  }

  /** Priority, the team member it is assigned to and the team members tagged (customers' tickets the reseller answers); the newly handed are told. */
  async updateAsReseller(resellerId: string, mode: LedgerMode, id: string, input: { priority?: TicketPriority; assignee_id?: string | null; tagged_ids?: string[] }, actorId: string | null = null) {
    const ticket = await this.owned(resellerId, mode, id);
    if (ticket.requester !== 'customer' || ticket.queue !== 'reseller') throw conflict('ticket_not_yours', 'Only customers’ tickets you are answering can be assigned or prioritised.');
    if (input.assignee_id) await this.requireMember(resellerId, input.assignee_id, 'assignee_id');
    const tagged = input.tagged_ids ? await this.members(resellerId, input.tagged_ids) : undefined;
    await this.prisma.supportTicket.update({ where: { id }, data: { priority: input.priority, assigneeId: input.assignee_id, taggedMemberIds: tagged } });
    const after = (await this.load({ id }))!;
    const added = (tagged ?? []).filter(userId => !ticket.taggedMemberIds.includes(userId));
    const newAssignee = input.assignee_id && input.assignee_id !== ticket.assigneeId ? [input.assignee_id] : [];
    await this.tellMembers(after, { userIds: [...added, ...newAssignee] }, actorId);
    return presentTicket(after, 'reseller');
  }

  // -- BitoCard ----------------------------------------------------------------------------------------------------

  /** BitoCard's admins' queue: its `bitocard` queue by default, or the stores'. */
  async listForAdmin(
    filter: Page & { status?: TicketStatus; queue?: TicketQueue; reseller_id?: string; requester?: 'customer' | 'reseller'; q?: string; team?: TicketTeam; assigned?: 'me' },
    me?: { id: string; roles: readonly string[] },
  ) {
    const q = searchWords(filter.q);
    // A search looks through both queues unless one is asked for.
    const queue = filter.queue ?? (q ? undefined : 'bitocard');
    const mine: Prisma.SupportTicketWhereInput[] =
      filter.assigned === 'me' && me
        ? [{ OR: [{ assigneeId: me.id }, { taggedAdminIds: { has: me.id } }, ...(me.roles.length ? [{ teams: { hasSome: me.roles.filter(role => (ticketTeams as readonly string[]).includes(role)) } }] : [])] }]
        : [];
    return this.page(
      {
        AND: [
          { status: filter.status, queue, resellerId: filter.reseller_id, requester: filter.requester, ...(filter.team ? { teams: { has: filter.team } } : {}) },
          ...mine,
          ...(q ? [await this.matching(q)] : []),
        ],
      },
      filter,
      'admin',
      // Searches show the most recent first; the queue the longest waiting first.
      q ? [{ lastMessageAt: 'desc' }, { id: 'desc' }] : [{ lastMessageAt: 'asc' }, { id: 'asc' }],
    );
  }

  /**
   * Customers or resellers to open a ticket for, found as an admin types (two characters at least): customers of every
   * store by name, email or phone; resellers by business, or a team member's name or email. At most 10.
   */
  async findRequesters(kind: 'customer' | 'reseller', words: string) {
    const q = searchWords(words);
    if (!q || q.length < 2) return { object: 'list' as const, data: [] };
    if (kind === 'customer') {
      const customers = await this.prisma.customer.findMany({
        where: { deletedAt: null, OR: [{ email: like(q) }, { name: like(q) }, { phone: like(q) }, ...(asUuid(q) ? [{ id: asUuid(q) }] : [])] },
        include: { store: { select: { id: true, name: true, subdomain: true, reseller: { select: { house: true, name: true } } } } },
        orderBy: [{ lastSignInAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        take: 10,
      });
      return {
        object: 'list' as const,
        data: customers.map(customer => ({
          object: 'customer' as const,
          kind: 'customer' as const,
          id: customer.id,
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          country: customer.country,
          status: customer.status,
          store: { id: customer.store.id, name: customer.store.reseller.house ? 'bitocard.com' : customer.store.name, reseller_name: customer.store.reseller.house ? null : customer.store.reseller.name },
        })),
      };
    }
    const resellers = await this.prisma.reseller.findMany({
      where: {
        house: false,
        platform: 'bitocard',
        OR: [{ name: like(q) }, { signupPhone: like(q) }, ...(asUuid(q) ? [{ id: asUuid(q) }] : []), { members: { some: { user: { OR: [{ email: like(q) }, { name: like(q) }] } } } }],
      },
      include: { members: { where: { role: 'owner' }, include: { user: { select: { name: true, email: true } } }, take: 1 } },
      orderBy: { createdAt: 'desc' },
      take: 10,
    });
    return {
      object: 'list' as const,
      data: resellers.map(reseller => ({
        object: 'reseller' as const,
        kind: 'reseller' as const,
        id: reseller.id,
        name: reseller.name,
        country: reseller.country,
        status: reseller.status,
        owner: reseller.members[0] ? { name: reseller.members[0].user.name, email: reseller.members[0].user.email } : null,
      })),
    };
  }

  /**
   * BitoCard opens a ticket for a customer or a reseller who reached it another way (WhatsApp, a call): BitoCard answers
   * it, the first message is the admin's account of what they need, and the requester can read and reply as on any
   * ticket. Handed to an admin and to teams, who are told.
   */
  async openForRequesterAsAdmin(
    actor: { id: string; name: string | null },
    input: {
      requester: 'customer' | 'reseller';
      customer_id?: string;
      reseller_id?: string;
      subject: string;
      category: TicketCategory;
      priority?: TicketPriority;
      message: MessageBody;
      assignee_id?: string | null;
      teams?: TicketTeam[];
      tagged_ids?: string[];
    },
  ) {
    const author: TicketAuthor = { kind: 'bitocard', id: actor.id, name: actor.name };
    const teams = [...new Set(input.teams ?? [])];
    if (input.assignee_id) await this.requireAdmin(input.assignee_id);
    const tagged = await this.admins(input.tagged_ids);
    let ticket: TicketWithMessages;
    if (input.requester === 'customer') {
      if (!input.customer_id) throw invalid('parameter_missing', 'Choose the customer.', 'customer_id');
      const customer = await this.prisma.customer.findUnique({ where: { id: input.customer_id }, include: { store: { include: { reseller: { select: { house: true } } } } } });
      if (!customer || customer.deletedAt) throw invalid('parameter_invalid', 'No such customer.', 'customer_id');
      const house = customer.store.reseller.house;
      const resellerId = house ? (customer.country ? (await this.house.resellerFor(customer.country)).id : houseRootId) : customer.store.resellerId;
      ticket = await this.create(
        {
          resellerId,
          mode: this.sellers.mode(customer.store),
          requester: 'customer',
          queue: 'bitocard',
          category: input.category,
          priority: input.priority ?? 'normal',
          subject: input.subject,
          storeId: customer.storeId,
          customerId: customer.id,
          source: 'staff',
          assigneeId: input.assignee_id ?? null,
          teams,
          taggedAdminIds: tagged,
          openedById: actor.id,
          // A store's customer's ticket that BitoCard took on: shown to the store as passed to BitoCard.
          escalatedAt: house ? null : new Date(),
        },
        author,
        input.message,
      );
      await this.tellCustomer(ticket, 'customer.support.ticket_replied', 'We opened a support ticket for you');
      if (!house) await this.tellReseller(ticket, 'support.ticket_created', 'BitoCard opened a ticket for one of your customers', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    } else {
      if (!input.reseller_id) throw invalid('parameter_missing', 'Choose the reseller.', 'reseller_id');
      const reseller = await this.prisma.reseller.findFirst({
        where: { id: input.reseller_id, house: false, platform: 'bitocard' },
        include: { members: { where: { role: 'owner' }, select: { userId: true }, take: 1 } },
      });
      if (!reseller) throw invalid('parameter_invalid', 'No such reseller.', 'reseller_id');
      ticket = await this.create(
        {
          resellerId: reseller.id,
          mode: 'live',
          requester: 'reseller',
          queue: 'bitocard',
          category: input.category,
          priority: input.priority ?? 'normal',
          subject: input.subject,
          userId: reseller.members[0]?.userId ?? null,
          source: 'staff',
          assigneeId: input.assignee_id ?? null,
          teams,
          taggedAdminIds: tagged,
          openedById: actor.id,
        },
        author,
        input.message,
      );
      await this.tellReseller(ticket, 'support.ticket_created', 'BitoCard opened a support ticket for you', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    }
    await this.audit.record({ actorId: actor.id, action: 'support_ticket.opened', targetType: 'support_ticket', targetId: ticket.id, before: null, after: presentTicketSummary(ticket, 'admin') });
    await this.tellAssigned(ticket, { teams, userIds: [...tagged, ...(input.assignee_id ? [input.assignee_id] : [])] }, actor.id, 'A support ticket was handed to you');
    return presentTicket(ticket, 'admin');
  }

  /** Active admins, by name, with the teams (roles) they are in: for assigning tickets. */
  async assignees() {
    const admins = await this.prisma.user.findMany({ where: { realm: 'admin', status: 'active' }, select: { id: true, name: true, email: true, adminRoles: true }, orderBy: [{ name: 'asc' }, { email: 'asc' }], take: 500 });
    return { object: 'list' as const, data: admins.map(admin => ({ object: 'admin' as const, id: admin.id, name: admin.name, email: admin.email, roles: admin.adminRoles })) };
  }

  private async requireAdmin(id: string) {
    const admin = await this.prisma.user.findFirst({ where: { id, realm: 'admin', status: 'active' } });
    if (!admin) throw invalid('parameter_invalid', 'Assign it to an admin.', 'assignee_id');
  }

  /** The admins given, each one checked to be an active admin (no repeats). */
  private async admins(ids: readonly string[] | undefined) {
    const unique = [...new Set(ids ?? [])];
    if (!unique.length) return [];
    const found = await this.prisma.user.count({ where: { id: { in: unique }, realm: 'admin', status: 'active' } });
    if (found !== unique.length) throw invalid('parameter_invalid', 'Tag only BitoCard’s admins.', 'tagged_ids');
    return unique;
  }

  /** The admins and teams a ticket was just handed to are told (never the admin who did it). */
  private tellAssigned(ticket: SupportTicket, to: { teams: readonly string[]; userIds: readonly string[] }, actorId: string | null, title: string) {
    if (!to.teams.length && !to.userIds.length) return Promise.resolve();
    return this.inbox.adminsTagged(
      'admin.support.ticket_assigned',
      { subject: `${ticket.id}:${Date.now()}`, title, body: `${ticketReference(ticket.number)}: ${ticket.subject}`, link: `/support/${ticket.id}`, mode: ticket.mode },
      { roles: to.teams, userIds: [...new Set(to.userIds)], except: actorId },
    );
  }

  async getForAdmin(id: string) {
    const ticket = await this.load({ id });
    if (!ticket) throw notFound();
    return presentTicket(ticket, 'admin');
  }

  /** BitoCard answers (`all`: the requester's turn next on its own queue) or adds a note only BitoCard and, on customers' tickets, the store see. */
  async replyAsAdmin(id: string, author: TicketAuthor, input: { body: MessageBody; visibility?: TicketVisibility }) {
    const ticket = await this.load({ id });
    if (!ticket) throw notFound();
    // A message to Helen stays with BitoCard's team (never the requester or the store) and changes nothing; she answers.
    if (mentionsHelen(textOf(input.body)) && this.helenListener) {
      await this.prisma.supportTicketMessage.create({ data: { ticketId: id, author: author.kind, authorId: author.id, authorName: author.name, ...bodyColumns(input.body), visibility: 'bitocard' } });
      this.helenListener(id, author, textOf(input.body));
      return presentTicket((await this.load({ id }))!, 'admin');
    }
    if (ticket.status === 'resolved') throw conflict('ticket_resolved', 'This ticket is resolved. It reopens when the requester replies.');
    const visibility = input.visibility ?? 'all';
    await this.staffReplied(ticket, author, input.body, visibility, ticket.queue === 'bitocard', true);
    if (visibility === 'all') {
      if (ticket.requester === 'customer') await this.tellCustomer(ticket, 'customer.support.ticket_replied', 'Your ticket has a reply');
      else await this.tellReseller(ticket, 'support.ticket_replied', 'BitoCard replied to your ticket', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    }
    if (ticket.requester === 'customer') await this.tellReseller(ticket, 'support.ticket_replied', 'BitoCard wrote on a customer’s ticket', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    return presentTicket((await this.load({ id }))!, 'admin');
  }

  /** BitoCard sends a customer's ticket back to the store to answer, with a note on why. */
  async returnToReseller(actorId: string | null, id: string, author: TicketAuthor, note: MessageBody) {
    const before = await this.load({ id });
    if (!before) throw notFound();
    const seller = await this.prisma.reseller.findUnique({ where: { id: before.resellerId }, select: { house: true } });
    if (before.requester !== 'customer' || before.queue !== 'bitocard' || seller?.house) throw conflict('ticket_not_returnable', 'Only a customer’s ticket a store passed to BitoCard can be sent back.');
    const claimed = await this.transition(id, { queue: 'bitocard' }, { queue: 'reseller', status: 'open', assigneeId: null }, ['support_ticket.updated'], { author, body: note, visibility: 'staff' });
    if (!claimed) throw conflict('ticket_not_returnable', 'This ticket is no longer with BitoCard.');
    const after = (await this.load({ id }))!;
    await this.audit.record({ actorId, action: 'support_ticket.returned', targetType: 'support_ticket', targetId: id, before: presentTicketSummary(before, 'admin'), after: presentTicketSummary(after, 'admin') });
    await this.tellReseller(after, 'support.ticket_updated', 'BitoCard sent a ticket back to you', `${ticketReference(after.number)}: ${textOf(note)}`);
    return presentTicket(after, 'admin');
  }

  async resolveAsAdmin(actorId: string | null, id: string, author: TicketAuthor, input: { note?: MessageBody }) {
    const before = await this.load({ id });
    if (!before) throw notFound();
    const message = input.note && textOf(input.note).trim() ? { author, body: input.note, visibility: 'all' as const } : undefined;
    const claimed = await this.transition(id, { status: { not: 'resolved' } }, { status: 'resolved', resolvedAt: new Date() }, ['support_ticket.updated'], message);
    if (!claimed) throw conflict('ticket_resolved', 'This ticket is already resolved.');
    const after = (await this.load({ id }))!;
    await this.audit.record({ actorId, action: 'support_ticket.resolved', targetType: 'support_ticket', targetId: id, before: presentTicketSummary(before, 'admin'), after: presentTicketSummary(after, 'admin') });
    if (after.requester === 'customer') await this.tellCustomer(after, 'customer.support.ticket_resolved', 'Your support ticket is resolved');
    await this.tellReseller(after, 'support.ticket_updated', `BitoCard resolved ${ticketReference(after.number)}`, after.subject);
    return presentTicket(after, 'admin');
  }

  /** Priority, the admin it is assigned to and the teams it is handed to (tickets on BitoCard's queue); the newly handed are told. */
  async updateAsAdmin(id: string, input: { priority?: TicketPriority; assignee_id?: string | null; teams?: TicketTeam[]; tagged_ids?: string[] }, actorId: string | null = null) {
    const ticket = await this.load({ id });
    if (!ticket) throw notFound();
    if (input.assignee_id || input.teams?.length || input.tagged_ids?.length) {
      if (ticket.queue !== 'bitocard') throw conflict('ticket_not_yours', 'Only tickets with BitoCard are assigned to admins and teams.');
    }
    // Assigned to one of that product's own admins.
    if (input.assignee_id) await this.requireAdmin(input.assignee_id);
    const teams = input.teams ? [...new Set(input.teams)] : undefined;
    const tagged = input.tagged_ids ? await this.admins(input.tagged_ids) : undefined;
    await this.prisma.supportTicket.update({ where: { id }, data: { priority: input.priority, assigneeId: input.assignee_id, teams, taggedAdminIds: tagged } });
    const after = (await this.load({ id }))!;
    const addedTeams = (teams ?? []).filter(team => !ticket.teams.includes(team));
    const addedPeople = (tagged ?? []).filter(userId => !ticket.taggedAdminIds.includes(userId));
    const newAssignee = input.assignee_id && input.assignee_id !== ticket.assigneeId ? [input.assignee_id] : [];
    await this.tellAssigned(after, { teams: addedTeams, userIds: [...addedPeople, ...newAssignee] }, actorId, 'A support ticket was handed to you');
    return presentTicket(after, 'admin');
  }

  /**
   * A ticket made from a live chat by the staff answering it (or an assistant): the requester, store and queue are the
   * chat's, the transcript is its first message, and those answering are told as for any new ticket.
   */
  async fromChat(
    chat: { resellerId: string; mode: LedgerMode; requester: string; queue: string; storeId: string | null; customerId: string | null; userId: string | null },
    input: { subject: string; category: TicketCategory; transcript: string; source: TicketSource },
  ) {
    const ticket = await this.create(
      {
        resellerId: chat.resellerId,
        mode: chat.mode,
        requester: chat.requester,
        queue: chat.queue,
        category: input.category,
        subject: input.subject,
        storeId: chat.storeId,
        customerId: chat.customerId,
        userId: chat.userId,
        source: input.source,
      },
      system,
      input.transcript,
    );
    if (ticket.queue === 'bitocard') await this.tellAdmins(ticket, 'admin.support.ticket_created', `From a chat: ${ticketReference(ticket.number)}: ${ticket.subject}`);
    else await this.tellReseller(ticket, 'support.ticket_created', 'A chat became a support ticket', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    return ticket;
  }

  /** Retention: tickets resolved more than two years ago are deleted with their messages (the daily `support` job). */
  async purgeOld(now = new Date()) {
    const before = new Date(now.getTime() - 2 * 365 * 24 * 3600_000);
    return (await this.prisma.supportTicket.deleteMany({ where: { status: 'resolved', resolvedAt: { lt: before } } })).count;
  }

  // -- Shared ------------------------------------------------------------------------------------------------------

  /** The requester writes: whoever answers has the next turn, and a resolved ticket reopens. */
  private async requesterReplied(ticket: SupportTicket, author: TicketAuthor, body: MessageBody) {
    const reopen = ticket.status !== 'open';
    const types: TicketEvent[] = [];
    if (ticket.requester === 'customer') types.push('support_ticket.message_received');
    if (reopen) types.push('support_ticket.updated');
    await this.transition(ticket.id, {}, reopen ? { status: 'open', resolvedAt: null } : {}, types, { author, body, visibility: 'all' });
    if (ticket.queue === 'bitocard') await this.tellAdmins(ticket, 'admin.support.ticket_replied', `${ticketReference(ticket.number)} has a reply`);
    else await this.tellReseller(ticket, 'support.ticket_replied', 'A customer replied to a ticket', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    this.requesterListener?.({ ...ticket, status: 'open' });
  }

  // -- Assistants --------------------------------------------------------------------------------------------------

  /** An assistant's automatic reply: the requester's turn next, and they are told, as for a person's answer. */
  async botReply(ticketId: string, bot: SupportBot, body: string) {
    const ticket = await this.prisma.supportTicket.findUnique({ where: { id: ticketId } });
    if (!ticket || ticket.status !== 'open') return;
    const done = await this.transition(ticketId, { status: 'open' }, { status: 'pending' }, ['support_ticket.updated'], { author: { kind: 'bot', id: bot.id, name: bot.name, avatar: bot.avatarUrl }, body, visibility: 'all' });
    if (!done) return;
    if (ticket.requester === 'customer') await this.tellCustomer(ticket, 'customer.support.ticket_replied', 'Your ticket has a reply');
    else await this.tellReseller(ticket, 'support.ticket_replied', 'BitoCard’s assistant replied to your ticket', `${ticketReference(ticket.number)}: ${ticket.subject}`);
  }

  /** An assistant's suggested reply for staff to send, edit or discard. */
  async botDraft(ticketId: string, bot: SupportBot, body: string) {
    await this.prisma.supportTicketMessage.create({ data: { ticketId, author: 'bot', authorId: bot.id, authorName: bot.name, authorAvatarUrl: bot.avatarUrl, body: body.trim(), visibility: 'staff', draft: true } });
  }

  /** A note from an assistant for those answering (for example why it handed over). */
  async botNote(ticketId: string, bot: SupportBot, body: string) {
    await this.prisma.supportTicketMessage.create({ data: { ticketId, author: 'bot', authorId: bot.id, authorName: bot.name, authorAvatarUrl: bot.avatarUrl, body: body.trim(), visibility: 'staff' } });
  }

  /** Helen's answer to an admin's @Helen: a note only BitoCard's team sees (it moves nothing). */
  async helenNote(ticketId: string, body: string) {
    await this.prisma.supportTicketMessage.create({ data: { ticketId, author: 'bot', authorId: helenId, authorName: helenName, body: body.trim().slice(0, 20_000), visibility: 'bitocard' } });
  }

  /** Helen's suggested reply to the requester, for BitoCard's staff to send, edit or discard. */
  async helenDraft(ticketId: string, body: string) {
    await this.prisma.supportTicketMessage.create({ data: { ticketId, author: 'bot', authorId: helenId, authorName: helenName, body: body.trim().slice(0, 20_000), visibility: 'bitocard', draft: true } });
  }

  /** Staff send an assistant's draft, as it is (the assistant's words) or edited (theirs), to the requester. */
  async sendDraft(scope: { resellerId?: string; mode?: LedgerMode }, ticketId: string, draftId: string, author: TicketAuthor, edited?: MessageBody) {
    const ticket = await this.load({ id: ticketId, ...(scope.resellerId ? { resellerId: scope.resellerId, mode: scope.mode } : {}) });
    if (!ticket) throw notFound();
    const draft = ticket.messages.find(message => message.id === draftId && message.draft);
    // Helen's drafts are BitoCard's: a store never sees or sends them.
    if (!draft || (scope.resellerId && draft.visibility === 'bitocard')) throw notFound();
    if (ticket.status === 'resolved') throw conflict('ticket_resolved', 'This ticket is resolved.');
    const changed = edited !== undefined && textOf(edited).trim() !== '' && (typeof edited !== 'string' || edited.trim() !== draft.body);
    const body: MessageBody = changed ? edited : draft.bodyHtml ? { text: draft.body, html: draft.bodyHtml } : draft.body;
    const writer: TicketAuthor = changed ? author : { kind: 'bot', id: draft.authorId, name: draft.authorName, avatar: draft.authorAvatarUrl };
    await this.prisma.supportTicketMessage.delete({ where: { id: draft.id } });
    const answering = (ticket.queue === 'reseller' && author.kind === 'reseller') || (ticket.queue === 'bitocard' && author.kind === 'bitocard');
    await this.staffReplied(ticket, writer, body, 'all', answering, author.kind === 'bitocard');
    if (ticket.requester === 'customer') await this.tellCustomer(ticket, 'customer.support.ticket_replied', 'Your ticket has a reply');
    else await this.tellReseller(ticket, 'support.ticket_replied', 'BitoCard replied to your ticket', `${ticketReference(ticket.number)}: ${ticket.subject}`);
    return (await this.load({ id: ticketId }))!;
  }

  async discardDraft(scope: { resellerId?: string; mode?: LedgerMode }, ticketId: string, draftId: string) {
    const ticket = await this.prisma.supportTicket.findFirst({ where: { id: ticketId, ...(scope.resellerId ? { resellerId: scope.resellerId, mode: scope.mode } : {}) } });
    if (!ticket) throw notFound();
    const deleted = await this.prisma.supportTicketMessage.deleteMany({ where: { id: draftId, ticketId, draft: true, ...(scope.resellerId ? { visibility: { not: 'bitocard' } } : {}) } });
    if (!deleted.count) throw notFound();
    return (await this.load({ id: ticketId }))!;
  }

  /**
   * Staff write. An answer (`all`) from whoever owns the queue hands the turn to the requester (`pending`); a note
   * changes nothing. BitoCard's messages reach the reseller as `support_ticket.message_received` (on their own tickets
   * only the answers, which are all they see).
   */
  private async staffReplied(ticket: SupportTicket, author: TicketAuthor, body: MessageBody, visibility: TicketVisibility, answering: boolean, fromBitocard = false) {
    const handover = visibility === 'all' && answering && ticket.status === 'open';
    const types: TicketEvent[] = [];
    if (fromBitocard && (visibility === 'all' || ticket.requester === 'customer')) types.push('support_ticket.message_received');
    if (handover) types.push('support_ticket.updated');
    await this.transition(ticket.id, {}, handover ? { status: 'pending' } : {}, types, { author, body, visibility });
  }

  /** A new ticket with its first message and its `support_ticket.created` event, in one transaction. */
  private async create(data: Omit<Prisma.SupportTicketUncheckedCreateInput, 'subject'> & { subject: string }, author: TicketAuthor, message: MessageBody, visibility: TicketVisibility = 'all') {
    const created = await this.prisma.$transaction(async tx => {
      const ticket = await tx.supportTicket.create({ data: { ...data, subject: data.subject.trim().slice(0, 200) } });
      await tx.supportTicketMessage.create({ data: { ticketId: ticket.id, author: author.kind, authorId: author.id, authorName: author.name, authorAvatarUrl: author.avatar ?? null, ...bodyColumns(message), visibility } });
      await this.recordEvent(tx, ticket.id, 'support_ticket.created');
      return tx.supportTicket.findUniqueOrThrow({ where: { id: ticket.id }, include: { messages: { orderBy: { createdAt: 'asc' } } } });
    });
    this.events.committed();
    return created;
  }

  /**
   * A change, claimed on the ticket's current state (`where`) so it happens once, with its message and the reseller's
   * events, in one transaction. False when the ticket was not in that state.
   */
  private async transition(id: string, where: Prisma.SupportTicketWhereInput, data: Prisma.SupportTicketUpdateManyMutationInput, types: TicketEvent[], message?: { author: TicketAuthor; body: MessageBody; visibility: TicketVisibility }) {
    const now = new Date();
    const done = await this.prisma.$transaction(async tx => {
      const claimed = await tx.supportTicket.updateMany({ where: { id, ...where }, data: { ...data, ...(message ? { lastMessageAt: now } : {}), updatedAt: now } });
      if (claimed.count === 0) return false;
      if (message) {
        await tx.supportTicketMessage.create({ data: { ticketId: id, author: message.author.kind, authorId: message.author.id, authorName: message.author.name, authorAvatarUrl: message.author.avatar ?? null, ...bodyColumns(message.body), visibility: message.visibility, createdAt: now } });
      }
      for (const type of types) await this.recordEvent(tx, id, type);
      return true;
    });
    if (done && types.length) this.events.committed();
    return done;
  }

  private async recordEvent(tx: Tx, id: string, type: TicketEvent) {
    const ticket = await tx.supportTicket.findUniqueOrThrow({ where: { id } });
    await this.events.record(tx, { resellerId: ticket.resellerId, storeId: ticket.storeId, mode: ticket.mode, type, object: presentTicketSummary(ticket, 'reseller') });
  }

  private async page(where: Prisma.SupportTicketWhereInput, page: Page, audience: Exclude<Audience, 'customer'>, orderBy: Prisma.SupportTicketOrderByWithRelationInput[] = [{ lastMessageAt: 'desc' }, { id: 'desc' }]) {
    const limit = page.limit ?? 25;
    const rows = await this.prisma.supportTicket.findMany({ where, orderBy, take: limit + 1, ...(page.starting_after ? { cursor: { id: page.starting_after }, skip: 1 } : {}) });
    return { object: 'list' as const, data: rows.slice(0, limit).map(row => presentTicketSummary(row, audience)), has_more: rows.length > limit };
  }

  private tellReseller(ticket: SupportTicket, type: 'support.ticket_created' | 'support.ticket_replied' | 'support.ticket_updated', title: string, body: string) {
    return this.inbox.reseller(ticket.resellerId, type, { subject: `${ticket.id}:${Date.now()}`, title, body, link: `/support/${ticket.id}`, mode: ticket.mode });
  }

  private tellAdmins(ticket: SupportTicket, type: 'admin.support.ticket_created' | 'admin.support.ticket_replied', body: string) {
    return this.inbox.admins(type, {
      subject: `${ticket.id}:${Date.now()}`,
      title: type === 'admin.support.ticket_created' ? 'A support ticket needs an answer' : 'A support ticket has a reply',
      body,
      link: `/support/${ticket.id}`,
      mode: ticket.mode,
    });
  }

  private tellCustomer(ticket: SupportTicket, type: 'customer.support.ticket_replied' | 'customer.support.ticket_resolved', title: string) {
    if (!ticket.customerId || !ticket.storeId) return Promise.resolve();
    return this.inbox.customer({ customerId: ticket.customerId, storeId: ticket.storeId }, type, {
      subject: `${ticket.id}:${Date.now()}`,
      title,
      body: `${ticketReference(ticket.number)}: ${ticket.subject}`,
      link: `/account/support/${ticket.id}`,
    });
  }

}
