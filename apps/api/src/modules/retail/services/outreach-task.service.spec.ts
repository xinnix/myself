import { describe, expect, it, vi } from 'vitest';
import { OutreachTaskService } from './outreach-task.service';

const DAY_MS = 24 * 60 * 60 * 1000;

function createService(opts?: {
  orders?: any[];
  existing?: any[];
  pending?: any[];
  recent?: any[];
  activeEmployees?: { id: string }[];
  createImpl?: (args: any) => Promise<any>;
}) {
  const prisma: any = {
    order: {
      findMany: vi.fn(async () => opts?.orders ?? []),
    },
    retailOutreachTask: {
      findMany: vi.fn(async (args: any) => {
        if (args.where?.createdAt) return opts?.recent ?? [];
        if (args.where?.OR) return opts?.existing ?? [];
        if (args.where?.status === 'PENDING') return opts?.pending ?? [];
        return [];
      }),
      create: vi.fn(
        opts?.createImpl ??
          (async ({ data }: any) => ({
            id: 'task_1',
            ...data,
          })),
      ),
    },
    employee: {
      findMany: vi.fn(async () => opts?.activeEmployees ?? [{ id: 'emp1' }]),
    },
  };
  return { service: new OutreachTaskService(prisma), prisma };
}

const candidateOrder = (at: Date, userId = 'u1') => ({
  id: 'o1',
  orderNo: 'SO001',
  userId,
  contactId: null,
  storeId: 's1',
  salesEmployeeId: 'emp1',
  createdAt: at,
  paidAt: at,
  user: { id: userId, nickname: '顾客', phone: null },
  contact: null,
  items: [{ quantity: 1, product: { name: '羊毛大衣' } }],
});

describe('OutreachTaskService.generateRecallTasks 低打扰频控', () => {
  it('同顾客冷却期内已有召回任务 → 跳过并计入 skippedCooldown', async () => {
    const now = new Date('2026-12-20T10:00:00+08:00');
    const { service, prisma } = createService({
      orders: [candidateOrder(new Date(now.getTime() - 100 * DAY_MS))],
      recent: [{ userId: 'u1', contactId: null }],
    });

    const res = await service.generateRecallTasks({
      asOf: now.toISOString(),
      cooldownDays: 30,
    });

    expect(res).toMatchObject({
      scannedCustomers: 1,
      created: 0,
      skippedCooldown: 1,
    });
    expect(prisma.retailOutreachTask.create).not.toHaveBeenCalled();
    const recentQuery = prisma.retailOutreachTask.findMany.mock.calls.find(
      (c: any[]) => c[0]?.where?.createdAt,
    );
    expect(recentQuery[0].where.createdAt.gte.toISOString()).toBe(
      new Date(now.getTime() - 30 * DAY_MS).toISOString(),
    );
  });

  it('cooldownDays=0 时关闭冷却，仍按阈值与幂等键生成 SCHEDULER 草稿', async () => {
    const now = new Date('2026-12-20T10:00:00+08:00');
    const { service, prisma } = createService({
      orders: [candidateOrder(new Date(now.getTime() - 100 * DAY_MS))],
    });

    const res = await service.generateRecallTasks({
      asOf: now.toISOString(),
      cooldownDays: 0,
      trigger: 'SCHEDULER',
    });

    expect(res).toMatchObject({ created: 1, skippedCooldown: 0 });
    expect(
      prisma.retailOutreachTask.findMany.mock.calls.some((c: any[]) => c[0]?.where?.createdAt),
    ).toBe(false);
    const data = prisma.retailOutreachTask.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      taskType: 'RECALL',
      dedupeKey: 'RECALL:u1:o1',
      assigneeId: 'emp1',
    });
    expect(data.payload).toMatchObject({
      cooldownDays: 0,
      generatedBy: null,
      trigger: 'SCHEDULER',
    });
  });

  it('asOf 非法时拒绝', async () => {
    const { service } = createService();
    await expect(service.generateRecallTasks({ asOf: 'not-a-date' })).rejects.toThrow(
      'asOf 时间格式不正确',
    );
  });
});

