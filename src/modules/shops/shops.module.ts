import { Module } from '@nestjs/common';
import { TrustModule } from '../trust/trust.module';
import { DocumentsService } from '../documents/documents.service';
import { CatalogService } from './catalog.service';
import { MerchandisingController, MerchandisingService } from './merchandising';
import { ProductsService } from './products.service';
import { ShopAccessService } from './shop-access.service';
import { CatalogController, ShopsController } from './shops.controller';
import { ShopsService } from './shops.service';

@Module({
  imports: [TrustModule],
  controllers: [ShopsController, CatalogController, MerchandisingController],
  providers: [ShopsService, ShopAccessService, ProductsService, CatalogService, DocumentsService, MerchandisingService],
  exports: [ShopAccessService, CatalogService, MerchandisingService],
})
export class ShopsModule {}
