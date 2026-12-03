import { StoreScope } from '../stores/store-scope.js';
import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeController, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateIf } from 'class-validator';
import { messageBody } from './rich-text.js';
import { AdminRoles, type Caller, CurrentCaller, Public, RealmOnly, resellerOf, Roles, Scopes, SessionOnly, storeScopeOf } from '../auth/caller.js';
import { adminId } from '../countries/countries.controller.js';
import { CurrentCustomer, type CustomerCaller, CustomerGuard } from '../customers/customer-session.js';
import { PrismaService } from '../database/prisma.service.js';
import type { LedgerMode } from '../generated/prisma/client.js';
import { Mode } from '../ledger/mode.js';
import { EngineeringService } from './engineering.service.js';
import { modeHeader, PageDto } from '../ledger/wallet.controller.js';
import {
  type TicketAuthor,
  type TicketCategory,
  ticketCategories,
  type TicketPriority,
  ticketPriorities,
  type TicketQueue,
  ticketQueues,
  presentTicket,
  TicketsService,
  type TicketStatus,
  ticketStatuses,
  type TicketTeam,
  ticketTeams,
  type TicketVisibility,
  ticketVisibilities,
} from './tickets.service.js';

class TicketFilterDto extends PageDto {
  @ApiPropertyOptional({ enum: ticketStatuses, description: '`open` (waiting for whoever answers), `pending` (waiting for the requester) or `resolved`.' })
  @IsOptional() @IsIn(ticketStatuses)
  status?: TicketStatus;

  @ApiPropertyOptional({ enum: ticketQueues, description: 'Who answers: `reseller` (you) or `bitocard`.' })
  @IsOptional() @IsIn(ticketQueues)
  queue?: TicketQueue;

  @ApiPropertyOptional({ enum: ['customer', 'reseller'], description: '`customer` (your customers’ tickets) or `reseller` (yours to BitoCard).' })
  @IsOptional() @IsIn(['customer', 'reseller'])
  requester?: 'customer' | 'reseller';

  @ApiPropertyOptional({ description: 'Words to find: the reference (`T-000123`), the subject, your customer reference, or the customer’s or team member’s name, email or phone.', maxLength: 100 })
  @IsOptional() @IsString() @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ['me'], description: '`me`: your customers’ tickets assigned to you or tagging you (dashboard sessions; ignored for API keys).' })
  @IsOptional() @IsIn(['me'])
  assigned?: 'me';
}

class OpenTicketDto {
  @ApiProperty({ enum: ['reseller', 'customer'], description: '`reseller`: your own question to BitoCard (BitoCard answers). `customer`: a ticket for one of your customers to track and answer (you can pass it to BitoCard).' })
  @IsIn(['reseller', 'customer'])
  requester: 'reseller' | 'customer';

  @ApiProperty({ description: 'A short summary.', minLength: 3, maxLength: 200 })
  @IsString() @Length(3, 200)
  subject: string;

  @ApiProperty({ enum: ticketCategories, description: 'What it is about.' })
  @IsIn(ticketCategories)
  category: TicketCategory;

  @ApiProperty({ description: 'The question: the first message.', minLength: 3, maxLength: 5000 })
  @IsString() @Length(3, 5000)
  message: string;

  @ApiPropertyOptional({ description: 'The same message as rich text: HTML with only `p`, `br`, `strong`, `em`, `u`, `s`, `ul`, `ol`, `li`, `blockquote`, `pre`, `code` and `a` (https:// or mailto:). Anything else is removed; when sent, `message` is worked out again from it.', maxLength: 20000 })
  @IsOptional() @IsString() @MaxLength(20000)
  message_html?: string;

  @ApiPropertyOptional({ description: 'The order it is about.' })
  @IsOptional() @IsUUID()
  order_id?: string;

  @ApiPropertyOptional({ description: 'Your own reference for the customer (customers’ tickets).', maxLength: 200 })
  @IsOptional() @IsString() @Length(1, 200)
  customer_reference?: string;

  @ApiPropertyOptional({ description: 'A customer of your hosted stores (customers’ tickets), in the same mode: they are told, and read and reply from their account. Find them with `GET /v1/support/tickets/requesters`.' })
  @IsOptional() @IsUUID()
  customer_id?: string;

  @ApiPropertyOptional({ enum: ticketPriorities, description: 'Customers’ tickets: how urgent (default `normal`).' })
  @IsOptional() @IsIn(ticketPriorities)
  priority?: TicketPriority;

