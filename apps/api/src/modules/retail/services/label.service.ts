import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import type { PreviewLabelsInput, RecordPrintJobsInput } from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { StockService } from './stock.service';

@Injectable()
export class LabelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
    private readonly settings: SettingsService,
  ) {}

  private qrBaseUrl(): string {
    const base =
      this.settings.get('SERVER_URL') ??
      this.settings.get('PUBLIC_API_URL') ??
      'http://localhost:3000';
    return base.replace(/\/+$/, '');
  }

  qrUrlFor(skuCode: string): string {
    return `${this.qrBaseUrl()}/api/retail/sku/${encodeURIComponent(skuCode)}`;
  }

  /**
   * 价签预览数据：款名、颜色尺码、价格、条码（吊牌码）、二维码链接；
   * 打印数量默认等于总仓在库数（可通过前端按尺码调整）。
   * 支持按采购单 / 商品 / SKU 集合查询。
   */
  async preview(input: PreviewLabelsInput) {
    const where: Prisma.ProductSkuWhereInput = {
      isPlaceholder: false,
      deletedAt: null,
      product: { deletedAt: null },
    };
    if (input.skuIds?.length) {
      where.id = { in: input.skuIds };
    } else if (input.orderId) {
      where.purchaseOrderItems = { some: { purchaseOrderId: input.orderId } };
    } else if (input.productIds?.length) {
      where.productId = { in: input.productIds };
    }

    const skus = await this.prisma.productSku.findMany({
      where,
      orderBy: [{ product: { styleNo: 'asc' } }, { sort: 'asc' }, { skuCode: 'asc' }],
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        costFen: true,
        priceFen: true,
        status: true,
        product: {
          select: {
            id: true,
            name: true,
            styleNo: true,
            priceFen: true,
            status: true,
            pricedAt: true,
            slug: true,
          },
        },
      },
    });

    const warehouseId = await this.stockService.getCentralWarehouseId();
    const skuIds = skus.map((s) => s.id);
    const balances = skuIds.length
      ? await this.prisma.stockBalance.findMany({
          where: { locationId: warehouseId, skuId: { in: skuIds } },
          select: { skuId: true, quantity: true },
        })
      : [];
    const balanceMap = new Map(balances.map((b) => [b.skuId, b.quantity]));

    return {
      items: skus.map((sku) => {
        const effectivePriceFen = sku.priceFen ?? sku.product.priceFen;
        const stockQuantity = balanceMap.get(sku.id) ?? 0;
        return {
          skuId: sku.id,
          skuCode: sku.skuCode,
          barcodeValue: sku.skuCode,
          qrUrl: this.qrUrlFor(sku.skuCode),
          productId: sku.product.id,
          productName: sku.product.name,
          styleNo: sku.product.styleNo,
          color: sku.color,
          size: sku.size,
          priceFen: effectivePriceFen,
          productStatus: sku.product.status,
          priced: Boolean(sku.product.pricedAt) && effectivePriceFen > 0,
          stockQuantity,
        };
      }),
    };
  }

  /** 记录打印（含重打）：每个 SKU 一条 PrintJob；未定价的 SKU 不允许打印 */
  async recordPrintJobs(input: RecordPrintJobsInput, operatorId?: string) {
    const skuIds = [...new Set(input.items.map((item) => item.skuId))];
    const skus = await this.prisma.productSku.findMany({
      where: { id: { in: skuIds }, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        isPlaceholder: true,
        priceFen: true,
        product: { select: { priceFen: true, pricedAt: true, deletedAt: true } },
      },
    });
    const map = new Map(skus.map((s) => [s.id, s]));
    for (const item of input.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new BadRequestException('打印张数必须大于 0');
      }
      const sku = map.get(item.skuId);
      if (!sku || sku.isPlaceholder || sku.product.deletedAt) {
        throw new BadRequestException('SKU 不存在或不可打印价签');
      }
      const price = sku.priceFen ?? sku.product.priceFen;
      if (!sku.product.pricedAt || price <= 0) {
        throw new BadRequestException(`SKU ${sku.skuCode} 尚未定价，不能打印价签`);
      }
    }

    const result = await this.prisma.printJob.createMany({
      data: input.items.map((item) => ({
        skuId: item.skuId,
        quantity: item.quantity,
        template: input.template || '40x30',
        printer: input.printer?.trim() || null,
        operatorId: operatorId ?? null,
        remark: input.remark?.trim() || null,
      })),
    });
    return { count: result.count };
  }

  /** 扫码定位唯一 SKU（价签二维码落点；只返回已上架可售数据，不含成本） */
  async findPublicSkuByCode(skuCode: string) {
    const sku = await this.prisma.productSku.findFirst({
      where: {
        skuCode,
        deletedAt: null,
        isPlaceholder: false,
        status: 'ACTIVE',
        product: { status: 'ACTIVE', deletedAt: null },
      },
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        priceFen: true,
        product: {
          select: {
            id: true,
            name: true,
            slug: true,
            styleNo: true,
            priceFen: true,
            images: true,
            shortDescription: true,
          },
        },
      },
    });
    if (!sku) throw new NotFoundException('未找到该吊牌码对应的在售商品');
    const availability = await this.stockService.getAvailabilityMap([sku.id]);
    return {
      productId: sku.product.id,
      productName: sku.product.name,
      productSlug: sku.product.slug,
      styleNo: sku.product.styleNo,
      images: sku.product.images,
      shortDescription: sku.product.shortDescription,
      skuId: sku.id,
      skuCode: sku.skuCode,
      color: sku.color,
      size: sku.size,
      priceFen: sku.priceFen ?? sku.product.priceFen,
      available: availability.get(sku.id) ?? false,
    };
  }
}
