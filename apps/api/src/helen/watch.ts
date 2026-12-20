import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Injectable, Logger, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { AuditService } from '../audit/audit.service.js';
import { AdminRoles, type Caller, CurrentCaller, RealmOnly, SessionOnly } from '../auth/caller.js';
import { ApiError } from '../common/errors/api-error.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { adminId } from '../countries/countries.controller.js';
import { PrismaService } from '../database/prisma.service.js';
import { closeAfterMs } from '../email-domains/accounts.js';
import { blockedEmailHash } from '../email-domains/blocked-email.js';
import { Prisma, type HelenSuspect } from '../generated/prisma/client.js';
import { EmailService, type EmailMessage } from '../notifications/email.service.js';
import { InboxService } from '../notifications/inbox.service.js';
import { ProductOnly } from '../products/product.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { AiService } from '../support/ai/ai.service.js';
import { redact } from '../support/redact.js';
import { FraudReserveService, fraudReason } from './fraud-reserve.js';
import { helenModel } from './model.js';
import { createHash } from 'node:crypto';

export type SuspectKind = 'customer' | 'reseller';
export type SuspectStatus = 'watching' | 'open' | 'dismissed' | 'actioned';
export type SuspectAction = 'block' | 'delete' | 'fraud';
export type Signal = { code: string; label: string; count: number; points: number };

const day = 24 * 60 * 60 * 1000;
const ago = (now: Date, days: number) => new Date(now.getTime() - days * day);
const botKinds = ['failed', 'locked', 'missing', 'invalid'];
/** How many accounts Helen reads herself in one run. */
export const aiBatch = 20;

/** A fingerprint of the signals, so Helen reads an account again only when they change. */
export function signalsHash(signals: unknown) {
  const list = (Array.isArray(signals) ? signals : []) as Signal[];
  return createHash('sha256').update(list.map(item => `${item.code}:${item.count}`).sort().join('|')).digest('hex').slice(0, 32);
}

/** What makes a name look made up: the same character three times in a row, digits, keyboard runs, symbols, no vowels, too short. */
export function nameProblems(name: string) {
  const text = name.trim().toLowerCase();
  const problems: string[] = [];
  if (text.length < 3) problems.push('too short');
  if (/(.)\1\1/u.test(text)) problems.push('the same character three or more times in a row');
  if (/\d/.test(text)) problems.push('digits');
  if (/(qwer|wert|erty|asdf|sdfg|dfgh|fghj|ghjk|hjkl|zxcv|xcvb|cvbn|uiop)/.test(text)) problems.push('keyboard run');
  if (/[^\p{L}\s.'’-]/u.test(text)) problems.push('symbols');
  if (text.length >= 3 && !/[aeiouy]/.test(text) && /^[a-z\s.'-]+$/.test(text)) problems.push('no vowels');
  if (/[bcdfghjklmnpqrstvwxz]{5,}/.test(text.replace(/\s+/g, ' '))) problems.push('a long run of consonants');
  return problems;
}

/** An address's local part that looks generated: long digit runs, long consonant runs or repeated characters. */
export function emailProblems(email: string) {
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  const problems: string[] = [];
  if (/\d{5,}/.test(local)) problems.push('a long run of digits');
  if (/[bcdfghjklmnpqrstvwxz]{6,}/.test(local)) problems.push('a long run of consonants');
  if (/(.)\1\1\1/.test(local)) problems.push('repeated characters');
  return problems;
}

/** Helen's instructions for reading one account. */
export const reviewPrompt = [
  'You are Helen, BitoCard’s internal fraud analyst. BitoCard sells gift cards, airtime, data, bills and mobile money top-ups, and runs Spin and win and referral rewards.',
  'You are given one account (a store customer or a reseller) with what BitoCard records about it and the rules’ signals. Judge how likely it is to be a fake, a bot, or one of many accounts run by the same person to farm promotions, top up one number from many accounts, or defraud BitoCard.',
  'Look at: made-up or irregular names (repeated characters, keyboard mashing, digits, no vowels, the same name on many accounts), generated-looking email addresses, numbers topped up by many accounts, failed human checks, chargebacks, rejected deposits or gift cards, referral bursts, and anything inconsistent. A real person with an unusual but genuine name is not suspicious on that alone.',
  'Answer with JSON only, no other words: {"score": 0-100, "verdict": "clear" | "watch" | "suspicious" | "fraud", "reasons": ["short reason", ...]} with at most four reasons, each under 25 words, plain English, no personal data beyond what is needed.',
].join('\n');

/** Helen's answer as { score, verdict, reasons }, or null when it is not the JSON asked for. */
export function parseReview(text: string | null) {
  if (!text) return null;
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return null;
  try {
    const value = JSON.parse(match[0]) as { score?: unknown; verdict?: unknown; reasons?: unknown };
    const score = Math.round(Number(value.score));
    if (!Number.isFinite(score) || score < 0 || score > 100) return null;
    const verdicts = ['clear', 'watch', 'suspicious', 'fraud'];
    const verdict = verdicts.includes(String(value.verdict)) ? String(value.verdict) : score >= 80 ? 'fraud' : score >= 60 ? 'suspicious' : score >= 30 ? 'watch' : 'clear';
    const reasons = (Array.isArray(value.reasons) ? value.reasons : []).map(item => String(item).trim()).filter(Boolean).slice(0, 4);
    return { score, verdict, reasons };
  } catch {
    return null;
  }
}

/** What each signal means, and how many points one of it adds (`cap`: at most this many points from it). */
const signalRules: Record<string, { label: string; points: number; cap: number }> = {
  recipient_refused: { label: 'Top-ups refused: number already used by other accounts', points: 3, cap: 9 },
  shared_number: { label: 'Tops up numbers another account also tops up', points: 1, cap: 4 },
  crowded_number: { label: 'Tops up numbers that 3 or more accounts top up', points: 3, cap: 9 },
  irregular_name: { label: 'Irregular name (repeated characters, keyboard runs, digits or symbols)', points: 2, cap: 2 },
  random_email: { label: 'Email address looks generated', points: 1, cap: 1 },
  same_name: { label: 'Same name as 3 or more accounts made this month', points: 2, cap: 2 },
  blocked_number: { label: 'Has or tops up a blocked number', points: 5, cap: 10 },
  bot_failures: { label: 'Failed the human check 5 or more times in a week', points: 2, cap: 4 },
  airtime_strikes: { label: 'Airtime sent but never received (strikes)', points: 3, cap: 9 },
  deposits_rejected: { label: 'Bank deposits rejected', points: 2, cap: 6 },
  gift_cards_rejected: { label: 'Gift cards sold and rejected', points: 1, cap: 4 },
  chargebacks: { label: 'Chargebacks on payments', points: 5, cap: 15 },
  shared_bvn: { label: 'Same BVN as other accounts', points: 3, cap: 9 },
  referral_burst: { label: '10 or more referrals in a week', points: 3, cap: 3 },
  referrals_unconfirmed: { label: 'Most of those referrals never confirmed their email', points: 2, cap: 2 },
  reseller_chargebacks: { label: 'Chargebacks on the reseller’s own top-ups', points: 4, cap: 12 },
  disputes_lost: { label: 'Disputes decided against the store', points: 2, cap: 6 },
  shared_signup_phone: { label: 'Sign-up mobile number used by other resellers', points: 3, cap: 3 },
  customers_flagged: { label: 'Their stores’ customers refused for shared numbers', points: 1, cap: 6 },
  card_load_unload: { label: 'Loads a virtual card and moves the money off within the hour, repeatedly', points: 3, cap: 9 },
  card_decline_closures: { label: 'Virtual cards closed by the card partner after repeated declines', points: 2, cap: 6 },
};

function signal(code: string, count: number): Signal {
  const rule = signalRules[code];
  return { code, label: rule.label, count, points: Math.min(rule.cap, count * rule.points) };
}

type Tally = Map<string, Signal[]>;
function add(tally: Tally, id: string, code: string, count: number) {
  if (!count) return;
  const list = tally.get(id) ?? [];
  list.push(signal(code, count));
  tally.set(id, list);
}

const escape = (value: string) => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
const when = (date: Date) => `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function message(to: string, subject: string, paragraphs: string[]): EmailMessage {
  const html = [
    '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#070f4c">',
    `<h1 style="font-size:20px">${escape(subject)}</h1>`,
    ...paragraphs.map(paragraph => `<p style="font-size:15px;line-height:1.5">${escape(paragraph)}</p>`),
    '</div>',
  ].join('');
  return { to, subject, html, text: [subject, '', ...paragraphs].join('\n') };
}

/** What the person is told: never the signals or the admin's reason, only what happened and where to ask. */
export function actionEmail(to: string, input: { action: SuspectAction | 'restored'; account: string; support: string; closeAt?: Date }) {
  const { account, support } = input;
  switch (input.action) {
    case 'block':
      return message(to, `Your ${account} account is blocked`, [
        `We found activity on your ${account} account (${to}) that may go against our terms, so it is blocked while our team reviews it: you cannot sign in, buy or sell, this address cannot be used to sign up again, and the account's mobile numbers cannot be topped up.`,
        `If our review finds it was a mistake, we will unblock it and tell you. If you think it is a mistake, contact ${support}.`,
      ]);
    case 'delete':
      return message(to, `Your ${account} account will be deleted in 24 hours`, [
        `We reviewed your ${account} account (${to}) and found activity that goes against our terms. It stays blocked and will be deleted on ${when(input.closeAt!)}, with its personal details removed. Orders already made stay on record.`,
        'If your wallet still holds money, or an order, trade or payout is still open, the account is not deleted until that is settled.',
        `If you think this is a mistake, contact ${support} before then.`,
      ]);
    case 'fraud':
      return message(to, `Your ${account} account is closed`, [
        `We found activity on your ${account} account (${to}) that we believe is fraud. The account is blocked, the balance it held is withheld under our terms while the matter is reviewed, and the account will be deleted with its personal details removed. Orders already made stay on record.`,
        'This address cannot be used to sign up again, and the account\'s mobile numbers cannot be topped up.',
        `If you think this is a mistake, contact ${support}.`,
      ]);
    default:
      return message(to, `Your ${account} account is unblocked`, [`We have reviewed your ${account} account (${to}) and it is unblocked. You can sign in and use it as before.`]);
  }
}