  @ApiPropertyOptional({ description: 'Customers’ tickets: the team member it is assigned to.', nullable: true })
  @IsOptional() @ValidateIf((_object, value) => value !== null) @IsUUID()
  assignee_id?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Customers’ tickets: team members to tag (each is told). At most 20.' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true })
  tagged_ids?: string[];
}

class TicketMessageDto {
  @ApiProperty({ description: 'The message.', minLength: 1, maxLength: 5000 })
  @IsString() @Length(1, 5000)
  body: string;

  @ApiPropertyOptional({ description: 'The same message as rich text: HTML with only `p`, `br`, `strong`, `em`, `u`, `s`, `ul`, `ol`, `li`, `blockquote`, `pre`, `code` and `a` (https:// or mailto:). Anything else is removed; when sent, `body` is worked out again from it.', maxLength: 20000 })
  @IsOptional() @IsString() @MaxLength(20000)
  body_html?: string;

  @ApiPropertyOptional({ enum: ticketVisibilities, default: 'all', description: '`all`: the requester sees it too. `staff`: on a customer’s ticket, you and BitoCard only.' })
  @IsOptional() @IsIn(ticketVisibilities)
  visibility?: TicketVisibility;
}

class EscalateTicketDto {
  @ApiProperty({ description: 'For BitoCard: what you found and what the customer needs. The customer does not see it.', minLength: 10, maxLength: 5000 })
  @IsString() @Length(10, 5000)
  note: string;

  @ApiPropertyOptional({ description: 'The same message as rich text: HTML with only `p`, `br`, `strong`, `em`, `u`, `s`, `ul`, `ol`, `li`, `blockquote`, `pre`, `code` and `a` (https:// or mailto:). Anything else is removed; when sent, `note` is worked out again from it.', maxLength: 20000 })
  @IsOptional() @IsString() @MaxLength(20000)
  note_html?: string;
}

class ResolveTicketDto {
  @ApiPropertyOptional({ description: 'A last message to the requester.', maxLength: 5000 })
  @IsOptional() @IsString() @Length(1, 5000)
  note?: string;

  @ApiPropertyOptional({ description: 'The same message as rich text: HTML with only `p`, `br`, `strong`, `em`, `u`, `s`, `ul`, `ol`, `li`, `blockquote`, `pre`, `code` and `a` (https:// or mailto:). Anything else is removed; when sent, `note` is worked out again from it.', maxLength: 20000 })
  @IsOptional() @IsString() @MaxLength(20000)
  note_html?: string;
}

class UpdateTicketDto {
  @ApiPropertyOptional({ enum: ticketPriorities })
  @IsOptional() @IsIn(ticketPriorities)
  priority?: TicketPriority;

  @ApiPropertyOptional({ description: 'The team member to assign it to, or null for nobody.', nullable: true })
  @IsOptional() @ValidateIf((_object, value) => value !== null) @IsUUID()
  assignee_id?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Everyone tagged on it (the whole list: an empty list tags nobody). Those newly tagged are told. At most 20.' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true })
  tagged_ids?: string[];
}

class RequesterWordsDto {
  @ApiProperty({ description: 'What was typed: the customer’s name, email or phone (two characters at least).', maxLength: 100 })
  @IsString() @MaxLength(100)
  q: string;
}

class AdminUpdateTicketDto extends UpdateTicketDto {
  /** BitoCard's teams it is handed to (all of them: an empty list hands it to none). */
  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(ticketTeams, { each: true })
  teams?: TicketTeam[];
}

class CustomerOpenTicketDto {
  @IsString() @Length(3, 200)
  subject: string;

  @IsIn(ticketCategories)
  category: TicketCategory;

  @IsString() @Length(3, 5000)
  message: string;

  @IsOptional() @IsString() @MaxLength(20000)
  message_html?: string;

  @IsOptional() @IsUUID()
  checkout_id?: string;
}

class CustomerMessageDto {
  @IsString() @Length(1, 5000)
  body: string;

  @IsOptional() @IsString() @MaxLength(20000)
  body_html?: string;
}

class CustomerFilterDto extends PageDto {
  @IsOptional() @IsIn(ticketStatuses)
  status?: TicketStatus;
}

class AdminTicketFilterDto extends TicketFilterDto {
  @IsOptional() @IsUUID()
  reseller_id?: string;

  /** Tickets handed to one team. */
  @IsOptional() @IsIn(ticketTeams)
  team?: TicketTeam;

}

class AdminOpenTicketDto {
  /** Who it is for: a store customer or a reseller. */
  @IsIn(['customer', 'reseller'])
  requester: 'customer' | 'reseller';

