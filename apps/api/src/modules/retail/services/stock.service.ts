import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma, StockMovementType, StockSourceType } from '@myself/database';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';

/** 一条库存变动的入参：delta 正数入库、负数出库（铁律 3：只追加流水） */
export interface StockMovementInput {
  locationId: string;
  skuId: string;
  delta: number;
  type: StockMovementType;
  sourceType: StockSourceType;
  sourceId: string;
  sourceNo?: string;
  unitCostFen?: number;
  operatorType?: string;
  operatorId?: string;
  remark?: string;
}

export interface OrderStockLine {
  skuId: string;
  quantity: number;
}

/**
 * 库存唯一写路径（D9）。
 *
 * - 余额与流水同一事务：调用方必须传入 `Prisma.TransactionClient`。
 * - 不允许负库存：扣减是带 `quantity + delta >= 0` 条件的原子 UPDATE。
 * - 幂等：唯一键 (sourceType, sourceId, type, skuId) + 事务级 advisory lock，
 *   同一来源单据对同一 SKU 的重复调用只记一条流水。
 * - balanceAfter 由 UPDATE/INSERT ... RETURNING 一次取得，不做事务内二次回读。
 */
@Injectable()
export class StockService {
  private readonly logger = new Logger(StockService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 总仓（D8：复用 Store，type=WAREHOUSE；迁移预置 code='CENTRAL'） */
  async getCentralWarehouse(tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const warehouses = await tx.store.findMany({
      where: { type: 'WAREHOUSE', deletedAt: null },
      select: { id: true, name: true, status: true },
      take: 2,
    });
    if (warehouses.length !== 1) {
      throw new Error('总仓配置异常：需要且只能有一个未删除的 WAREHOUSE 门店');
    }
    return warehouses[0];
  }

  async getCentralWarehouseId(
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<string> {
    return (await this.getCentralWarehouse(tx)).id;
  }

  /**
   * 唯一写路径。delta 为 0 直接返回 null；重复来源返回已存在的流水。
   * 调用方负责事务边界。
   */
  async applyMovement(tx: Prisma.TransactionClient, input: StockMovementInput) {
    if (!Number.isInteger(input.delta)) {
      throw new BadRequestException('库存变动数量必须为整数');
    }
    if (input.delta === 0) return null;

    // 同一 (来源单据, 类型, SKU) 串行化：先锁后查重，杜绝并发双写
    const lockKey = `${input.sourceType}:${input.sourceId}:${input.type}:${input.skuId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;

    const existing = await tx.stockMovement.findUnique({
      where: {
        sourceType_sourceId_type_skuId: {
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          type: input.type,
          skuId: input.skuId,
        },
      },
    });
    if (existing) return existing;

    let balanceAfter: number;
    if (input.delta < 0) {
      // 条件扣减：库存不足时 UPDATE 0 行，绝不写负余额
      const rows = await tx.$queryRaw<{ quantity: number }[]>`
        UPDATE stock_balances
        SET quantity = quantity + ${input.delta}, updated_at = NOW()
        WHERE location_id = ${input.locationId}
          AND sku_id = ${input.skuId}
          AND quantity + ${input.delta} >= 0
        RETURNING quantity
      `;
      if (!rows.length) {
        throw new BadRequestException(`库存不足（SKU ${input.skuId}）`);
      }
      balanceAfter = rows[0].quantity;
    } else {
      const rows = await tx.$queryRaw<{ quantity: number }[]>`
        INSERT INTO stock_balances (id, location_id, sku_id, quantity, created_at, updated_at)
        VALUES (${randomUUID()}, ${input.locationId}, ${input.skuId}, ${input.delta}, NOW(), NOW())
        ON CONFLICT (location_id, sku_id)
        DO UPDATE SET quantity = stock_balances.quantity + ${input.delta}, updated_at = NOW()
        RETURNING quantity
      `;
      balanceAfter = rows[0].quantity;
    }

    return tx.stockMovement.create({
      data: {
        type: input.type,
        locationId: input.locationId,
        skuId: input.skuId,
        quantity: input.delta,
        balanceAfter,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        sourceNo: input.sourceNo,
        unitCostFen: input.unitCostFen,
        operatorType: input.operatorType,
        operatorId: input.operatorId,
        remark: input.remark,
      },
    });
  }

  /**
   * 下单占用（M1 仅小程序单）：多明细按 skuId 全局排序后逐行扣减，避免并发死锁。
   * 任一行库存不足 → 抛错 → 调用方事务整体回滚（订单不会落库）。
   */
  async reserveOrderStock(
    tx: Prisma.TransactionClient,
    params: {
      orderId: string;
      orderNo: string;
      locationId: string;
      lines: OrderStockLine[];
      operatorType?: string;
      operatorId?: string;
      remark?: string;
    },
  ) {
    const lines = [...params.lines]
      .filter((l) => l.skuId && l.quantity > 0)
      .sort((a, b) => a.skuId.localeCompare(b.skuId));

    for (const line of lines) {
      await this.applyMovement(tx, {
        locationId: params.locationId,
        skuId: line.skuId,
        delta: -line.quantity,
        type: 'SALE',
        sourceType: 'ORDER',
        sourceId: params.orderId,
        sourceNo: params.orderNo,
        operatorType: params.operatorType ?? 'SYSTEM',
        operatorId: params.operatorId,
        remark: params.remark ?? '下单占用',
      });
    }
  }

  /**
   * 关单回补：只回补真实扣过库存的行，库位取自原 SALE 流水（不重新推断）。
   * 存量单/KF 单/门店单没有 SALE 流水 → 跳过，绝不凭空加库存。
   */
  async releaseOrderStock(tx: Prisma.TransactionClient, orderId: string) {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNo: true,
        items: { select: { skuId: true } },
      },
    });
    if (!order) return;

    const skuIds = [
      ...new Set(order.items.map((i) => i.skuId).filter((id): id is string => !!id)),
    ].sort();

    for (const skuId of skuIds) {
      const sale = await tx.stockMovement.findUnique({
        where: {
          sourceType_sourceId_type_skuId: {
            sourceType: 'ORDER',
            sourceId: orderId,
            type: 'SALE',
            skuId,
          },
        },
      });
      if (!sale) continue;
      await this.applyMovement(tx, {
        locationId: sale.locationId,
        skuId,
        delta: Math.abs(sale.quantity),
        type: 'SALE_RELEASE',
        sourceType: 'ORDER',
        sourceId: orderId,
        sourceNo: order.orderNo,
        operatorType: 'SYSTEM',
        remark: '关单回补',
      });
    }
  }

  /** 退款回补：与关单同理，只回补真实扣过的行；幂等键类型为 RETURN。 */
  async returnOrderStock(tx: Prisma.TransactionClient, orderId: string, remark = '退款回补') {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNo: true,
        items: { select: { skuId: true } },
      },
    });
    if (!order) return;

    const skuIds = [
      ...new Set(order.items.map((i) => i.skuId).filter((id): id is string => !!id)),
    ].sort();

    for (const skuId of skuIds) {
      const sale = await tx.stockMovement.findUnique({
        where: {
          sourceType_sourceId_type_skuId: {
            sourceType: 'ORDER',
            sourceId: orderId,
            type: 'SALE',
            skuId,
          },
        },
      });
      if (!sale) continue;
      await this.applyMovement(tx, {
        locationId: sale.locationId,
        skuId,
        delta: Math.abs(sale.quantity),
        type: 'RETURN',
        sourceType: 'ORDER',
        sourceId: orderId,
        sourceNo: order.orderNo,
        operatorType: 'SYSTEM',
        remark,
      });
    }
  }

  /** 公开详情用：总仓是否有货（只暴露布尔，不暴露精确库存） */
  async getAvailabilityMap(skuIds: string[], locationId?: string): Promise<Map<string, boolean>> {
    if (!skuIds.length) return new Map();
    const centralId = locationId ?? (await this.getCentralWarehouseId());
    const rows = await this.prisma.stockBalance.findMany({
      where: { locationId: centralId, skuId: { in: skuIds } },
      select: { skuId: true, quantity: true },
    });
    const map = new Map<string, boolean>();
    for (const skuId of skuIds) map.set(skuId, false);
    for (const row of rows) map.set(row.skuId, row.quantity > 0);
    return map;
  }

  /** 盘点候选 SKU：返回当前库位余额（无余额行显示 0），供管理端盘点选品 */
  async listStocktakeCandidates(params: {
    locationId: string;
    search?: string;
    pageSize?: number;
  }) {
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 50));
    const where: Prisma.ProductSkuWhereInput = {
      deletedAt: null,
      isPlaceholder: false,
      product: { deletedAt: null },
    };
    if (params.search) {
      const search = params.search;
      where.OR = [
        { skuCode: { contains: search, mode: 'insensitive' } },
        { color: { contains: search, mode: 'insensitive' } },
        { size: { contains: search, mode: 'insensitive' } },
        { product: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const skus = await this.prisma.productSku.findMany({
      where,
      orderBy: [{ skuCode: 'asc' }],
      take: pageSize,
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        status: true,
        product: { select: { id: true, name: true, styleNo: true } },
        balances: {
          where: { locationId: params.locationId },
          select: { quantity: true },
          take: 1,
        },
      },
    });
    return skus.map((s) => ({
      skuId: s.id,
      skuCode: s.skuCode,
      color: s.color,
      size: s.size,
      status: s.status,
      productName: s.product.name,
      styleNo: s.product.styleNo,
      systemQty: s.balances[0]?.quantity ?? 0,
    }));
  }

  async listBalances(params: {
    page?: number;
    pageSize?: number;
    locationId?: string;
    search?: string;
    onlyInStock?: boolean;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Prisma.StockBalanceWhereInput = {};
    if (params.locationId) where.locationId = params.locationId;
    if (params.onlyInStock) where.quantity = { gt: 0 };
    if (params.search) {
      const search = params.search;
      where.sku = {
        OR: [
          { skuCode: { contains: search, mode: 'insensitive' } },
          { barcode: { contains: search, mode: 'insensitive' } },
          { color: { contains: search, mode: 'insensitive' } },
          { product: { name: { contains: search, mode: 'insensitive' } } },
          { product: { styleNo: { contains: search, mode: 'insensitive' } } },
        ],
      };
    }

    const [items, total] = await Promise.all([
      this.prisma.stockBalance.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ updatedAt: 'desc' }],
        include: {
          location: { select: { id: true, name: true, type: true } },
          sku: {
            select: {
              id: true,
              skuCode: true,
              color: true,
              size: true,
              barcode: true,
              costFen: true,
              priceFen: true,
              status: true,
              isPlaceholder: true,
              product: { select: { id: true, name: true, styleNo: true, priceFen: true } },
            },
          },
        },
      }),
      this.prisma.stockBalance.count({ where }),
    ]);

    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async listMovements(params: {
    page?: number;
    pageSize?: number;
    locationId?: string;
    skuId?: string;
    type?: StockMovementType;
    sourceType?: StockSourceType;
    sourceId?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Prisma.StockMovementWhereInput = {};
    if (params.locationId) where.locationId = params.locationId;
    if (params.skuId) where.skuId = params.skuId;
    if (params.type) where.type = params.type;
    if (params.sourceType) where.sourceType = params.sourceType;
    if (params.sourceId) where.sourceId = params.sourceId;
    if (params.startDate || params.endDate) {
      where.createdAt = {
        ...(params.startDate ? { gte: new Date(params.startDate) } : {}),
        ...(params.endDate ? { lte: new Date(params.endDate) } : {}),
      };
    }
    if (params.search) {
      const search = params.search;
      where.OR = [
        { sourceNo: { contains: search, mode: 'insensitive' } },
        { sku: { skuCode: { contains: search, mode: 'insensitive' } } },
        { sku: { product: { name: { contains: search, mode: 'insensitive' } } } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          location: { select: { id: true, name: true, type: true } },
          sku: {
            select: {
              id: true,
              skuCode: true,
              color: true,
              size: true,
              product: { select: { id: true, name: true, styleNo: true } },
            },
          },
        },
      }),
      this.prisma.stockMovement.count({ where }),
    ]);

    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }
}
