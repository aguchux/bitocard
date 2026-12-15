import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ResellerIntegrationsModule } from '../reseller-integrations/reseller-integrations.module.js';
import { StorefrontModule } from '../storefront/storefront.module.js';
import { AdminCatalogueRunsController, CatalogueRunsService } from './catalogue-runs.js';
import { SupplierFundingService } from './supplier-funding.service.js';
import { SupplierAdapters } from './supplier-adapters.js';
import { AdminSuppliersController } from './suppliers.controller.js';
import { SuppliersService } from './suppliers.service.js';
import { AdminVtpassSandboxController, VtpassSandboxService } from './vtpass-sandbox.js';

@Global()
@Module({
  imports: [AuthModule, StorefrontModule, ResellerIntegrationsModule],
  controllers: [AdminSuppliersController, AdminCatalogueRunsController, AdminVtpassSandboxController],
  providers: [SupplierAdapters, SuppliersService, CatalogueRunsService, SupplierFundingService, VtpassSandboxService],
  exports: [SupplierAdapters, SuppliersService, CatalogueRunsService],
})
export class SuppliersModule {}
