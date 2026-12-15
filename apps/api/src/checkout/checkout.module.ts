import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CatalogueModule } from '../catalogue/catalogue.module.js';
import { FeesModule } from '../fees/fees.module.js';
import { FxModule } from '../fx/fx.module.js';
import { AccountDeletionController, AccountDeletionService } from '../customers/account-deletion.js';
import { CustomerGuard } from '../customers/customer-session.js';
import { CustomersService } from '../customers/customers.service.js';
import { CustomerNotificationsController } from '../notifications/customer-notifications.controller.js';
import { HandoffService } from '../customers/handoff.service.js';
import { TransactionPinGuard, TransactionPinService } from '../customers/transaction-pin.js';
import { IdentityModule } from '../identity/identity.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { ResellerIntegrationsModule } from '../reseller-integrations/reseller-integrations.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { StoresModule } from '../stores/stores.module.js';
import { StorefrontModule } from '../storefront/storefront.module.js';
import { CheckoutController, CustomerAccountController } from './checkout.controller.js';
import { CheckoutService } from './checkout.service.js';
import { CustomerReportController, CustomerReportService } from './customer-report.js';
import { CustomerWalletController, CustomerWalletsService } from './customer-wallets.js';
import { HouseService } from './house.service.js';
import { AdminStoreCustomersController, StoreCustomersService, StoreCustomersController } from './store-customers.js';
import { StoreSellers } from './store-sellers.js';

/** Store customers (accounts and sign-in) and checkout on hosted stores: bitocard.com and resellers' stores. */
@Module({
  imports: [AuthModule, CatalogueModule, FeesModule, FxModule, IdentityModule, OrdersModule, PaymentsModule, ResellerIntegrationsModule, SettingsModule, StoresModule, StorefrontModule],
  controllers: [CustomerNotificationsController, CustomerAccountController, AccountDeletionController, CheckoutController, CustomerWalletController, CustomerReportController, StoreCustomersController, AdminStoreCustomersController],
  providers: [CustomersService, AccountDeletionService, HandoffService, CustomerGuard, TransactionPinService, TransactionPinGuard, CheckoutService, CustomerWalletsService, HouseService, StoreSellers, StoreCustomersService, CustomerReportService],
  exports: [CheckoutService, HouseService, CustomersService, AccountDeletionService, StoreSellers, CustomerWalletsService, TransactionPinService, TransactionPinGuard],
})
export class CheckoutModule {}
