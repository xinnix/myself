import { randomUUID } from 'crypto';
import { PrismaClient } from '@myself/database';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AdvisorAssignService } from '../../employee/services/advisor-assign.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';
import { OrderService } from '../../product/services/order.service';
import { RetailFollowUpService } from './follow-up.service';
import { StockService } from './stock.service';
import { TryOnService } from './try-on.service';

/**
 * M4 连接（不依赖微信配置部分）真实数据库验证：
 * - 支付即连接：门店单支付后专属顾问指向卖方（新客建 STORE_SALE 分配单）；
 *   老客已有分配/已有企微归属保持不变。
 * - 交付回访任务：确认交付生成 RetailFollowUpTask（默认 3 天到期、归属卖方），
 *   重复交付幂等；员工端可完成/忽略。
 * - 试穿反馈：记录试穿并写入 ContactMemory（sourceType=tryon）；无身份散客仅留档。
 * 外部依赖（事件/积分/微信）mock，数据库与订单/顾问/回访/试穿服务为真实实现。
 * 无 DATABASE_URL 时跳过。
 */
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

describeDb('M4 连接（真实 PostgreSQL）', () => {
  const suffix = randomUUID().slice(0, 8);
  const orderPrefix = `M4-${suffix}-`;
  const skuCode = `M4-${suffix}-A`;
  let prisma: PrismaClient;
  let stockService: StockService;
  let advisorAssignService: AdvisorAssignService;
  let retailFollowUpService: RetailFollowUpService;
  let tryOnService: TryOnService;
  let orderService: OrderService;
  const emitted: any[] = [];

  let shopId: string;
  let sellerId: string;
  let seller2Id: string;
  let ownerId: string;
  let productId: string;
  let skuId: string;
  let user1Id: string;
  let user2Id: string;
  let contact1Id: string;
  let contact2Id: string;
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

  async function createStoreOrder(salesEmployeeId: string) {
    const order = await orderService.createStoreOrder({
      storeId: shopId,
      items: [{ productId, skuId, quantity: 1 }],
      salesEmployeeId,
    });
    return order!;
  }

  beforeAll(async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    stockService = new StockService(prisma as any);
    const eventService = {
      emit: vi.fn((e: any) => {
        emitted.push(e);
      }),
    };
    advisorAssignService = new AdvisorAssignService(
      prisma as any,
      { get: vi.fn(() => undefined) } as any,
      { resolveForMember: vi.fn() } as any,
      eventService as any,
    );
    retailFollowUpService = new RetailFollowUpService(prisma as any);
    tryOnService = new TryOnService(prisma as any, new ContactMemoryService(prisma as any));
    orderService = new OrderService(
      prisma as any,
      { generate: async () => `${orderPrefix}${(seq += 1)}` } as any,
      { earnForOrder: vi.fn(async () => undefined) } as any,
      {} as any,
      { scheduleUpdate: vi.fn(async () => undefined) } as any,
      eventService as any,
      {} as any,
      stockService,
      advisorAssignService,
      retailFollowUpService,
    );

    const shop = await prisma.store.create({
      data: { name: `M4测试门店-${suffix}`, code: `M4-${suffix}`, type: 'SHOP' },
      select: { id: true },
    });
    shopId = shop.id;

    const [seller, seller2, owner] = await Promise.all([
      prisma.employee.create({
        data: { name: `M4卖方-${suffix}`, storeId: shopId, isActive: true },
        select: { id: true },
      }),
      prisma.employee.create({
        data: { name: `M4卖方B-${suffix}`, storeId: shopId, isActive: true },
        select: { id: true },
      }),
      prisma.employee.create({
        data: { name: `M4原归属-${suffix}`, storeId: shopId, isActive: true },
        select: { id: true },
      }),
    ]);
    sellerId = seller.id;
    seller2Id = seller2.id;
    ownerId = owner.id;

    const product = await prisma.product.create({
      data: {
        name: `M4测试款-${suffix}`,
        slug: `m4-test-${suffix}`,
        styleNo: `M4-${suffix}`,
        priceFen: 29900,
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    productId = product.id;
    const sku = await prisma.productSku.create({
      data: { productId, skuCode, color: '黑', size: 'M', costFen: 9000 },
      select: { id: true },
    });
    skuId = sku.id;
    await seedStock(shopId, 10, `m4-seed-${suffix}`);

    const user1 = await prisma.user.create({
      data: { nickname: `M4顾客A-${suffix}` },
      select: { id: true },
    });
    const user2 = await prisma.user.create({
      data: { nickname: `M4顾客B-${suffix}` },
      select: { id: true },
    });
    user1Id = user1.id;
    user2Id = user2.id;

    const contact1 = await prisma.contact.create({
      data: { openId: `m4-open-${suffix}-1`, userId: user1Id, nickname: `M4企微A-${suffix}` },
      select: { id: true },
    });
    const contact2 = await prisma.contact.create({
      data: {
        openId: `m4-open-${suffix}-2`,
        userId: user2Id,
        nickname: `M4企微B-${suffix}`,
        ownerEmployeeId: ownerId,
      },
      select: { id: true },
    });
    contact1Id = contact1.id;
    contact2Id = contact2.id;
  }, 30_000);

  afterAll(async () => {
    if (!prisma) return;
    await prisma.tryOnFeedback.deleteMany({ where: { skuCode } });
    await prisma.contactMemory.deleteMany({
      where: {
        OR: [
          { userId: { in: [user1Id, user2Id] } },
          { contactId: { in: [contact1Id, contact2Id] } },
        ],
      },
    });
    await prisma.contactMemory.deleteMany({ where: { userId: user1Id } });
    await prisma.retailFollowUpTask.deleteMany({
      where: { orderNo: { startsWith: orderPrefix } },
    });
    await prisma.advisorAssignment.deleteMany({
      where: { subjectId: { in: [user1Id, user2Id] } },
    });
    await prisma.stockMovement.deleteMany({ where: { skuId } });
    await prisma.stockBalance.deleteMany({ where: { skuId } });
    await prisma.orderItem.deleteMany({
      where: { order: { orderNo: { startsWith: orderPrefix } } },
    });
    await prisma.order.deleteMany({ where: { orderNo: { startsWith: orderPrefix } } });
    await prisma.contact.deleteMany({ where: { id: { in: [contact1Id, contact2Id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [user1Id, user2Id] } } });
    await prisma.productSku.deleteMany({ where: { id: skuId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.employee.deleteMany({ where: { id: { in: [sellerId, seller2Id, ownerId] } } });
    await prisma.store.deleteMany({ where: { id: shopId } });
    await prisma.$disconnect();
  }, 30_000);

  describe('支付即连接：顾问指向卖方', () => {
    it('新客支付后建 STORE_SALE 分配单并空写 Contact 归属', async () => {
      const order = await createStoreOrder(sellerId);
      await prisma.order.update({ where: { id: order.id }, data: { userId: user1Id } });

      await orderService.markOfflinePaid(order.id, 'CASH', order.totalAmountFen);

      const assignment = await prisma.advisorAssignment.findFirst({
        where: { subjectType: 'USER', subjectId: user1Id, status: 'ACTIVE' },
      });
      expect(assignment).toMatchObject({
        employeeId: sellerId,
        source: 'STORE_SALE',
        reason: 'SELLER',
      });
      const contact = await prisma.contact.findUniqueOrThrow({ where: { id: contact1Id } });
      expect(contact.ownerEmployeeId).toBe(sellerId);
    });

    it('老客换店员成交：已有分配保持不变', async () => {
      const order = await createStoreOrder(seller2Id);
      await prisma.order.update({ where: { id: order.id }, data: { userId: user1Id } });

      await orderService.markOfflinePaid(order.id, 'CASH', order.totalAmountFen);

      const active = await prisma.advisorAssignment.findMany({
        where: { subjectType: 'USER', subjectId: user1Id, status: 'ACTIVE' },
      });
      expect(active).toHaveLength(1);
      expect(active[0].employeeId).toBe(sellerId);
    });

    it('已有有效企微归属：不被卖方抢占', async () => {
      const order = await createStoreOrder(sellerId);
      await prisma.order.update({
        where: { id: order.id },
        data: { userId: user2Id, contactId: contact2Id },
      });

      await orderService.markOfflinePaid(order.id, 'ALIPAY', order.totalAmountFen);

      const assignment = await prisma.advisorAssignment.findFirst({
        where: { subjectType: 'USER', subjectId: user2Id, status: 'ACTIVE' },
      });
      expect(assignment).toBeNull();
      const contact = await prisma.contact.findUniqueOrThrow({ where: { id: contact2Id } });
      expect(contact.ownerEmployeeId).toBe(ownerId);
    });
  });

  describe('交付回访任务', () => {
    let deliveredOrderId: string;

    it('确认交付生成回访任务（默认 3 天到期、归属卖方）并发出交付事件', async () => {
      const order = await createStoreOrder(sellerId);
      await prisma.order.update({ where: { id: order.id }, data: { userId: user1Id } });
      await orderService.markOfflinePaid(order.id, 'CASH', order.totalAmountFen);
      deliveredOrderId = order.id;

      const before = Date.now();
      await orderService.confirmDelivery(order.id);

      const task = await prisma.retailFollowUpTask.findUniqueOrThrow({
        where: { orderId_taskType: { orderId: order.id, taskType: 'WEAR_FOLLOW_UP' } },
      });
      expect(task).toMatchObject({
        orderNo: order.orderNo,
        assigneeId: sellerId,
        storeId: shopId,
        status: 'PENDING',
        userId: user1Id,
      });
      expect(task.title).toContain('回访');
      const dueDelayMs = task.dueAt.getTime() - before;
      expect(dueDelayMs).toBeGreaterThan(3 * 24 * 60 * 60 * 1000 - 60_000);
      expect(dueDelayMs).toBeLessThan(3 * 24 * 60 * 60 * 1000 + 60_000);

      const deliveredEvent = emitted.find(
        (e) => e.type === 'trade.order_delivered' && e.payload?.orderId === order.id,
      );
      expect(deliveredEvent).toMatchObject({
        source: 'retail',
        userId: user1Id,
        payload: expect.objectContaining({
          orderNo: order.orderNo,
          salesEmployeeId: sellerId,
          totalAmountFen: order.totalAmountFen,
        }),
      });
    });

    it('重复确认交付幂等：不重复建任务', async () => {
      await orderService.confirmDelivery(deliveredOrderId);
      const tasks = await prisma.retailFollowUpTask.findMany({
        where: { orderId: deliveredOrderId },
      });
      expect(tasks).toHaveLength(1);
    });

    it('员工端完成/忽略：只能处理自己的任务且只处理一次', async () => {
      const task = await prisma.retailFollowUpTask.findUniqueOrThrow({
        where: { orderId_taskType: { orderId: deliveredOrderId, taskType: 'WEAR_FOLLOW_UP' } },
      });

      await expect(
        retailFollowUpService.completeForStaff(task.id, seller2Id, 'sent'),
      ).rejects.toThrow('任务不存在或已处理');

      const done = await retailFollowUpService.completeForStaff(task.id, sellerId, 'sent');
      expect(done?.status).toBe('DONE');
      expect(done?.doneAt).toBeTruthy();

      await expect(
        retailFollowUpService.completeForStaff(task.id, sellerId, 'dismissed'),
      ).rejects.toThrow('任务不存在或已处理');
    });
  });

  describe('试穿反馈', () => {
    it('有身份顾客：落试穿记录并写入 ContactMemory（sourceType=tryon）', async () => {
      const res = await tryOnService.createForStaff(
        { employeeId: sellerId, storeId: shopId },
        { skuCode, fit: 'TOO_LARGE', note: '肩宽略大', userId: user1Id, contactId: contact1Id },
      );

      expect(res.fit).toBe('TOO_LARGE');
      expect(res.memoryWritten).toBe(true);

      const memory = await prisma.contactMemory.findFirst({
        where: { contactId: contact1Id, sourceType: 'tryon' },
      });
      expect(memory).toBeTruthy();
      expect(memory?.content).toContain('偏大');
      expect(memory?.content).toContain('肩宽略大');
      expect(memory?.lockedAt).toBeTruthy();
    });

    it('无身份散客：仅留档，不写客户记忆', async () => {
      const res = await tryOnService.createForStaff(
        { employeeId: sellerId, storeId: shopId },
        { skuCode, fit: 'EXACT', customerName: '路过顾客' },
      );
      expect(res.memoryWritten).toBe(false);
      expect(res.customerName).toBe('路过顾客');
    });

    it('管理端列表按结果筛选与搜索', async () => {
      const list = await tryOnService.listAdmin({ fit: 'TOO_LARGE', search: skuCode });
      expect(list.items.length).toBeGreaterThanOrEqual(1);
      expect(list.items.every((i) => i.fit === 'TOO_LARGE')).toBe(true);
    });

    it('不存在的吊牌码拒绝记录', async () => {
      await expect(
        tryOnService.createForStaff(
          { employeeId: sellerId, storeId: shopId },
          { skuCode: `NOPE-${suffix}`, fit: 'EXACT' },
        ),
      ).rejects.toThrow('不存在');
    });
  });
});
