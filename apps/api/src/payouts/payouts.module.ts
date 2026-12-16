import { Module } from '@nestjs/common';
import { CustomerPayoutsService } from './customer-payouts.service.js';
import { PayoutsController } from './payouts.controller.js';
import { PayoutsService } from './payouts.service.js';
import { CustomerWalletPayoutsService } from './wallet-payouts.js';

@Module({
  controllers: [PayoutsController],
  providers: [PayoutsService, CustomerPayoutsService, CustomerWalletPayoutsService],
  exports: [PayoutsService, CustomerPayoutsService, CustomerWalletPayoutsService],
})
export class PayoutsModule {}