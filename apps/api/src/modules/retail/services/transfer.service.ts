import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TransferStatus } from '@myself/database';
import type {
  CreateTransferInput,
  ReceiveTransferInput,
  SetTransferPickedInput,
} from '@myself/shared';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { StockService } from './stock.service';
import { StockInterestService } from './stock-interest.service';

export interface TransferOperator {
  type: 'ADMIN' | 'EMPLOYEE';
  id?: string;
}

function generateTransferNo(): string {
  const date = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const random = randomBytes(3).toString('hex').toUpperCase();
  return `TR${date}${random}`;
}

/**
 * 调拨发货单（评估 §6.3）：
 * - 发货（SHIPPED）在同一事务里写 TRANSFER_OUT 扣总仓，门店不变（在途）；
 * - 门店收货（RECEIVED）写 TRANSFER_IN 加门店；少件/破损记差异挂总部；
 * - 幂等由 StockService 唯一键 (TRANSFER, transferId, type, skuId) 兜底，
 *   状态推进用 CAS 防并发重复发货/重复收货。
 */
@Injectable()
export class TransferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
    private readonly stockInterestService?: StockInterestService,
  ) {}

  private baseInclude = {
    fromLocation: { select: { id: true, name: true, type: true, status: true } },
    toLocation: { select: { id: true, name: true, type: true, status: true } },
    createdBy: { select: { id: true, username: true } },
    items: {
      orderBy: { sort: 'asc' as const },
      include: {
        sku: {
          select: {
            id: true,
            skuCode: true,
            barcode: true,
            color: true,
            size: true,
            costFen: true,
            priceFen: true,
            product: { select: { id: true, name: true, styleNo: true, priceFen: true } },
          },
        },
      },
    },
  };

  async create(input: CreateTransferInput, adminId?: string) {
    const fromLocationId =
      input.fromLocationId ?? (await this.stockService.getCentralWarehouseId());
    const from = await this.prisma.store.findFirst({
      where: { id: fromLocationId, deletedAt: null },
      select: { id: true, type: true, status: true },
    });
    if (!from) throw new BadRequestException('调出库位不存在');
    if (from.type !== 'WAREHOUSE') throw new BadRequestException('调出方必须是总仓');
    if (from.status !== 'ACTIVE') throw new BadRequestException('总仓已停用，无法调拨');

    const to = await this.prisma.store.findFirst({
      where: { id: input.toLocationId, deletedAt: null },
      select: { id: true, type: true, status: true },
    });
    if (!to) throw new BadRequestException('调入门店不存在');
    if (to.type !== 'SHOP') throw new BadRequestException('调入方必须是门店');
    if (to.status !== 'ACTIVE') throw new BadRequestException('门店已停业，无法调入');

    const skuIds = input.items.map((i) => i.skuId);
    if (new Set(skuIds).size !== skuIds.length) {
      throw new BadRequestException('同一调拨单内 SKU 不能重复');
    }
    const skus = await this.prisma.productSku.findMany({
      where: { id: { in: skuIds }, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        status: true,
        isPlaceholder: true,
        product: { select: { name: true, deletedAt: true } },
      },
    });
    const skuMap = new Map(skus.map((s) => [s.id, s]));
    for (const item of input.items) {
      if (!Number.isInteger(item.plannedQty) || item.plannedQty <= 0) {
        throw new BadRequestException('计划数量必须大于 0');
      }
      const sku = skuMap.get(item.skuId);
      if (!sku || sku.isPlaceholder || sku.product.deletedAt) {
        throw new BadRequestException('SKU 不存在或不可调拨');
      }
      if (sku.status !== 'ACTIVE') {
        throw new BadRequestException(`SKU ${sku.skuCode} 已停用，不可调拨`);
      }
    }

    const transferNo = generateTransferNo();
    const transfer = await this.prisma.stockTransfer.create({
      data: {
        transferNo,
        status: 'DRAFT',
        fromLocationId,
        toLocationId: input.toLocationId,
        remark: input.remark?.trim() || null,
        createdById: adminId ?? null,
        items: {
          create: input.items.map((item, index) => {
            const sku = skuMap.get(item.skuId)!;
            return {
              skuId: sku.id,
              skuCode: sku.skuCode,
              productName: sku.product.name,
              color: sku.color,
              size: sku.size,
              plannedQty: item.plannedQty,
              sort: index,
            };
          }),
        },
      },
    });
    return this.get(transfer.id);
  }

  async list(params: {
    page?: number;
    pageSize?: number;
    status?: TransferStatus;
    search?: string;
    fromLocationId?: string;
    toLocationId?: string;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Prisma.StockTransferWhereInput = {};
    if (params.status) where.status = params.status;
    if (params.fromLocationId) where.fromLocationId = params.fromLocationId;
    if (params.toLocationId) where.toLocationId = params.toLocationId;
    if (params.search) {
      const search = params.search;
      where.OR = [
        { transferNo: { contains: search, mode: 'insensitive' } },
        { fromLocation: { name: { contains: search, mode: 'insensitive' } } },
        { toLocation: { name: { contains: search, mode: 'insensitive' } } },
        { items: { some: { skuCode: { contains: search, mode: 'insensitive' } } } },
        { items: { some: { productName: { contains: search, mode: 'insensitive' } } } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.stockTransfer.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: this.baseInclude,
      }),
      this.prisma.stockTransfer.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  /** 员工端列表：按员工所属库位过滤（总仓员工看见调出单，门店员工看见调入单） */
  async listForLocation(locationId: string, status?: TransferStatus) {
    const store = await this.prisma.store.findUnique({
      where: { id: locationId },
      select: { type: true },
    });
    if (!store) return [];
    const where: Prisma.StockTransferWhereInput = {
      ...(store.type === 'WAREHOUSE'
        ? { fromLocationId: locationId }
        : { toLocationId: locationId }),
    };
    if (status) where.status = status;
    return this.prisma.stockTransfer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: this.baseInclude,
    });
  }

  async get(id: string) {
    const transfer = await this.prisma.stockTransfer.findUnique({
      where: { id },
      include: this.baseInclude,
    });
    if (!transfer) throw new NotFoundException('调拨单不存在');
    return transfer;
  }

  async setPicked(id: string, input: SetTransferPickedInput, _operator: TransferOperator) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        select: { id: true, status: true, items: { select: { id: true, plannedQty: true } } },
      });
      if (!transfer) throw new NotFoundException('调拨单不存在');
      if (transfer.status !== 'DRAFT' && transfer.status !== 'PICKING') {
        throw new BadRequestException(`调拨单状态为 ${transfer.status}，无法拣货`);
      }
      const item = transfer.items.find((i) => i.id === input.itemId);
      if (!item) throw new BadRequestException('调拨明细不存在');
      if (!Number.isInteger(input.pickedQty) || input.pickedQty < 0) {
        throw new BadRequestException('已拣数量不能为负');
      }
      if (input.pickedQty > item.plannedQty) {
        throw new BadRequestException(`已拣数量不能超过计划数量 ${item.plannedQty}`);
      }

      if (transfer.status === 'DRAFT') {
        const cas = await tx.stockTransfer.updateMany({
          where: { id, status: 'DRAFT' },
          data: { status: 'PICKING' },
        });
        if (cas.count === 0) throw new BadRequestException('调拨单状态已变化，请刷新重试');
      }
      await tx.stockTransferItem.update({
        where: { id: item.id },
        data: { pickedQty: input.pickedQty },
      });
    });
    return this.get(id);
  }

  /** 扫码拣货：按吊牌码定位明细并 +1（封顶计划数量） */
  async pickBySkuCode(id: string, skuCode: string, delta = 1, operator: TransferOperator) {
    if (![1, -1].includes(delta)) throw new BadRequestException('扫码拣货步长只能为 ±1');
    const transfer = await this.get(id);
    const item = transfer.items.find((i) => i.skuCode === skuCode);
    if (!item) throw new BadRequestException(`吊牌码 ${skuCode} 不在本调拨单中`);
    const next = Math.min(item.plannedQty, Math.max(0, item.pickedQty + delta));
    return this.setPicked(id, { itemId: item.id, pickedQty: next }, operator);
  }

  /** 一键拣齐（管理端便捷操作；员工端仍按件扫码） */
  async pickAll(id: string, _operator: TransferOperator) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        select: { status: true, items: { select: { id: true, plannedQty: true } } },
      });
      if (!transfer) throw new NotFoundException('调拨单不存在');
      if (transfer.status !== 'DRAFT' && transfer.status !== 'PICKING') {
        throw new BadRequestException(`调拨单状态为 ${transfer.status}，无法拣货`);
      }
      const cas = await tx.stockTransfer.updateMany({
        where: { id, status: { in: ['DRAFT', 'PICKING'] } },
        data: { status: 'PICKING' },
      });
      if (cas.count === 0) throw new BadRequestException('调拨单状态已变化，请刷新重试');
      for (const item of transfer.items) {
        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: { pickedQty: item.plannedQty },
        });
      }
    });
    return this.get(id);
  }

  /** 发货：要求全部明细拣齐；同一事务内 CAS 状态 + 总仓 TRANSFER_OUT 扣减（不扣门店） */
  async ship(id: string, operator: TransferOperator) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        include: {
          items: {
            include: { sku: { select: { costFen: true } } },
            orderBy: { sort: 'asc' },
          },
        },
      });
      if (!transfer) throw new NotFoundException('调拨单不存在');
      if (transfer.status !== 'DRAFT' && transfer.status !== 'PICKING') {
        throw new BadRequestException(`调拨单状态为 ${transfer.status}，无法发货`);
      }
      const notReady = transfer.items.find((i) => i.pickedQty !== i.plannedQty);
      if (notReady) {
        throw new BadRequestException(
          `明细 ${notReady.skuCode} 尚未拣齐（已拣 ${notReady.pickedQty}/${notReady.plannedQty}），不能发货`,
        );
      }

      const cas = await tx.stockTransfer.updateMany({
        where: { id, status: { in: ['DRAFT', 'PICKING'] } },
        data: {
          status: 'SHIPPED',
          shippedById: operator.id ?? null,
          shippedByType: operator.type,
          shippedAt: new Date(),
        },
      });
      if (cas.count === 0) throw new BadRequestException('调拨单状态已变化，请刷新重试');

      for (const item of transfer.items) {
        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: { shippedQty: item.pickedQty },
        });
      }

      // 多明细按 skuId 排序加锁避免死锁；库存不足由 applyMovement 抛错 → 整单回滚
      const sorted = [...transfer.items].sort((a, b) => a.skuId.localeCompare(b.skuId));
      for (const item of sorted) {
        await this.stockService.applyMovement(tx, {
          locationId: transfer.fromLocationId,
          skuId: item.skuId,
          delta: -item.pickedQty,
          type: 'TRANSFER_OUT',
          sourceType: 'TRANSFER',
          sourceId: transfer.id,
          sourceNo: transfer.transferNo,
          unitCostFen: item.sku.costFen,
          operatorType: operator.type,
          operatorId: operator.id,
          remark: `调拨发货 → 门店 ${transfer.toLocationId}`,
        });
      }
    });
    return this.get(id);
  }

  /**
   * 门店收货确认：CAS SHIPPED→RECEIVED，逐行写 TRANSFER_IN（门店加），
   * 实收 ≤ 实发；差异 = 实发 - 实收，记录差异原因挂总部处理。
   */
  async receive(id: string, input: ReceiveTransferInput, operator: TransferOperator) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        include: {
          items: {
            include: { sku: { select: { costFen: true } } },
            orderBy: { sort: 'asc' },
          },
        },
      });
      if (!transfer) throw new NotFoundException('调拨单不存在');
      if (transfer.status !== 'SHIPPED') {
        throw new BadRequestException(`调拨单状态为 ${transfer.status}，无法收货`);
      }

      const inputMap = new Map(input.items.map((i) => [i.itemId, i]));
      const updates: {
        item: (typeof transfer.items)[number];
        receivedQty: number;
        differenceQty: number;
        differenceReason: string | null;
      }[] = [];

      for (const item of transfer.items) {
        const entry = inputMap.get(item.id);
        const receivedQty = entry ? entry.receivedQty : item.shippedQty;
        if (!Number.isInteger(receivedQty) || receivedQty < 0) {
          throw new BadRequestException(`明细 ${item.skuCode} 实收数量不能为负`);
        }
        if (receivedQty > item.shippedQty) {
          throw new BadRequestException(
            `明细 ${item.skuCode} 实收不能超过实发数量 ${item.shippedQty}`,
          );
        }
        const differenceQty = item.shippedQty - receivedQty;
        const differenceReason = entry?.differenceReason?.trim() || item.differenceReason || null;
        if (differenceQty > 0 && !differenceReason) {
          throw new BadRequestException(
            `明细 ${item.skuCode} 有差异 ${differenceQty} 件，请填写差异原因`,
          );
        }
        updates.push({ item, receivedQty, differenceQty, differenceReason });
      }

      const cas = await tx.stockTransfer.updateMany({
        where: { id, status: 'SHIPPED' },
        data: {
          status: 'RECEIVED',
          receivedById: operator.id ?? null,
          receivedByType: operator.type,
          receivedAt: new Date(),
          ...(input.remark !== undefined ? { remark: input.remark?.trim() || null } : {}),
        },
      });
      if (cas.count === 0) throw new BadRequestException('调拨单状态已变化，请刷新重试');

      for (const u of updates) {
        await tx.stockTransferItem.update({
          where: { id: u.item.id },
          data: {
            receivedQty: u.receivedQty,
            differenceQty: u.differenceQty,
            differenceReason: u.differenceReason,
          },
        });
      }

      const sorted = [...updates]
        .filter((u) => u.receivedQty > 0)
        .sort((a, b) => a.item.skuId.localeCompare(b.item.skuId));
      for (const u of sorted) {
        await this.stockService.applyMovement(tx, {
          locationId: transfer.toLocationId,
          skuId: u.item.skuId,
          delta: u.receivedQty,
          type: 'TRANSFER_IN',
          sourceType: 'TRANSFER',
          sourceId: transfer.id,
          sourceNo: transfer.transferNo,
          unitCostFen: u.item.sku.costFen,
          operatorType: operator.type,
          operatorId: operator.id,
          remark: u.differenceQty > 0 ? `门店收货（差异 ${u.differenceQty} 件）` : '门店收货',
        });
      }

      // M5 到货提醒：同一事务内匹配本店缺货登记并生成到货通知任务（系统只起草）
      if (this.stockInterestService) {
        await this.stockInterestService.notifyArrival(
          tx,
          transfer.toLocationId,
          sorted.map((u) => ({ skuId: u.item.skuId, quantity: u.receivedQty })),
        );
      }
    });
    return this.get(id);
  }

  /** 取消：仅未发货前（DRAFT/PICKING）允许，不产生库存流水 */
  async cancel(id: string, operator: TransferOperator) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!transfer) throw new NotFoundException('调拨单不存在');
      if (transfer.status !== 'DRAFT' && transfer.status !== 'PICKING') {
        throw new BadRequestException(`调拨单状态为 ${transfer.status}，无法取消`);
      }
      const cas = await tx.stockTransfer.updateMany({
        where: { id, status: { in: ['DRAFT', 'PICKING'] } },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      });
      if (cas.count === 0) throw new BadRequestException('调拨单状态已变化，请刷新重试');
    });
    return this.get(id);
  }

  /** 结案：门店收货（含差异）后由总部确认处理完毕 */
  async close(id: string, operator: TransferOperator) {
    await this.prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!transfer) throw new NotFoundException('调拨单不存在');
      if (transfer.status !== 'RECEIVED') {
        throw new BadRequestException(`调拨单状态为 ${transfer.status}，只有已收货单可结案`);
      }
      const cas = await tx.stockTransfer.updateMany({
        where: { id, status: 'RECEIVED' },
        data: { status: 'CLOSED', closedAt: new Date() },
      });
      if (cas.count === 0) throw new BadRequestException('调拨单状态已变化，请刷新重试');
    });
    return this.get(id);
  }
}