/**
 * Helen's watch: every hour she scores store customers and resellers on what BitoCard already records (top-ups refused
 * for shared numbers, numbers many accounts top up, blocked numbers, human check failures, airtime strikes, rejected
 * deposits and gift cards, chargebacks, shared BVNs, referral bursts; for resellers their own chargebacks, disputes
 * lost, shared sign-up numbers and their customers' flags), and lists those at or above the minimum score on Helen >
 * Suspicious accounts, and Helen blocks each one at once: the account shut out (a customer disabled and signed out, a
 * reseller suspended), its address barred from signing up or in again and its numbers from top-ups, the person emailed.
 * Admins (operations) review her reasons and unblock it, or mark it for deletion in 24 hours (the person emailed again).
 */
@Injectable()
export class HelenWatchService {
  private readonly logger = new Logger('HelenWatch');

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly inbox: InboxService,
    private readonly audit: AuditService,
    private readonly integrations: IntegrationsService,
    private readonly ai: AiService,
    private readonly reserve: FraudReserveService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async settings() {
    const row = await this.prisma.helenSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
    return {
      object: 'helen_watch_settings' as const,
      watch_enabled: row.watchEnabled,
      min_score: row.minScore,
      ai_review: row.aiReview,
      ai_min_score: row.aiMinScore,
      /** Accounts flagged for fraud that hold money are blocked, their money moved to the fraud reserve, and deleted. */
      fraud_sweep: row.fraudSweep,
      /** Whether Helen's model is set, so she can read accounts herself (else only the rules score them). */
      ai_available: Boolean(helenModel(this.integrations, this.ai)),
      updated_at: row.updatedAt.toISOString(),
    };
  }

  async updateSettings(actorId: string | null, input: { watch_enabled?: boolean; min_score?: number; ai_review?: boolean; ai_min_score?: number; fraud_sweep?: boolean }) {
    const before = await this.prisma.helenSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
    const after = await this.prisma.helenSettings.update({
      where: { id: 1 },
      data: {
        ...(input.watch_enabled !== undefined ? { watchEnabled: input.watch_enabled } : {}),
        ...(input.min_score !== undefined ? { minScore: input.min_score } : {}),
        ...(input.ai_review !== undefined ? { aiReview: input.ai_review } : {}),
        ...(input.ai_min_score !== undefined ? { aiMinScore: input.ai_min_score } : {}),
        ...(input.fraud_sweep !== undefined ? { fraudSweep: input.fraud_sweep } : {}),
        updatedById: actorId,
      },
    });
    await this.audit.record({ actorId, action: 'helen.watch_settings_changed', targetType: 'helen_settings', targetId: '1', before, after });
    return this.settings();
  }

  // ---- Finding them ----

