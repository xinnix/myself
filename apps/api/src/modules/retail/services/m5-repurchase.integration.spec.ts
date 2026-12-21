import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OutreachTaskService } from './outreach-task.service';
import { RepurchaseDashboardService } from './repurchase-dashboard.service';
import { StockInterestService } from './stock-interest.service';
import { StockService } from './stock.service';
import { TransferService } from './transfer.service';

/**
 * M5 复购经营真实数据库验证：
 * - 缺货登记 + 调拨收货 → 到货通知任务自动出现且幂等；
 * - 新品任务按同品类+同尺码命中并幂等；
 * - 换季草稿只建任务不发送，员工本人确认后才完成；
 * - 沉默召回按个人周期 ×1.5 阈值且幂等；
 * - 看板 90 天复购率按首单门店/员工归因，散客排除，加微占位不可用。
 * 无 DATABASE_URL 时跳过。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb('M5 复购经营（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  const orderPrefix = `M5-${suffix}-`;
  const skuCode = `M5-${suffix}-M`;
  let prisma: PrismaClient;
  let stockService: StockService;
  let stockInterestService: StockInterestService;
  let transferService: TransferService;
  let outreachTaskService: OutreachTaskService;
  let dashboardService: RepurchaseDashboardService;

  let warehouseId: string;
  let createdWarehouseId: string | null = null;
  let shopId: string;
  let employee1Id: string;
  let employee2Id: string;
  let productId: string;
  let skuId: string;
  let userIds: string[] = [];
  let contactIds: string[] = [];
  let seq = 0;

  async function seedStock(locationId: string, delta: number, sourceId: string) {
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

  async function createPaidOrder(opts: {
    userId?: string | null;
    contactId?: string | null;
    storeId: string;
    salesEmployeeId: string | null;
    at: Date;
    totalFen?: number;
    quantity?: number;
    productIdx?: { id: string; skuId: string };
    status?: 'PAID' | 'COMPLETED';
  }) {
    const totalFen = opts.totalFen ?? 29900;
    const quantity = opts.quantity ?? 1;
    const prodId = opts.productIdx?.id ?? productId;
    const sku = opts.productIdx?.skuId ?? skuId;
    return prisma.order.create({
      data: {
        orderNo: `${orderPrefix}${(seq += 1)}`,
        source: 'STORE',
        storeId: opts.storeId,
        salesEmployeeId: opts.salesEmployeeId,
        userId: opts.userId ?? null,
        contactId: opts.contactId ?? null,
        quantity,
        unitPriceFen: Math.round(totalFen / quantity),
        totalAmountFen: totalFen,
        status: opts.status ?? 'COMPLETED',
        paidAt: opts.at,
        createdAt: opts.at,
        confirmedAt: opts.at,
        items: {
          create: {
            productId: prodId,
            skuId: sku,
            quantity,
            unitPriceFen: Math.round(totalFen / quantity),
            totalAmountFen: totalFen,
          },
        },
      },
      select: { id: true, orderNo: true },
    });
  }

  async function createUser(nickname: string) {
    const u = await prisma.user.create({
      data: { nickname: `${nickname}-${suffix}` },
      select: { id: true },
    });
    userIds.push(u.id);
    return u.id;
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    stockService = new StockService(prisma as any);
    stockInterestService = new StockInterestService(prisma as any);
    transferService = new TransferService(prisma as any, stockService, stockInterestService);
    outreachTaskService = new OutreachTaskService(prisma as any);
    dashboardService = new RepurchaseDashboardService(prisma as any);

    // 总仓全局唯一：已有总仓则复用，没有才新建（afterAll 只删自己建的）
    const existingWarehouse = await prisma.store.findFirst({
      where: { type: 'WAREHOUSE', deletedAt: null },
      select: { id: true },
    });
    if (existingWarehouse) {
      warehouseId = existingWarehouse.id;
    } else {
      const warehouse = await prisma.store.create({
        data: { name: `M5总仓-${suffix}`, code: `M5W-${suffix}`, type: 'WAREHOUSE' },
        select: { id: true },
      });
      warehouseId = warehouse.id;
      createdWarehouseId = warehouseId;
    }

    const shop = await prisma.store.create({
      data: { name: `M5门店-${suffix}`, code: `M5S-${suffix}`, type: 'SHOP' },
      select: { id: true },
    });
    shopId = shop.id;

    const [e1, e2] = await Promise.all([
      prisma.employee.create({
        data: { name: `M5店员A-${suffix}`, storeId: shopId, isActive: true },
        select: { id: true },
      }),
      prisma.employee.create({
        data: { name: `M5店员B-${suffix}`, storeId: shopId, isActive: true },
        select: { id: true },
      }),
    ]);
    employee1Id = e1.id;
    employee2Id = e2.id;

    const product = await prisma.product.create({
      data: {
        name: `M5测试款-${suffix}`,
        slug: `m5-test-${suffix}`,
        styleNo: `M5-${suffix}`,
        category: `M5品类-${suffix}`,
        season: '2030秋冬',
        priceFen: 39900,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    productId = product.id;
    const sku = await prisma.productSku.create({
      data: { productId, skuCode, color: '黑', size: 'M', costFen: 12000, status: 'ACTIVE' },
      select: { id: true },
    });
    skuId = sku.id;
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    const orders = await prisma.order.findMany({
      where: { orderNo: { startsWith: orderPrefix } },
      select: { id: true },
    });
    const orderIds = orders.map((o) => o.id);
    await prisma.retailOutreachTask.deleteMany({
      where: {
        OR: [
          { dedupeKey: { contains: suffix } },
          { storeId: shopId },
          { assigneeId: { in: [employee1Id, employee2Id] } },
        ],
      },
    });
    await prisma.stockInterest.deleteMany({ where: { skuCode } });
    await prisma.retailCampaign.deleteMany({ where: { name: { contains: suffix } } });
    await prisma.retailFollowUpTask.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.contactMemory.deleteMany({
      where: {
        OR: [{ userId: { in: userIds } }, { contactId: { in: contactIds } }],
      },
    });
    await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.contact.deleteMany({ where: { id: { in: contactIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.stockMovement.deleteMany({ where: { skuId } });
    await prisma.stockBalance.deleteMany({ where: { skuId } });
    await prisma.stockTransferItem.deleteMany({ where: { skuId } });
    await prisma.stockTransfer.deleteMany({ where: { toLocationId: shopId } });
    await prisma.productSku.deleteMany({ where: { id: skuId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.employee.deleteMany({ where: { id: { in: [employee1Id, employee2Id] } } });
    await prisma.store.deleteMany({ where: { id: shopId } });
    if (createdWarehouseId) {
      await prisma.store.deleteMany({ where: { id: createdWarehouseId } });
    }
    await prisma.$disconnect();
  }, 30_000);

  describe('缺货登记 → 到货提醒', () => {
    it('登记缺货 → 调拨收货 → 自动生成到货通知任务且不重复', async () => {
      const interest = await stockInterestService.createForStaff(
        { employeeId: employee1Id, storeId: shopId },
        { skuCode, customerName: '周妍', note: '想要 M 码' },
      );
      expect(interest).toMatchObject({ status: 'PENDING', duplicate: false });

      const dup = await stockInterestService.createForStaff(
        { employeeId: employee1Id, storeId: shopId },
        { skuCode, customerName: '周妍' },
      );
      expect(dup.duplicate).toBe(false); // 无身份散客允许再登记（不误判同一人）

      await seedStock(warehouseId, 5, `m5-${suffix}-seed`);
      const transfer = await transferService.create(
        { toLocationId: shopId, items: [{ skuId, plannedQty: 2 }] } as any,
        undefined,
      );
      await transferService.pickAll(transfer.id, { type: 'ADMIN' });
      await transferService.ship(transfer.id, { type: 'ADMIN' });
      await transferService.receive(
        transfer.id,
        { items: [{ itemId: transfer.items[0].id, receivedQty: 2 }] },
        { type: 'ADMIN' },
      );

      const updated = await prisma.stockInterest.findMany({ where: { skuCode, storeId: shopId } });
      expect(updated.every((i) => i.status === 'NOTIFIED' && i.notifiedAt)).toBe(true);

      const tasks = await prisma.retailOutreachTask.findMany({
        where: { taskType: 'ARRIVAL_NOTICE', skuCode },
      });
      expect(tasks).toHaveLength(updated.length);
      expect(tasks[0]).toMatchObject({
        status: 'PENDING',
        assigneeId: employee1Id,
        storeId: shopId,
      });
      expect(tasks[0].draftMessage).toContain('周妍');
      expect(tasks[0].draftMessage).toContain('到货');
      expect(tasks[0].draftMessage).toContain('黑/M');

      // 再次触发到货钩子不重复建任务
      const again = await prisma.$transaction((tx) =>
        stockInterestService.notifyArrival(tx, shopId, [{ skuId, quantity: 2 }]),
      );
      expect(again).toBe(0);

      // 员工端可见并可确认已发送（会保存编辑后的文案）
      const staffTasks = await outreachTaskService.listForStaff(employee1Id);
      const task = staffTasks.find((t) => t.id === tasks[0].id)!;
      expect(task).toBeTruthy();
      await expect(
        outreachTaskService.completeForStaff(task.id, employee2Id, 'sent'),
      ).rejects.toThrow();
      const done = await outreachTaskService.completeForStaff(
        task.id,
        employee1Id,
        'sent',
        '周妍，您要的黑/M到了，我帮您留了货',
      );
      expect(done).toMatchObject({
        status: 'DONE',
        sentMessage: '周妍，您要的黑/M到了，我帮您留了货',
      });
      await expect(
        outreachTaskService.completeForStaff(task.id, employee1Id, 'sent'),
      ).rejects.toThrow();
    });
  });

  describe('新品任务 / 换季草稿 / 沉默召回', () => {
    it('新品任务按同品类同尺码命中，幂等且归因历史销售', async () => {
      const buyer = await createUser('新品买家');
      const otherSizeBuyer = await createUser('不同尺码');
      const at = new Date('2030-01-05T10:00:00+08:00');
      await createPaidOrder({
        userId: buyer,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at,
      });

      // 另一商品不同尺码
      const otherProduct = await prisma.product.create({
        data: {
          name: `M5其他款-${suffix}`,
          slug: `m5-other-${suffix}`,
          category: `M5品类-${suffix}`,
          priceFen: 19900,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      const otherSku = await prisma.productSku.create({
        data: { productId: otherProduct.id, skuCode: `M5-${suffix}-L`, color: '白', size: 'L' },
        select: { id: true },
      });
      await createPaidOrder({
        userId: otherSizeBuyer,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at,
        productIdx: { id: otherProduct.id, skuId: otherSku.id },
      });

      const first = await outreachTaskService.generateNewArrivalTasks({ productId });
      expect(first.created).toBe(1);
      const second = await outreachTaskService.generateNewArrivalTasks({ productId });
      expect(second.created).toBe(0);
      expect(second.skippedExisting).toBe(1);

      const task = await prisma.retailOutreachTask.findUniqueOrThrow({
        where: { dedupeKey: `NEW_ARRIVAL:${productId}:${buyer}` },
      });
      expect(task).toMatchObject({
        taskType: 'NEW_ARRIVAL',
        assigneeId: employee1Id,
        userId: buyer,
        productId,
      });
      expect(task.draftMessage).toContain('新款');
      expect(task.draftMessage).toContain('M');

      await prisma.orderItem.deleteMany({ where: { skuId: otherSku.id } });
      await prisma.order.deleteMany({
        where: { userId: otherSizeBuyer, orderNo: { startsWith: orderPrefix } },
      });
      await prisma.productSku.delete({ where: { id: otherSku.id } });
      await prisma.product.delete({ where: { id: otherProduct.id } });
    });

    it('换季草稿只建任务不发送；员工确认才完成', async () => {
      const buyer = await createUser('换季买家');
      await createPaidOrder({
        userId: buyer,
        storeId: shopId,
        salesEmployeeId: employee2Id,
        at: new Date('2030-02-01T10:00:00+08:00'),
      });

      const res = await outreachTaskService.createSeasonCampaign(null, {
        name: `换季草稿-${suffix}`,
        season: '2030秋冬',
        messageTemplate: '{{customerName}}，{{season}}换季新品到了，{{storeName}}见。',
      });
      expect(res.created).toBeGreaterThanOrEqual(1);
      expect(res.campaign.targetCount).toBe(res.created);

      const task = await prisma.retailOutreachTask.findUniqueOrThrow({
        where: { dedupeKey: `SEASON:${res.campaign.id}:${buyer}` },
      });
      expect(task).toMatchObject({
        taskType: 'SEASON_CAMPAIGN',
        status: 'PENDING',
        sentMessage: null,
        assigneeId: employee2Id,
      });
      expect(task.draftMessage).toContain('2030秋冬');
      expect(task.draftMessage).toContain(`M5门店-${suffix}`);
      // 没有任何自动发送记录/字段被写入
      expect((await outreachTaskService.listForStaff(employee2Id)).length).toBeGreaterThan(0);

      const done = await outreachTaskService.completeForStaff(
        task.id,
        employee2Id,
        'sent',
        task.draftMessage,
      );
      expect(done?.status).toBe('DONE');
      expect(done?.sentMessage).toBe(task.draftMessage);
    });

    it('定时换季草稿：同 scheduleKey 幂等，只建待确认草稿不重复生成', async () => {
      const buyer = await createUser('定时换季买家');
      await createPaidOrder({
        userId: buyer,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2030-03-01T10:00:00+08:00'),
      });
      const scheduleKey = `SEASON:2030秋冬:test-${suffix}`;
      const input = { name: `换季调度草稿-${suffix}`, season: '2030秋冬' };

      const first = await outreachTaskService.createSeasonCampaign(null, input, {
        trigger: 'SCHEDULER',
        scheduleKey,
      });
      expect(first.created).toBeGreaterThanOrEqual(1);
      expect(first.skippedExisting).toBe(false);

      const second = await outreachTaskService.createSeasonCampaign(null, input, {
        trigger: 'SCHEDULER',
        scheduleKey,
      });
      expect(second).toMatchObject({ created: 0, skippedExisting: true });
      expect(second.campaign?.id).toBe(first.campaign?.id);

      const tasks = await prisma.retailOutreachTask.findMany({
        where: { campaignId: first.campaign?.id },
      });
      expect(tasks).toHaveLength(first.created);
      expect(tasks[0].payload).toMatchObject({ trigger: 'SCHEDULER', scheduleKey });
      expect(tasks.every((t) => t.status === 'PENDING' && t.sentMessage === null)).toBe(true);
    });

    it('沉默召回：超过个人周期 1.5 倍才建，低打扰幂等', async () => {
      const buyer = await createUser('沉睡买家');
      const recentBuyer = await createUser('近期买家');
      // 买过两次，间隔 10 天 → 个人周期 10 天，阈值 15 天；asOf = 最后购买后 30 天
      await createPaidOrder({
        userId: buyer,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2030-01-01T10:00:00+08:00'),
      });
      await createPaidOrder({
        userId: buyer,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2030-01-11T10:00:00+08:00'),
      });
      await createPaidOrder({
        userId: recentBuyer,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2030-02-05T10:00:00+08:00'),
      });

      const asOf = '2030-02-10T10:00:00+08:00';
      const res = await outreachTaskService.generateRecallTasks({
        asOf,
        defaultCycleDays: 60,
        multiplier: 1.5,
      });
      const tasks = await prisma.retailOutreachTask.findMany({
        where: { taskType: 'RECALL', userId: buyer },
      });
      expect(tasks).toHaveLength(1);
      expect(tasks[0].draftMessage).toContain('上次买的');
      expect(tasks[0].payload).toMatchObject({ cycleDays: 10, thresholdDays: 15 });
      expect(res.created).toBeGreaterThanOrEqual(1);

      // recentBuyer 不满足阈值
      const recentTasks = await prisma.retailOutreachTask.findMany({
        where: { taskType: 'RECALL', userId: recentBuyer },
      });
      expect(recentTasks).toHaveLength(0);

      // 幂等：同一 asOf 再扫不重复建
      const again = await outreachTaskService.generateRecallTasks({ asOf });
      expect(again.created).toBe(0);
      expect(
        await prisma.retailOutreachTask.count({ where: { taskType: 'RECALL', userId: buyer } }),
      ).toBe(1);
    });
  });

  describe('复购经营看板', () => {
    it('90 天复购率按首单门店/员工归因，散客排除，加微占位', async () => {
      const repurchaseUser = await createUser('看板复购');
      const oneTimeUser = await createUser('看板一次');
      const contact = await prisma.contact.create({
        data: { openId: `m5-open-${suffix}`, nickname: `M5企微-${suffix}` },
        select: { id: true, userId: true },
      });
      contactIds.push(contact.id);
      const contactUserId = await createUser('企微顾客');
      await prisma.contact.update({
        where: { id: contact.id },
        data: { userId: contactUserId },
      });

      const start = new Date('2031-01-01T00:00:00+08:00');
      const end = new Date('2031-04-01T23:59:59+08:00');
      // 窗口内两次购买（同一员工1）→ 复购
      await createPaidOrder({
        userId: repurchaseUser,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2031-01-10T10:00:00+08:00'),
        totalFen: 30000,
      });
      await createPaidOrder({
        userId: repurchaseUser,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2031-02-10T10:00:00+08:00'),
        totalFen: 20000,
      });
      // 窗口内一次购买（员工2）→ 未复购
      await createPaidOrder({
        userId: oneTimeUser,
        storeId: shopId,
        salesEmployeeId: employee2Id,
        at: new Date('2031-01-15T10:00:00+08:00'),
        totalFen: 10000,
      });
      // contact 维度顾客，一次购买（通过 contact.userId 归到同一人，窗口前有单 → 复购）
      await createPaidOrder({
        userId: null,
        contactId: contact.id,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2030-12-01T10:00:00+08:00'),
        totalFen: 5000,
      });
      await createPaidOrder({
        userId: null,
        contactId: contact.id,
        storeId: shopId,
        salesEmployeeId: employee2Id,
        at: new Date('2031-03-01T10:00:00+08:00'),
        totalFen: 15000,
      });
      // 散客单：不计入
      await createPaidOrder({
        userId: null,
        contactId: null,
        storeId: shopId,
        salesEmployeeId: employee1Id,
        at: new Date('2031-01-20T10:00:00+08:00'),
        totalFen: 99900,
      });
      // 记忆：复购用户有一条 ACTIVE 记忆
      await prisma.contactMemory.create({
        data: {
          userId: repurchaseUser,
          type: 'PREFERENCE',
          subject: '尺码',
          content: '常穿 M 码',
          sourceType: 'manual',
          stableKey: `manual:m5-${suffix}:size`,
          status: 'ACTIVE',
        },
      });

      const res = await dashboardService.dashboard({
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        storeId: shopId,
      });

      // 支付订单 4 单（散客排除）：30000+20000+10000+15000 = 75000
      expect(res.totals.orderCount).toBe(4);
      expect(res.totals.amountFen).toBe(75000);
      expect(res.totals.averageOrderFen).toBe(18750);
      // 已识别顾客 3 人：repurchaseUser、oneTimeUser、contactUserId
      expect(res.totals.payingCustomers).toBe(3);
      // 复购 2 人：repurchaseUser（窗口内2单）、contactUserId（窗口前有单）
      expect(res.totals.repurchaseCustomers).toBe(2);
      expect(res.totals.repurchaseRate).toBeCloseTo(2 / 3, 5);
      expect(res.funnel.memoryCustomers).toBe(1);
      expect(res.funnel.wecom.available).toBe(false);

      // 按员工：employee1 归因首单 → 2 人（repurchaseUser 复购 + contactUser 首单在员工2？见下）
      const byEmployee = Object.fromEntries(res.byEmployee.map((r) => [r.employeeId, r]));
      expect(byEmployee[employee2Id]).toMatchObject({
        payingCustomers: 2,
        repurchaseCustomers: 1, // contact 顾客窗口内首单归员工2，但窗口前买过 → 复购
      });
      expect(byEmployee[employee1Id]).toMatchObject({
        payingCustomers: 1,
        repurchaseCustomers: 1,
      });
      expect(res.byStore).toHaveLength(1);
      expect(res.byStore[0]).toMatchObject({
        storeId: shopId,
        payingCustomers: 3,
        repurchaseCustomers: 2,
      });
    });
  });
});
