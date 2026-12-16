import { AirtimeExchangeService } from '../airtime/airtime.service.js';
import { BankDepositsService } from '../bank-deposits/bank-deposits.service.js';
import { GiftsService } from '../gifts/gifts.service.js';
import { GiftCardSalesService } from '../gift-card-sales/gift-card-sales.service.js';
import { ListingsService } from '../classifieds/listings.service.js';
import { ListingMediaService } from '../classifieds/media.service.js';
import { ConversationsService } from '../classifieds/conversations.service.js';
import { SafePayService } from '../classifieds/safe-pay.service.js';
import { ResaleOrdersService } from '../resale/resale-orders.service.js';
import { ResaleStoresService } from '../resale/resale-stores.service.js';
import { InvoicesService } from '../billing/invoices.service.js';
import { DomainsService } from '../domains/domains.service.js';
import { StoreHostsService } from '../stores/store-hosts.service.js';
import { StoreVisitsService } from '../stores/store-visits.service.js';
import { timingSafeEqual } from 'node:crypto';
import { Controller, Get, HttpStatus, Inject, Param, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { CronOnly } from '../auth/caller.js';
import { CheckoutService } from '../checkout/checkout.service.js';
import { ApiError } from '../common/errors/api-error.js';
import { APP_CONFIG, type AppConfig } from '../config/config.js';
import { FxService } from '../fx/fx.service.js';
import { WalletService } from '../ledger/wallet.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { StaticAccountNudgesService } from '../payments/static-account-nudges.js';
import { CustomerPayoutsService } from '../payouts/customer-payouts.service.js';
import { CustomerWalletPayoutsService } from '../payouts/wallet-payouts.js';
import { PayoutsService } from '../payouts/payouts.service.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';
import { OrdersService } from '../orders/orders.service.js';
import { SupplierWebhooksService } from '../orders/supplier-webhooks.js';
import { WebhookDeliveryService } from '../webhooks/delivery.service.js';
import { RequestLogsService } from '../developers/request-logs.js';
import { IdentityService } from '../identity/identity.service.js';
import { KycService } from '../kyc/kyc.service.js';
import { CatalogueRunsService } from '../suppliers/catalogue-runs.js';
import { InboxService } from '../notifications/inbox.service.js';
import { PushService } from '../notifications/push.service.js';
import { MediaService } from '../media/media.service.js';
import { VpnService } from '../vpn/vpn.service.js';
import { BotsService } from '../support/bots.service.js';
import { ChatsService } from '../support/chats.service.js';
import { RepliesService } from '../support/replies.service.js';
import { HelenIndexService } from '../helen/index.service.js';
import { HelenWatchService } from '../helen/watch.js';
import { EmailDomainsService } from '../email-domains/email-domains.service.js';
import { EmailDomainAccountsService } from '../email-domains/accounts.js';
import { HumanCheckService } from '../human/human.js';
import { TicketsService } from '../support/tickets.service.js';
import { ShopAssistantsService } from '../classifieds/assistant/shop-assistants.service.js';
import { jobRunsFor } from '../products/jobs.js';
import { CardWebhooksService } from '../cards/card-webhooks.js';
import { CardMoneyService } from '../cards/card-money.js';
import { CardsService } from '../cards/cards.service.js';
import { CardDisputesService } from '../cards/card-disputes.js';
import { CardRiskService } from '../cards/card-risk.js';

/**
 * Scheduled jobs, called by the droplet's scheduler (`scripts/scheduler.mjs`, schedules in `cron.json`) with
 * `Authorization: Bearer <CRON_SECRET>`.
 * Every job is safe to run twice or late.
 */
@ApiExcludeController()
@CronOnly()
@Controller('cron')
export class CronController {
  private readonly jobs: Record<string, () => Promise<unknown>>;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    fx: FxService,
    payments: PaymentsService,
    payouts: PayoutsService,
    wallets: WalletService,
    suppliers: SuppliersService,
    orders: OrdersService,
    webhooks: WebhookDeliveryService,
    identity: IdentityService,
    kyc: KycService,
    supplierWebhooks: SupplierWebhooksService,
    catalogueRuns: CatalogueRunsService,
    inbox: InboxService,
    push: PushService,
    media: MediaService,
    checkout: CheckoutService,
    customerPayouts: CustomerPayoutsService,
    walletPayouts: CustomerWalletPayoutsService,
    domains: DomainsService,
    storeHosts: StoreHostsService,
    storeVisits: StoreVisitsService,
    vpn: VpnService,
    bots: BotsService,
    replies: RepliesService,
    helen: HelenIndexService,
    helenWatch: HelenWatchService,
    staticAccountNudges: StaticAccountNudgesService,
    emailDomains: EmailDomainsService,
    emailDomainAccounts: EmailDomainAccountsService,
    humanCheck: HumanCheckService,
    chats: ChatsService,
    tickets: TicketsService,
    shopAssistants: ShopAssistantsService,
    invoices: InvoicesService,
    listings: ListingsService,
    listingMedia: ListingMediaService,
    conversations: ConversationsService,
    safePay: SafePayService,
    resale: ResaleStoresService,
    resaleOrders: ResaleOrdersService,
    giftCardSales: GiftCardSalesService,
    airtime: AirtimeExchangeService,
    bankDeposits: BankDepositsService,
    gifts: GiftsService,
    requestLogs: RequestLogsService,
    cardWebhooks: CardWebhooksService,
    cards: CardsService,
    cardMoney: CardMoneyService,
    cardRisk: CardRiskService,
    cardDisputes: CardDisputesService,
  ) {
    this.jobs = {
      /** Hourly. */
      'exchange-rates': () => fx.refresh(),
      /**
       * Every 10 minutes: settle top-ups, checkout payments and payouts the providers have not notified us about, and
       * credit transfers into reserved accounts whose notification never came, and release US dollar top-ups whose
       * funding hold has ended, and open account numbers Paystack has validated whose notification never came.
       */
      payments: async () => ({
        top_ups: await payments.requeryPending(),
        reserved_deposits: await payments.sweepReservedDeposits(),
        paystack_validations: await payments.checkPaystackValidations(),
        released_funding: await payments.releaseHeldFunding(),
        payouts: await payouts.refreshProcessing(),
        customer_payouts: await customerPayouts.job(),
        wallet_payouts: await walletPayouts.refresh(),
        tremendous_deliveries: await payouts.trackTremendousDeliveries(),
      }),
      /** Every 5 minutes: place orders for paid checkouts the request did not finish, send and check customer refunds. */
      checkout: () => checkout.job(),
      /** Hourly. */
      earnings: () => wallets.releaseDueEarnings(),
      /** Daily. */
      /** Hourly: close last month's invoices, drop the credit limit for overdue ones, pay what is owed from top-ups. */
      invoices: () => invoices.run(),
      /** Every 15 minutes: end VPN access at its expiry or after a refund (verified with the supplier), fix expiry drift, retry unconfirmed password resets. */
      vpn: () => vpn.job(),
      /** Daily: the VPN supplier's Active accounts and credit against BitoCard's active VPN access. */
      'vpn-reconcile': () => vpn.reconcile(),
      /**
       * Daily: assistants whose store changed since their knowledge base was updated (flagged, or updated by itself), shop
       * assistants' country knowledge brought up to date; chats ended over 12 months ago, tickets resolved over two years
       * ago and shop assistant conversations quiet for 30 days deleted.
       */
      support: async () => ({
        knowledge: await bots.checkStale(),
        shop_knowledge: await shopAssistants.refreshAll(),
        chats_deleted: await chats.purgeOld(),
        tickets_deleted: await tickets.purgeOld(),
        assistant_threads_deleted: await shopAssistants.purgeOld(),
      }),
      /** Every 5 minutes: chats and tickets an assistant's answer after the reply never reached. */
      'support-replies': () => replies.job(),
      /** Every 10 minutes: Helen's index brought up to date (records changed since, guides when they change, embeddings, deletions). */
      helen: () => helen.run(),
      /** Hourly: Helen's watch, then her retry email to everyone refused a static account 24 hours ago whom nobody emailed. */
      'helen-watch': async () => ({ watch: await helenWatch.run(), static_account_emails: await staticAccountNudges.helenRun() }),
      /** Weekly: new domains from the public list of throwaway email providers, added allowed (admins block them). */
      'email-domains': () => emailDomains.refresh(),
      /** Hourly: accounts already on a blocked email domain warned, then closed 24 hours later (kept while money or open orders remain). */
      'email-domain-accounts': () => emailDomainAccounts.run(),
      /** Daily: the human check's puzzles and events older than 90 days. */
      'human-check': () => humanCheck.cleanup(),
      /**
       * Every 15 minutes: stores' bitocard.com addresses, past days' visitor hashes and salts, then domain purchases, DNS
       * checks, renewals and reminders.
       */
      domains: async () => ({ store_addresses: await storeHosts.job(), store_visits: await storeVisits.cleanup(), live_without_domain: await domains.liveStoresWithoutDomain(), ...(await domains.run()) }),
      /** Every 2 minutes: check orders the suppliers have not confirmed, and repair interrupted completions. */
      orders: () => orders.checkDue(),
      /**
       * Nightly: every enabled supplier's catalogue synced (a tracked run, a supplier at a time), then resellers' own,
       * then each product's supply recorded so listed products no supplier offers and new unlisted ones are tracked.
       */
      catalogue: () => catalogueRuns.nightly(),
      /** Every minute: carry on catalogue syncs done a chunk at a time (Prestmit's), and any catalogue run left part done. */
      'supplier-sync': async () => ({ ...(await suppliers.continueRuns()), catalogue: await catalogueRuns.continueRuns() }),
      /** Every minute: send the outbox and due webhook retries (runs also start right after each change). */
      webhooks: () => webhooks.run(),
      /**
       * Every 30 minutes: re-read identity checks the providers have not reported, and close abandoned ones; then delete
       * BitoCard Verify documents past their retention.
       */
      identity: async () => ({ ...(await identity.checkOpen()), verify: await kyc.job() }),
      /** Every 5 minutes: retry supplier notifications that are due, and drop old processed ones. */
      'supplier-webhooks': () => supplierWebhooks.processDue(),
      /**
       * Every 5 minutes: card issuers' notifications not yet processed, cards and cardholders waiting on the issuer read
       * back, unclear loads and unloads checked, cards' transactions swept, suspended and fraud accounts' cards frozen
       * or closed, and card disputes filed and read back from the issuer.
       */
      cards: async () => ({ notifications: await cardWebhooks.processDue(), ...(await cards.job()), money: await cardMoney.job(), risk: await cardRisk.job(), disputes: await cardDisputes.job() }),
      /** Daily: each card issuer's balances against BitoCard's books. */
      'card-reconciliation': () => cardMoney.reconcile(),
      /** Daily: delete events older than 30 days and expired rotated secrets. */
      'webhooks-cleanup': async () => ({ ...(await webhooks.purge()), ...(await requestLogs.purge()) }),
      /** Every 5 minutes: retry push notifications that are due (pushes start right after each notification). */
      push: () => push.runDue(),
      /** Daily: delete in-app notifications older than 90 days (and their pushes). */
      'notifications-cleanup': () => inbox.purge(),
      /** Every 15 minutes: the gift cards Prestmit buys (every 6 hours) and customers' sales due a check. */
      'gift-card-sales': () => giftCardSales.job(),
      /** Every 5 minutes: airtime trades past their hour expire or are refunded, and sellers' credits past their hold are paid. */
      airtime: () => airtime.job(),
      /** Hourly: bank deposit requests nobody said they paid within their window expire. */
      'bank-deposits': () => bankDeposits.job(),
      /** Hourly: gifts not claimed in time end, their money back with the sender. */
      gifts: () => gifts.job(),
      /**
       * Every 15 minutes: BitoCard Shop listings past their time expire, videos stuck processing fail, open offers past
       * their time expire, unread messages are emailed, chats a year old are deleted, and Safe pay orders past a deadline
       * lapse, are refunded (not handed over) or released (delivery not confirmed or disputed); resale deals past their
       * end end, auto-listing rules add new listings, and resellers are told when a store listing stops selling.
       */
      classifieds: async () => ({
        safe_pay: await safePay.runDue(),
        listings: await listings.expireDue(),
        stale_videos: await listingMedia.failStale(),
        offers: await conversations.expireOffers(),
        unread: await conversations.emailUnread(),
        old_chats: await conversations.purgeOld(),
        resale: await resale.job(),
        old_resale_threads: await resaleOrders.purgeOldThreads(),
      }),
      /** Daily: remove uploads that were started but never completed. */
      'media-cleanup': () => media.purgeAbandoned(),
    };
  }

  @Get(':job')
  async run(@Req() req: Request, @Param('job') job: string) {
    const secret = this.config.CRON_SECRET;
    const given = req.get('authorization') ?? '';
    const expected = `Bearer ${secret}`;
    if (!secret || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
      throw new ApiError(HttpStatus.UNAUTHORIZED, 'authentication_error', 'unauthenticated', 'Cron secret missing or wrong.');
    }
    const handler = jobRunsFor(job, this.config.APP_PRODUCT) || this.config.PRODUCT_ROUTES === 'all' ? this.jobs[job] : undefined;
    if (!handler) throw new ApiError(HttpStatus.NOT_FOUND, 'not_found_error', 'resource_missing', 'No such job.');
    return { object: 'cron_run' as const, job, result: await handler() };
  }
}
