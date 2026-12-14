import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockService } from './stock.service';

/**
 * 真实数据库集成测试（本地/CI 有 DATABASE_URL 时运行）：
 * - 并发扣减不超卖
 * - 并发重复写同一幂等键只落一条流水
 * - 下单占用 → 关单回补 → 重复回补不叠加
 * 无 DATABASE_URL 时整体跳过，不影响默认单测。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb('StockService（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  let prisma: PrismaClient;
  let service: StockService;
  let warehouseId: string;
  let productId: string;
  let skuA: string;
  let skuB: string;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    service = new StockService(prisma as any);

    const warehouse = await prisma.store.findFirst({
      where: { type: 'WAREHOUSE', deletedAt: null },
      select: { id: true },
    });
    if (!warehouse) throw new Error('缺少总仓（迁移应先预置 WAREHOUSE）');
    warehouseId = warehouse.id;

    const product = await prisma.product.create({
      data: {
        name: `并发测试款-${suffix}`,
        slug: `stock-test-${suffix}`,
        styleNo: `TEST-${suffix}`,
        priceFen: 10000,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    productId = product.id;
    const [a, b] = await Promise.all([
      prisma.productSku.create({
        data: {
          productId,
          skuCode: `TEST-${suffix}-A`,
          color: '黑',
          size: 'M',
          costFen: 1000,
        },
        select: { id: true },
      }),
      prisma.productSku.create({
        data: {
          productId,
          skuCode: `TEST-${suffix}-B`,
          color: '黑',
          size: 'L',
          costFen: 1000,
        },
        select: { id: true },
      }),
    ]);
    skuA = a.id;
    skuB = b.id;
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    const skuIds = [skuA, skuB].filter(Boolean);
    if (skuIds.length) {
      await prisma.stockMovement.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.stockBalance.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.orderItem.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.cartItem.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.order.deleteMany({ where: { orderNo: { startsWith: `STOCKTEST-${suffix}` } } });
      await prisma.productSku.deleteMany({ where: { id: { in: skuIds } } });
    }
    if (productId) await prisma.product.delete({ where: { id: productId } });
    await prisma.$disconnect();
  }, 30_000);

  it('并发 10 次扣减 1 件：只有 5 次成功，余额归零且不为负', async () => {
    await prisma.$transaction((tx) =>
      service.applyMovement(tx, {
        locationId: warehouseId,
        skuId: skuA,
        delta: 5,
        type: 'ADJUST',
        sourceType: 'IMPORT',
        sourceId: `seed_${suffix}`,
      }),
    );

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, (_, i) =>
        prisma.$transaction((tx) =>
          service.applyMovement(tx, {
            locationId: warehouseId,
            skuId: skuA,
            delta: -1,
            type: 'SALE',
            sourceType: 'STOCKTAKE',
            sourceId: `concurrent_${suffix}_${i}`,
          }),
        ),
      ),
    );

    const ok = results.filter((r) => r.status === 'fulfilled').length;
    expect(ok).toBe(5);
    const balance = await prisma.stockBalance.findUnique({
      where: { locationId_skuId: { locationId: warehouseId, skuId: skuA } },
    });
    expect(balance?.quantity).toBe(0);
    const sales = await prisma.stockMovement.count({
      where: { skuId: skuA, type: 'SALE', sourceType: 'STOCKTAKE' },
    });
    expect(sales).toBe(5);
  });

  it('并发重复写同一幂等键：只落一条流水、只加一次库存', async () => {
    const run = () =>
      prisma.$transaction((tx) =>
        service.applyMovement(tx, {
          locationId: warehouseId,
          skuId: skuB,
          delta: 3,
          type: 'ADJUST',
          sourceType: 'IMPORT',
          sourceId: `idem_${suffix}`,
        }),
      );

    await Promise.all([run(), run(), run()]);

    const balance = await prisma.stockBalance.findUnique({
      where: { locationId_skuId: { locationId: warehouseId, skuId: skuB } },
    });
    expect(balance?.quantity).toBe(3);
    const movements = await prisma.stockMovement.count({
      where: { skuId: skuB, sourceType: 'IMPORT', sourceId: `idem_${suffix}` },
    });
    expect(movements).toBe(1);
  });

  it('下单占用 → 关单回补 → 重复回补只加一次', async () => {
    const orderNo = `STOCKTEST-${suffix}`;
    const order = await prisma.order.create({
      data: {
        orderNo,
        source: 'MINIAPP',
        quantity: 2,
        unitPriceFen: 10000,
        totalAmountFen: 20000,
        status: 'PENDING',
      },
      select: { id: true },
    });
    await prisma.orderItem.createMany({
      data: [
        {
          orderId: order.id,
          productId,
          skuId: skuB,
          quantity: 2,
          unitPriceFen: 10000,
          totalAmountFen: 20000,
        },
      ],
    });

    await prisma.$transaction((tx) =>
      service.reserveOrderStock(tx, {
        orderId: order.id,
        orderNo,
        locationId: warehouseId,
        lines: [{ skuId: skuB, quantity: 2 }],
      }),
    );
    let balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { locationId_skuId: { locationId: warehouseId, skuId: skuB } },
    });
    expect(balance.quantity).toBe(1);

    await prisma.$transaction((tx) => service.releaseOrderStock(tx, order.id));
    await prisma.$transaction((tx) => service.releaseOrderStock(tx, order.id));
    balance = await prisma.stockBalance.findUniqueOrThrow({
      where: { locationId_skuId: { locationId: warehouseId, skuId: skuB } },
    });
    expect(balance.quantity).toBe(3);

    const releases = await prisma.stockMovement.count({
      where: { skuId: skuB, type: 'SALE_RELEASE', sourceId: order.id },
    });
    expect(releases).toBe(1);
  });
});
