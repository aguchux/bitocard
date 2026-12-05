import { Body, Controller, Delete, Get, Global, HttpStatus, Injectable, Logger, Module, Param, Post, Put, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { AuditService } from '../audit/audit.service.js';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, SessionOnly } from '../auth/caller.js';
import { ApiError } from '../common/errors/api-error.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import type { FraudSettings } from '../generated/prisma/client.js';
import { InboxService } from '../notifications/inbox.service.js';
import { ProductOnly } from '../products/product.js';

const day = 24 * 60 * 60 * 1000;

export const recipientBlocked = () =>
  new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'recipient_blocked', 'We cannot send to this number. Contact support if you think this is a mistake.', 'recipient.phone');
export const recipientLimit = () =>
  new ApiError(
    HttpStatus.FORBIDDEN,
    'permission_error',
    'recipient_limit_reached',
    'This number has been topped up from too many different accounts, so we cannot send to it from yours. Use another number or contact support.',
    'recipient.phone',
  );

const presentSettings = (row: FraudSettings) => ({
  object: 'fraud_settings' as const,
  recipient_guard: row.recipientGuard,
  recipient_max_accounts: row.recipientMaxAccounts,
  recipient_window_days: row.recipientWindowDays,
  spin_requires_phone: row.spinRequiresPhone,
  updated_at: row.updatedAt.toISOString(),
});

/** A mobile number in E.164 (`+234…`), or null when it is not one. */
export function e164(raw: string) {
  const parsed = parsePhoneNumberFromString(raw.trim());
  return parsed?.isValid() ? parsed.number : null;
}

/**
 * Fraud controls against one person using many accounts: a mobile number topped up (airtime, data, mobile money) from
 * more than the allowed number of accounts in the window is refused for any new account and flagged for BitoCard; numbers
 * admins block are refused outright; and Spin and win needs a confirmed mobile number, one allowance per number, so new
 * accounts cannot farm the wheel and cash out to one phone.
 */
