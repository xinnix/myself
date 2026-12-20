import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OrderService } from '../../product/services/order.service';
import { PerformanceService } from './performance.service';
import { StockService } from './stock.service';
import { TransferService } from './transfer.service';

/**
 * M3 调拨与门店销售真实数据库验证：
 * - 调拨：未拣齐不能发货；发货扣总仓门店不变；收货加门店；差异必填原因；
 *   库存不足整单回滚；取消/重复发货/并发重复收货都不产生重复流水。
 * - 门店开单：扣本店库存并归属扫码员工；库存不足整单回滚；取消回补且只回补一次；
 *   线下收款 CAS PENDING→PAID；交付 PAID→COMPLETED。
 * - 业绩报表：只统计 PAID/COMPLETED 且 salesEmployeeId 非空的订单。
 * 外部依赖（积分/事件/画像）mock，数据库与库存/调拨/订单服务为真实实现。
 * 无 DATABASE_URL 时跳过。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb('M3 调拨与门店销售（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  const orderPrefix = `M3-${suffix}-`;
  let prisma: PrismaClient;
  let stockService: StockService;
  let transferService: TransferService;
  let orderService: OrderService;
  let performanceService: PerformanceService;

  let warehouseId: string;
  let shopId: string;
  let shop2Id: string;
  let employeeId: string;
  let productId: string;
  let skuA: string;
  let skuB: string;
  let skuLow: string;
  let seq = 0;

  async function balance(locationId: string, skuId: string) {
    const row = await prisma.stockBalance.findUnique({
      where: { locationId_skuId: { locationId, skuId } },
      select: { quantity: true },
    });
    return row?.quantity ?? 0;
  }

  async function seedStock(locationId: string, skuId: string, delta: number, sourceId: string) {
    await prisma.$transaction((tx) =>
      stockService.applyMovement(tx, {
        locationId,
        skuId,
        delta,
        type: 'ADJUST',
        sourceType: 'IMPORT',
        sourceId,
      }),
    );
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    stockService = new StockService(prisma as any);
    transferService = new TransferService(prisma as any, stockService);
    performanceService = new PerformanceService(prisma as any);
    orderService = new OrderService(
      prisma as any,
      { generate: async () => `${orderPrefix}${(seq += 1)}` } as any,
      { earnForOrder: vi.fn(async () => undefined) } as any,
      {} as any,
      { scheduleUpdate: vi.fn(async () => undefined) } as any,
      { emit: vi.fn() } as any,
      {} as any,
      stockService,
    );

    const warehouse = await prisma.store.findFirstOrThrow({
      where: { type: 'WAREHOUSE', deletedAt: null },
      select: { id: true },
    });
    warehouseId = warehouse.id;

    const shop = await prisma.store.create({
      data: { name: `M3测试门店A-${suffix}`, code: `M3A-${suffix}`, type: 'SHOP' },
      select: { id: true },
    });
    shopId = shop.id;
    const shop2 = await prisma.store.create({
      data: { name: `M3测试门店B-${suffix}`, code: `M3B-${suffix}`, type: 'SHOP' },
      select: { id: true },
    });
    shop2Id = shop2.id;

    const employee = await prisma.employee.create({
      data: { name: `M3店员-${suffix}`, storeId: shopId, isActive: true },
      select: { id: true },
    });
    employeeId = employee.id;

    const product = await prisma.product.create({
      data: {
        name: `M3测试款-${suffix}`,
        slug: `m3-test-${suffix}`,
        styleNo: `M3-${suffix}`,
        priceFen: 19900,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    productId = product.id;

    const [a, b, low] = await Promise.all([
      prisma.productSku.create({
        data: { productId, skuCode: `M3-${suffix}-A`, color: '黑', size: 'M', costFen: 6000 },
        select: { id: true },
      }),
      prisma.productSku.create({
        data: { productId, skuCode: `M3-${suffix}-B`, color: '白', size: 'L', costFen: 7000 },
        select: { id: true },
      }),
      prisma.productSku.create({
        data: { productId, skuCode: `M3-${suffix}-LOW`, color: '红', size: 'S', costFen: 5000 },
        select: { id: true },
      }),
    ]);
    skuA = a.id;
    skuB = b.id;
    skuLow = low.id;

    await seedStock(warehouseId, skuA, 5, `m3-seed-a-${suffix}`);
    await seedStock(warehouseId, skuB, 3, `m3-seed-b-${suffix}`);
    await seedStock(warehouseId, skuLow, 1, `m3-seed-low-${suffix}`);
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    const skuIds = [skuA, skuB, skuLow].filter(Boolean);
    await prisma.stockMovement.deleteMany({ where: { skuId: { in: skuIds } } });
    await prisma.stockBalance.deleteMany({ where: { skuId: { in: skuIds } } });
    await prisma.stockTransferItem.deleteMany({
      where: { transfer: { OR: [{ toLocationId: shopId }, { toLocationId: shop2Id }] } },
    });
    await prisma.stockTransfer.deleteMany({
      where: { OR: [{ toLocationId: shopId }, { toLocationId: shop2Id }] },
    });
    await prisma.orderItem.deleteMany({
      where: { order: { orderNo: { startsWith: orderPrefix } } },
    });
    await prisma.order.deleteMany({ where: { orderNo: { startsWith: orderPrefix } } });
    await prisma.productSku.deleteMany({ where: { id: { in: skuIds } } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.employee.deleteMany({ where: { id: employeeId } });
    await prisma.store.deleteMany({ where: { id: { in: [shopId, shop2Id] } } });
    await prisma.$disconnect();
  }, 30_000);

  describe('调拨发货与收货', () => {
    let transferId: string;

    it('创建调拨单（DRAFT）并校验来源/去向', async () => {
      await expect(
        transferService.create({
          fromLocationId: warehouseId,
          toLocationId: warehouseId,
          items: [{ skuId: skuA, plannedQty: 1 }],
        }),
      ).rejects.toThrow('调入方必须是门店');

      const transfer = await transferService.create({
        fromLocationId: warehouseId,
        toLocationId: shopId,
        items: [
          { skuId: skuA, plannedQty: 2 },
          { skuId: skuB, plannedQty: 1 },
        ],
      });
      transferId = transfer.id;
      expect(transfer.status).toBe('DRAFT');
      expect(transfer.transferNo).toMatch(/^TR/);
      expect(transfer.items).toHaveLength(2);
    });

    it('未拣齐不能发货，已拣数量不能超过计划', async () => {
      const transfer = await transferService.get(transferId);
      const itemA = transfer.items.find((i) => i.skuId === skuA)!;
      await expect(
        transferService.setPicked(
          transferId,
          { itemId: itemA.id, pickedQty: 3 },
          { type: 'ADMIN', id: 'test' },
        ),
      ).rejects.toThrow('不能超过计划数量');

      await transferService.pickBySkuCode(transferId, `M3-${suffix}-A`, 1, { type: 'ADMIN' });
      await transferService.pickBySkuCode(transferId, `M3-${suffix}-A`, 1, { type: 'ADMIN' });
      await expect(transferService.ship(transferId, { type: 'ADMIN' })).rejects.toThrow('尚未拣齐');
      // 失败的发货不产生任何流水
      expect(await balance(warehouseId, skuA)).toBe(5);
      expect(await prisma.stockMovement.count({ where: { sourceId: transferId } })).toBe(0);
    });

    it('发货扣总仓、门店不变；重复发货被拒绝且不重复扣减', async () => {
      await transferService.pickBySkuCode(transferId, `M3-${suffix}-A`, 1, { type: 'ADMIN' });
      await transferService.pickAll(transferId, { type: 'ADMIN' });
      const shipped = await transferService.ship(transferId, { type: 'ADMIN', id: 'admin-1' });
      expect(shipped.status).toBe('SHIPPED');
      expect(shipped.items.every((i) => i.shippedQty === i.plannedQty)).toBe(true);

      // 总仓 -2/-1，门店仍为 0（在途）
      expect(await balance(warehouseId, skuA)).toBe(3);
      expect(await balance(warehouseId, skuB)).toBe(2);
      expect(await balance(shopId, skuA)).toBe(0);
      expect(await balance(shopId, skuB)).toBe(0);

      const outMovements = await prisma.stockMovement.findMany({
        where: { sourceId: transferId, type: 'TRANSFER_OUT' },
      });
      expect(outMovements).toHaveLength(2);
      expect(outMovements.every((m) => m.locationId === warehouseId && m.quantity < 0)).toBe(true);

      await expect(transferService.ship(transferId, { type: 'ADMIN' })).rejects.toThrow('无法发货');
      await expect(transferService.cancel(transferId, { type: 'ADMIN' })).rejects.toThrow(
        '无法取消',
      );
      expect(await balance(warehouseId, skuA)).toBe(3);
    });

    it('并发重复收货只入账一次，门店加库存', async () => {
      const results = await Promise.allSettled([
        transferService.receive(transferId, { items: [] }, { type: 'EMPLOYEE', id: employeeId }),
        transferService.receive(transferId, { items: [] }, { type: 'EMPLOYEE', id: employeeId }),
      ]);
      const ok = results.filter((r) => r.status === 'fulfilled');
      expect(ok).toHaveLength(1);

      expect(await balance(shopId, skuA)).toBe(2);
      expect(await balance(shopId, skuB)).toBe(1);
      const inMovements = await prisma.stockMovement.findMany({
        where: { sourceId: transferId, type: 'TRANSFER_IN' },
      });
      expect(inMovements).toHaveLength(2);
      expect(inMovements.every((m) => m.locationId === shopId && m.quantity > 0)).toBe(true);

      const received = await transferService.get(transferId);
      expect(received.status).toBe('RECEIVED');
      expect(received.items.every((i) => i.receivedQty === i.shippedQty)).toBe(true);

      const closed = await transferService.close(transferId, { type: 'ADMIN' });
      expect(closed.status).toBe('CLOSED');
    });

    it('收货差异必须填原因，差异件数不回补库存', async () => {
      const transfer = await transferService.create({
        fromLocationId: warehouseId,
        toLocationId: shop2Id,
        items: [{ skuId: skuB, plannedQty: 2 }],
      });
      await transferService.pickAll(transfer.id, { type: 'ADMIN' });
      await transferService.ship(transfer.id, { type: 'ADMIN' });
      const item = (await transferService.get(transfer.id)).items[0];

      await expect(
        transferService.receive(
          transfer.id,
          { items: [{ itemId: item.id, receivedQty: 1 }] },
          { type: 'ADMIN' },
        ),
      ).rejects.toThrow('差异原因');

      await transferService.receive(
        transfer.id,
        { items: [{ itemId: item.id, receivedQty: 1, differenceReason: '运输破损' }] },
        { type: 'ADMIN' },
      );
      const after = await transferService.get(transfer.id);
      expect(after.items[0]).toMatchObject({
        shippedQty: 2,
        receivedQty: 1,
        differenceQty: 1,
        differenceReason: '运输破损',
      });
      expect(await balance(shop2Id, skuB)).toBe(1);
      expect(await balance(warehouseId, skuB)).toBe(0);
    });

    it('库存不足时发货整单回滚：状态与流水都不落', async () => {
      await seedStock(warehouseId, skuB, 3, `m3-seed-b2-${suffix}`);
      const transfer = await transferService.create({
        fromLocationId: warehouseId,
        toLocationId: shop2Id,
        items: [
          { skuId: skuA, plannedQty: 1 },
          { skuId: skuLow, plannedQty: 2 },
        ],
      });
      await transferService.pickAll(transfer.id, { type: 'ADMIN' });
      await expect(transferService.ship(transfer.id, { type: 'ADMIN' })).rejects.toThrow(
        '库存不足',
      );

      const after = await transferService.get(transfer.id);
      expect(after.status).toBe('PICKING');
      expect(after.items.every((i) => i.shippedQty === 0)).toBe(true);
      expect(await prisma.stockMovement.count({ where: { sourceId: transfer.id } })).toBe(0);
      expect(await balance(warehouseId, skuA)).toBe(3);
      expect(await balance(warehouseId, skuLow)).toBe(1);

      // 取消未发货单不产生流水
      const cancelled = await transferService.cancel(transfer.id, { type: 'ADMIN' });
      expect(cancelled.status).toBe('CANCELLED');
    });
  });

  describe('门店扫码开单与线下收款', () => {
    let orderId: string;

    it('开单扣本店库存并归属扫码员工（业绩只认开单人）', async () => {
      // 当前门店 A：skuA=2, skuB=1
      await expect(
        orderService.createStoreOrder({
          storeId: shopId,
          items: [{ productId, skuId: skuA, quantity: 3 }],
          salesEmployeeId: employeeId,
        }),
      ).rejects.toThrow('库存不足');
      // 回滚：订单不落库、库存不变
      expect(await prisma.order.count({ where: { orderNo: { startsWith: orderPrefix } } })).toBe(0);
      expect(await balance(shopId, skuA)).toBe(2);

      const order = await orderService.createStoreOrder({
        storeId: shopId,
        items: [
          { productId, skuId: skuA, quantity: 1 },
          { productId, skuId: skuB, quantity: 1 },
        ],
        salesEmployeeId: employeeId,
      });
      orderId = order!.id;
      expect(order).toMatchObject({
        source: 'STORE',
        status: 'PENDING',
        storeId: shopId,
        salesEmployeeId: employeeId,
        totalAmountFen: 39800,
      });
      expect(await balance(shopId, skuA)).toBe(1);
      expect(await balance(shopId, skuB)).toBe(0);

      const sales = await prisma.stockMovement.findMany({
        where: { sourceType: 'ORDER', sourceId: orderId, type: 'SALE' },
      });
      expect(sales).toHaveLength(2);
      expect(sales.every((m) => m.locationId === shopId && m.operatorId === employeeId)).toBe(true);
    });

    it('线下收款登记 CAS：重复登记幂等，已收款不可取消', async () => {
      const paid = await orderService.markOfflinePaid(orderId, 'CASH', 40000, {
        type: 'EMPLOYEE',
        id: employeeId,
      });
      expect(paid).toMatchObject({
        status: 'PAID',
        offlinePaymentMethod: 'CASH',
        offlineReceivedAmountFen: 40000,
      });
      expect(paid.paidTransactionId).toBe(`OFFLINE:CASH:${orderId}`);
      expect(paid.paidAt).toBeTruthy();

      const again = await orderService.markOfflinePaid(orderId, 'ALIPAY', 40000);
      expect(again.status).toBe('PAID');
      expect(again.offlinePaymentMethod).toBe('CASH');

      await expect(orderService.cancelPendingStoreOrder(orderId)).rejects.toThrow('无法取消');

      const done = await orderService.confirmDelivery(orderId);
      expect(done.status).toBe('COMPLETED');
    });

    it('取消待支付单回补本店库存且只回补一次', async () => {
      const order = await orderService.createStoreOrder({
        storeId: shopId,
        items: [{ productId, skuId: skuA, quantity: 1 }],
        salesEmployeeId: employeeId,
      });
      const id = order!.id;
      expect(await balance(shopId, skuA)).toBe(0);

      await orderService.cancelPendingStoreOrder(id, '顾客不要了', {
        type: 'EMPLOYEE',
        id: employeeId,
      });
      expect(await balance(shopId, skuA)).toBe(1);

      // 幂等重入不重复回补
      const again = await orderService.cancelPendingStoreOrder(id);
      expect(again).toBeNull();
      expect(await balance(shopId, skuA)).toBe(1);

      const status = await prisma.order.findUniqueOrThrow({
        where: { id },
        select: { status: true, metadata: true },
      });
      expect(status.status).toBe('CANCELLED');
      expect((status.metadata as any).cancelReason).toBe('顾客不要了');
    });

    it('非本店员工不能作为销售员工开单', async () => {
      await expect(
        orderService.createStoreOrder({
          storeId: shopId,
          items: [{ productId, skuId: skuA, quantity: 1 }],
          salesEmployeeId: 'not-exist',
        }),
      ).rejects.toThrow('销售员工');
    });
  });

  describe('业绩报表', () => {
    it('只统计 PAID/COMPLETED 且归属员工的订单', async () => {
      // 再建一单并取消，确认不计入
      const cancelledOrder = await orderService.createStoreOrder({
        storeId: shopId,
        items: [{ productId, skuId: skuA, quantity: 1 }],
        salesEmployeeId: employeeId,
      });
      await orderService.cancelPendingStoreOrder(cancelledOrder!.id);

      const result = await performanceService.summary({ employeeId });
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0]).toMatchObject({
        employeeId,
        employeeName: `M3店员-${suffix}`,
        storeId: shopId,
        storeName: `M3测试门店A-${suffix}`,
        orderCount: 1,
        quantity: 2,
        amountFen: 39800,
      });
      expect(result.totals).toEqual({ amountFen: 39800, orderCount: 1, quantity: 2 });
    });

    it('PostgreSQL 会话时区为 UTC 时仍按 Asia/Shanghai 自然日分组', async () => {
      const order = await prisma.order.findFirstOrThrow({
        where: {
          orderNo: { startsWith: orderPrefix },
          salesEmployeeId: employeeId,
          status: 'COMPLETED',
        },
        select: { id: true },
      });
      // 16:30Z = 上海次日 00:30，单次 AT TIME ZONE 'Asia/Shanghai' 在 UTC 会话下会落到前一天
      await prisma.order.update({
        where: { id: order.id },
        data: { createdAt: new Date('2026-12-19T16:30:00.000Z') },
      });

      const rows = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL TIME ZONE 'UTC'`);
        const service = new PerformanceService({
          $queryRawUnsafe: (sql: string, ...params: unknown[]) =>
            (tx as any).$queryRawUnsafe(sql, ...params),
          employee: {
            findMany: async () => [{ id: employeeId, name: `M3店员-${suffix}` }],
          },
          store: {
            findMany: async () => [{ id: shopId, name: `M3测试门店A-${suffix}` }],
          },
        } as any);
        return (await service.summary({ employeeId })).rows;
      });

      expect(rows).toHaveLength(1);
      expect(rows[0].date).toBe('2026-12-20');
    });
  });
});
