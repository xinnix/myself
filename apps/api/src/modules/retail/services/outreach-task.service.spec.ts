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
