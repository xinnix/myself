import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OrderService } from '../../product/services/order.service';
import { StockService } from './stock.service';

/**
 * 订单生命周期真实数据库验证（M1 小程序单）：
 * - 下单扣总仓、库存不足整单回滚（订单不落库）
 * - 关单回补且重复关单只回补一次
 * - 支付后退款回补（RETURN）且重复回调不叠加
 * 外部依赖（微信/积分/画像/事件）mock，数据库与库存服务为真实实现。
 * 无 DATABASE_URL 时跳过。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb('OrderService × StockService（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  const orderPrefix = `E2E-${suffix}-`;
  let prisma: PrismaClient;
  let orderService: OrderService;
  let warehouseId: string;
  let userId: string;
  let addressId: string;
  let productId: string;
  let skuId: string;
  let seq = 0;

  async function balance() {
    return (
      await prisma.stockBalance.findUniqueOrThrow({
        where: { locationId_skuId: { locationId: warehouseId, skuId } },
        select: { quantity: true },
      })
    ).quantity;
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    const stockService = new StockService(prisma as any);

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

    const user = await prisma.user.create({
      data: { nickname: `E2E-${suffix}` },
      select: { id: true },
    });
    userId = user.id;
    const address = await prisma.address.create({
      data: {
        userId,
        receiver: '测试收货人',
        phone: '13800000000',
        province: '浙江省',
        city: '杭州市',
        district: '西湖区',
        detail: '测试路 1 号',
      },
      select: { id: true },
    });
    addressId = address.id;

    const product = await prisma.product.create({
      data: {
        name: `E2E 测试款-${suffix}`,
        slug: `e2e-order-${suffix}`,
        styleNo: `E2E-${suffix}`,
        priceFen: 59900,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    productId = product.id;
    const sku = await prisma.productSku.create({
      data: { productId, skuCode: `E2E-${suffix}-M`, color: '黑', size: 'M', costFen: 10000 },
      select: { id: true },
    });
    skuId = sku.id;

    await prisma.$transaction((tx) =>
      stockService.applyMovement(tx, {
        locationId: warehouseId,
        skuId,
        delta: 5,
        type: 'ADJUST',
        sourceType: 'IMPORT',
        sourceId: `e2e-seed-${suffix}`,
      }),
    );
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.stockMovement.deleteMany({ where: { skuId } });
    await prisma.stockBalance.deleteMany({ where: { skuId } });
    await prisma.orderItem.deleteMany({
      where: { order: { orderNo: { startsWith: orderPrefix } } },
    });
    await prisma.order.deleteMany({ where: { orderNo: { startsWith: orderPrefix } } });
    await prisma.address.deleteMany({ where: { userId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.productSku.deleteMany({ where: { id: skuId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.$disconnect();
  }, 30_000);

  it('下单扣减总仓并写 SKU 快照', async () => {
    const order = await orderService.createMiniappOrder({
      userId,
      items: [{ productId, skuId, quantity: 2 }],
      addressId,
    });

    expect(order?.status).toBe('PENDING');
    expect(order?.totalAmountFen).toBe(119800);
    expect(order?.items[0]).toMatchObject({
      skuId,
      skuCodeSnapshot: `E2E-${suffix}-M`,
      skuColorSnapshot: '黑',
      skuSizeSnapshot: 'M',
      quantity: 2,
    });
    expect(await balance()).toBe(3);

    const sale = await prisma.stockMovement.findUniqueOrThrow({
      where: {
        sourceType_sourceId_type_skuId: {
          sourceType: 'ORDER',
          sourceId: order!.id,
          type: 'SALE',
          skuId,
        },
      },
    });
    expect(sale).toMatchObject({ quantity: -2, balanceAfter: 3, sourceNo: order!.orderNo });
  });

  it('库存不足时整单回滚：订单不落库，余额不变', async () => {
    const orderCountBefore = await prisma.order.count({
      where: { orderNo: { startsWith: orderPrefix } },
    });

    await expect(
      orderService.createMiniappOrder({
        userId,
        items: [{ productId, skuId, quantity: 4 }],
        addressId,
      }),
    ).rejects.toThrow('库存不足');

    expect(await balance()).toBe(3);
    expect(await prisma.order.count({ where: { orderNo: { startsWith: orderPrefix } } })).toBe(
      orderCountBefore,
    );
  });

  it('关单回补库存；重复关单只回补一次', async () => {
    const order = await prisma.order.findFirstOrThrow({
      where: { orderNo: { startsWith: orderPrefix } },
      select: { id: true },
    });

    await orderService.cancelExpiredOrder(order.id);
    expect(await balance()).toBe(5);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'CANCELLED',
    );

    const second = await orderService.cancelExpiredOrder(order.id);
    expect(second).toBeNull();
    expect(await balance()).toBe(5);
    expect(
      await prisma.stockMovement.count({
        where: { sourceId: order.id, type: 'SALE_RELEASE', skuId },
      }),
    ).toBe(1);
  });

  it('支付后退款回补库存；重复退款回调不重复加库存', async () => {
    const order = await orderService.createMiniappOrder({
      userId,
      items: [{ productId, skuId, quantity: 1 }],
      addressId,
    });
    expect(await balance()).toBe(4);

    await orderService.markPaidByOrderNo(order!.orderNo, `TX-${suffix}`, order!.totalAmountFen);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order!.id } })).status).toBe(
      'PAID',
    );
    await orderService.markRefunded(order!.id, order!.totalAmountFen, 'E2E 退款');
    await orderService.handleRefundCallback(order!.orderNo);
    expect(await balance()).toBe(5);
    expect(
      await prisma.stockMovement.count({
        where: { sourceId: order!.id, type: 'RETURN', skuId },
      }),
    ).toBe(1);

    await orderService.handleRefundCallback(order!.orderNo);
    expect(await balance()).toBe(5);
    expect(
      await prisma.stockMovement.count({
        where: { sourceId: order!.id, type: 'RETURN', skuId },
      }),
    ).toBe(1);
  });
});