  /**
   * The hourly job. Every account with any signal is a candidate (kept as `watching`); Helen reads up to
   * `aiBatch` of them herself, the highest first, whenever their signals changed or a week passed. One is listed
   * (`open`) when the rules' score reaches the minimum or Helen's reaches hers. Safe to run twice.
   */
  async run(now = new Date()) {
    const settings = await this.prisma.helenSettings.upsert({ where: { id: 1 }, create: { id: 1 }, update: {} });
    if (!settings.watchEnabled) return { skipped: 'watch_off' };
    const customers = await this.customerSignals(now);
    const resellers = await this.resellerSignals(now);
    let candidates = 0;
    for (const [kind, tally] of [['customer', customers], ['reseller', resellers]] as const) {
      const live = await this.liveSubjects(kind, [...tally.keys()]);
      for (const [subjectId, signals] of tally) {
        if (!live.has(subjectId)) continue;
        const score = signals.reduce((sum, item) => sum + item.points, 0);
        candidates += 1;
        const json = signals as unknown as Prisma.InputJsonValue;
        await this.prisma.helenSuspect.upsert({
          where: { kind_subjectId: { kind, subjectId } },
          create: { kind, subjectId, score, signals: json, status: 'watching', firstSeenAt: now, lastSeenAt: now },
          update: { score, signals: json, lastSeenAt: now },
        });
      }
    }
    // Candidates no longer found leave; blocked, unblocked and deleting ones are kept as a record.
    const dropped = await this.prisma.helenSuspect.deleteMany({ where: { status: 'watching', lastSeenAt: { lt: now } } });
    const reviewed = settings.aiReview ? await this.review(now) : 0;
    // Helen blocks at once every account either score lists (one an admin unblocked only when a score rose since),
    // and the person is emailed; admins then review her reasons and unblock it or mark it for deletion.
    // An account flagged for fraud (her verdict, or a link to fraud already found) that holds money is never only
    // watched: it is blocked, its money moved to the fraud reserve, and it is deleted at the next deletion run.
    let blocked = 0;
    let swept = 0;
    const rows = await this.prisma.helenSuspect.findMany({ where: { status: { in: ['watching', 'dismissed', 'open'] } } });
    for (const row of rows) {
      try {
        const fraud = settings.fraudSweep ? fraudReason(row) : null;
        const rose = row.score > (row.dismissedScore ?? 0) || (row.aiScore ?? 0) > (row.dismissedAiScore ?? 100);
        const money = fraud && (row.status !== 'dismissed' || rose) ? await this.reserve.holdsMoney(row.kind as SuspectKind, row.subjectId) : false;
        if (row.status === 'open') {
          if (fraud && money && (await this.sweepAndDelete(row, fraud, now))) swept += 1;
          continue;
        }
        const listed = row.score >= settings.minScore || (row.aiScore ?? 0) >= settings.aiMinScore;
        if (!listed && !money) continue;
        if (row.status === 'dismissed' && !rose) continue;
        if (!(await this.block(row, now))) continue;
        blocked += 1;
        if (fraud && money) {
          const fresh = await this.prisma.helenSuspect.findUniqueOrThrow({ where: { id: row.id } });
          if (await this.sweepAndDelete(fresh, fraud, now)) swept += 1;
        }
      } catch (error) {
        this.logger.warn({ err: error, suspectId: row.id }, 'Helen could not block an account');
      }
    }
    // Money that reached a fraud account after it was swept (a top-up confirmed late) follows it into the reserve.
    const deleting = await this.prisma.helenSuspect.findMany({ where: { status: 'actioned', action: 'deletion' } });
    for (const row of deleting) {
      const detail = (row.actionDetail ?? {}) as ActionDetail;
      if (!detail.fraud) continue;
      try {
        const credits = await this.reserve.sweep(row, detail.fraud);
        if (credits.length) await this.prisma.helenSuspect.update({ where: { id: row.id }, data: { actionDetail: { ...detail, reserve_credit_ids: [...(detail.reserve_credit_ids ?? []), ...credits.map(item => item.id)] } as Prisma.InputJsonValue } });
      } catch (error) {
        this.logger.warn({ err: error, suspectId: row.id }, 'Helen could not move late money to the fraud reserve');
      }
    }
    if (blocked || swept) {
      await this.inbox.admins('admin.helen.suspects', {
        subject: `helen-blocked:${now.toISOString().slice(0, 13)}`,
        title: swept ? `Helen closed ${swept} fraud account${swept === 1 ? '' : 's'} holding money` : `Helen blocked ${blocked} account${blocked === 1 ? '' : 's'}`,
        body: swept
          ? 'Their money is in the fraud reserve (Helen > Fraud reserve) and they are deleted at the next deletion run. Unblocking one gives its money back.'
          : 'Review her reasons, then unblock each one or mark it for deletion.',
        link: swept ? '/helen/reserve' : '/helen/suspects',
      });
    }
    const open = await this.prisma.helenSuspect.count({ where: { status: 'open' } });
    return { candidates, reviewed, blocked, swept, open, dropped: dropped.count };
  }

  /**
   * Helen reads the candidates herself: each account's profile and signals, scored 0 to 100 with a verdict and her
   * reasons. At most `aiBatch` a run, highest rules' score first, each once its signals changed or a week on. A failed
   * call leaves the account for the next run; the rules still list it.
   */
  private async review(now: Date) {
    const model = helenModel(this.integrations, this.ai);
    if (!model) return 0;
    const rows = await this.prisma.helenSuspect.findMany({ where: { status: { in: ['watching', 'open', 'dismissed'] } }, orderBy: { score: 'desc' }, take: 500 });
    const due = rows.filter(row => row.aiSignalsHash !== signalsHash(row.signals) || !row.aiReviewedAt || now.getTime() - row.aiReviewedAt.getTime() > 7 * day).slice(0, aiBatch);
    let reviewed = 0;
    for (const row of due) {
      try {
        const profile = await this.profile(row);
        if (!profile) continue;
        const reply = await this.ai.internalReply({ ...model, kind: 'helen' }, { system: reviewPrompt, messages: [{ role: 'user', content: profile }], maxTokens: 400 });
        const verdict = parseReview(reply.text);
        if (!verdict) continue;
        await this.prisma.helenSuspect.update({
          where: { id: row.id },
          data: { aiScore: verdict.score, aiVerdict: verdict.verdict, aiReason: redact(verdict.reasons.join(' ')).slice(0, 1000), aiReviewedAt: now, aiSignalsHash: signalsHash(row.signals) },
        });
        reviewed += 1;
      } catch (error) {
        this.logger.warn({ err: error, suspectId: row.id }, 'Helen could not review an account');
        break;
      }
    }
    return reviewed;
  }

  /** What Helen reads about an account: who it is, how it has behaved, and the rules' signals. Never codes or card numbers. */
  private async profile(row: HelenSuspect) {
    const signals = (row.signals as unknown as Signal[]).map(item => `- ${item.label}: ${item.count}`).join('\n') || '- none';
    if (row.kind === 'customer') {
      const customer = await this.prisma.customer.findUnique({ where: { id: row.subjectId }, include: { store: { select: { name: true, reseller: { select: { house: true } } } }, phones: { select: { phone: true } } } });
      if (!customer) return null;
      const [orders, delivered, recipients, sameNameEmail, referrals] = await Promise.all([
        this.prisma.checkout.count({ where: { customerId: customer.id } }),
        this.prisma.checkout.count({ where: { customerId: customer.id, status: 'completed' } }),
        this.prisma.$queryRaw<Array<{ phone: string; accounts: number; uses: number }>>`
          SELECT u.phone, (SELECT count(DISTINCT o.customer_id)::int FROM recipient_uses o WHERE o.phone = u.phone) AS accounts, u.uses
          FROM recipient_uses u WHERE u.customer_id = ${customer.id}::uuid ORDER BY u.last_at DESC LIMIT 10`,
        this.prisma.customer.count({ where: { id: { not: customer.id }, name: { equals: customer.name, mode: 'insensitive' }, deletedAt: null } }),
        this.prisma.customer.count({ where: { referredById: customer.id } }),
      ]);
      return [
        'Account: store customer',
        `Name: ${customer.name}`,
        `Email: ${customer.email} (confirmed: ${customer.emailVerifiedAt ? 'yes' : 'no'})`,
        `Store: ${customer.store.reseller?.house ? 'bitocard.com (BitoCard’s own)' : customer.store.name}; country ${customer.country ?? 'not set'}; signed up ${customer.createdAt.toISOString().slice(0, 10)} via ${customer.signupChannel ?? 'web'}`,
        `Last sign-in: ${customer.lastSignInAt?.toISOString().slice(0, 10) ?? 'never'}; failed sign-ins now: ${customer.failedSignIns}`,
        `Confirmed mobile numbers: ${customer.phones.length}; other accounts with exactly the same name: ${sameNameEmail}; people they referred: ${referrals}`,
        `Checkouts: ${orders} (${delivered} delivered)`,
        `Numbers they topped up (number's last 4 digits, how many accounts top it up, their uses): ${recipients.map(item => `…${item.phone.slice(-4)} ${item.accounts} accounts, ${item.uses} uses`).join('; ') || 'none'}`,
        `Signals:\n${signals}`,
      ].join('\n');
    }
    const reseller = await this.prisma.reseller.findUnique({ where: { id: row.subjectId }, include: { members: { include: { user: { select: { name: true, email: true, createdAt: true } } } }, stores: { select: { name: true, subdomain: true, status: true } } } });
    if (!reseller) return null;
    const [orders, customers] = await Promise.all([
      this.prisma.order.count({ where: { resellerId: reseller.id, mode: 'live' } }),
      this.prisma.customer.count({ where: { store: { resellerId: reseller.id } } }),
    ]);
    return [
      'Account: reseller (business selling through BitoCard)',
      `Business name: ${reseller.name}; country ${reseller.country ?? 'not set'}; status ${reseller.status}; identity verified: ${reseller.verifiedAt ? 'yes' : 'no'}; signed up ${reseller.createdAt.toISOString().slice(0, 10)}`,
      `Team: ${reseller.members.map(member => `${member.user.name} <${member.user.email}> (${member.role})`).join('; ')}`,
      `Stores: ${reseller.stores.map(store => `${store.name} (${store.subdomain}, ${store.status})`).join('; ') || 'none'}`,
      `Live orders: ${orders}; their stores' customers: ${customers}`,
      `Signals:\n${signals}`,
    ].join('\n');
  }