  @ValidateIf((body: AdminOpenTicketDto) => body.requester === 'customer') @IsUUID()
  customer_id?: string;

  @ValidateIf((body: AdminOpenTicketDto) => body.requester === 'reseller') @IsUUID()
  reseller_id?: string;

  @IsString() @Length(3, 200)
  subject: string;

  @IsIn(ticketCategories)
  category: TicketCategory;

  @IsOptional() @IsIn(ticketPriorities)
  priority?: TicketPriority;

  /** What they need, as the admin heard it: the first message, which the requester reads. */
  @IsString() @Length(3, 5000)
  message: string;

  @IsOptional() @IsString() @MaxLength(20000)
  message_html?: string;

  @IsOptional() @ValidateIf((_object, value) => value !== null) @IsUUID()
  assignee_id?: string | null;

  @IsOptional() @IsArray() @ArrayMaxSize(3) @IsIn(ticketTeams, { each: true })
  teams?: TicketTeam[];

  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsUUID('all', { each: true })
  tagged_ids?: string[];
}

class RequesterSearchDto {
  @IsIn(['customer', 'reseller'])
  kind: 'customer' | 'reseller';

  @IsString() @MaxLength(100)
  q: string;
}

class SendDraftDto {
  @IsOptional() @IsString() @Length(1, 5000)
  body?: string;

  @IsOptional() @IsString() @MaxLength(20000)
  body_html?: string;
}

class GithubIssueDto {
  @IsString() @Length(5, 200)
  title: string;

  @IsString() @Length(10, 20000)
  body: string;

  @IsIn(['bug', 'feature'])
  kind: 'bug' | 'feature';
}

class ReturnTicketDto {
  @IsString() @Length(3, 5000)
  note: string;

  @IsOptional() @IsString() @MaxLength(20000)
  note_html?: string;
}

/** A last message when resolving, plain or rich; none when both are empty. */
const optionalNote = (body: ResolveTicketDto) => (body.note?.trim() || body.note_html ? messageBody(body.note, body.note_html, 'note') : undefined);

/** A draft sent as it is (nothing given) or with staff's changes. */
const editedDraft = (body: SendDraftDto) => (body.body?.trim() || body.body_html ? messageBody(body.body, body.body_html, 'body') : undefined);

/** Who wrote it: a person's name from their session; an API key writes as the store. */
async function authorOf(prisma: PrismaService, caller: Caller, kind: 'reseller' | 'bitocard'): Promise<TicketAuthor> {
  if (caller.kind !== 'session') return { kind, id: null, name: null };
  const user = await prisma.user.findUnique({ where: { id: caller.userId }, select: { name: true } });
  return { kind, id: caller.userId, name: user?.name ?? null };
}

