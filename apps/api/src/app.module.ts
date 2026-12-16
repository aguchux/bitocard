import { DynamicModule, Module, type Type } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';
import { AppController } from './app.controller.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuditModule } from './audit/audit.service.js';
import { AuthModule } from './auth/auth.module.js';
import { CheckoutModule } from './checkout/checkout.module.js';
import { CountriesModule } from './countries/countries.module.js';
import { ResellersModule } from './resellers/resellers.module.js';
import { ResellerEmailsModule } from './reseller-emails/reseller-emails.controller.js';
import { AccountSwitchModule } from './account-switch/account-switch.controller.js';
import { DomainsModule } from './domains/domains.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { StoresModule } from './stores/stores.module.js';
import { ApiKeysModule } from './api-keys/api-keys.module.js';
import { DevelopersModule } from './developers/developers.js';
import { ResellerInsightsModule } from './developers/insights.js';
import { TeamModule } from './team/team.module.js';
import { BillingModule } from './billing/billing.module.js';
import { CronModule } from './cron/cron.module.js';
import { FxModule } from './fx/fx.module.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { ProvidersModule } from './payments/providers.module.js';
import { PayoutsModule } from './payouts/payouts.module.js';
import { CustomerCashModule } from './payouts/customer-cash.js';
import { TremendousAdminModule } from './payouts/tremendous-admin.js';
import { CardsModule } from './cards/cards.module.js';
import { CardLifecycleModule } from './cards/store-cards.controller.js';
import { TaxModule } from './tax/tax.module.js';
import { CatalogueModule } from './catalogue/catalogue.module.js';
import { StockModule } from './stock/stock.module.js';
import { SuppliersModule } from './suppliers/suppliers.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { WebhooksModule } from './webhooks/webhooks.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { AdminModule } from './admin/admin.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { IntegrationsAdminModule } from './integrations/integrations.admin.js';
import { IntegrationsModule } from './integrations/integrations.module.js';
import { ResellerIntegrationsModule } from './reseller-integrations/reseller-integrations.module.js';
import { FeesModule } from './fees/fees.module.js';
import { StorefrontModule } from './storefront/storefront.module.js';
import { MediaModule } from './media/media.module.js';
import { ApiExceptionFilter } from './common/errors/api-exception.filter.js';
import { IdempotencyInterceptor } from './common/idempotency/idempotency.interceptor.js';
import { SupportModule } from './support/support.module.js';
import { HelenModule } from './helen/helen.module.js';
import { GuidesModule } from './guides/guides.controller.js';
import { ClassifiedsModule } from './classifieds/classifieds.module.js';
import { ResaleModule } from './resale/resale.module.js';
import { ShopAssistantModule } from './classifieds/assistant/assistant.module.js';
import { DisputesModule } from './disputes/disputes.module.js';
import { SpinsModule } from './spins/spins.module.js';
import { PromotionsModule } from './promotions/promotions.controller.js';
import { GiftCardSalesModule } from './gift-card-sales/gift-card-sales.controller.js';
import { AirtimeModule } from './airtime/airtime.controller.js';
import { GiftsModule } from './gifts/gifts.controller.js';
import { ContactsModule } from './contacts/contacts.js';
import { BankDepositsModule } from './bank-deposits/bank-deposits.controller.js';
import { ManualTopUpsModule } from './top-ups/manual-top-ups.module.js';
import { AddressRateLimitGuard, RateLimitGuard } from './common/rate-limit/rate-limit.guard.js';
import { ProductRoutesGuard } from './products/routes.guard.js';
import { loggerParams } from './common/request/logging.js';
import { APP_CONFIG, type AppConfig } from './config/config.js';
import { ConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import type { DatabaseAdapter } from './database/prisma.service.js';
import { HealthModule } from './health/health.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { VpnApiModule, VpnModule } from './vpn/vpn.module.js';
import { ResellerLimitsModule } from './resellers/limits.js';
import { ThemeModule } from './theme/theme.module.js';
import { AppConfigModule } from './app-config/app-config.controller.js';
import { EmailDomainsModule } from './email-domains/email-domains.controller.js';
import { EmailDomainAccountsModule } from './email-domains/accounts.js';
import { FraudModule } from './fraud/fraud.js';
import { HumanCheckModule } from './human/human.js';

export type AppOptions = {
  /** Database driver adapter to use instead of DATABASE_URL (tests use an in-process Postgres). */
  databaseAdapter?: DatabaseAdapter;
  /** Extra modules mounted alongside the app (tests use this for fixture endpoints). */
  extraModules?: Type[];
};

@Module({})
export class AppModule {
  static register(options: AppOptions = {}): DynamicModule {
    return {
      module: AppModule,
      imports: [
        ConfigModule,
        LoggerModule.forRootAsync({ inject: [APP_CONFIG], useFactory: (config: AppConfig) => loggerParams(config) }),
        DatabaseModule.register(options.databaseAdapter),
        IntegrationsModule,
        NotificationsModule,
        AuditModule,
        EmailDomainsModule,
        EmailDomainAccountsModule,
        FraudModule,
        HumanCheckModule,
        CountriesModule,
        SettingsModule,
        ResellerLimitsModule,
        ResellersModule,
        ResellerEmailsModule,
        AccountSwitchModule,
        DomainsModule,
        StoresModule,
        HealthModule,
        AuthModule,
        ApiKeysModule,
        DevelopersModule,
        ResellerInsightsModule,
        TeamModule,
        LedgerModule,
        ProvidersModule,
        FxModule,
        PaymentsModule,
        PayoutsModule,
        CustomerCashModule,
        TremendousAdminModule,
        CardsModule,
        CardLifecycleModule,
        TaxModule,
        BillingModule,
        SuppliersModule,
        StockModule,
        CatalogueModule,
        WebhooksModule,
        IdentityModule,
        AdminModule,
        ReportsModule,
        IntegrationsAdminModule,
        ResellerIntegrationsModule,
        FeesModule,
        StorefrontModule,
        MediaModule,
        OrdersModule,
        DisputesModule,
        SupportModule,
        HelenModule,
        GuidesModule,
        ClassifiedsModule,
        ResaleModule,
        ShopAssistantModule,
        SpinsModule,
        PromotionsModule,
        GiftCardSalesModule,
        AirtimeModule,
        GiftsModule,
        ContactsModule,
        BankDepositsModule,
        VpnModule,
        VpnApiModule,
        CheckoutModule,
        ManualTopUpsModule,
        ThemeModule,
        AppConfigModule,
        CronModule,
        ...(options.extraModules ?? []),
      ],
      controllers: [AppController],
      providers: [
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        // Guards run in this order: the other product's routes answer as unknown (docs/UDOZO_SPINOFF_PLAN.md), a
        // generous limit per address (before any database lookup), identify the caller, then rate-limit per caller.
        { provide: APP_GUARD, useClass: ProductRoutesGuard },
        { provide: APP_GUARD, useClass: AddressRateLimitGuard },
        { provide: APP_GUARD, useExisting: AuthGuard },
        { provide: APP_GUARD, useClass: RateLimitGuard },
        { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
      ],
    };
  }
}