  /** Only accounts still there to act on: customers not deleted or disabled, resellers not BitoCard's own or suspended. */
  private async liveSubjects(kind: SuspectKind, ids: string[]) {
    if (!ids.length) return new Set<string>();
    const rows =
      kind === 'customer'
        ? await this.prisma.customer.findMany({ where: { id: { in: ids }, deletedAt: null, status: 'active' }, select: { id: true } })
        : await this.prisma.reseller.findMany({ where: { id: { in: ids }, house: false, platform: 'bitocard', status: { not: 'suspended' } }, select: { id: true } });
    return new Set(rows.map(row => row.id));
  }

  private async customerSignals(now: Date): Promise<Tally> {
    const tally: Tally = new Map();
    const d7 = ago(now, 7);
    const d30 = ago(now, 30);
    const d90 = ago(now, 90);
    const d180 = ago(now, 180);
    const [flags, shared, blockedUse, blockedOwn, bots, strikes, deposits, giftCards, chargebacks, bvns, referrals, unconfirmed] = await Promise.all([
      this.prisma.recipientFlag.groupBy({ by: ['customerId'], where: { lastAt: { gte: d30 } }, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ id: string; n2: number; n3: number }>>`
        SELECT u.customer_id AS id, count(*) FILTER (WHERE p.accounts = 2)::int AS n2, count(*) FILTER (WHERE p.accounts >= 3)::int AS n3 FROM recipient_uses u
        JOIN (SELECT phone, count(DISTINCT customer_id) AS accounts FROM recipient_uses WHERE last_at >= ${d90} GROUP BY phone HAVING count(DISTINCT customer_id) >= 2) p ON p.phone = u.phone
        WHERE u.last_at >= ${d90} GROUP BY u.customer_id`,
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT u.customer_id AS id, count(*)::int AS n FROM recipient_uses u JOIN blocked_recipients b ON b.phone = u.phone GROUP BY u.customer_id`,
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT id, count(*)::int AS n FROM (
          SELECT cp.customer_id AS id FROM customer_phones cp JOIN blocked_recipients b ON b.phone = cp.phone
          UNION ALL
          SELECT c.id FROM customers c JOIN blocked_recipients b ON b.phone = c.phone WHERE c.phone_verified_at IS NOT NULL
        ) x GROUP BY id`,
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT c.id, count(*)::int AS n FROM human_check_events e JOIN customers c ON lower(c.email) = lower(e.email)
        WHERE e.created_at >= ${d7} AND e.kind = ANY(${botKinds}) AND c.deleted_at IS NULL
        GROUP BY c.id HAVING count(*) >= 5`,
      this.prisma.airtimeSale.groupBy({ by: ['customerId'], where: { struckAt: { gte: d90 } }, _count: { _all: true } }),
      this.prisma.bankDeposit.groupBy({ by: ['customerId'], where: { status: 'rejected', decidedAt: { gte: d90 } }, _count: { _all: true } }),
      this.prisma.giftCardSale.groupBy({ by: ['customerId'], where: { status: 'rejected', decidedAt: { gte: d90 } }, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT p.customer_id AS id, count(*)::int AS n FROM chargebacks cb JOIN payments p ON p.id = cb.payment_id
        WHERE p.customer_id IS NOT NULL AND cb.opened_at >= ${d180} GROUP BY p.customer_id`,
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        WITH f AS (SELECT bvn_fingerprint, count(*)::int AS n FROM customers WHERE bvn_fingerprint IS NOT NULL AND deleted_at IS NULL GROUP BY bvn_fingerprint HAVING count(*) > 1)
        SELECT c.id, f.n - 1 AS n FROM customers c JOIN f ON f.bvn_fingerprint = c.bvn_fingerprint`,
      this.prisma.customer.groupBy({ by: ['referredById'], where: { referredById: { not: null }, createdAt: { gte: d7 } }, _count: { _all: true } }),
      this.prisma.customer.groupBy({ by: ['referredById'], where: { referredById: { not: null }, createdAt: { gte: d7 }, emailVerifiedAt: null }, _count: { _all: true } }),
    ]);
    for (const row of flags) add(tally, row.customerId, 'recipient_refused', row._count._all);
    for (const row of shared) {
      add(tally, row.id, 'shared_number', row.n2);
      add(tally, row.id, 'crowded_number', row.n3);
    }
    await this.nameSignals(tally, now);
    const blocked = new Map<string, number>();
    for (const row of [...blockedUse, ...blockedOwn]) blocked.set(row.id, (blocked.get(row.id) ?? 0) + row.n);
    for (const [id, n] of blocked) add(tally, id, 'blocked_number', n);
    for (const row of bots) add(tally, row.id, 'bot_failures', row.n >= 15 ? 2 : 1);
    for (const row of strikes) add(tally, row.customerId, 'airtime_strikes', row._count._all);
    for (const row of deposits) add(tally, row.customerId, 'deposits_rejected', row._count._all);
    for (const row of giftCards) if (row._count._all >= 2) add(tally, row.customerId, 'gift_cards_rejected', row._count._all);
    for (const row of chargebacks) add(tally, row.id, 'chargebacks', row.n);
    for (const row of bvns) add(tally, row.id, 'shared_bvn', row.n);
    for (const row of referrals) {
      if (!row.referredById || row._count._all < 10) continue;
      add(tally, row.referredById, 'referral_burst', 1);
      const waiting = unconfirmed.find(item => item.referredById === row.referredById)?._count._all ?? 0;
      if (waiting * 2 >= row._count._all) add(tally, row.referredById, 'referrals_unconfirmed', 1);
    }
    await this.cardSignals(tally, now);
    return tally;
  }

  /**
   * Virtual cards (plan, section 12): money loaded onto a card and moved off it again within the hour, more than once
   * in 30 days (passing money through a card), and cards the issuer closed after repeated declines in 90 days.
   */
  private async cardSignals(tally: Tally, now: Date) {
    const d30 = ago(now, 30);
    const d90 = ago(now, 90);
    const [through, closures] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT ch.customer_id AS id, count(*)::int AS n FROM card_movements f
        JOIN cards c ON c.id = f.card_id JOIN cardholders ch ON ch.id = c.cardholder_id
        WHERE f.kind = 'fund' AND f.status = 'succeeded' AND f.created_at >= ${d30} AND ch.customer_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM card_movements u WHERE u.card_id = f.card_id AND u.kind = 'unload' AND u.status = 'succeeded'
                      AND u.created_at > f.created_at AND u.created_at <= f.created_at + interval '1 hour')
        GROUP BY ch.customer_id HAVING count(*) >= 2`,
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT ch.customer_id AS id, count(*)::int AS n FROM cards c JOIN cardholders ch ON ch.id = c.cardholder_id
        WHERE c.status = 'terminated' AND c.terminated_at >= ${d90} AND c.status_reason ILIKE '%decline%' AND ch.customer_id IS NOT NULL
        GROUP BY ch.customer_id HAVING count(*) >= 2`,
    ]);
    for (const row of through) add(tally, row.id, 'card_load_unload', row.n);
    for (const row of closures) add(tally, row.id, 'card_decline_closures', row.n);
  }

  /** Customers whose names or addresses look made up, and names shared by many new accounts. */
  private async nameSignals(tally: Tally, now: Date) {
    const d30 = ago(now, 30);
    // Postgres regular expressions without back-references (PGlite drops queries that use them): the checks are spelled out.
    const triple = `(${[...'abcdefghijklmnopqrstuvwxyz0123456789'].map(char => char.repeat(3)).join('|')})`;
    const quadruple = `(${[...'abcdefghijklmnopqrstuvwxyz0123456789'].map(char => char.repeat(4)).join('|')})`;
    const keyboard = '(qwer|wert|erty|asdf|sdfg|dfgh|fghj|ghjk|hjkl|zxcv|xcvb|cvbn|uiop)';
    const odd = await this.prisma.$queryRaw<Array<{ id: string; name: string; email: string }>>`
      SELECT id, name, email FROM customers
      WHERE deleted_at IS NULL AND status = 'active' AND (
        length(trim(name)) < 3 OR lower(name) ~ ${triple} OR name ~ '[0-9]' OR lower(name) ~ ${keyboard}
        OR lower(name) ~ '[bcdfghjklmnpqrstvwxz]{5,}' OR lower(name) !~ '[aeiouy]'
        OR split_part(email, '@', 1) ~ '[0-9]{5,}' OR lower(split_part(email, '@', 1)) ~ '[bcdfghjklmnpqrstvwxz]{6,}' OR lower(split_part(email, '@', 1)) ~ ${quadruple}
      )
      ORDER BY created_at DESC LIMIT 2000`;
    for (const row of odd) {
      if (nameProblems(row.name).length) add(tally, row.id, 'irregular_name', 1);
      if (emailProblems(row.email).length) add(tally, row.id, 'random_email', 1);
    }
    const twins = await this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
      WITH n AS (SELECT lower(trim(name)) AS name FROM customers WHERE deleted_at IS NULL AND created_at >= ${d30} GROUP BY lower(trim(name)) HAVING count(*) >= 3)
      SELECT c.id, 1 AS n FROM customers c JOIN n ON n.name = lower(trim(c.name)) WHERE c.deleted_at IS NULL AND c.created_at >= ${d30} LIMIT 2000`;
    for (const row of twins) add(tally, row.id, 'same_name', 1);
  }

  private async resellerSignals(now: Date): Promise<Tally> {
    const tally: Tally = new Map();
    const d7 = ago(now, 7);
    const d30 = ago(now, 30);
    const d180 = ago(now, 180);
    const [chargebacks, disputes, phones, bots, flagged] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT cb.reseller_id AS id, count(*)::int AS n FROM chargebacks cb JOIN payments p ON p.id = cb.payment_id
        WHERE p.customer_id IS NULL AND cb.mode = 'live' AND cb.opened_at >= ${d180} GROUP BY cb.reseller_id`,
      this.prisma.dispute.groupBy({ by: ['resellerId'], where: { mode: 'live', outcome: { in: ['refund_customer', 'accept_chargeback'] }, resolvedAt: { gte: d180 } }, _count: { _all: true } }),
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        WITH f AS (SELECT signup_phone FROM resellers WHERE signup_phone IS NOT NULL AND house = false GROUP BY signup_phone HAVING count(*) > 1)
        SELECT r.id, 1 AS n FROM resellers r JOIN f ON f.signup_phone = r.signup_phone`,
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT m.reseller_id AS id, count(*)::int AS n FROM human_check_events e
        JOIN users u ON u.realm = 'reseller' AND lower(u.email) = lower(e.email)
        JOIN reseller_members m ON m.user_id = u.id
        WHERE e.created_at >= ${d7} AND e.kind = ANY(${botKinds}) GROUP BY m.reseller_id HAVING count(*) >= 5`,
      this.prisma.$queryRaw<Array<{ id: string; n: number }>>`
        SELECT s.reseller_id AS id, count(*)::int AS n FROM recipient_flags f
        JOIN customers c ON c.id = f.customer_id JOIN stores s ON s.id = c.store_id
        WHERE f.last_at >= ${d30} GROUP BY s.reseller_id HAVING count(*) >= 5`,
    ]);
    for (const row of chargebacks) add(tally, row.id, 'reseller_chargebacks', row.n);
    for (const row of disputes) if (row._count._all >= 2) add(tally, row.resellerId, 'disputes_lost', row._count._all);
    for (const row of phones) add(tally, row.id, 'shared_signup_phone', 1);
    for (const row of bots) add(tally, row.id, 'bot_failures', row.n >= 15 ? 2 : 1);
    for (const row of flagged) add(tally, row.id, 'customers_flagged', Math.floor(row.n / 5));
    const owners = await this.prisma.reseller.findMany({
      where: { house: false, platform: 'bitocard', status: { not: 'suspended' }, createdAt: { gte: ago(now, 180) } },
      select: { id: true, name: true, members: { where: { role: 'owner' }, select: { user: { select: { name: true, email: true } } } } },
      take: 5000,
    });
    for (const reseller of owners) {
      const owner = reseller.members[0]?.user;
      if (nameProblems(reseller.name).length || (owner && nameProblems(owner.name).length)) add(tally, reseller.id, 'irregular_name', 1);
      if (owner && emailProblems(owner.email).length) add(tally, reseller.id, 'random_email', 1);
    }
    return tally;
  }

  // ---- Admins ----

  async list(filter: { status?: SuspectStatus; kind?: SuspectKind }) {
    const status = filter.status ?? 'open';
    const rows = await this.prisma.helenSuspect.findMany({
      where: { status, ...(filter.kind ? { kind: filter.kind } : {}) },
      orderBy: status === 'open' || status === 'watching' ? [{ aiScore: { sort: 'desc', nulls: 'last' } }, { score: 'desc' }, { lastSeenAt: 'desc' }] : { decidedAt: 'desc' },
      take: 200,
    });
    const counts = await this.prisma.helenSuspect.groupBy({ by: ['status'], _count: { _all: true } });
    const subjects = await this.subjects(rows);
    const withheld = await this.reserve.bySuspect(rows.map(row => row.id));
    return {
      object: 'list' as const,
      counts: { watching: 0, open: 0, dismissed: 0, actioned: 0, ...Object.fromEntries(counts.map(row => [row.status, row._count._all])) },
      data: rows.map(row => this.present(row, subjects.get(`${row.kind}:${row.subjectId}`) ?? null, withheld.get(row.id) ?? [])),
    };
  }

  async get(id: string) {
    const row = await this.row(id);
    const subjects = await this.subjects([row]);
    const withheld = await this.reserve.bySuspect([row.id]);
    return this.present(row, subjects.get(`${row.kind}:${row.subjectId}`) ?? null, withheld.get(row.id) ?? []);
  }

  private async subjects(rows: HelenSuspect[]) {
    const map = new Map<string, Subject>();
    const customerIds = rows.filter(row => row.kind === 'customer').map(row => row.subjectId);
    const resellerIds = rows.filter(row => row.kind === 'reseller').map(row => row.subjectId);
    const closures = await this.prisma.emailDomainClosure.findMany({
      where: { source: 'admin', closedAt: null, clearedAt: null, sparedAt: null, OR: [{ kind: 'customer', subjectId: { in: customerIds } }, { kind: 'user' }] },
      select: { kind: true, subjectId: true, closeAfter: true, keptReason: true },
    });
    const [customers, resellers] = await Promise.all([
      this.prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true, email: true, status: true, deletedAt: true, country: true, createdAt: true, store: { select: { name: true, reseller: { select: { id: true, name: true, house: true } } } } } }),
      this.prisma.reseller.findMany({ where: { id: { in: resellerIds } }, select: { id: true, name: true, status: true, country: true, createdAt: true, members: { where: { role: 'owner' }, select: { user: { select: { id: true, name: true, email: true } } } } } }),
    ]);
    for (const customer of customers) {
      const closure = closures.find(item => item.kind === 'customer' && item.subjectId === customer.id);
      map.set(`customer:${customer.id}`, {
        name: customer.name,
        email: customer.email,
        status: customer.deletedAt ? 'deleted' : customer.status === 'active' ? 'active' : 'blocked',
        country: customer.country,
        joined_at: customer.createdAt.toISOString(),
        store: { name: customer.store.name, house: Boolean(customer.store.reseller?.house) },
        reseller: customer.store.reseller?.house ? null : customer.store.reseller ? { id: customer.store.reseller.id, name: customer.store.reseller.name } : null,
        link: `/storefront/customers/${customer.id}`,
        deletes_at: closure ? closure.closeAfter.toISOString() : null,
        deletion_kept: closure?.keptReason ?? null,
      });
    }
    for (const reseller of resellers) {
      const owner = reseller.members[0]?.user ?? null;
      const closure = owner ? closures.find(item => item.kind === 'user' && item.subjectId === owner.id) : undefined;
      map.set(`reseller:${reseller.id}`, {
        name: reseller.name,
        email: owner?.email ?? null,
        status: owner?.email.endsWith('@deleted.bitocard.invalid') ? 'deleted' : reseller.status,
        country: reseller.country,
        joined_at: reseller.createdAt.toISOString(),
        store: null,
        reseller: { id: reseller.id, name: reseller.name },
        link: `/resellers/${reseller.id}`,
        deletes_at: closure ? closure.closeAfter.toISOString() : null,
        deletion_kept: closure?.keptReason ?? null,
      });
    }
    return map;
  }

  private present(row: HelenSuspect, subject: Subject | null, withheld: Withheld = []) {
    return {
      object: 'helen_suspect' as const,
      id: row.id,
      kind: row.kind as SuspectKind,
      subject_id: row.subjectId,
      score: row.score,
      signals: row.signals as unknown as Signal[],
      /** Helen's own reading of the account: 0 to 100, her verdict and why (null until she has read it). */
      ai: row.aiReviewedAt ? { score: row.aiScore, verdict: row.aiVerdict, reason: row.aiReason, reviewed_at: row.aiReviewedAt.toISOString() } : null,
      status: row.status as SuspectStatus,
      action: row.action,
      note: row.note,
      first_seen_at: row.firstSeenAt.toISOString(),
      last_seen_at: row.lastSeenAt.toISOString(),
      decided_at: row.decidedAt?.toISOString() ?? null,
      /** Why it counts as fraud, when Helen closed it for fraud. */
      fraud: ((row.actionDetail ?? {}) as ActionDetail).fraud ?? null,
      /** Money moved from it into the fraud reserve, each mode and currency (returned once an admin unblocked it). */
      withheld,
      account: subject,
    };
  }

  private async row(id: string) {
    const row = await this.prisma.helenSuspect.findUnique({ where: { id } });
    if (!row) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such suspicious account.');
    return row;
  }

  /** Why Helen blocked it, in a line for the record and the bar lists (never sent to the person). */
  private reasonOf(row: HelenSuspect) {
    const signals = (row.signals as unknown as Signal[]).map(item => item.label).join('; ');
    return (row.aiReason ? `Helen: ${row.aiReason}` : `Helen's watch: ${signals}`).slice(0, 500);
  }

  /**
   * Helen blocks an account the watch lists: claimed on the row (so a run twice blocks once), then the customer
   * disabled and signed out or the reseller suspended (its team shut out of Seller HQ), its email address barred from
   * signing up or in again and its confirmed numbers from being topped up, and the person emailed. Admins review it.
   */
  private async block(row: HelenSuspect, now: Date) {
    const people = row.kind === 'customer' ? await this.customerPeople(row.subjectId) : await this.resellerPeople(row.subjectId);
    if (!people) return false;
    const reason = this.reasonOf(row);
    const claimed = await this.prisma.helenSuspect.updateMany({
      where: { id: row.id, status: row.status },
      data: { status: 'open', action: 'blocked', note: reason, decidedAt: now, decidedById: null, dismissedScore: null, dismissedAiScore: null },
    });
    if (!claimed.count) return false;
    const detail: ActionDetail = {};
    if (row.kind === 'customer') {
      await this.prisma.customer.updateMany({ where: { id: row.subjectId, deletedAt: null }, data: { status: 'disabled' } });
      await this.prisma.customerSession.updateMany({ where: { customerId: row.subjectId, revokedAt: null }, data: { revokedAt: now } });
    } else {
      const before = await this.prisma.reseller.findUnique({ where: { id: row.subjectId }, select: { status: true } });
      detail.reseller_status = before?.status ?? 'pending';
      if (before && before.status !== 'suspended') {
        await this.prisma.reseller.update({ where: { id: row.subjectId }, data: { status: 'suspended' } });
        await this.inbox.reseller(row.subjectId, 'account.suspended', {
          subject: `suspended:${now.toISOString()}`,
          title: 'Your account is blocked',
          body: 'Live orders and your store are paused, and your API keys stop working, while BitoCard reviews the account. Contact support if you think this is a mistake.',
          link: '/settings/business',
        });
      }
    }
    detail.emails = [];
    for (const address of people.emails) {
      const hash = blockedEmailHash(this.config, address);
      if (await this.prisma.blockedEmail.findUnique({ where: { emailHash: hash } })) continue;
      await this.prisma.blockedEmail.create({ data: { emailHash: hash, reason, blockedById: null } });
      detail.emails.push(hash);
    }
    detail.phones = [];
    for (const phone of people.phones) {
      if (await this.prisma.blockedRecipient.findUnique({ where: { phone } })) continue;
      await this.prisma.blockedRecipient.create({ data: { phone, reason, blockedById: null } });
      detail.phones.push(phone);
    }
    await this.prisma.helenSuspect.update({ where: { id: row.id }, data: { actionDetail: detail as Prisma.InputJsonValue } });
    await this.audit.record({ actorId: null, action: 'helen.account_blocked', targetType: row.kind, targetId: row.subjectId, after: { reason, score: row.score, ai_score: row.aiScore } });
    await this.tell(people, 'block');
    return true;
  }

  /**
   * An admin, having reviewed Helen's reasons, marks a blocked account for deletion: it stays blocked and is deleted
   * 24 hours later by the closures job (money it holds moved to the fraud reserve first, then deleted at the next run; kept while open orders remain). The person is emailed with the time.
   */
  async markForDeletion(actorId: string | null, id: string, input: { reason: string }) {
    const row = await this.row(id);
    if (row.status !== 'open' || row.action !== 'blocked') {
      throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', row.action === 'deletion' ? 'suspect_deleting' : 'suspect_not_blocked', row.action === 'deletion' ? 'This account is already being deleted.' : 'Only an account Helen blocked can be marked for deletion.');
    }
    const people = row.kind === 'customer' ? await this.customerPeople(row.subjectId) : await this.resellerPeople(row.subjectId);
    const subjectId = row.kind === 'customer' ? row.subjectId : people?.ownerId;
    if (!people || !subjectId) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'account_gone', 'This account no longer exists.');
    const now = new Date();
    const claimed = await this.prisma.helenSuspect.updateMany({ where: { id, status: 'open', action: 'blocked' }, data: { status: 'actioned', action: 'deletion', decidedAt: now, decidedById: actorId } });
    if (!claimed.count) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'suspect_changed', 'Another admin has just changed this account. Reload and try again.');
    const closeAt = new Date(now.getTime() + closeAfterMs);
    const closureId = await this.scheduleDeletion(row.kind, subjectId, actorId, input.reason.trim(), now, closeAt);
    const detail = { ...((row.actionDetail ?? {}) as ActionDetail), closure_id: closureId };
    await this.prisma.helenSuspect.update({ where: { id }, data: { actionDetail: detail as Prisma.InputJsonValue } });
    await this.audit.record({ actorId, action: 'helen.account_marked_for_deletion', targetType: row.kind, targetId: row.subjectId, after: { reason: input.reason.trim(), deletes_at: closeAt.toISOString() } });
    await this.tell(people, 'delete', closeAt);
    return this.get(id);
  }

  /** Queues the account for the closures job (`email-domain-accounts`), which deletes it once `closeAt` has passed. */
  private async scheduleDeletion(suspectKind: string, subjectId: string, actorId: string | null, reason: string, now: Date, closeAt: Date) {
    const kind = suspectKind === 'customer' ? 'customer' : 'user';
    const fields = { source: 'admin', reason, requestedById: actorId, domain: '', foundAt: now, closeAfter: closeAt, warnedAt: now, closedAt: null, clearedAt: null, clearedReason: null, keptReason: null, sparedAt: null, sparedById: null };
    const closure = await this.prisma.emailDomainClosure.upsert({ where: { kind_subjectId: { kind, subjectId } }, create: { kind, subjectId, ...fields }, update: fields });
    return closure.id;
  }

  /**
   * A blocked account flagged for fraud that holds money: its money moved to the fraud reserve (logged with its email,
   * name and details), then the account marked for deletion at the next deletion run (no 24-hour wait) and the person
   * told. Claimed on the row, so a run twice does it once. True when this call did it.
   */
  private async sweepAndDelete(row: HelenSuspect, fraud: string, now: Date) {
    if (row.status !== 'open' || row.action !== 'blocked') return false;
    const people = row.kind === 'customer' ? await this.customerPeople(row.subjectId) : await this.resellerPeople(row.subjectId);
    const subjectId = row.kind === 'customer' ? row.subjectId : people?.ownerId;
    if (!people || !subjectId) return false;
    // The fraud is recorded with the claim and the deletion queued before any money moves, so a sweep that fails part
    // way is finished by the next run (the deletion waits while the account still holds money).
    const prior = (row.actionDetail ?? {}) as ActionDetail;
    const claimed = await this.prisma.helenSuspect.updateMany({
      where: { id: row.id, status: 'open', action: 'blocked' },
      data: { status: 'actioned', action: 'deletion', note: `${fraud}. ${row.note ?? ''}`.trim().slice(0, 500), decidedAt: now, decidedById: null, actionDetail: { ...prior, fraud } as Prisma.InputJsonValue },
    });
    if (!claimed.count) return false;
    const closureId = await this.scheduleDeletion(row.kind, subjectId, null, `Fraud: ${fraud}`, now, now);
    await this.prisma.helenSuspect.update({ where: { id: row.id }, data: { actionDetail: { ...prior, fraud, closure_id: closureId } as Prisma.InputJsonValue } });
    const credits = await this.reserve.sweep(row, fraud);
    const detail: ActionDetail = { ...prior, fraud, closure_id: closureId, reserve_credit_ids: credits.map(item => item.id) };
    await this.prisma.helenSuspect.update({ where: { id: row.id }, data: { actionDetail: detail as Prisma.InputJsonValue } });
    await this.audit.record({
      actorId: null,
      action: 'helen.fraud_funds_reserved',
      targetType: row.kind,
      targetId: row.subjectId,
      after: { reason: fraud, credits: credits.map(item => ({ id: item.id, mode: item.mode, currency: item.currency, amount: Number(item.amountMinor) })), deletes_at: now.toISOString() },
    });
    await this.tell(people, 'fraud');
    return true;
  }

  /**
   * An admin unblocks an account Helen blocked (or one marked for deletion, until it is deleted): the deletion
   * cancelled, the address and numbers freed, the account open again and the person emailed. It is listed again only
   * if a score rises above what it was.
   */
  async unblock(actorId: string | null, id: string, input: { reason: string }) {
    const row = await this.row(id);
    if (!(row.status === 'open' || row.status === 'actioned') || !row.action) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'suspect_not_blocked', 'This account is not blocked.');
    const detail = (row.actionDetail ?? {}) as ActionDetail;
    if (detail.closure_id) {
      const closure = await this.prisma.emailDomainClosure.findUnique({ where: { id: detail.closure_id } });
      if (closure?.closedAt) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'account_closed', 'This account was already deleted.');
      await this.prisma.emailDomainClosure.updateMany({ where: { id: detail.closure_id, closedAt: null }, data: { clearedAt: new Date(), clearedReason: 'cancelled', keptReason: null } });
    }
    const claimed = await this.prisma.helenSuspect.updateMany({
      where: { id, status: row.status, action: row.action },
      data: { status: 'dismissed', action: null, actionDetail: Prisma.DbNull, dismissedScore: row.score, dismissedAiScore: row.aiScore, note: input.reason.trim(), decidedAt: new Date(), decidedById: actorId },
    });
    if (!claimed.count) throw new ApiError(HttpStatus.CONFLICT, 'conflict_error', 'suspect_changed', 'Another admin has just changed this account. Reload and try again.');
    const returned =
      (await this.reserve.giveBack(id, actorId, input.reason.trim())) + (detail.closure_id ? await this.reserve.giveBackClosure(detail.closure_id, actorId, input.reason.trim()) : 0);
    if (detail.emails?.length) await this.prisma.blockedEmail.deleteMany({ where: { emailHash: { in: detail.emails } } });
    if (detail.phones?.length) await this.prisma.blockedRecipient.deleteMany({ where: { phone: { in: detail.phones } } });
    if (row.kind === 'customer') {
      await this.prisma.customer.updateMany({ where: { id: row.subjectId, deletedAt: null }, data: { status: 'active' } });
    } else {
      const reseller = await this.prisma.reseller.findUnique({ where: { id: row.subjectId } });
      if (reseller?.status === 'suspended') {
        const wanted = detail.reseller_status && detail.reseller_status !== 'suspended' ? detail.reseller_status : 'active';
        const back = wanted === 'active' && !reseller.verifiedAt && !reseller.testAccountAt ? 'pending' : wanted;
        await this.prisma.reseller.update({ where: { id: row.subjectId }, data: { status: back as 'active' | 'pending' } });
        await this.inbox.reseller(row.subjectId, 'account.reinstated', {
          subject: `reinstated:${new Date().toISOString()}`,
          title: 'Your account is unblocked',
          body: back === 'active' ? 'You can take live orders again, and your store and API keys work again.' : 'Finish the identity check to take live orders again.',
          link: back === 'active' ? '/settings/business' : '/settings/verification',
        });
      }
    }
    await this.audit.record({ actorId, action: 'helen.account_unblocked', targetType: row.kind, targetId: row.subjectId, after: { reason: input.reason.trim(), was: row.action, reserve_credits_returned: returned } });
    const people = row.kind === 'customer' ? await this.customerPeople(row.subjectId) : await this.resellerPeople(row.subjectId);
    if (people) await this.tell(people, 'restored');
    return this.get(id);
  }

  /** Who to tell and what to bar: the customer's address and confirmed numbers, or the reseller's owner and team. */
  private async customerPeople(customerId: string): Promise<People | null> {
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId }, include: { store: { select: { name: true } }, phones: { select: { phone: true } } } });
    if (!customer || customer.deletedAt) return null;
    const phones = new Set(customer.phones.map(item => item.phone));
    if (customer.phone && customer.phoneVerifiedAt) phones.add(customer.phone);
    return { emails: [customer.email], phones: [...phones], account: customer.store.name, support: `${customer.store.name}'s support`, ownerId: null };
  }

  private async resellerPeople(resellerId: string): Promise<People | null> {
    const reseller = await this.prisma.reseller.findUnique({ where: { id: resellerId }, include: { members: { where: { role: 'owner' }, include: { user: { include: { phones: { select: { phone: true } } } } } } } });
    if (!reseller || reseller.house) return null;
    const owner = reseller.members[0]?.user ?? null;
    if (!owner || owner.email.endsWith('@deleted.bitocard.invalid')) return null;
    const phones = new Set(owner.phones.map(item => item.phone));
    if (reseller.signupPhone) phones.add(reseller.signupPhone);
    return { emails: [owner.email], phones: [...phones], account: 'BitoCard Seller HQ', support: 'BitoCard support', ownerId: owner.id };
  }

  private async tell(people: People, action: SuspectAction | 'restored', closeAt?: Date) {
    for (const to of people.emails) {
      await this.email.send(actionEmail(to, { action, account: people.account, support: people.support, closeAt })).catch(error => this.logger.warn({ err: error }, 'Could not email the account holder'));
    }
  }

  /** Helen's own tool: the open list in a few lines, for answering "who looks suspicious?". */
  async summary(limit = 10) {
    const { data, counts } = await this.list({ status: 'open' });
    if (!data.length) return 'No suspicious accounts are waiting.';
    return [
      `${counts.open} suspicious account${counts.open === 1 ? '' : 's'} open (Helen > Suspicious accounts, /helen/suspects):`,
      ...data.slice(0, limit).map(item => `- ${item.kind} ${item.account?.name ?? item.subject_id} (${item.account?.email ?? 'no email'}), rules ${item.score}${item.ai ? `, Helen ${item.ai.score}/100 (${item.ai.verdict}: ${item.ai.reason})` : ''}: ${item.signals.map(s => `${s.label} ×${s.count}`).join('; ')} (${item.account?.link ?? ''})`),
    ].join('\n');
  }
}

