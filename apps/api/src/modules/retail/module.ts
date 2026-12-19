import { Module } from '@nestjs/common';
import { StockService } from './services/stock.service';
import { StockImportService } from './services/stock-import.service';
import { PurchaseService } from './services/purchase.service';
import { PurchaseRecognitionService } from './services/purchase-recognition.service';
import { PricingService } from './services/pricing.service';
import { LabelService } from './services/label.service';
import { RetailController } from './rest/retail.controller';
import { RetailCatalogController } from './rest/retail-catalog.controller';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { LlmClientService } from '../../shared/services/llm-client.service';

@Module({
  providers: [
    StockService,
    StockImportService,
    PurchaseService,
    PurchaseRecognitionService,
    PricingService,
    LabelService,
    // 上游模块不导出，按 moment/knowledge 先例自行 re-provide
    FileStorageService,
    LlmClientService,
  ],
  controllers: [RetailController, RetailCatalogController],
  exports: [
    StockService,
    PurchaseService,
    PurchaseRecognitionService,
    PricingService,
    LabelService,
  ],
})
export class RetailModule {}
