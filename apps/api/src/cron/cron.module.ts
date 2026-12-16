import { AirtimeModule } from '../airtime/airtime.controller.js';
import { GiftsModule } from '../gifts/gifts.controller.js';
import { BankDepositsModule } from '../bank-deposits/bank-deposits.controller.js';
import { GiftCardSalesModule } from '../gift-card-sales/gift-card-sales.controller.js';
import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { FxModule } from '../fx/fx.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { PayoutsModule } from '../payouts/payouts.module.js';
import { ResellerIntegrationsModule } from '../reseller-integrations/reseller-integrations.module.js';
import { DomainsModule } from '../domains/domains.module.js';
import { StoresModule } from '../stores/stores.module.js';
import { CronController } from './cron.controller.js';
import { CardLifecycleModule } from '../cards/store-cards.controller.js';
import { SupportModule } from '../support/support.module.js';
import { HelenModule } from '../helen/helen.module.js';
import { ClassifiedsModule } from '../classifieds/classifieds.module.js';
import { ShopAssistantModule } from '../classifieds/assistant/assistant.module.js';
import { ResaleModule } from '../resale/resale.module.js';
import { EmailDomainAccountsModule } from '../email-domains/accounts.js';
import { DevelopersModule } from '../developers/developers.js';

@Module({ imports: [CheckoutModule, FxModule, PaymentsModule, PayoutsModule, BillingModule, OrdersModule, IdentityModule, ResellerIntegrationsModule, DomainsModule, StoresModule, SupportModule, HelenModule, ClassifiedsModule, ShopAssistantModule, ResaleModule, GiftCardSalesModule, AirtimeModule, BankDepositsModule, GiftsModule, EmailDomainAccountsModule, DevelopersModule, CardLifecycleModule], controllers: [CronController] })
export class CronModule {}