type ActionDetail = { emails?: string[]; phones?: string[]; closure_id?: string; reseller_status?: string; fraud?: string; reserve_credit_ids?: string[] };
type Withheld = Array<{ id: string; mode: string; currency: string; amount: number; returned: boolean; created_at: string }>;
type People = { emails: string[]; phones: string[]; account: string; support: string; ownerId: string | null };
type Subject = {
  name: string;
  email: string | null;
  status: string;
  country: string | null;
  joined_at: string;
  store: { name: string; house: boolean } | null;
  reseller: { id: string; name: string } | null;
  link: string;
  deletes_at: string | null;
  deletion_kept: string | null;
};

class ListDto {
  @IsOptional() @IsIn(['watching', 'open', 'dismissed', 'actioned'])
  status?: SuspectStatus;

  @IsOptional() @IsIn(['customer', 'reseller'])
  kind?: SuspectKind;
}

class ReserveListDto {
  @IsOptional() @IsIn(['live', 'test'])
  mode?: 'live' | 'test';

  @IsOptional() @IsString() @Length(1, 200)
  q?: string;
}

class ReasonDto {
  @IsString() @Length(3, 500)
  reason: string;
}

class SettingsDto {
  @IsOptional() @IsBoolean()
  watch_enabled?: boolean;