@ApiTags('Support')
@ApiBearerAuth()
@modeHeader
@Roles('admin', 'support', 'finance', 'developer')
@Controller('support/tickets')
export class TicketsController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly prisma: PrismaService, private readonly scope: StoreScope) {}

  @ApiOperation({ summary: 'List support tickets', description: 'Your customers’ tickets and your own tickets to BitoCard, most recently active first.' })
  @Scopes('support:read')
  @Get()
  list(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() filter: TicketFilterDto) {
    return this.tickets.listForReseller(resellerOf(caller), mode, filter, storeScopeOf(caller), caller.kind === 'session' ? caller.userId : undefined);
  }

  @ApiOperation({ summary: 'Find customers to open a ticket for', description: 'Customers of your hosted stores in this mode, by name, email or phone (two characters at least): at most 10.' })
  @SessionOnly()
  @Get('requesters')
  requesters(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Query() query: RequesterWordsDto) {
    return this.tickets.findStoreCustomers(resellerOf(caller), mode, query.q);
  }

  @ApiOperation({ summary: 'List team members to assign and tag', description: 'Your active team members, to assign a customer’s ticket to or tag on it.' })
  @SessionOnly()
  @Get('assignees')
  assignees(@CurrentCaller() caller: Caller) {
    return this.tickets.teamMembers(resellerOf(caller));
  }

  @ApiOperation({
    summary: 'Open a support ticket',
    description: 'Ask BitoCard a question (`requester: reseller`), or log a ticket for one of your customers on your own systems to answer and track (`requester: customer`, with your `customer_reference`). Customers on your hosted store open their own tickets there.',
  })
  @Scopes('support:write')
  @Post()
  async open(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Body() body: OpenTicketDto) {
    return this.tickets.openForReseller(resellerOf(caller), mode, await authorOf(this.prisma, caller, 'reseller'), { ...body, message: messageBody(body.message, body.message_html, 'message') }, caller.kind === 'session' ? 'form' : 'api');
  }

  @ApiOperation({ summary: 'Get a support ticket', description: 'With its messages: on your customers’ tickets, staff notes included.' })
  @Scopes('support:read')
  @Get(':id')
  async get(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string) {
    await this.scope.check(caller, 'ticket', id);
    return this.tickets.getForReseller(resellerOf(caller), mode, id);
  }

  @ApiOperation({
    summary: 'Add a message to a support ticket',
    description: 'Answer the customer (`visibility: all`: waiting for them next), add a note for your team and BitoCard (`staff`), or reply on your own ticket to BitoCard.',
  })
  @Scopes('support:write')
  @Post(':id/messages')
  async reply(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: TicketMessageDto) {
    await this.scope.check(caller, 'ticket', id);
    return this.tickets.replyAsReseller(resellerOf(caller), mode, id, await authorOf(this.prisma, caller, 'reseller'), { visibility: body.visibility, body: messageBody(body.body, body.body_html, 'body') });
  }

  @ApiOperation({ summary: 'Pass a support ticket to BitoCard', description: 'Hand a customer’s ticket you cannot answer to BitoCard, with a note on what you found. BitoCard answers the customer and may send it back to you.' })
  @Scopes('support:write')
  @Post(':id/escalate')
  @HttpCode(HttpStatus.OK)
  async escalate(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: EscalateTicketDto) {
    await this.scope.check(caller, 'ticket', id);
    return this.tickets.escalate(resellerOf(caller), mode, id, await authorOf(this.prisma, caller, 'reseller'), { note: messageBody(body.note, body.note_html, 'note') });
  }

  @ApiOperation({ summary: 'Resolve a support ticket', description: 'Close a customer’s ticket you answered, or your own ticket once BitoCard has answered it, optionally with a last message. A requester’s reply reopens it.' })
  @Scopes('support:write')
  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  async resolve(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: ResolveTicketDto) {
    await this.scope.check(caller, 'ticket', id);
    return this.tickets.resolveAsReseller(resellerOf(caller), mode, id, await authorOf(this.prisma, caller, 'reseller'), { note: optionalNote(body) });
  }

  @ApiOperation({ summary: 'Send an assistant’s draft', description: 'Send your support assistant’s suggested reply to the customer, as it is or with your changes (`body`).' })
  @Scopes('support:write')
  @Post(':id/drafts/:draft/send')
  @HttpCode(HttpStatus.OK)
  async sendDraft(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Param('draft', ParseUUIDPipe) draft: string, @Body() body: SendDraftDto) {
    await this.scope.check(caller, 'ticket', id);
    return presentTicket(await this.tickets.sendDraft({ resellerId: resellerOf(caller), mode }, id, draft, await authorOf(this.prisma, caller, 'reseller'), editedDraft(body)), 'reseller');
  }

  @ApiOperation({ summary: 'Discard an assistant’s draft', description: 'Remove your support assistant’s suggested reply without sending it.' })
  @Scopes('support:write')
  @Post(':id/drafts/:draft/discard')
  @HttpCode(HttpStatus.OK)
  async discardDraft(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Param('draft', ParseUUIDPipe) draft: string) {
    await this.scope.check(caller, 'ticket', id);
    return presentTicket(await this.tickets.discardDraft({ resellerId: resellerOf(caller), mode }, id, draft), 'reseller');
  }

  @ApiOperation({ summary: 'Update a support ticket', description: 'Set the priority or the team member a customer’s ticket is assigned to.' })
  @Scopes('support:write')
  @Patch(':id')
  async update(@CurrentCaller() caller: Caller, @Mode() mode: LedgerMode, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateTicketDto) {
    await this.scope.check(caller, 'ticket', id);
    return this.tickets.updateAsReseller(resellerOf(caller), mode, id, body, caller.kind === 'session' ? caller.userId : null);
  }
}

