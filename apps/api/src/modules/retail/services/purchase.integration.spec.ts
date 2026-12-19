import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockService } from './stock.service';
import { PurchaseService } from './purchase.service';
import { PricingService } from './pricing.service';
import { LabelService } from './label.service';

/**
 * M2 采购闭环真实数据库集成测试（有 DATABASE_URL 时运行）：
 * 草稿 → 提交建款/SKU → 分两次验货入库（流水/余额/状态）→ 定价 → 上架 → 价签预览与扫码定位 → 补货复用。
 * 无 DATABASE_URL 时整体跳过。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb('M2 采购闭环（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  const styleNo = `M2-${suffix}`;
  let prisma: PrismaClient;
  let stockService: StockService;
  let purchaseService: PurchaseService;
  let pricingService: PricingService;
  let labelService: LabelService;
  let warehouseId: string;
  let productId = '';
  let adminId = '';
  const orderIds: string[] = [];
  const skuIds: string[] = [];

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    stockService = new StockService(prisma as any);
    purchaseService = new PurchaseService(prisma as any, stockService);
    pricingService = new PricingService(prisma as any);
    labelService = new LabelService(prisma as any, stockService, {
      get: (key: string) => (key === 'SERVER_URL' ? 'https://shop.example.com' : undefined),
    } as any);
    warehouseId = await stockService.getCentralWarehouseId();
    const admin = await prisma.admin.create({
      data: {
        username: `m2test-${suffix}`,
        email: `m2test-${suffix}@example.com`,
        passwordHash: 'not-a-real-hash',
      },
      select: { id: true },
    });
    adminId = admin.id;
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    if (orderIds.length) await prisma.purchaseOrder.deleteMany({ where: { id: { in: orderIds } } });
    if (skuIds.length) {
      await prisma.printJob.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.stockMovement.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.stockBalance.deleteMany({ where: { skuId: { in: skuIds } } });
      await prisma.productSku.deleteMany({ where: { id: { in: skuIds } } });
    }
    if (productId) await prisma.product.deleteMany({ where: { id: productId } });
    if (adminId) await prisma.admin.deleteMany({ where: { id: adminId } });
    await prisma.$disconnect();
  }, 30_000);

  it('一张采购单走完：提交建款 → 分两次入库 → 定价上架 → 价签扫码 → 补货复用', async () => {
    // 1. 草稿
    const draft = await purchaseService.createDraft({
      supplierName: '杭州批发',
      receiptImageUrl: 'https://cdn.example.com/receipt.jpg',
      remark: '第一批',
      flags: [],
      lines: [
        {
          styleNo,
          name: `M2 测试开衫-${suffix}`,
          color: '黑',
          unitCostFen: 1000,
          imageUrl: 'https://cdn.example.com/line-a.jpg',
          rawText: '原文',
          flags: [],
          items: [
            { size: 'M', expectedQty: 2 },
            { size: 'L', expectedQty: 1 },
          ],
        },
      ],
    });
    orderIds.push(draft.id);
    expect(draft.status).toBe('DRAFT');
    expect(draft.totalQuantity).toBe(3);
    expect(draft.totalAmountFen).toBe(3000);
    expect(draft.lines[0].items.every((i) => i.skuId === null)).toBe(true);

    // 2. 提交即建款（DRAFT、未定价）+ SKU 骨架（款号-色-码）
    const submitted = await purchaseService.submit(draft.id, adminId);
    expect(submitted.status).toBe('SUBMITTED');
    const product = await prisma.product.findUniqueOrThrow({
      where: { styleNo },
      include: { skus: { orderBy: { skuCode: 'asc' } } },
    });
    productId = product.id;
    expect(product.status).toBe('DRAFT');
    expect(product.priceFen).toBe(0);
    expect(product.pricedAt).toBeNull();
    expect(product.images).toContain('https://cdn.example.com/line-a.jpg');
    expect(product.skus.map((s) => s.skuCode)).toEqual([`${styleNo}-黑-L`, `${styleNo}-黑-M`]);
    skuIds.push(...product.skus.map((s) => s.id));
    const skuM = product.skus.find((s) => s.size === 'M')!;
    const skuL = product.skus.find((s) => s.size === 'L')!;
    expect(submitted.lines[0].items.every((i) => Boolean(i.skuId && i.skuCode))).toBe(true);
    const itemM = submitted.lines[0].items.find((i) => i.size === 'M')!;
    const itemL = submitted.lines[0].items.find((i) => i.size === 'L')!;

    // 3. 第一次入库：M 到 1 件 → PARTIAL
    const first = await purchaseService.receive(
      draft.id,
      { remark: '第一次到货', items: [{ itemId: itemM.id, receivedQty: 1, defectiveQty: 0 }] },
      adminId,
    );
    expect(first.status).toBe('PARTIAL');
    expect(first.receipts).toHaveLength(1);
    const firstReceipt = first.receipts[0];
    const balanceM1 = await prisma.stockBalance.findUnique({
      where: { locationId_skuId: { locationId: warehouseId, skuId: skuM.id } },
    });
    expect(balanceM1?.quantity).toBe(1);
    const movement1 = await prisma.stockMovement.findFirst({
      where: { sourceType: 'PURCHASE', sourceId: firstReceipt.id, skuId: skuM.id },
    });
    expect(movement1).toMatchObject({
      type: 'PURCHASE_IN',
      quantity: 1,
      balanceAfter: 1,
      operatorType: 'ADMIN',
      operatorId: adminId,
    });

    // 4. 第二次入库：M 余 1 + L 1（L 记 1 件瑕疵 0）→ RECEIVED
    const second = await purchaseService.receive(
      draft.id,
      {
        items: [
          { itemId: itemM.id, receivedQty: 1, defectiveQty: 0 },
          { itemId: itemL.id, receivedQty: 1, defectiveQty: 0 },
        ],
      },
      adminId,
    );
    expect(second.status).toBe('RECEIVED');
    expect(second.receipts).toHaveLength(2);
    // 同一 SKU 分两次入库产生两条流水（sourceId 不同），累计 2 件
    const movementsM = await prisma.stockMovement.findMany({
      where: { sourceType: 'PURCHASE', skuId: skuM.id },
    });
    expect(movementsM).toHaveLength(2);
    const balanceM2 = await prisma.stockBalance.findUnique({
      where: { locationId_skuId: { locationId: warehouseId, skuId: skuM.id } },
    });
    expect(balanceM2?.quantity).toBe(2);
    const balanceL = await prisma.stockBalance.findUnique({
      where: { locationId_skuId: { locationId: warehouseId, skuId: skuL.id } },
    });
    expect(balanceL?.quantity).toBe(1);

    // 5. 待定价列表出现 → 批量定价 → 上架
    const pending = await pricingService.list({ stage: 'pending', search: styleNo });
    expect(pending.items.map((p) => p.id)).toContain(productId);
    await pricingService.applyBatchPricing({ productIds: [productId], multiplier: 3 }, adminId);
    const priced = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(priced.priceFen).toBe(3000);
    expect(priced.pricedAt).toBeInstanceOf(Date);
    const pricedList = await pricingService.list({ stage: 'priced', search: styleNo });
    expect(pricedList.items.map((p) => p.id)).toContain(productId);

    await pricingService.publish({ productIds: [productId] }, adminId);
    const active = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(active.status).toBe('ACTIVE');

    // 6. 价签预览（默认张数=总仓在库数）+ 打印记录 + 扫码定位唯一 SKU
    const labels = await labelService.preview({ orderId: draft.id });
    expect(labels.items).toHaveLength(2);
    const labelM = labels.items.find((i) => i.skuCode === `${styleNo}-黑-M`)!;
    expect(labelM).toMatchObject({
      productName: `M2 测试开衫-${suffix}`,
      priceFen: 3000,
      stockQuantity: 2,
      priced: true,
    });
    expect(labelM.qrUrl).toBe(
      `https://shop.example.com/api/retail/sku/${encodeURIComponent(`${styleNo}-黑-M`)}`,
    );
    const printResult = await labelService.recordPrintJobs(
      {
        items: labels.items.map((i) => ({ skuId: i.skuId, quantity: i.stockQuantity })),
        template: '40x30',
        printer: '测试打印机',
      },
      adminId,
    );
    expect(printResult.count).toBe(2);
    expect(await prisma.printJob.count({ where: { skuId: { in: skuIds } } })).toBe(2);
    // 重打再记一条
    await labelService.recordPrintJobs(
      { items: [{ skuId: labelM.skuId, quantity: 2 }], template: '40x30' },
      adminId,
    );
    expect(await prisma.printJob.count({ where: { skuId: labelM.skuId } })).toBe(2);

    const scanned = await labelService.findPublicSkuByCode(`${styleNo}-黑-M`);
    expect(scanned).toMatchObject({
      skuId: skuM.id,
      color: '黑',
      size: 'M',
      priceFen: 3000,
      available: true,
    });

    // 7. 补货：同一款号命中已有款（不新建、不改已上架状态、SKU 复用不换码）
    const restockDraft = await purchaseService.createDraft({
      supplierName: '杭州批发',
      receiptImageUrl: null,
      remark: null,
      flags: [],
      lines: [
        {
          styleNo,
          name: `M2 测试开衫-${suffix}`,
          color: '黑',
          unitCostFen: 1200,
          imageUrl: null,
          rawText: null,
          flags: [],
          items: [{ size: 'M', expectedQty: 1 }],
        },
      ],
    });
    orderIds.push(restockDraft.id);
    const restock = await purchaseService.submit(restockDraft.id, adminId);
    const restockItem = restock.lines[0].items[0];
    expect(restockItem.skuId).toBe(skuM.id);
    expect(restockItem.skuCode).toBe(`${styleNo}-黑-M`);
    const afterRestock = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    expect(afterRestock.status).toBe('ACTIVE');
    expect(afterRestock.costFen).toBe(1200);
    expect(await prisma.product.count({ where: { styleNo } })).toBe(1);
  }, 30_000);
});
