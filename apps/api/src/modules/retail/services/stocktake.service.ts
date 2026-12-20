import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import type { CreateStocktakeInput } from '@myself/shared';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { StockService } from './stock.service';

export interface StocktakeOperator {
  type: 'ADMIN' | 'EMPLOYEE';
  id?: string;
}

function generateStocktakeNo(): string {
  const date = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const random = randomBytes(3).toString('hex').toUpperCase();
  return `ST${date}${random}`;
}

/**
 * 库存盘点（评估 §6.8，M3 后续）：
 * - 「盘点单 = 一批调整流水」：建单即过账，同一事务内读当前余额作为系统数，
 *   按实点数计算差异并逐行写 ADJUST 流水（sourceType=STOCKTAKE，sourceId=stocktake.id）；
 * - 差异 = 实点 - 系统，可为正负；实点数不能为负（余额不为负由 StockService 兜底）；
 * - 每行记系统数、实点数、差异原因与操作人，差异能追到人；同一盘点单同一 SKU 仅一行。
 */
@Injectable()
export class StocktakeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
  ) {}

  private baseInclude = {
    location: { select: { id: true, name: true, type: true } },
    items: {
      orderBy: { sort: 'asc' as const },
    },
  };

  async create(
    input: CreateStocktakeInput,
    operator: StocktakeOperator,
    scope?: { locationId?: string },
  ) {
    const locationId = scope?.locationId ?? input.locationId;
    if (!locationId) throw new BadRequestException('请选择盘点库位');
    if (!input.items?.length) throw new BadRequestException('至少盘点一个 SKU');

    const location = await this.prisma.store.findFirst({
      where: { id: locationId, deletedAt: null },
      select: { id: true, name: true, type: true, status: true },
    });
    if (!location) throw new BadRequestException('盘点库位不存在');
    if (location.status !== 'ACTIVE') throw new BadRequestException('盘点库位已停用');

    const resolved: {
      sku: {
        id: string;
        skuCode: string;
        color: string;
        size: string;
        costFen: number;
        product: { name: string };
      };
      countedQty: number;
      reason: string | null;
    }[] = [];
    const seen = new Set<string>();
    for (const item of input.items) {
      const sku = await this.prisma.productSku.findFirst({
        where: {
          deletedAt: null,
          isPlaceholder: false,
          ...(item.skuId ? { id: item.skuId } : { skuCode: item.skuCode }),
        },
        select: {
          id: true,
          skuCode: true,
          color: true,
          size: true,
          costFen: true,
          product: { select: { name: true, deletedAt: true } },
        },
      });
      if (!sku || sku.product.deletedAt) {
        throw new BadRequestException(`SKU ${item.skuCode ?? item.skuId} 不存在`);
      }
      if (seen.has(sku.id)) throw new BadRequestException('同一盘点单内 SKU 不能重复');
      seen.add(sku.id);
      if (!Number.isInteger(item.countedQty) || item.countedQty < 0) {
        throw new BadRequestException('实点数量不能为负');
      }
      resolved.push({ sku, countedQty: item.countedQty, reason: item.reason?.trim() || null });
    }

    // 按 skuId 排序避免多行并发锁死锁
    resolved.sort((a, b) => a.sku.id.localeCompare(b.sku.id));
    const stocktakeNo = generateStocktakeNo();

    const stocktakeId = await this.prisma.$transaction(async (tx) => {
      const created = await tx.stocktake.create({
        data: {
          stocktakeNo,
          status: 'COMPLETED',
          locationId,
          remark: input.remark?.trim() || null,
          operatorType: operator.type,
          operatorId: operator.id ?? null,
        },
        select: { id: true },
      });

      for (const [index, row] of resolved.entries()) {
        // 锁定当前余额行（不存在视为 0），确保系统数快照与过账一致
        const locked = await tx.$queryRaw<{ quantity: number }[]>`
          SELECT quantity FROM stock_balances
          WHERE location_id = ${locationId} AND sku_id = ${row.sku.id}
          FOR UPDATE
        `;
        const systemQty = locked.length ? Number(locked[0].quantity) : 0;
        const diffQty = row.countedQty - systemQty;

        await tx.stocktakeItem.create({
          data: {
            stocktakeId: created.id,
            skuId: row.sku.id,
            skuCode: row.sku.skuCode,
            productName: row.sku.product.name,
            color: row.sku.color,
            size: row.sku.size,
            systemQty,
            countedQty: row.countedQty,
            diffQty,
            reason: row.reason,
            sort: index,
          },
        });

        if (diffQty !== 0) {
          await this.stockService.applyMovement(tx, {
            locationId,
            skuId: row.sku.id,
            delta: diffQty,
            type: 'ADJUST',
            sourceType: 'STOCKTAKE',
            sourceId: created.id,
            sourceNo: stocktakeNo,
            unitCostFen: row.sku.costFen,
            operatorType: operator.type,
            operatorId: operator.id,
            remark: row.reason ?? input.remark?.trim() ?? '盘点差异调整',
          });
        }
      }
      return created.id;
    });

    return this.get(stocktakeId);
  }

  async list(params: {
    page?: number;
    pageSize?: number;
    locationId?: string;
    search?: string;
    startDate?: string;
    endDate?: string;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Prisma.StocktakeWhereInput = {};
    if (params.locationId) where.locationId = params.locationId;
    if (params.startDate || params.endDate) {
      where.createdAt = {
        ...(params.startDate ? { gte: new Date(params.startDate) } : {}),
        ...(params.endDate ? { lte: new Date(params.endDate) } : {}),
      };
    }
    if (params.search) {
      const search = params.search;
      where.OR = [
        { stocktakeNo: { contains: search, mode: 'insensitive' } },
        { remark: { contains: search, mode: 'insensitive' } },
        { items: { some: { skuCode: { contains: search, mode: 'insensitive' } } } },
        { items: { some: { productName: { contains: search, mode: 'insensitive' } } } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.stocktake.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: this.baseInclude,
      }),
      this.prisma.stocktake.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async get(id: string) {
    const row = await this.prisma.stocktake.findUnique({
      where: { id },
      include: this.baseInclude,
    });
    if (!row) throw new NotFoundException('盘点单不存在');
    return row;
  }

  async listForStaff(locationId: string, params: { page?: number; pageSize?: number } = {}) {
    return this.list({ ...params, locationId });
  }
}