  @IsOptional() @IsInt() @Min(1) @Max(100)
  min_score?: number;

  @IsOptional() @IsBoolean()
  ai_review?: boolean;

  @IsOptional() @IsInt() @Min(1) @Max(100)
  ai_min_score?: number;

  @IsOptional() @IsBoolean()
  fraud_sweep?: boolean;
}

/** Helen > Suspicious accounts and her watch's settings: every role reads, operations act and change them. */
@ApiExcludeController()
@ProductOnly('bitocard')
@SessionOnly()
@RealmOnly('admin')
@AdminRoles('operations', 'finance', 'support')
@Controller('admin/helen')
export class AdminHelenWatchController {
  constructor(
    private readonly watch: HelenWatchService,
    private readonly reserve: FraudReserveService,
  ) {}

  /** The fraud reserve's balances and its credit log (operations and finance: it names the people). */
  @Get('reserve')
  @AdminRoles('operations', 'finance')
  reserveList(@Query() query: ReserveListDto) {
    return this.reserve.list(query);
  }

  /** One credit with the account's details as they were when the money was taken. */
  @Get('reserve/:id')
  @AdminRoles('operations', 'finance')
  reserveCredit(@Param('id', ParseUUIDPipe) id: string) {
    return this.reserve.get(id);
  }

