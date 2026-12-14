import { Module } from '@nestjs/common';
import { StockService } from './services/stock.service';
import { StockImportService } from './services/stock-import.service';
import { RetailController } from './rest/retail.controller';

@Module({
  providers: [StockService, StockImportService],
  controllers: [RetailController],
  exports: [StockService],
})
export class RetailModule {}