@Injectable()
export class FraudService {
  private readonly logger = new Logger('Fraud');

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inbox: InboxService,
  ) {}

  async settings() {
    return (await this.prisma.fraudSettings.findUnique({ where: { id: 1 } })) ?? (await this.prisma.fraudSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} }));
  }

  /**
   * Before a customer sends to a mobile number: refused when the number is blocked, or when other accounts have sent to
   * it up to the limit within the window and this account has not (`recipient_limit_reached`). Refusals are recorded and
   * BitoCard's team told once a day per number.
   */
  async checkRecipient(input: { phone: string; customerId: string }, now = new Date()) {
    const phone = input.phone;
    if (await this.prisma.blockedRecipient.findUnique({ where: { phone } })) {
      await this.flag(phone, input.customerId, 'blocked', 0, now);
      throw recipientBlocked();
    }
    const settings = await this.settings();
    if (!settings.recipientGuard) return;
    const since = new Date(now.getTime() - settings.recipientWindowDays * day);
    const uses = await this.prisma.recipientUse.findMany({ where: { phone, lastAt: { gte: since } }, select: { customerId: true } });
    if (uses.some(use => use.customerId === input.customerId)) return;
    if (uses.length < settings.recipientMaxAccounts) return;
    await this.flag(phone, input.customerId, 'too_many_accounts', uses.length, now);
    throw recipientLimit();
  }

  /** After a customer's top-up to a number is placed: counted towards the number's accounts. */
  async recordRecipient(input: { phone: string; customerId: string; storeId: string }, now = new Date()) {
    await this.prisma.recipientUse.upsert({
      where: { phone_customerId: { phone: input.phone, customerId: input.customerId } },
      create: { phone: input.phone, customerId: input.customerId, storeId: input.storeId, firstAt: now, lastAt: now },
      update: { uses: { increment: 1 }, lastAt: now },
    });
  }

  private async flag(phone: string, customerId: string, reason: string, accounts: number, now: Date) {
    await this.prisma.recipientFlag.upsert({
      where: { phone_customerId: { phone, customerId } },
      create: { phone, customerId, reason, accounts, firstAt: now, lastAt: now },
      update: { reason, accounts, attempts: { increment: 1 }, lastAt: now },
    });
    await this.inbox
      .admins('admin.fraud.recipient_flood', {
        subject: `${phone}:${now.toISOString().slice(0, 10)}`,
        title: reason === 'blocked' ? 'Top-up to a blocked number refused' : 'One number, many accounts: top-up refused',
        body:
          reason === 'blocked'
            ? `An account tried to send to ${mask(phone)}, which is blocked.`
            : `${mask(phone)} has been topped up from ${accounts} accounts in the window; another account was refused. Check whether they belong to one person.`,
        link: `/settings/fraud?phone=${encodeURIComponent(phone)}`,
      })
      .catch(error => this.logger.warn({ err: error }, 'Could not tell admins about a refused top-up'));
  }

  /** Spin and win: refused for a blocked number, an unconfirmed one (when required), or one another account spins with. */
  async checkSpinner(customer: { id: string; phone: string | null; phoneVerifiedAt: Date | null }, mode: 'test' | 'live') {
    const settings = await this.settings();
    const phone = customer.phone && customer.phoneVerifiedAt ? customer.phone : null;
    if (phone && (await this.prisma.blockedRecipient.findUnique({ where: { phone } }))) {
      throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'spins_blocked', 'Spin and win is not available for this account. Contact support if you think this is a mistake.');
    }
    if (!settings.spinRequiresPhone) return phone;
    if (!phone) throw new ApiError(HttpStatus.FORBIDDEN, 'permission_error', 'phone_required', 'Confirm your mobile number in your profile to spin.');
    // One allowance per number: another account (at any store) already spun with it, or has it confirmed and spins.
    const other = await this.prisma.spinAllowance.findFirst({
      where: { mode, customerId: { not: customer.id }, OR: [{ phone }, { customer: { phone, phoneVerifiedAt: { not: null } } }] },
      select: { id: true },
    });
    if (other) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'claimed_elsewhere', 'Spin and win is once per person: this mobile number has already had it on another account.');
    return phone;
  }

  // ---- Admins ----

  async updateSettings(actorId: string | null, input: { recipient_guard?: boolean; recipient_max_accounts?: number; recipient_window_days?: number; spin_requires_phone?: boolean }) {
    const before = await this.settings();
    const after = await this.prisma.fraudSettings.update({
      where: { id: 1 },
      data: {
        ...(input.recipient_guard !== undefined ? { recipientGuard: input.recipient_guard } : {}),
        ...(input.recipient_max_accounts !== undefined ? { recipientMaxAccounts: input.recipient_max_accounts } : {}),
        ...(input.recipient_window_days !== undefined ? { recipientWindowDays: input.recipient_window_days } : {}),
        ...(input.spin_requires_phone !== undefined ? { spinRequiresPhone: input.spin_requires_phone } : {}),
        updatedById: actorId,
      },
    });
    await this.audit.record({ actorId, action: 'fraud.settings_changed', targetType: 'fraud_settings', targetId: '1', before: presentSettings(before), after: presentSettings(after) });
    return presentSettings(after);
  }

  async adminSettings() {
    return presentSettings(await this.settings());
  }

  /**
   * Numbers to look at: `flagged` (top-ups refused, newest first), `busiest` (sent to from the most accounts in the
   * window), `blocked`, or one `phone` with every account that sent to it.
   */
  async numbers(filter: { view?: 'flagged' | 'busiest' | 'blocked'; phone?: string }, now = new Date()) {
    const settings = await this.settings();
    const since = new Date(now.getTime() - settings.recipientWindowDays * day);
    const blocked = new Set((await this.prisma.blockedRecipient.findMany({ select: { phone: true } })).map(row => row.phone));
    let phones: string[];
    if (filter.phone) {
      phones = [e164(filter.phone) ?? filter.phone];
    } else if (filter.view === 'blocked') {
      phones = [...blocked];
    } else if (filter.view === 'busiest') {
      const rows = await this.prisma.recipientUse.groupBy({ by: ['phone'], where: { lastAt: { gte: since } }, _count: { _all: true }, orderBy: { _count: { phone: 'desc' } }, take: 50 });
      phones = rows.filter(row => row._count._all > 1).map(row => row.phone);
    } else {
      const rows = await this.prisma.recipientFlag.groupBy({ by: ['phone'], _max: { lastAt: true }, orderBy: { _max: { lastAt: 'desc' } }, take: 50 });
      phones = rows.map(row => row.phone);
    }
    const [uses, flags, blocks] = await Promise.all([
      this.prisma.recipientUse.findMany({ where: { phone: { in: phones } }, orderBy: { lastAt: 'desc' } }),
      this.prisma.recipientFlag.findMany({ where: { phone: { in: phones } }, orderBy: { lastAt: 'desc' } }),
      this.prisma.blockedRecipient.findMany({ where: { phone: { in: phones } } }),
    ]);
    const customerIds = [...new Set([...uses.map(row => row.customerId), ...flags.map(row => row.customerId)])];
    const customers = await this.prisma.customer.findMany({
      where: { id: { in: customerIds } },
      select: { id: true, name: true, email: true, status: true, deletedAt: true, createdAt: true, store: { select: { name: true, reseller: { select: { house: true } } } } },
    });
    const person = (id: string) => {
      const customer = customers.find(item => item.id === id);
      return customer
        ? { id, name: customer.name, email: customer.deletedAt ? null : customer.email, status: customer.deletedAt ? 'deleted' : customer.status, store: customer.store.reseller.house ? 'bitocard.com' : customer.store.name, joined_at: customer.createdAt.toISOString() }
        : { id, name: null, email: null, status: 'unknown', store: null, joined_at: null };
    };
    return {
      object: 'list' as const,
      settings: presentSettings(settings),
      data: phones.map(phone => {
        const used = uses.filter(row => row.phone === phone);
        const refused = flags.filter(row => row.phone === phone);
        const block = blocks.find(row => row.phone === phone);
        return {
          object: 'recipient_number' as const,
          phone,
          blocked: block ? { reason: block.reason, created_at: block.createdAt.toISOString() } : null,
          accounts_in_window: used.filter(row => row.lastAt >= since).length,
          accounts: used.map(row => ({ ...person(row.customerId), uses: row.uses, first_at: row.firstAt.toISOString(), last_at: row.lastAt.toISOString() })),
          refused: refused.map(row => ({ ...person(row.customerId), reason: row.reason, attempts: row.attempts, last_at: row.lastAt.toISOString() })),
          last_refused_at: refused[0]?.lastAt.toISOString() ?? null,
        };
      }),
    };
  }

  async block(actorId: string | null, raw: string, reason: string) {
    const phone = e164(raw);
    if (!phone) throw new ApiError(HttpStatus.BAD_REQUEST, 'invalid_request_error', 'phone_invalid', 'Enter the number with its country code, such as +2348031234567.', 'phone');
    await this.prisma.blockedRecipient.upsert({ where: { phone }, create: { phone, reason: reason.trim(), blockedById: actorId }, update: { reason: reason.trim(), blockedById: actorId } });
    await this.audit.record({ actorId, action: 'fraud.number_blocked', targetType: 'recipient', targetId: phone, after: { reason: reason.trim() } });
    return { object: 'blocked_recipient' as const, phone, reason: reason.trim() };
  }

  async unblock(actorId: string | null, raw: string) {
    const phone = e164(raw) ?? raw;
    const row = await this.prisma.blockedRecipient.findUnique({ where: { phone } });
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'That number is not blocked.');
    await this.prisma.blockedRecipient.delete({ where: { phone } });
    await this.audit.record({ actorId, action: 'fraud.number_unblocked', targetType: 'recipient', targetId: phone, before: { reason: row.reason } });
    return { object: 'blocked_recipient' as const, phone, deleted: true as const };
  }

  /** Counts for the admin dashboard. */
  async glance(now = new Date()) {
    const since = new Date(now.getTime() - day);
    const [refusedToday, numbersFlagged, blocked] = await Promise.all([
      this.prisma.recipientFlag.count({ where: { lastAt: { gte: since } } }),
      this.prisma.recipientFlag.groupBy({ by: ['phone'], where: { lastAt: { gte: since } } }).then(rows => rows.length),
      this.prisma.blockedRecipient.count(),
    ]);
    return { refused_today: refusedToday, numbers_flagged_today: numbersFlagged, numbers_blocked: blocked };
  }
}

