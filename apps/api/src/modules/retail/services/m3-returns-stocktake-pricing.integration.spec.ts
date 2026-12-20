import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OrderService } from '../../product/services/order.service';
import { PerformanceService } from './performance.service';
import { PricingService } from './pricing.service';
import { ReturnOrderService } from './return-order.service';
import { StockService } from './stock.service';
import { StocktakeService } from './stocktake.service';

/**
 * M3 后续（退换货 / 盘点 / 改价）真实数据库验证：
 * - 退货：回补原 SALE 库位、退款按原成交价快照、原订单状态不改写、超退/并发超退拒绝、业绩按原销售员工冲销；
 * - 换货：同一事务内退货单 + 新销售单（PENDING，按系统价）；换入库存不足整单回滚；
 * - 盘点：建单即过账，差异写 ADJUST 流水，零差异不写流水，操作人/原因/系统数留痕；
 * - 改价：批量改价与单款/SKU 改价全部写 PriceChange 审计，缺原因/重复/归档拒绝，新单按新系统价。
 * 无 DATABASE_URL 时跳过。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb('M3 后续 退换货 / 盘点 / 改价（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  const orderPrefix = `M3R-${suffix}-`;
  let prisma: PrismaClient;
  let stockService: StockService;
  let orderService: OrderService;
  let returnOrderService: ReturnOrderService;
  let stocktakeService: StocktakeService;
  let pricingService: PricingService;
  let performanceService: PerformanceService;

  let shopId: string;
  let shop2Id: string;
  let employeeId: string;
  let employee2Id: string;
  let adminId: string;
  let productId: string;
  let product2Id: string;
  let skuA: string;
  let skuB: string;
  let skuC: string;
  let skuZero: string;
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

  async function createPaidOrder(
    items: { productId: string; skuId: string; quantity: number }[],
    employee = employeeId,
    complete = true,
  ) {
    const order = await orderService.createStoreOrder({
      storeId: shopId,
      items,
      salesEmployeeId: employee,
    });
    const total = order!.totalAmountFen;
    await orderService.markOfflinePaid(order!.id, 'CASH', total, {
      type: 'EMPLOYEE',
      id: employee,
    });
    if (complete) await orderService.confirmDelivery(order!.id);
    return order!;
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    stockService = new StockService(prisma as any);
    const orderNoService = { generate: async () => `${orderPrefix}${(seq += 1)}` } as any;
    orderService = new OrderService(
      prisma as any,
      orderNoService,
      { earnForOrder: vi.fn(async () => undefined) } as any,
      {} as any,
      { scheduleUpdate: vi.fn(async () => undefined) } as any,
      { emit: vi.fn() } as any,
      {} as any,
      stockService,
    );
    returnOrderService = new ReturnOrderService(prisma as any, stockService, orderNoService);
    stocktakeService = new StocktakeService(prisma as any, stockService);
    pricingService = new PricingService(prisma as any);
    performanceService = new PerformanceService(prisma as any);

    const shop = await prisma.store.create({
      data: { name: `M3R测试门店A-${suffix}`, code: `M3RA-${suffix}`, type: 'SHOP' },
      select: { id: true },
    });
    shopId = shop.id;
    const shop2 = await prisma.store.create({
      data: { name: `M3R测试门店B-${suffix}`, code: `M3RB-${suffix}`, type: 'SHOP' },
      select: { id: true },
    });
    shop2Id = shop2.id;

    const emp = await prisma.employee.create({
      data: { name: `M3R店员1-${suffix}`, storeId: shopId, isActive: true },
      select: { id: true },
    });
    employeeId = emp.id;
    const emp2 = await prisma.employee.create({
      data: { name: `M3R店员2-${suffix}`, storeId: shopId, isActive: true },
      select: { id: true },
    });
    employee2Id = emp2.id;
    const admin = await prisma.admin.create({
      data: {
        username: `m3r-admin-${suffix}`,
        email: `m3r-admin-${suffix}@test.local`,
        passwordHash: 'x',
      },
      select: { id: true },
    });
    adminId = admin.id;

    const product = await prisma.product.create({
      data: {
        name: `M3R测试款-${suffix}`,
        slug: `m3r-test-${suffix}`,
        styleNo: `M3R-${suffix}`,
        priceFen: 19900,
        costFen: 6000,
        pricedAt: new Date(),
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    productId = product.id;
    const product2 = await prisma.product.create({
      data: {
        name: `M3R换货款-${suffix}`,
        slug: `m3r-exchange-${suffix}`,
        styleNo: `M3RE-${suffix}`,
        priceFen: 29900,
        costFen: 8000,
        pricedAt: new Date(),
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    product2Id = product2.id;

    const [a, b, c, z] = await Promise.all([
      prisma.productSku.create({
        data: { productId, skuCode: `M3R-${suffix}-A`, color: '黑', size: 'M', costFen: 6000 },
        select: { id: true },
      }),
      prisma.productSku.create({
        data: { productId, skuCode: `M3R-${suffix}-B`, color: '白', size: 'L', costFen: 7000 },
        select: { id: true },
      }),
      prisma.productSku.create({
        data: {
          productId: product2Id,
          skuCode: `M3R-${suffix}-C`,
          color: '蓝',
          size: 'S',
          costFen: 8000,
        },
        select: { id: true },
      }),
      prisma.productSku.create({
        data: { productId, skuCode: `M3R-${suffix}-Z`, color: '灰', size: 'XL', costFen: 5000 },
        select: { id: true },
      }),
    ]);
    skuA = a.id;
    skuB = b.id;
    skuC = c.id;
    skuZero = z.id;

    await seedStock(shopId, skuA, 30, `m3r-seed-a-${suffix}`);
    await seedStock(shopId, skuB, 10, `m3r-seed-b-${suffix}`);
    await seedStock(shopId, skuC, 2, `m3r-seed-c-${suffix}`);
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    const skuIds = [skuA, skuB, skuC, skuZero].filter(Boolean);
    await prisma.returnOrderItem.deleteMany({
      where: { returnOrder: { storeId: { in: [shopId, shop2Id] } } },
    });
    await prisma.returnOrder.deleteMany({ where: { storeId: { in: [shopId, shop2Id] } } });
    await prisma.stocktakeItem.deleteMany({
      where: { stocktake: { locationId: { in: [shopId, shop2Id] } } },
    });
    await prisma.stocktake.deleteMany({ where: { locationId: { in: [shopId, shop2Id] } } });
    await prisma.priceChange.deleteMany({ where: { productId: { in: [productId, product2Id] } } });
    await prisma.stockMovement.deleteMany({ where: { skuId: { in: skuIds } } });
    await prisma.stockBalance.deleteMany({ where: { skuId: { in: skuIds } } });
    await prisma.orderItem.deleteMany({
      where: { order: { orderNo: { startsWith: orderPrefix } } },
    });
    await prisma.order.deleteMany({ where: { orderNo: { startsWith: orderPrefix } } });
    await prisma.productSku.deleteMany({ where: { id: { in: skuIds } } });
    await prisma.product.deleteMany({ where: { id: { in: [productId, product2Id] } } });
    await prisma.employee.deleteMany({ where: { id: { in: [employeeId, employee2Id] } } });
    await prisma.admin.deleteMany({ where: { id: adminId } });
    await prisma.store.deleteMany({ where: { id: { in: [shopId, shop2Id] } } });
    await prisma.$disconnect();
  }, 30_000);

  describe('退换货', () => {
    let orderId: string;
    let itemA: string;
    let itemB: string;

    it('退货回补原库位，退款按原成交价，原订单状态不改写', async () => {
      const order = await createPaidOrder([
        { productId, skuId: skuA, quantity: 3 },
        { productId, skuId: skuB, quantity: 2 },
      ]);
      orderId = order.id;
      const items = await prisma.orderItem.findMany({ where: { orderId } });
      itemA = items.find((i) => i.skuId === skuA)!.id;
      itemB = items.find((i) => i.skuId === skuB)!.id;

      const beforeA = await balance(shopId, skuA);
      const beforeB = await balance(shopId, skuB);

      const ret = await returnOrderService.create(
        {
          orderId,
          type: 'RETURN',
          refundMethod: 'CASH',
          reason: '尺码不合',
          items: [{ orderItemId: itemA, quantity: 2 }],
        },
        { type: 'EMPLOYEE', id: employeeId },
        { storeId: shopId },
      );
      expect(ret.returnNo).toMatch(/^RT/);
      expect(ret).toMatchObject({
        type: 'RETURN',
        status: 'COMPLETED',
        orderNo: order.orderNo,
        refundMethod: 'CASH',
        refundAmountFen: 39800,
        salesEmployeeId: employeeId,
      });
      expect(ret.items).toHaveLength(1);
      expect(await balance(shopId, skuA)).toBe(beforeA + 2);
      expect(await balance(shopId, skuB)).toBe(beforeB);

      const movement = await prisma.stockMovement.findFirstOrThrow({
        where: { sourceType: 'RETURN', sourceId: ret.id, type: 'RETURN' },
      });
      expect(movement).toMatchObject({
        locationId: shopId,
        skuId: skuA,
        quantity: 2,
        operatorType: 'EMPLOYEE',
        operatorId: employeeId,
      });

      const original = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      expect(original.status).toBe('COMPLETED');
      expect(original.refundAmountFen).toBe(39800);
      expect(original.refundedAt).toBeTruthy();
      expect(original.refundReason).toBe('尺码不合');
      // 原单不退化为负：仍可继续部分退剩余 1 件
      const ret2 = await returnOrderService.create(
        {
          orderId,
          type: 'RETURN',
          refundMethod: 'ORIGINAL',
          items: [{ orderItemId: itemA, quantity: 1 }],
        },
        { type: 'ADMIN', id: 'admin-test' },
      );
      expect(ret2.refundAmountFen).toBe(19900);
      await expect(
        returnOrderService.create(
          {
            orderId,
            type: 'RETURN',
            refundMethod: 'ORIGINAL',
            items: [{ orderItemId: itemA, quantity: 1 }],
          },
          { type: 'ADMIN' },
        ),
      ).rejects.toThrow('超过可退数量');
    });

    it('同一请求重复明细、非门店单、未支付单、跨店 Scope 均拒绝', async () => {
      await expect(
        returnOrderService.create(
          {
            orderId,
            type: 'RETURN',
            refundMethod: 'ORIGINAL',
            items: [
              { orderItemId: itemB, quantity: 1 },
              { orderItemId: itemB, quantity: 1 },
            ],
          },
          { type: 'ADMIN' },
        ),
      ).rejects.toThrow('重复提交');

      await expect(
        returnOrderService.create(
          {
            orderId,
            type: 'RETURN',
            refundMethod: 'ORIGINAL',
            items: [{ orderItemId: itemB, quantity: 1 }],
          },
          { type: 'EMPLOYEE', id: employeeId },
          { storeId: shop2Id },
        ),
      ).rejects.toThrow('无权操作其他门店');

      const pending = await orderService.createStoreOrder({
        storeId: shopId,
        items: [{ productId, skuId: skuB, quantity: 1 }],
        salesEmployeeId: employeeId,
      });
      await expect(
        returnOrderService.create(
          {
            orderId: pending!.id,
            type: 'RETURN',
            refundMethod: 'ORIGINAL',
            items: [{ orderItemId: 'x', quantity: 1 }],
          },
          { type: 'ADMIN' },
        ),
      ).rejects.toThrow('不支持退换货');
      await orderService.cancelPendingStoreOrder(pending!.id);

      const online = await prisma.order.create({
        data: {
          orderNo: `${orderPrefix}ONLINE`,
          source: 'KF_SESSION',
          productId,
          status: 'PAID',
          quantity: 1,
          unitPriceFen: 19900,
          totalAmountFen: 19900,
        },
        select: { id: true },
      });
      await expect(
        returnOrderService.create(
          {
            orderId: online.id,
            type: 'RETURN',
            refundMethod: 'ORIGINAL',
            items: [{ orderItemId: 'x', quantity: 1 }],
          },
          { type: 'ADMIN' },
        ),
      ).rejects.toThrow('仅门店订单');
    });

    it('并发超退只成功一次，不产生重复回补流水', async () => {
      const before = await balance(shopId, skuB);
      const order = await createPaidOrder([{ productId, skuId: skuB, quantity: 1 }]);
      const item = (await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } })).id;
      const afterSale = await balance(shopId, skuB);
      expect(afterSale).toBe(before - 1);

      const results = await Promise.allSettled([
        returnOrderService.create(
          {
            orderId: order.id,
            type: 'RETURN',
            refundMethod: 'ORIGINAL',
            items: [{ orderItemId: item, quantity: 1 }],
          },
          { type: 'ADMIN' },
        ),
        returnOrderService.create(
          {
            orderId: order.id,
            type: 'RETURN',
            refundMethod: 'ORIGINAL',
            items: [{ orderItemId: item, quantity: 1 }],
          },
          { type: 'ADMIN' },
        ),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await balance(shopId, skuB)).toBe(afterSale + 1);
      const returned = await prisma.returnOrderItem.aggregate({
        where: { orderItemId: item },
        _sum: { quantity: true },
      });
      expect(returned._sum.quantity).toBe(1);
    });

    it('换货生成新销售单（系统价、占用库存、归属操作员工），换入库存不足整单回滚', async () => {
      const order = await createPaidOrder([{ productId, skuId: skuA, quantity: 2 }]);
      const item = (await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } })).id;
      const beforeA = await balance(shopId, skuA);
      const beforeC = await balance(shopId, skuC);

      const ret = await returnOrderService.create(
        {
          orderId: order.id,
          type: 'EXCHANGE',
          refundMethod: 'ORIGINAL',
          reason: '换颜色',
          items: [{ orderItemId: item, quantity: 1 }],
          exchangeItems: [{ skuId: skuC, quantity: 1 }],
        },
        { type: 'EMPLOYEE', id: employee2Id },
        { storeId: shopId },
      );
      expect(ret.type).toBe('EXCHANGE');
      expect(ret.refundAmountFen).toBe(19900);
      expect(ret.exchangeOrderId).toBeTruthy();
      expect(ret.exchangeOrderNo).toMatch(new RegExp(`^${orderPrefix}`));
      expect(ret.salesEmployeeId).toBe(employeeId);

      const newOrder = await prisma.order.findUniqueOrThrow({
        where: { id: ret.exchangeOrderId! },
        include: { items: true },
      });
      expect(newOrder).toMatchObject({
        source: 'STORE',
        status: 'PENDING',
        storeId: shopId,
        salesEmployeeId: employee2Id,
        totalAmountFen: 29900,
      });
      expect(newOrder.items[0]).toMatchObject({ skuId: skuC, unitPriceFen: 29900, quantity: 1 });
      expect(await balance(shopId, skuA)).toBe(beforeA + 1);
      expect(await balance(shopId, skuC)).toBe(beforeC - 1);

      // 换入库存不足（skuZero 库存 0）：退货单、流水、新单全部不落
      const retCountBefore = await prisma.returnOrder.count({ where: { orderId: order.id } });
      const orderCountBefore = await prisma.order.count({
        where: { orderNo: { startsWith: orderPrefix } },
      });
      await expect(
        returnOrderService.create(
          {
            orderId: order.id,
            type: 'EXCHANGE',
            refundMethod: 'ORIGINAL',
            items: [{ orderItemId: item, quantity: 1 }],
            exchangeItems: [{ skuId: skuZero, quantity: 1 }],
          },
          { type: 'EMPLOYEE', id: employeeId },
        ),
      ).rejects.toThrow('库存不足');
      expect(await prisma.returnOrder.count({ where: { orderId: order.id } })).toBe(retCountBefore);
      expect(await prisma.order.count({ where: { orderNo: { startsWith: orderPrefix } } })).toBe(
        orderCountBefore,
      );
      expect(await balance(shopId, skuZero)).toBe(0);
    });

    it('业绩按原单销售员工与退货日期冲销', async () => {
      const seller = employee2Id;
      const before = await performanceService.summary({ employeeId: seller });
      const beforeQty = before.totals.quantity;
      const beforeAmt = before.totals.amountFen;

      const order = await createPaidOrder([{ productId, skuId: skuB, quantity: 2 }], seller);
      const item = (await prisma.orderItem.findFirstOrThrow({ where: { orderId: order.id } })).id;
      const afterSale = await performanceService.summary({ employeeId: seller });
      expect(afterSale.totals.quantity).toBe(beforeQty + 2);
      expect(afterSale.totals.amountFen).toBe(beforeAmt + 39800);

      await returnOrderService.create(
        {
          orderId: order.id,
          type: 'RETURN',
          refundMethod: 'ORIGINAL',
          items: [{ orderItemId: item, quantity: 1 }],
        },
        { type: 'ADMIN' },
      );
      const afterReturn = await performanceService.summary({ employeeId: seller });
      expect(afterReturn.totals.quantity).toBe(beforeQty + 1);
      expect(afterReturn.totals.amountFen).toBe(beforeAmt + 19900);
      const row = afterReturn.rows.find((r) => r.employeeId === seller);
      expect(row?.orderCount).toBeGreaterThanOrEqual(1);
    });

    it('可退换订单与换货 SKU 查询返回可退数量', async () => {
      const orders = await returnOrderService.listReturnableOrders(shopId);
      const target = orders.find((o) => o.id === orderId);
      expect(target).toBeTruthy();
      const lineA = target!.items.find((i) => i.id === itemA)!;
      expect(lineA).toMatchObject({ quantity: 3, returnedQty: 3, returnableQty: 0 });
      const lineB = target!.items.find((i) => i.id === itemB)!;
      expect(lineB).toMatchObject({ quantity: 2, returnedQty: 0, returnableQty: 2 });

      const skus = await returnOrderService.searchExchangeSkus(`M3R-${suffix}-C`);
      expect(skus).toHaveLength(1);
      expect(skus[0]).toMatchObject({
        id: skuC,
        productName: `M3R换货款-${suffix}`,
        priceFen: 29900,
      });
    });
  });

  describe('盘点', () => {
    it('差异写 ADJUST 流水并更新余额，零差异不写流水，操作人与原因留痕', async () => {
      const sysA = await balance(shopId, skuA);
      const sysB = await balance(shopId, skuB);
      const sysZ = await balance(shopId, skuZero);
      expect(sysZ).toBe(0);

      const st = await stocktakeService.create(
        {
          locationId: shopId,
          remark: '月度盘点',
          items: [
            { skuCode: `M3R-${suffix}-A`, countedQty: sysA + 3, reason: '盘盈' },
            { skuCode: `M3R-${suffix}-B`, countedQty: sysB - 2, reason: '盘亏' },
            { skuCode: `M3R-${suffix}-Z`, countedQty: 0 },
          ],
        },
        { type: 'EMPLOYEE', id: employeeId },
      );
      expect(st.stocktakeNo).toMatch(/^ST/);
      expect(st.status).toBe('COMPLETED');
      expect(st.operatorType).toBe('EMPLOYEE');
      expect(st.operatorId).toBe(employeeId);
      expect(st.items).toHaveLength(3);
      const rowA = st.items.find((i) => i.skuId === skuA)!;
      const rowB = st.items.find((i) => i.skuId === skuB)!;
      const rowZ = st.items.find((i) => i.skuId === skuZero)!;
      expect(rowA).toMatchObject({
        systemQty: sysA,
        countedQty: sysA + 3,
        diffQty: 3,
        reason: '盘盈',
      });
      expect(rowB).toMatchObject({
        systemQty: sysB,
        countedQty: sysB - 2,
        diffQty: -2,
        reason: '盘亏',
      });
      expect(rowZ).toMatchObject({ systemQty: 0, countedQty: 0, diffQty: 0 });

      expect(await balance(shopId, skuA)).toBe(sysA + 3);
      expect(await balance(shopId, skuB)).toBe(sysB - 2);
      expect(await balance(shopId, skuZero)).toBe(0);

      const movements = await prisma.stockMovement.findMany({
        where: { sourceType: 'STOCKTAKE', sourceId: st.id },
        orderBy: { skuId: 'asc' },
      });
      expect(movements).toHaveLength(2);
      expect(movements.every((m) => m.type === 'ADJUST' && m.locationId === shopId)).toBe(true);
      expect(movements.reduce((s, m) => s + m.quantity, 0)).toBe(1);
      expect(movements.every((m) => m.operatorId === employeeId)).toBe(true);
      const movA = movements.find((m) => m.skuId === skuA)!;
      expect(movA).toMatchObject({ quantity: 3, remark: '盘盈', balanceAfter: sysA + 3 });
    });

    it('实点数不能为负、同一 SKU 不能重复、员工 Scope 锁定本库位', async () => {
      await expect(
        stocktakeService.create(
          { locationId: shopId, items: [{ skuId: skuA, countedQty: -1 }] },
          { type: 'ADMIN' },
        ),
      ).rejects.toThrow('不能为负');
      await expect(
        stocktakeService.create(
          {
            locationId: shopId,
            items: [
              { skuId: skuA, countedQty: 1 },
              { skuId: skuA, countedQty: 2 },
            ],
          },
          { type: 'ADMIN' },
        ),
      ).rejects.toThrow('不能重复');

      const currentShop2 = await balance(shop2Id, skuA);
      const st = await stocktakeService.create(
        {
          locationId: shop2Id,
          items: [{ skuId: skuA, countedQty: 4 }],
        },
        { type: 'EMPLOYEE', id: employeeId },
        { locationId: shop2Id },
      );
      expect(st.locationId).toBe(shop2Id);
      expect(await balance(shop2Id, skuA)).toBe(4);
      expect(currentShop2).toBe(0);
    });
  });

  describe('改价', () => {
    it('批量改价写同批号审计并立即影响新单系统价，缺原因/重复/归档拒绝', async () => {
      await expect(
        pricingService.changeBatch(
          {
            reason: '  ',
            items: [{ targetType: 'PRODUCT', targetId: productId, newPriceFen: 17900 }],
          },
          adminId,
        ),
      ).rejects.toThrow('改价原因');
      await expect(
        pricingService.changeBatch(
          {
            reason: '重',
            items: [
              { targetType: 'PRODUCT', targetId: productId, newPriceFen: 17900 },
              { targetType: 'PRODUCT', targetId: productId, newPriceFen: 16900 },
            ],
          },
          adminId,
        ),
      ).rejects.toThrow('重复');

      const result = await pricingService.changeBatch(
        {
          reason: '双十二促销',
          items: [
            { targetType: 'PRODUCT', targetId: productId, newPriceFen: 17900 },
            { targetType: 'SKU', targetId: skuB, newPriceFen: 15900 },
          ],
        },
        adminId,
      );
      expect(result.count).toBe(2);
      expect(result.batchNo).toMatch(/^PC/);

      const product = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
      expect(product.priceFen).toBe(17900);
      const sku = await prisma.productSku.findUniqueOrThrow({ where: { id: skuB } });
      expect(sku.priceFen).toBe(15900);

      const history = await pricingService.listPriceChanges({ batchNo: result.batchNo });
      expect(history.total).toBe(2);
      expect(
        history.items.every((h) => h.reason === '双十二促销' && h.operatorId === adminId),
      ).toBe(true);
      const productLog = history.items.find((h) => h.targetType === 'PRODUCT')!;
      expect(productLog).toMatchObject({ oldPriceFen: 19900, newPriceFen: 17900 });
      const skuLog = history.items.find((h) => h.targetType === 'SKU')!;
      expect(skuLog).toMatchObject({
        oldPriceFen: null,
        newPriceFen: 15900,
        skuCode: `M3R-${suffix}-B`,
      });

      // 新单按新系统价：款价 17900 + SKU 覆盖价 15900
      const order = await createPaidOrder([
        { productId, skuId: skuA, quantity: 1 },
        { productId, skuId: skuB, quantity: 1 },
      ]);
      const items = await prisma.orderItem.findMany({ where: { orderId: order.id } });
      expect(items.find((i) => i.skuId === skuA)?.unitPriceFen).toBe(17900);
      expect(items.find((i) => i.skuId === skuB)?.unitPriceFen).toBe(15900);
      expect(order.totalAmountFen).toBe(33800);

      // 归档商品拒绝改价
      await prisma.product.update({ where: { id: product2Id }, data: { status: 'ARCHIVED' } });
      await expect(
        pricingService.changeBatch(
          {
            reason: '清理',
            items: [{ targetType: 'PRODUCT', targetId: product2Id, newPriceFen: 9900 }],
          },
          adminId,
        ),
      ).rejects.toThrow('已归档');
      await prisma.product.update({ where: { id: product2Id }, data: { status: 'ACTIVE' } });
    });

    it('单款改价与 SKU 改价同样写入审计，SKU 恢复款价记 null', async () => {
      await pricingService.setProductPrice(
        { productId, priceFen: 18900, reason: '单款调价' },
        adminId,
      );
      const pLog = await prisma.priceChange.findFirstOrThrow({
        where: { productId, targetType: 'PRODUCT' },
        orderBy: { createdAt: 'desc' },
      });
      expect(pLog).toMatchObject({
        oldPriceFen: 17900,
        newPriceFen: 18900,
        reason: '单款调价',
        operatorId: adminId,
      });

      await pricingService.setSkuPrice(
        { skuId: skuB, priceFen: null, reason: '恢复款价' },
        adminId,
      );
      const sLog = await prisma.priceChange.findFirstOrThrow({
        where: { productId, targetType: 'SKU', skuId: skuB },
        orderBy: { createdAt: 'desc' },
      });
      expect(sLog).toMatchObject({
        oldPriceFen: 15900,
        newPriceFen: null,
        reason: '恢复款价',
        operatorId: adminId,
      });
    });
  });
});