/** Store customers' tickets to their store (hosted stores; the store's server sends the customer's session). */
@ApiExcludeController()
@Public()
@UseGuards(CustomerGuard)
@Controller('store/support/tickets')
export class CustomerTicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  list(@CurrentCustomer() caller: CustomerCaller, @Query() filter: CustomerFilterDto) {
    return this.tickets.listForCustomer(caller.customer, filter);
  }

  @Post()
  open(@CurrentCustomer() caller: CustomerCaller, @Body() body: CustomerOpenTicketDto) {
    return this.tickets.openForCustomer(caller.customer, { ...body, message: messageBody(body.message, body.message_html, 'message') });
  }

  @Get(':id')
  get(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.tickets.getForCustomer(caller.customer, id);
  }

  @Post(':id/messages')
  reply(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string, @Body() body: CustomerMessageDto) {
    return this.tickets.replyAsCustomer(caller.customer, id, messageBody(body.body, body.body_html, 'body'));
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  close(@CurrentCustomer() caller: CustomerCaller, @Param('id', ParseUUIDPipe) id: string) {
    return this.tickets.closeAsCustomer(caller.customer, id);
  }
}

/** Admin: BitoCard's support queue (resellers' tickets, passed tickets and bitocard.com's customers). */
@ApiExcludeController()
@RealmOnly('admin')
@AdminRoles('support', 'operations', 'finance')
@Controller('admin/support/tickets')
export class AdminTicketsController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly prisma: PrismaService,
    private readonly engineering: EngineeringService,
  ) {}

  /** A draft engineering issue from the ticket (BitoCard's AI when set up, else a template), with no personal data. */
  @Get(':id/github-issue/draft')
  @AdminRoles('operations')
  issueDraft(@Param('id', ParseUUIDPipe) id: string) {
    return this.engineering.draft(id);
  }

  /** Opens the GitHub issue and links it to the ticket (operations; audited). */
  @Post(':id/github-issue')
  @AdminRoles('operations')
  async issue(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: GithubIssueDto) {
    await this.engineering.escalate(adminId(caller), id, body);
    return this.tickets.getForAdmin(id);
  }

  @Get()
  list(@CurrentCaller() caller: Caller, @Query() filter: AdminTicketFilterDto) {
    return this.tickets.listForAdmin(filter, caller.kind === 'session' ? { id: caller.userId, roles: caller.adminRoles } : undefined);
  }

  /** BitoCard's admins a ticket can be assigned to (active ones), with their teams. */
  @Get('assignees')
  assignees() {
    return this.tickets.assignees();
  }

  /** Customers (every store's) or resellers to open a ticket for, found as the admin types. */
  @Get('requesters')
  requesters(@Query() query: RequesterSearchDto) {
    return this.tickets.findRequesters(query.kind, query.q);
  }

  /** Opens a ticket for a customer or reseller who reached BitoCard another way (WhatsApp, a call), handed to an admin and teams. */
  @Post()
  async open(@CurrentCaller() caller: Caller, @Body() body: AdminOpenTicketDto) {
    const author = await authorOf(this.prisma, caller, 'bitocard');
    return this.tickets.openForRequesterAsAdmin({ id: adminId(caller)!, name: author.name }, { ...body, message: messageBody(body.message, body.message_html, 'message') });
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.tickets.getForAdmin(id);
  }

  @Post(':id/messages')
  async reply(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: TicketMessageDto) {
    return this.tickets.replyAsAdmin(id, await authorOf(this.prisma, caller, 'bitocard'), { visibility: body.visibility, body: messageBody(body.body, body.body_html, 'body') });
  }

  @Post(':id/return')
  @HttpCode(HttpStatus.OK)
  async returnToReseller(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReturnTicketDto) {
    return this.tickets.returnToReseller(adminId(caller), id, await authorOf(this.prisma, caller, 'bitocard'), messageBody(body.note, body.note_html, 'note'));
  }

  @Post(':id/resolve')
  @HttpCode(HttpStatus.OK)
  async resolve(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ResolveTicketDto) {
    return this.tickets.resolveAsAdmin(adminId(caller), id, await authorOf(this.prisma, caller, 'bitocard'), { note: optionalNote(body) });
  }

  @Patch(':id')
  update(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: AdminUpdateTicketDto) {
    return this.tickets.updateAsAdmin(id, body, adminId(caller));
  }

  @Post(':id/drafts/:draft/send')
  @HttpCode(HttpStatus.OK)
  async sendDraft(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Param('draft', ParseUUIDPipe) draft: string, @Body() body: SendDraftDto) {
    return presentTicket(await this.tickets.sendDraft({}, id, draft, await authorOf(this.prisma, caller, 'bitocard'), editedDraft(body)), 'admin');
  }

  @Post(':id/drafts/:draft/discard')
  @HttpCode(HttpStatus.OK)
  async discardDraft(@Param('id', ParseUUIDPipe) id: string, @Param('draft', ParseUUIDPipe) draft: string) {
    return presentTicket(await this.tickets.discardDraft({}, id, draft), 'admin');
  }
}