const mask = (phone: string) => (phone.length > 7 ? `${phone.slice(0, 5)}•••${phone.slice(-3)}` : phone);

class SettingsDto {
  @IsOptional() @IsBoolean() recipient_guard?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(50) recipient_max_accounts?: number;
  @IsOptional() @IsInt() @Min(1) @Max(365) recipient_window_days?: number;
  @IsOptional() @IsBoolean() spin_requires_phone?: boolean;
}

class NumbersDto {
  @IsOptional() @IsIn(['flagged', 'busiest', 'blocked']) view?: 'flagged' | 'busiest' | 'blocked';
  @IsOptional() @IsString() @Length(4, 20) phone?: string;
}

class BlockDto {
  @IsString() @Length(4, 20) phone: string;
  @IsString() @Length(3, 300) reason: string;
}

/** Admin Settings > Fraud controls: the limits, numbers sent to from many accounts, and blocked numbers. */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@RealmOnly('admin')
@AdminRoles('operations', 'support', 'finance')
@Controller('admin/fraud')
export class AdminFraudController {
  constructor(private readonly fraud: FraudService) {}

  @Get('settings')
  settings() {
    return this.fraud.adminSettings();
  }

  @Put('settings')
  @AdminRoles('operations')
  update(@CurrentCaller() caller: Caller, @Body() body: SettingsDto) {
    return this.fraud.updateSettings(adminId(caller), body);
  }

  @Get('numbers')
  numbers(@Query() query: NumbersDto) {
    return this.fraud.numbers(query);
  }

  @Post('blocked-numbers')
  @AdminRoles('operations', 'support')
  block(@CurrentCaller() caller: Caller, @Body() body: BlockDto) {
    return this.fraud.block(adminId(caller), body.phone, body.reason);
  }

  @Delete('blocked-numbers/:phone')
  @AdminRoles('operations')
  unblock(@CurrentCaller() caller: Caller, @Param('phone') phone: string) {
    return this.fraud.unblock(adminId(caller), phone);
  }
}

/** Global: checkout and Spin and win ask it without importing it. */
@Global()
@Module({ controllers: [AdminFraudController], providers: [FraudService], exports: [FraudService] })
export class FraudModule {}
