import { describe, expect, it, vi } from 'vitest';
import { RetailFollowUpService } from './follow-up.service';

/** M4 回访任务规则配置：启停 / 延迟 / 标题模板 / 无归属跳过 / 幂等 P2002 */
function createService(opts?: {
  ruleRow?: { enabled: boolean; delayMinutes: number | null; titleTemplate: string | null } | null;
  createImpl?: (args: any) => Promise<any>;
}) {
  const prisma: any = {
    copilotTaskRule: {
      findFirst: vi.fn(async () => (opts?.ruleRow === undefined ? null : opts.ruleRow)),
    },
    retailFollowUpTask: {
      create: vi.fn(
        opts?.createImpl ??
          (async ({ data }: any) => ({
            id: 'task_1',
            ...data,
          })),
      ),
      findUnique: vi.fn(async () => ({ id: 'task_existing' })),
    },
  };
  return { service: new RetailFollowUpService(prisma), prisma };
}

const ORDER = {
  id: 'o1',
  orderNo: 'SO001',
  userId: 'u1',
  storeId: 's1',
  salesEmployeeId: 'emp1',
  totalAmountFen: 29900,
  productName: '羊毛大衣',
  deliveredAt: new Date('2026-12-20T00:00:00Z'),
};

describe('RetailFollowUpService.createForDeliveredOrder', () => {
  it('默认延迟 3 天，标题含商品名，归属卖方', async () => {
    const { service, prisma } = createService();

    const res = await service.createForDeliveredOrder(ORDER);

    expect(res).toMatchObject({ id: 'task_1', created: true });
    const data = prisma.retailFollowUpTask.create.mock.calls[0][0].data;
    expect(data.assigneeId).toBe('emp1');
    expect(data.dueAt.getTime() - ORDER.deliveredAt.getTime()).toBe(3 * 24 * 60 * 60 * 1000);
    expect(data.title).toContain('羊毛大衣');
    expect(data.title).toContain('回访');
  });

  it('登记行覆盖延迟与标题模板', async () => {
    const { service, prisma } = createService({
      ruleRow: { enabled: true, delayMinutes: 120, titleTemplate: '{{orderNo}} 售后回访' },
    });

    await service.createForDeliveredOrder(ORDER);

    const data = prisma.retailFollowUpTask.create.mock.calls[0][0].data;
    expect(data.dueAt.getTime() - ORDER.deliveredAt.getTime()).toBe(120 * 60 * 1000);
    expect(data.title).toBe('SO001 售后回访');
  });

  it('规则停用 → 跳过不建任务', async () => {
    const { service, prisma } = createService({
      ruleRow: { enabled: false, delayMinutes: 4320, titleTemplate: null },
    });

    const res = await service.createForDeliveredOrder(ORDER);

    expect(res).toBeNull();
    expect(prisma.retailFollowUpTask.create).not.toHaveBeenCalled();
  });

  it('无归属卖方 → 跳过不建任务', async () => {
    const { service, prisma } = createService();

    const res = await service.createForDeliveredOrder({ ...ORDER, salesEmployeeId: null });

    expect(res).toBeNull();
    expect(prisma.retailFollowUpTask.create).not.toHaveBeenCalled();
  });

  it('并发唯一键冲突 P2002 → 回查既有任务，幂等不重复建', async () => {
    const { service } = createService({
      createImpl: async () => {
        throw { code: 'P2002' };
      },
    });

    const res = await service.createForDeliveredOrder(ORDER);

    expect(res).toEqual({ id: 'task_existing', created: false });
  });
});
