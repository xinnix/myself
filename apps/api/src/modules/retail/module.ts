import { Module } from '@nestjs/common';
import { StockService } from './services/stock.service';
import { StockImportService } from './services/stock-import.service';
import { PurchaseService } from './services/purchase.service';
import { PurchaseRecognitionService } from './services/purchase-recognition.service';
import { PricingService } from './services/pricing.service';
import { LabelService } from './services/label.service';
import { TransferService } from './services/transfer.service';
import { PerformanceService } from './services/performance.service';
import { StaffService } from './services/staff.service';
import { RetailFollowUpService } from './services/follow-up.service';
import { TryOnService } from './services/try-on.service';
import { StockInterestService } from './services/stock-interest.service';
import { OutreachTaskService } from './services/outreach-task.service';
import { RecallSchedulerService } from './services/recall-scheduler.service';
import { SeasonSchedulerService } from './services/season-scheduler.service';
import { RepurchaseDashboardService } from './services/repurchase-dashboard.service';
import { ReturnOrderService } from './services/return-order.service';
import { StocktakeService } from './services/stocktake.service';
import { RetailController } from './rest/retail.controller';
import { RetailCatalogController } from './rest/retail-catalog.controller';
import { StaffController } from './rest/staff.controller';
import { StaffAuthGuard } from './rest/staff-auth.guard';
import { WechatModule } from '../wechat/wechat.module';
import { ContactMemoryModule } from '../contact-memory/contact-memory.module';
import { FileStorageService } from '../../shared/services/file-storage.service';
import { LlmClientService } from '../../shared/services/llm-client.service';

@Module({
  imports: [WechatModule, ContactMemoryModule],
  providers: [
    StockService,
    StockImportService,
    PurchaseService,
    PurchaseRecognitionService,
    PricingService,
    LabelService,
    TransferService,
    PerformanceService,
    StaffService,
    RetailFollowUpService,
    TryOnService,
    StockInterestService,
    OutreachTaskService,
    RecallSchedulerService, // @Cron 单一声明点，勿在其它模块重复 provider 或导出
    SeasonSchedulerService, // @Cron 单一声明点，勿在其它模块重复 provider 或导出
    RepurchaseDashboardService,
    ReturnOrderService,
    StocktakeService,
    StaffAuthGuard,
    // 上游模块不导出，按 moment/knowledge 先例自行 re-provide
    FileStorageService,
    LlmClientService,
  ],
  controllers: [RetailController, RetailCatalogController, StaffController],
  exports: [
    StockService,
    PurchaseService,
    PurchaseRecognitionService,
    PricingService,
    LabelService,
    TransferService,
    PerformanceService,
    StaffService,
    RetailFollowUpService,
    TryOnService,
    StockInterestService,
    OutreachTaskService,
    RepurchaseDashboardService,
    ReturnOrderService,
    StocktakeService,
    StaffAuthGuard,
  ],
})
export class RetailModule {}
