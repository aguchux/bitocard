import { Module } from '@nestjs/common';
import { DevelopersModule } from '../developers/developers.js';
import { ResellerInsightsModule } from '../developers/insights.js';
import { GuidesModule } from '../guides/guides.controller.js';
import { SettingsModule } from '../settings/settings.module.js';
import { SupportModule } from '../support/support.module.js';
import { AdminHelenController } from './helen.controller.js';
import { FraudReserveService } from './fraud-reserve.js';
import { HelenService } from './helen.service.js';
import { HelenIndexService } from './index.service.js';
import { AdminHelenWatchController, HelenWatchService } from './watch.js';
import { HelenAccountIndex } from './reseller/account-index.js';
import { ResellerHelenController } from './reseller/reseller-helen.controller.js';
import { ResellerHelenService } from './reseller/reseller-helen.service.js';

/**
 * Helen, BitoCard's internal assistant for admins and staff (her index, her conversations, @Helen on tickets and chats),
 * and Helen in SHQ for resellers' teams (their own account only, through her separate account index).
 */
@Module({
  imports: [SupportModule, GuidesModule, DevelopersModule, ResellerInsightsModule, SettingsModule],
  controllers: [AdminHelenController, AdminHelenWatchController, ResellerHelenController],
  providers: [HelenIndexService, HelenService, HelenWatchService, FraudReserveService, HelenAccountIndex, ResellerHelenService],
  exports: [HelenIndexService, HelenService, HelenWatchService],
})
export class HelenModule {}
