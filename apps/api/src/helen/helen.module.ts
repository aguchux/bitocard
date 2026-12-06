import { Module } from '@nestjs/common';
import { GuidesModule } from '../guides/guides.controller.js';
import { SupportModule } from '../support/support.module.js';
import { AdminHelenController } from './helen.controller.js';
import { HelenService } from './helen.service.js';
import { HelenIndexService } from './index.service.js';
import { AdminHelenWatchController, HelenWatchService } from './watch.js';

/** Helen, BitoCard's internal assistant for admins and staff: her index, her conversations and @Helen on tickets and chats. */
@Module({
  imports: [SupportModule, GuidesModule],
  controllers: [AdminHelenController, AdminHelenWatchController],
  providers: [HelenIndexService, HelenService, HelenWatchService],
  exports: [HelenIndexService, HelenService, HelenWatchService],
})
export class HelenModule {}
