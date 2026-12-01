import { Controller, HttpCode, HttpStatus, Logger, Post, Query, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../auth/caller.js';
import { SkipIdempotency } from '../common/idempotency/idempotency.interceptor.js';
import { ApiError } from '../common/errors/api-error.js';
import { IntegrationsService } from '../integrations/integrations.service.js';
import { africasTalkingCallbackValid } from '../suppliers/africas-talking.adapter.js';
import { maskNumber, smsDeliveryReport } from './africas-talking-sms.js';
import { InboxService } from './inbox.service.js';
import { ProductOnly } from '../products/product.js';

/**
 * Africa's Talking's SMS delivery reports (Messaging > SMS > Callback URLs > Delivery Reports in its dashboard):
 * `https://<api>/v1/webhooks/africas-talking/sms?token=<AFRICAS_TALKING_CALLBACK_TOKEN>`. It signs nothing, so the
 * token authenticates it. Each report is logged against the message ID logged when the text was sent, and a text that
 * never reached the phone tells operations once a day per reason, with what to fix.
 */
@ApiExcludeController()
@Public()
@SkipIdempotency()
@Controller('webhooks/africas-talking/sms')
@ProductOnly('bitocard')
export class SmsReportsController {
  private readonly logger = new Logger('Sms');

  constructor(
    private readonly integrations: IntegrationsService,
    private readonly inbox: InboxService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async report(@Req() req: Request & { rawBody?: Buffer }, @Query('token') token?: string) {
    if (!req.rawBody || !africasTalkingCallbackValid(this.integrations.config.AFRICAS_TALKING_CALLBACK_TOKEN, token)) {
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'authentication_error', 'signature_invalid', 'Webhook signature is missing or wrong.');
    }
    const report = smsDeliveryReport(req.rawBody);
    if (!report) return { received: true };
    const details = { messageId: report.id, status: report.status, to: maskNumber(report.phone), network: report.network, failureReason: report.failureReason, retryCount: report.retryCount };
    if (!report.failed) {
      this.logger.log(details, 'SMS delivery report');
      return { received: true };
    }
    this.logger.warn(details, 'SMS not delivered');
    const reason = report.failureReason ?? report.status;
    await this.inbox.admins('admin.sms.delivery_failed', {
      subject: `${reason}:${new Date().toISOString().slice(0, 10)}`,
      title: 'A text message was not delivered',
      body: `Africa’s Talking could not deliver a code (${report.status}${report.failureReason ? `: ${report.failureReason}` : ''}). ${advice(reason)}`,
      link: '/settings/integrations',
    });
    return { received: true };
  }
}

/** What to do about a failure, by Africa's Talking's reason. */
function advice(reason: string) {
  if (/DND|DoNotDisturb/i.test(reason)) return 'The number is on the do-not-disturb list: Nigerian networks deliver codes to it only from a sender ID registered for transactional messages. Register one with Africa’s Talking and set it in Settings > Integrations > SMS verification (Africa’s Talking).';
  if (/InsufficientCredit|Balance/i.test(reason)) return 'Top up the Africa’s Talking SMS balance.';
  if (/Blacklist|BlackList/i.test(reason)) return 'The person has blocked messages from this sender.';
  if (/AbsentSubscriber|Expired/i.test(reason)) return 'The phone was off or out of coverage; they can ask for a new code.';
  return 'Check the sender ID and the account in the Africa’s Talking dashboard.';
}
