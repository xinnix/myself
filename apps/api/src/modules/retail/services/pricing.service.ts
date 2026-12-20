import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import type {
  ApplyPricingInput,
  BatchChangePriceInput,
  SetProductPriceInput,
  SetSkuPriceInput,
} from '@myself/shared';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';

export type PricingStage = 'pending' | 'priced' | 'published';

export function suggestedPriceFen(costFen: number, multiplier: number): number {
  return Math.max(1, Math.round(costFen * multiplier));
}

function generatePriceBatchNo(): string {
  const date = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const random = randomBytes(3).toString('hex').toUpperCase();
  return `PC${date}${random}`;
}

@Injectable()
export class PricingService {
  constructor(private readonly prisma: PrismaService) {}

  private baseWhere(): Prisma.ProductWhereInput {
    return {
      deletedAt: null,
      skus: {
        some: {
          isPlaceholder: false,
          deletedAt: null,
          purchaseOrderItems: { some: {} },
        },
      },
    };
  }

  /** 待定价 / 已定价待上架 / 已上架（仅采购产生的款，按阶段分页） */
  async list(params: { page?: number; pageSize?: number; stage?: PricingStage; search?: string }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const stage = params.stage ?? 'pending';
    const where: Prisma.ProductWhereInput = { ...this.baseWhere() };
    if (stage === 'pending') {
      where.status = 'DRAFT';
      where.pricedAt = null;
    } else if (stage === 'priced') {
      where.status = 'DRAFT';
      where.pricedAt = { not: null };
    } else {
      where.status = 'ACTIVE';
    }
    if (params.search) {
      const search = params.search;
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { styleNo: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ updatedAt: 'desc' }],
        select: {
          id: true,
          name: true,
          styleNo: true,
          costFen: true,
          priceFen: true,
          pricedAt: true,
          status: true,
          images: true,
          updatedAt: true,
          skus: {
            where: { isPlaceholder: false, deletedAt: null },
            orderBy: [{ sort: 'asc' }, { skuCode: 'asc' }],
            select: {
              id: true,
              skuCode: true,
              color: true,
              size: true,
              costFen: true,
              priceFen: true,
              status: true,
            },
          },
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  /** 按倍率批量定价：仅对「待定价」的款生效（未定价 → 写入 priceFen 与 pricedAt） */
  async applyBatchPricing(input: ApplyPricingInput, operatorId?: string) {
    const uniqueIds = [...new Set(input.productIds)];
    const products = await this.prisma.product.findMany({
      where: { id: { in: uniqueIds }, deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        pricedAt: true,
        costFen: true,
        skus: {
          where: { isPlaceholder: false, deletedAt: null },
          select: { costFen: true },
        },
      },
    });
    if (products.length !== uniqueIds.length) throw new BadRequestException('部分商品不存在');
    for (const product of products) {
      if (product.status !== 'DRAFT' || product.pricedAt) {
        throw new BadRequestException(`商品「${product.name}」不在待定价状态`);
      }
      if (!product.costFen || product.costFen <= 0) {
        const costs = product.skus.map((s) => s.costFen).filter((c) => c > 0);
        if (!costs.length) {
          throw new BadRequestException(`商品「${product.name}」缺少成本，无法计算建议价`);
        }
      }
    }

    await this.prisma.$transaction(async (tx) => {
      for (const product of products) {
        const skuCosts = product.skus.map((s) => s.costFen).filter((c) => c > 0);
        const cost =
          product.costFen && product.costFen > 0 ? product.costFen : Math.min(...skuCosts);
        await tx.product.update({
          where: { id: product.id },
          data: {
            priceFen: suggestedPriceFen(cost, input.multiplier),
            pricedAt: new Date(),
            updatedById: operatorId ?? null,
          },
        });
      }
    });
    return { count: products.length };
  }

  async setProductPrice(input: SetProductPriceInput, operatorId?: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: input.productId },
      select: {
        id: true,
        name: true,
        priceFen: true,
        deletedAt: true,
        pricedAt: true,
        status: true,
      },
    });
    if (!product || product.deletedAt) throw new NotFoundException('商品不存在');
    if (product.status === 'ARCHIVED') throw new BadRequestException('已归档商品不能定价');
    const batchNo = generatePriceBatchNo();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.product.update({
        where: { id: product.id },
        data: {
          priceFen: input.priceFen,
          pricedAt: product.pricedAt ?? new Date(),
          updatedById: operatorId ?? null,
        },
        select: { id: true, name: true, priceFen: true, pricedAt: true },
      });
      await tx.priceChange.create({
        data: {
          batchNo,
          targetType: 'PRODUCT',
          productId: product.id,
          productName: product.name,
          oldPriceFen: product.priceFen,
          newPriceFen: input.priceFen,
          reason: input.reason?.trim() || '单款改价',
          operatorId: operatorId ?? null,
        },
      });
      return row;
    });
    return updated;
  }

  /** SKU 级单独覆盖款价；priceFen=null 恢复使用款价 */
  async setSkuPrice(input: SetSkuPriceInput, operatorId?: string) {
    const sku = await this.prisma.productSku.findUnique({
      where: { id: input.skuId },
      select: {
        id: true,
        skuCode: true,
        priceFen: true,
        isPlaceholder: true,
        deletedAt: true,
        product: {
          select: { id: true, name: true, priceFen: true, pricedAt: true, deletedAt: true },
        },
      },
    });
    if (!sku || sku.deletedAt || sku.product.deletedAt) throw new NotFoundException('SKU 不存在');
    if (sku.isPlaceholder) throw new BadRequestException('存量默认 SKU 不能调价');
    const batchNo = generatePriceBatchNo();
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.productSku.update({
        where: { id: sku.id },
        data: { priceFen: input.priceFen },
        select: { id: true, skuCode: true, color: true, size: true, priceFen: true },
      });
      await tx.priceChange.create({
        data: {
          batchNo,
          targetType: 'SKU',
          productId: sku.product.id,
          skuId: sku.id,
          skuCode: sku.skuCode,
          productName: sku.product.name,
          oldPriceFen: sku.priceFen,
          newPriceFen: input.priceFen,
          reason: input.reason?.trim() || (input.priceFen === null ? '恢复款价' : 'SKU 调价'),
          operatorId: operatorId ?? null,
        },
      });
      if (input.priceFen !== null && !sku.product.pricedAt) {
        await tx.product.update({
          where: { id: sku.product.id },
          data: { pricedAt: new Date(), updatedById: operatorId ?? null },
        });
      }
      return row;
    });
    return updated;
  }

  /**
   * 批量改价（促销 / 换季调价）：改价立即生效，历史订单仍按下单价格快照；
   * 仅支持款级价（PRODUCT）与 SKU 覆盖价（SKU）两种生效范围，全量写 PriceChange 审计。
   */
  async changeBatch(input: BatchChangePriceInput, operatorId?: string) {
    const reason = input.reason?.trim();
    if (!reason) throw new BadRequestException('请填写改价原因');
    const seen = new Set<string>();
    for (const item of input.items) {
      const key = `${item.targetType}:${item.targetId}`;
      if (seen.has(key)) throw new BadRequestException('同一改价对象不能重复');
      seen.add(key);
    }
    const batchNo = generatePriceBatchNo();

    await this.prisma.$transaction(async (tx) => {
      for (const item of input.items) {
        if (item.targetType === 'PRODUCT') {
          const product = await tx.product.findUnique({
            where: { id: item.targetId },
            select: {
              id: true,
              name: true,
              priceFen: true,
              pricedAt: true,
              status: true,
              deletedAt: true,
            },
          });
          if (!product || product.deletedAt) throw new NotFoundException('商品不存在');
          if (product.status === 'ARCHIVED') throw new BadRequestException('已归档商品不能改价');
          await tx.product.update({
            where: { id: product.id },
            data: {
              priceFen: item.newPriceFen,
              pricedAt: product.pricedAt ?? new Date(),
              updatedById: operatorId ?? null,
            },
          });
          await tx.priceChange.create({
            data: {
              batchNo,
              targetType: 'PRODUCT',
              productId: product.id,
              productName: product.name,
              oldPriceFen: product.priceFen,
              newPriceFen: item.newPriceFen,
              reason,
              operatorId: operatorId ?? null,
            },
          });
        } else {
          const sku = await tx.productSku.findUnique({
            where: { id: item.targetId },
            select: {
              id: true,
              skuCode: true,
              priceFen: true,
              isPlaceholder: true,
              deletedAt: true,
              product: { select: { id: true, name: true, status: true, deletedAt: true } },
            },
          });
          if (!sku || sku.deletedAt || sku.product.deletedAt) {
            throw new NotFoundException('SKU 不存在');
          }
          if (sku.isPlaceholder) throw new BadRequestException('存量默认 SKU 不能改价');
          if (sku.product.status === 'ARCHIVED') {
            throw new BadRequestException('已归档商品不能改价');
          }
          await tx.productSku.update({
            where: { id: sku.id },
            data: { priceFen: item.newPriceFen },
          });
          await tx.priceChange.create({
            data: {
              batchNo,
              targetType: 'SKU',
              productId: sku.product.id,
              skuId: sku.id,
              skuCode: sku.skuCode,
              productName: sku.product.name,
              oldPriceFen: sku.priceFen,
              newPriceFen: item.newPriceFen,
              reason,
              operatorId: operatorId ?? null,
            },
          });
        }
      }
    });
    return { count: input.items.length, batchNo };
  }

  /** 改价审计记录列表（只读） */
  async listPriceChanges(params: {
    page?: number;
    pageSize?: number;
    targetType?: 'PRODUCT' | 'SKU';
    batchNo?: string;
    productId?: string;
    skuId?: string;
    search?: string;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Prisma.PriceChangeWhereInput = {};
    if (params.targetType) where.targetType = params.targetType;
    if (params.batchNo) where.batchNo = params.batchNo;
    if (params.productId) where.productId = params.productId;
    if (params.skuId) where.skuId = params.skuId;
    if (params.search) {
      const search = params.search;
      where.OR = [
        { productName: { contains: search, mode: 'insensitive' } },
        { skuCode: { contains: search, mode: 'insensitive' } },
        { reason: { contains: search, mode: 'insensitive' } },
        { batchNo: { contains: search, mode: 'insensitive' } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.priceChange.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          product: { select: { id: true, name: true, styleNo: true } },
          sku: { select: { id: true, skuCode: true, color: true, size: true } },
        },
      }),
      this.prisma.priceChange.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  /** 上架：款置为 ACTIVE（线上线下同时可售）。要求已定价且至少一个 SKU */
  async publish(input: { productIds: string[] }, operatorId?: string) {
    const uniqueIds = [...new Set(input.productIds)];
    const products = await this.prisma.product.findMany({
      where: { id: { in: uniqueIds }, deletedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        pricedAt: true,
        priceFen: true,
        _count: { select: { skus: { where: { isPlaceholder: false, deletedAt: null } } } },
      },
    });
    if (products.length !== uniqueIds.length) throw new BadRequestException('部分商品不存在');
    for (const product of products) {
      if (product.status !== 'DRAFT') {
        throw new BadRequestException(`商品「${product.name}」已上架或已归档，不能重复上架`);
      }
      if (!product.pricedAt || product.priceFen <= 0) {
        throw new BadRequestException(`商品「${product.name}」尚未定价，不能上架`);
      }
      if (product._count.skus === 0) {
        throw new BadRequestException(`商品「${product.name}」没有可售 SKU，不能上架`);
      }
    }
    await this.prisma.$transaction(async (tx) => {
      for (const product of products) {
        await tx.product.update({
          where: { id: product.id },
          data: { status: 'ACTIVE', updatedById: operatorId ?? null },
        });
      }
    });
    return { count: products.length };
  }
}
