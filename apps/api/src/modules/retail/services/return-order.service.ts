import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import type { CreateReturnOrderInput, ExchangeItemInput } from '@myself/shared';
import { randomBytes } from 'crypto';
import { OrderNoService } from '../../../common/order-no.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { StockService } from './stock.service';

export interface ReturnOperator {
  type: 'ADMIN' | 'EMPLOYEE';
  id?: string;
}

const ORDER_EXPIRE_MS = 2 * 60 * 60 * 1000;

function generateReturnNo(): string {
  const date = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const random = randomBytes(3).toString('hex').toUpperCase();
  return `RT${date}${random}`;
}

/**
 * 退换货（评估 §6.8，M3 后续）：
 * - 仅门店订单（source=STORE，PAID/COMPLETED）支持门店退换货，线上订单沿用现有退款链路；
 * - 退货不改写原订单状态：新建 ReturnOrder 记录退款事实，库存按原 SALE 流水库位写 RETURN 流水
 *   （sourceType=RETURN, sourceId=returnOrder.id），同一退货单幂等；
 * - 退款额 = 原订单明细成交价快照 × 退回数量（系统计算，不接受手工作价）；
 * - 换货 = 一张退货单（type=EXCHANGE）+ 一张新销售单（同事务，PENDING，按系统价）；
 * - 业绩冲销：ReturnOrder 记录原单 salesEmployeeId 快照，业绩报表按退货单日期扣减原销售。
 */