  @Get('suspects')
  list(@Query() query: ListDto) {
    return this.watch.list(query);
  }

  @Get('suspects/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.watch.get(id);
  }

  /** Marks an account Helen blocked for deletion in 24 hours (operations, after reviewing her reasons). */
  @Post('suspects/:id/delete')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  markForDeletion(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.watch.markForDeletion(adminId(caller), id, body);
  }

  /** Unblocks an account Helen blocked, or cancels its deletion (operations). */
  @Post('suspects/:id/unblock')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  unblock(@CurrentCaller() caller: Caller, @Param('id', ParseUUIDPipe) id: string, @Body() body: ReasonDto) {
    return this.watch.unblock(adminId(caller), id, body);
  }

  /** Runs the watch now (operations), as the `helen-watch` job does every hour. */
  @Post('watch/run')
  @HttpCode(HttpStatus.OK)
  @AdminRoles('operations')
  async run() {
    return { object: 'helen_watch_run' as const, report: await this.watch.run() };
  }

  @Get('watch/settings')
  settings() {
    return this.watch.settings();
  }

  @Put('watch/settings')
  @AdminRoles('operations')
  updateSettings(@CurrentCaller() caller: Caller, @Body() body: SettingsDto) {
    return this.watch.updateSettings(adminId(caller), body);
  }
}
