import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockImportService } from './stock-import.service';
import { StockService } from './stock.service';

/**
 * 期初导入真实数据库验证：
 * - 10 行 CSV 建款/SKU/余额/流水
 * - 同一文件二次上传不重复加库存（批次幂等）
 * - 有错误行时整批拒绝，不落任何数据
 * - 增量文件对既有款只加数量，不重复建款
 * 无 DATABASE_URL 时跳过。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;
const HEADER = '款号,品名,颜色,尺码,吊牌码,供应商条码,成本(元),零售价(元),总仓数量,季节';

describeDb('StockImportService（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  const stylePrefix = `IMP-${suffix}`;
  let prisma: PrismaClient;
  let importer: StockImportService;
  let adminId: string;
  let warehouseId: string;

  function makeCsv(extraRows: string[] = []): Buffer {
    const rows: string[] = [];
    for (let i = 1; i <= 10; i += 1) {
      const style = `${stylePrefix}-${i <= 4 ? 'A' : i <= 7 ? 'B' : 'C'}`;
      const color = i % 2 ? '黑' : '米白';
      const size = ['S', 'M', 'L'][i % 3];
      rows.push(
        `${style},测试连衣裙${style.slice(-1)},${color},${size},${style}-${i},BAR-${suffix}-${i},100,599,${i},2026 秋冬`,
      );
    }
    return Buffer.from([HEADER, ...rows, ...extraRows].join('\n'), 'utf8');
  }

  async function cleanupStyles() {
    const products = await prisma.product.findMany({
      where: { styleNo: { startsWith: stylePrefix } },
      select: { id: true, skus: { select: { id: true } } },
    });
    const skuIds = products.flatMap((p) => p.skus.map((s) => s.id));
    if (skuIds.length) {
      await prisma.stockMovement.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.stockBalance.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.cartItem.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.orderItem.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.productSku.deleteMany({ where: { id: { in: skuIds } } });
    }
    if (products.length) {
      await prisma.product.deleteMany({ where: { id: { in: products.map((p) => p.id) } } });
    }
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    const stockService = new StockService(prisma as any);
    importer = new StockImportService(prisma as any, stockService);

    const admin = await prisma.admin.findFirst({ select: { id: true } });
    if (!admin) throw new Error('缺少 admin 账号，先运行 seed');
    adminId = admin.id;

    const warehouse = await prisma.store.findFirst({
      where: { type: 'WAREHOUSE', deletedAt: null },
      select: { id: true },
    });
    if (!warehouse) throw new Error('缺少总仓');
    warehouseId = warehouse.id;

    await cleanupStyles();
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    await cleanupStyles();
    await prisma.$disconnect();
  }, 30_000);

  it('10 行 CSV 建 3 款 10 个 SKU，余额与流水一致', async () => {
    const result = await importer.import(
      { buffer: makeCsv(), originalname: 'opening.csv', mimetype: 'text/csv' },
      adminId,
    );

    expect(result).toMatchObject({
      productCount: 3,
      skuCount: 10,
      movementCount: 10,
      rowCount: 10,
    });

    const balances = await prisma.stockBalance.findMany({
      where: {
        locationId: warehouseId,
        sku: { product: { styleNo: { startsWith: stylePrefix } } },
      },
      select: { quantity: true, sku: { select: { skuCode: true } } },
      orderBy: { sku: { skuCode: 'asc' } },
    });
    expect(balances).toHaveLength(10);
    expect(balances.reduce((sum, b) => sum + b.quantity, 0)).toBe(55); // 1+2+...+10
    const movements = await prisma.stockMovement.findMany({
      where: { sourceId: result.batchId },
      select: { quantity: true, balanceAfter: true },
    });
    expect(movements).toHaveLength(10);
    // 每个 SKU 只有一条导入流水，balanceAfter 应等于该行数量
    const quantities = movements.map((m) => m.quantity).sort((a, b) => a - b);
    expect(quantities).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('同一文件二次上传：批次幂等，不再加库存也不新增流水', async () => {
    const buffer = makeCsv();
    const first = await importer.import({ buffer, originalname: 'opening.csv' }, adminId);
    const before = await prisma.stockMovement.count({ where: { sourceId: first.batchId } });
    const balancesBefore = await prisma.stockBalance.aggregate({
      where: {
        locationId: warehouseId,
        sku: { product: { styleNo: { startsWith: stylePrefix } } },
      },
      _sum: { quantity: true },
    });

    const second = await importer.import({ buffer, originalname: 'opening.csv' }, adminId);

    const after = await prisma.stockMovement.count({ where: { sourceId: first.batchId } });
    const balancesAfter = await prisma.stockBalance.aggregate({
      where: {
        locationId: warehouseId,
        sku: { product: { styleNo: { startsWith: stylePrefix } } },
      },
      _sum: { quantity: true },
    });
    expect(second.batchId).toBe(first.batchId);
    expect(second.movementCount).toBe(0);
    expect(after).toBe(before);
    expect(balancesAfter._sum.quantity).toBe(balancesBefore._sum.quantity);
  });

  it('错误行整批拒绝：不建商品、不写库存', async () => {
    const badRow = `${stylePrefix}-BAD,坏行,黑,,${stylePrefix}-BAD-1,,100,599,1,2026 秋冬`;
    const buffer = Buffer.from([HEADER, badRow].join('\n'), 'utf8');

    await expect(importer.import({ buffer, originalname: 'bad.csv' }, adminId)).rejects.toThrow(
      '导入校验失败',
    );

    expect(await prisma.product.count({ where: { styleNo: { startsWith: stylePrefix } } })).toBe(3); // 仍是上一个用例建好的 3 款
    expect(await prisma.productSku.count({ where: { skuCode: `${stylePrefix}-BAD-1` } })).toBe(0);
  });

  it('增量文件：既有款只加库存，不重复建款/SKU', async () => {
    const style = `${stylePrefix}-A`;
    const skuCode = `${style}-1`;
    const buffer = Buffer.from(
      [HEADER, `${style},测试连衣裙A,黑,M,${skuCode},BAR-${suffix}-1,100,599,5,2026 秋冬`].join(
        '\n',
      ),
      'utf8',
    );
    const balanceBefore = await prisma.stockBalance.findFirstOrThrow({
      where: { locationId: warehouseId, sku: { skuCode } },
      select: { quantity: true },
    });

    const result = await importer.import({ buffer, originalname: 'restock.csv' }, adminId);

    const balanceAfter = await prisma.stockBalance.findFirstOrThrow({
      where: { locationId: warehouseId, sku: { skuCode } },
      select: { quantity: true },
    });
    expect(result).toMatchObject({ productCount: 1, skuCount: 1, movementCount: 1 });
    expect(balanceAfter.quantity).toBe(balanceBefore.quantity + 5);
    expect(await prisma.product.count({ where: { styleNo: style } })).toBe(1);
    expect(await prisma.productSku.count({ where: { skuCode } })).toBe(1);
  });
});
