import { Global, Module } from '@nestjs/common';
import { CardIssuers } from './card-issuers.js';
import { CardWebhooksController, CardWebhooksService } from './card-webhooks.js';

/**
 * Virtual cards (docs/BITOCARD_VIRTUAL_CARDS_PLAN.md). Phase 1: the issuer interface with BitoCard's sandbox issuer,
 * Bitnob's signed client, issuers' notifications stored and dispatched, and the `cards` job. Cardholders, cards and
 * money come in phases 2 and 3.
 */
@Global()
@Module({
  controllers: [CardWebhooksController],
  providers: [CardIssuers, CardWebhooksService],
  exports: [CardIssuers, CardWebhooksService],
})
export class CardsModule {}