describe('OutreachTaskService.createSeasonCampaign 定时调度幂等', () => {
  function createSeasonService(opts?: {
    existingCampaign?: any;
    orders?: any[];
    activeEmployees?: { id: string }[];
    createCampaignImpl?: (args: any) => Promise<any>;
  }) {
    const prisma: any = {
      retailCampaign: {
        findUnique: vi.fn(async () => opts?.existingCampaign ?? null),
        create: vi.fn(
          opts?.createCampaignImpl ??
            (async ({ data }: any) => ({
              id: 'camp_1',
              ...data,
              createdAt: new Date('2026-12-21T06:30:00+08:00'),
            })),
        ),
        update: vi.fn(async ({ data }: any) => ({ id: 'camp_1', ...data })),
      },
      order: { findMany: vi.fn(async () => opts?.orders ?? []) },
      employee: { findMany: vi.fn(async () => opts?.activeEmployees ?? [{ id: 'emp1' }]) },
      store: { findMany: vi.fn(async () => []) },
      retailOutreachTask: {
        create: vi.fn(async ({ data }: any) => ({ id: 'task_1', ...data })),
      },
    };
    return { service: new OutreachTaskService(prisma), prisma };
  }

  const seasonOrder = {
    id: 'o1',
    userId: 'u1',
    contactId: null,
    storeId: 's1',
    salesEmployeeId: 'emp1',
    user: { id: 'u1', nickname: '顾客', phone: null },
    contact: null,
  };

  it('已有同 scheduleKey 的草稿 → 直接返回已有草稿，不建 campaign/任务', async () => {
    const { service, prisma } = createSeasonService({
      existingCampaign: { id: 'camp_old', name: '2026秋冬换季经营草稿', targetCount: 2 },
    });

    const res = await service.createSeasonCampaign(
      null,
      { name: '2026秋冬换季经营草稿', season: '2026秋冬' },
      { trigger: 'SCHEDULER', scheduleKey: 'SEASON:2026秋冬:2026-12-21' },
    );

    expect(res).toMatchObject({
      campaign: { id: 'camp_old', targetCount: 2 },
      created: 0,
      skippedExisting: true,
    });
    expect(prisma.retailCampaign.create).not.toHaveBeenCalled();
    expect(prisma.order.findMany).not.toHaveBeenCalled();
    expect(prisma.retailOutreachTask.create).not.toHaveBeenCalled();
  });

  it('SCHEDULER 模式下无可归属顾客 → 不建空草稿', async () => {
    const { service, prisma } = createSeasonService({
      orders: [{ ...seasonOrder, salesEmployeeId: null }],
      activeEmployees: [],
    });

    const res = await service.createSeasonCampaign(
      null,
      { name: '2026秋冬换季经营草稿', season: '2026秋冬' },
      { trigger: 'SCHEDULER', scheduleKey: 'SEASON:2026秋冬:2026-12-21' },
    );

    expect(res).toMatchObject({
      campaign: null,
      created: 0,
      skippedNoAssignee: 1,
      skippedExisting: false,
    });
    expect(prisma.retailCampaign.create).not.toHaveBeenCalled();
    expect(prisma.retailOutreachTask.create).not.toHaveBeenCalled();
  });

  it('手动模式无可归属顾客保持原行为：照建草稿且 targetCount=0', async () => {
    const { service, prisma } = createSeasonService({
      orders: [{ ...seasonOrder, salesEmployeeId: null }],
      activeEmployees: [],
    });

    const res = await service.createSeasonCampaign(null, {
      name: '手动换季草稿',
      season: '2026秋冬',
    });

    expect(res).toMatchObject({ created: 0, skippedNoAssignee: 1, skippedExisting: false });
    expect(res.campaign).toMatchObject({ id: 'camp_1', targetCount: 0 });
    expect(prisma.retailCampaign.create).toHaveBeenCalledTimes(1);
  });

  it('SCHEDULER 生成草稿：写 scheduleKey，任务 payload 记录 trigger/scheduleKey', async () => {
    const { service, prisma } = createSeasonService({
      orders: [seasonOrder],
    });

    const res = await service.createSeasonCampaign(
      null,
      { name: '2026秋冬换季经营草稿', season: '2026秋冬' },
      { trigger: 'SCHEDULER', scheduleKey: 'SEASON:2026秋冬:2026-12-21' },
    );

    expect(res).toMatchObject({ created: 1, skippedExisting: false });
    expect(prisma.retailCampaign.create.mock.calls[0][0].data).toMatchObject({
      name: '2026秋冬换季经营草稿',
      season: '2026秋冬',
      scheduleKey: 'SEASON:2026秋冬:2026-12-21',
      createdById: null,
    });
    const taskData = prisma.retailOutreachTask.create.mock.calls[0][0].data;
    expect(taskData).toMatchObject({
      taskType: 'SEASON_CAMPAIGN',
      dedupeKey: 'SEASON:camp_1:u1',
      assigneeId: 'emp1',
    });
    expect(taskData.payload).toMatchObject({
      trigger: 'SCHEDULER',
      scheduleKey: 'SEASON:2026秋冬:2026-12-21',
      generatedBy: null,
    });
  });

  it('并发创建撞唯一键 P2002 → 回查已有草稿返回 skippedExisting', async () => {
    const existing = { id: 'camp_race', name: '2026秋冬换季经营草稿' };
    let findUniqueCalls = 0;
    const { service } = createSeasonService({
      orders: [seasonOrder],
      createCampaignImpl: async () => {
        const err: any = new Error('unique');
        err.code = 'P2002';
        throw err;
      },
    });
    // 第一次查不存在，P2002 后回查找到已有草稿
    (service as any).prisma.retailCampaign.findUnique = vi.fn(async () => {
      findUniqueCalls += 1;
      return findUniqueCalls === 1 ? null : existing;
    });

    const res = await service.createSeasonCampaign(
      null,
      { name: '2026秋冬换季经营草稿', season: '2026秋冬' },
      { trigger: 'SCHEDULER', scheduleKey: 'SEASON:2026秋冬:2026-12-21' },
    );

    expect(res).toMatchObject({
      campaign: { id: 'camp_race' },
      created: 0,
      skippedExisting: true,
    });
  });
});
