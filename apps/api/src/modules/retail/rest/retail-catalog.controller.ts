import { Controller, Get, Param } from '@nestjs/common';
import { LabelService } from '../services/label.service';

/**
 * 价签二维码 / 店员扫码公共入口：按吊牌码定位唯一在售 SKU。
 * 无需登录（顾客微信扫一扫 / 员工端扫码均可访问），只返回已上架可售数据，不含成本。
 */
@Controller('retail')
export class RetailCatalogController {
  constructor(private readonly labelService: LabelService) {}

  @Get('sku/:skuCode')
  async lookupSku(@Param('skuCode') skuCode: string) {
    const data = await this.labelService.findPublicSkuByCode(decodeURIComponent(skuCode));
    return { success: true, data };
  }
}