@Injectable()
export class ReturnOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
    private readonly orderNoService: OrderNoService,
  ) {}

  private baseInclude = {
    store: { select: { id: true, name: true, type: true } },
    salesEmployee: { select: { id: true, name: true } },
    order: {
      select: { id: true, orderNo: true, status: true, totalAmountFen: true, source: true },
    },
    exchangeOrder: { select: { id: true, orderNo: true, status: true, totalAmountFen: true } },
    items: {
      orderBy: { createdAt: 'asc' as const },
      include: {
        orderItem: { select: { id: true, quantity: true } },
      },
    },
  };

  async create(
    input: CreateReturnOrderInput,
    operator: ReturnOperator,
    scope?: { storeId?: string },
  ) {
    const returnNo = generateReturnNo();

    const returnOrderId = await this.prisma.$transaction(async (tx) => {
      // 同一订单的退货串行化，杜绝并发超退
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`return:${input.orderId}`}, 0))`;

      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        include: {
          items: {
            include: {
              product: { select: { id: true, name: true } },
              sku: {
                select: { id: true, skuCode: true, color: true, size: true, costFen: true },
              },
            },
          },
        },
      });
      if (!order) throw new NotFoundException('原订单不存在');
      if (order.source !== 'STORE') {
        throw new BadRequestException('仅门店订单支持门店退换货，线上订单请走订单退款');
      }
      if (order.status !== 'PAID' && order.status !== 'COMPLETED') {
        throw new BadRequestException(`订单状态为 ${order.status}，不支持退换货`);
      }
      if (!order.storeId) throw new BadRequestException('原订单缺少门店信息');
      if (scope?.storeId && order.storeId !== scope.storeId) {
        throw new BadRequestException('无权操作其他门店的订单');
      }

      const orderItemMap = new Map(order.items.map((i) => [i.id, i]));
      const seenItemIds = new Set<string>();
      const returnedRows = await tx.returnOrderItem.groupBy({
        by: ['orderItemId'],
        where: { returnOrder: { orderId: order.id, status: 'COMPLETED' } },
        _sum: { quantity: true },
      });
      const returnedMap = new Map(returnedRows.map((r) => [r.orderItemId, r._sum.quantity ?? 0]));

      const returnLines = input.items.map((item) => {
        if (seenItemIds.has(item.orderItemId)) {
          throw new BadRequestException('同一原订单明细不能重复提交');
        }
        seenItemIds.add(item.orderItemId);
        const orderItem = orderItemMap.get(item.orderItemId);
        if (!orderItem) throw new BadRequestException('退货明细不属于该订单');
        if (!orderItem.skuId || !orderItem.sku) {
          throw new BadRequestException('原订单明细缺少 SKU，不支持退货入库');
        }
        if (orderItem.skuId !== orderItem.sku.id) {
          throw new BadRequestException('原订单明细 SKU 异常');
        }
        const already = returnedMap.get(orderItem.id) ?? 0;
        if (item.quantity > orderItem.quantity - already) {
          throw new BadRequestException(
            `退回数量超过可退数量（最多可退 ${Math.max(0, orderItem.quantity - already)} 件）`,
          );
        }
        return {
          orderItemId: orderItem.id,
          skuId: orderItem.sku.id,
          skuCode: orderItem.skuCodeSnapshot ?? orderItem.sku.skuCode,
          productName: orderItem.product.name,
          color: orderItem.skuColorSnapshot ?? orderItem.sku.color,
          size: orderItem.skuSizeSnapshot ?? orderItem.sku.size,
          quantity: item.quantity,
          unitPriceFen: orderItem.unitPriceFen,
          totalAmountFen: orderItem.unitPriceFen * item.quantity,
          unitCostFen: orderItem.sku.costFen,
        };
      });

      const refundAmountFen = returnLines.reduce((sum, l) => sum + l.totalAmountFen, 0);

      // 先校验原订单每行都有 SALE 流水（库位取自原流水，不凭空加库存）
      const saleLocationMap = new Map<string, string>();
      for (const line of returnLines) {
        if (saleLocationMap.has(line.skuId)) continue;
        const sale = await tx.stockMovement.findUnique({
          where: {
            sourceType_sourceId_type_skuId: {
              sourceType: 'ORDER',
              sourceId: order.id,
              type: 'SALE',
              skuId: line.skuId,
            },
          },
          select: { locationId: true },
        });
        if (!sale) {
          throw new BadRequestException(`原订单缺少 SKU ${line.skuCode} 的扣减流水，无法回补库存`);
        }
        saleLocationMap.set(line.skuId, sale.locationId);
      }

      // 换货：校验换入商品并按系统价生成新销售单明细
      let exchangeLines: {
        product: { id: string; name: string; priceFen: number };
        sku: { id: string; skuCode: string; color: string; size: string; priceFen: number | null };
        unitPriceFen: number;
        quantity: number;
      }[] = [];
      if (input.type === 'EXCHANGE') {
        exchangeLines = await this.resolveExchangeLines(tx, input.exchangeItems ?? []);
      }

      const created = await tx.returnOrder.create({
        data: {
          returnNo,
          type: input.type,
          status: 'COMPLETED',
          orderId: order.id,
          orderNo: order.orderNo,
          storeId: order.storeId,
          salesEmployeeId: order.salesEmployeeId,
          refundMethod: input.refundMethod,
          refundAmountFen,
          reason: input.reason?.trim() || null,
          remark: input.remark?.trim() || null,
          operatorType: operator.type,
          operatorId: operator.id ?? null,
          items: {
            create: returnLines.map(({ unitCostFen: _cost, ...line }) => line),
          },
        },
        select: { id: true },
      });

      // 反向流水：按 skuId 排序后逐行回补（RETURN 流水，幂等键 sourceType=RETURN + returnOrderId）
      const sortedLines = [...returnLines].sort((a, b) => a.skuId.localeCompare(b.skuId));
      for (const line of sortedLines) {
        await this.stockService.applyMovement(tx, {
          locationId: saleLocationMap.get(line.skuId)!,
          skuId: line.skuId,
          delta: line.quantity,
          type: 'RETURN',
          sourceType: 'RETURN',
          sourceId: created.id,
          sourceNo: returnNo,
          unitCostFen: line.unitCostFen,
          operatorType: operator.type,
          operatorId: operator.id,
          remark: `退换货入库（原单 ${order.orderNo}）`,
        });
      }

      // 换货生成新销售单（PENDING，按系统价；正常走收款/交付链路）
      let exchangeOrderId: string | null = null;
      let exchangeOrderNo: string | null = null;
      if (input.type === 'EXCHANGE' && exchangeLines.length) {
        const orderNo = await this.orderNoService.generate();
        const totalQuantity = exchangeLines.reduce((sum, l) => sum + l.quantity, 0);
        const newOrder = await tx.order.create({
          data: {
            orderNo,
            source: 'STORE',
            storeId: order.storeId,
            salesEmployeeId: operator.type === 'EMPLOYEE' ? (operator.id ?? null) : null,
            productId: exchangeLines[0].product.id,
            quantity: totalQuantity,
            unitPriceFen: exchangeLines[0].unitPriceFen,
            totalAmountFen: exchangeLines.reduce((sum, l) => sum + l.unitPriceFen * l.quantity, 0),
            status: 'PENDING',
            expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
            metadata: {
              exchangeFromReturnNo: returnNo,
              exchangeFromOrderNo: order.orderNo,
            },
            createdById: operator.type === 'ADMIN' ? (operator.id ?? null) : null,
          },
          select: { id: true, orderNo: true },
        });
        await tx.orderItem.createMany({
          data: exchangeLines.map((l) => ({
            orderId: newOrder.id,
            productId: l.product.id,
            skuId: l.sku.id,
            skuCodeSnapshot: l.sku.skuCode,
            skuColorSnapshot: l.sku.color,
            skuSizeSnapshot: l.sku.size,
            quantity: l.quantity,
            unitPriceFen: l.unitPriceFen,
            totalAmountFen: l.unitPriceFen * l.quantity,
          })),
        });
        await this.stockService.reserveOrderStock(tx, {
          orderId: newOrder.id,
          orderNo: newOrder.orderNo,
          locationId: order.storeId,
          lines: exchangeLines.map((l) => ({ skuId: l.sku.id, quantity: l.quantity })),
          operatorType: operator.type,
          operatorId: operator.id,
          remark: `换货新单占用（原单 ${order.orderNo}）`,
        });
        exchangeOrderId = newOrder.id;
        exchangeOrderNo = newOrder.orderNo;
        await tx.returnOrder.update({
          where: { id: created.id },
          data: { exchangeOrderId, exchangeOrderNo },
        });
      }

      // 原订单只累加退款信息，不改写状态（退货单是退款事实源）
      await tx.order.update({
        where: { id: order.id },
        data: {
          refundedAt: order.refundedAt ?? new Date(),
          refundAmountFen: (order.refundAmountFen ?? 0) + refundAmountFen,
          refundReason: input.reason?.trim() || order.refundReason || null,
        },
      });

      return created.id;
    });

    return this.get(returnOrderId);
  }

  private async resolveExchangeLines(tx: Prisma.TransactionClient, inputs: ExchangeItemInput[]) {
    if (!inputs.length) throw new BadRequestException('换货必须选择换入商品');
    const meta = new Map<
      string,
      {
        id: string;
        skuCode: string;
        color: string;
        size: string;
        priceFen: number | null;
        product: { id: string; name: string; priceFen: number };
      }
    >();
    const qtyBySku = new Map<string, number>();
    for (const item of inputs) {
      const sku = await tx.productSku.findFirst({
        where: {
          deletedAt: null,
          ...(item.skuId ? { id: item.skuId } : { skuCode: item.skuCode }),
        },
        select: {
          id: true,
          skuCode: true,
          color: true,
          size: true,
          priceFen: true,
          status: true,
          isPlaceholder: true,
          product: {
            select: { id: true, name: true, priceFen: true, status: true, deletedAt: true },
          },
        },
      });
      if (!sku || sku.isPlaceholder || sku.product.deletedAt) {
        throw new BadRequestException(`换入商品 ${item.skuCode ?? item.skuId} 不存在`);
      }
      if (sku.status !== 'ACTIVE' || sku.product.status !== 'ACTIVE') {
        throw new BadRequestException(`换入商品 ${sku.skuCode} 未上架`);
      }
      meta.set(sku.id, {
        id: sku.id,
        skuCode: sku.skuCode,
        color: sku.color,
        size: sku.size,
        priceFen: sku.priceFen,
        product: sku.product,
      });
      qtyBySku.set(sku.id, Math.min(99, (qtyBySku.get(sku.id) ?? 0) + item.quantity));
    }
    if (qtyBySku.size > 10) throw new BadRequestException('换货商品种数最多 10 种');
    return [...qtyBySku.entries()].map(([skuId, quantity]) => {
      const sku = meta.get(skuId)!;
      return {
        product: { id: sku.product.id, name: sku.product.name, priceFen: sku.product.priceFen },
        sku: {
          id: sku.id,
          skuCode: sku.skuCode,
          color: sku.color,
          size: sku.size,
          priceFen: sku.priceFen,
        },
        unitPriceFen: sku.priceFen ?? sku.product.priceFen,
        quantity,
      };
    });
  }

  async list(params: {
    page?: number;
    pageSize?: number;
    status?: string;
    storeId?: string;
    orderId?: string;
    type?: string;
    search?: string;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Prisma.ReturnOrderWhereInput = {};
    if (params.storeId) where.storeId = params.storeId;
    if (params.orderId) where.orderId = params.orderId;
    if (params.type === 'RETURN' || params.type === 'EXCHANGE') where.type = params.type;
    if (params.status === 'COMPLETED') where.status = 'COMPLETED';
    if (params.search) {
      const search = params.search;
      where.OR = [
        { returnNo: { contains: search, mode: 'insensitive' } },
        { orderNo: { contains: search, mode: 'insensitive' } },
        { exchangeOrderNo: { contains: search, mode: 'insensitive' } },
        { items: { some: { skuCode: { contains: search, mode: 'insensitive' } } } },
        { items: { some: { productName: { contains: search, mode: 'insensitive' } } } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.returnOrder.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: this.baseInclude,
      }),
      this.prisma.returnOrder.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async get(id: string) {
    const row = await this.prisma.returnOrder.findUnique({
      where: { id },
      include: this.baseInclude,
    });
    if (!row) throw new NotFoundException('退换货单不存在');
    return row;
  }

  async listForStaff(storeId: string, params: { page?: number; pageSize?: number } = {}) {
    return this.list({ ...params, storeId });
  }

  /** 管理端换货选 SKU：已上架非占位 SKU，按吊牌码/品名搜索（限 50 条） */
  async searchExchangeSkus(search?: string) {
    const skus = await this.prisma.productSku.findMany({
      where: {
        deletedAt: null,
        isPlaceholder: false,
        status: 'ACTIVE',
        product: { status: 'ACTIVE', deletedAt: null },
        ...(search
          ? {
              OR: [
                { skuCode: { contains: search, mode: 'insensitive' as const } },
                { color: { contains: search, mode: 'insensitive' as const } },
                { size: { contains: search, mode: 'insensitive' as const } },
                { product: { name: { contains: search, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: [{ skuCode: 'asc' }],
      take: 50,
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        priceFen: true,
        product: { select: { id: true, name: true, priceFen: true } },
      },
    });
    return skus.map((s) => ({
      id: s.id,
      skuCode: s.skuCode,
      color: s.color,
      size: s.size,
      productName: s.product.name,
      priceFen: s.priceFen ?? s.product.priceFen,
    }));
  }

  /**
   * 管理端可退换订单下拉：最近 100 张已支付/已交付的门店订单，带每行已退数量。
   */
  async listReturnableOrders(storeId?: string) {
    const orders = await this.prisma.order.findMany({
      where: {
        source: 'STORE',
        status: { in: ['PAID', 'COMPLETED'] },
        ...(storeId ? { storeId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        orderNo: true,
        status: true,
        storeId: true,
        totalAmountFen: true,
        createdAt: true,
        store: { select: { id: true, name: true } },
        salesEmployee: { select: { id: true, name: true } },
        items: {
          include: {
            product: { select: { id: true, name: true } },
            sku: { select: { id: true, skuCode: true, color: true, size: true } },
            returnItems: { select: { quantity: true } },
          },
        },
      },
    });
    return orders.map((o) => ({
      id: o.id,
      orderNo: o.orderNo,
      status: o.status,
      storeId: o.storeId,
      store: o.store,
      salesEmployee: o.salesEmployee,
      totalAmountFen: o.totalAmountFen,
      createdAt: o.createdAt,
      items: o.items.map((i) => {
        const returnedQty = i.returnItems.reduce((s, r) => s + r.quantity, 0);
        return {
          id: i.id,
          productName: i.product.name,
          skuId: i.skuId,
          skuCode: i.skuCodeSnapshot ?? i.sku?.skuCode ?? null,
          color: i.skuColorSnapshot ?? i.sku?.color ?? '',
          size: i.skuSizeSnapshot ?? i.sku?.size ?? '',
          quantity: i.quantity,
          returnedQty,
          returnableQty: i.skuId ? Math.max(0, i.quantity - returnedQty) : 0,
          unitPriceFen: i.unitPriceFen,
        };
      }),
    }));
  }
}
