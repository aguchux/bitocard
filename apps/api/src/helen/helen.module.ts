import { Module } from '@nestjs/common';
import { SupportModule } from '../support/support.module.js';
import { AdminHelenController } from './helen.controller.js';
import { HelenService } from './helen.service.js';
import { HelenIndexService } from './index.service.js';

/** Helen, BitoCard's internal assistant for admins and staff: her index, her conversations and @Helen on tickets and chats. */
@Module({
  imports: [SupportModule],
  controllers: [AdminHelenController],
  providers: [HelenIndexService, HelenService],
  exports: [HelenIndexService, HelenService],
})
export class HelenModule {}
