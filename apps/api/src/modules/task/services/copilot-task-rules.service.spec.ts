import { describe, expect, it, vi } from 'vitest';
import { CopilotTaskRulesService } from './copilot-task-rules.service';
import { CopilotTaskService } from './copilot-task.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 登记式规则引擎 spec（反哺 item 25）：
 * 覆盖规则创建 / 幂等 / 关单 / 同事件多规则逐条 / 登记行覆盖代码默认 / 停用跳过 /
 * 存量复购规则迁移回归（sourceType=ORDER + orderId 幂等键 + 35 天默认 + 无档案跳过）。
 */
function createRuleService(opts?: {
  ruleRow?: Record<string, unknown> | null;
  contact?: { id: string } | null;
  createImpl?: (args: any) => Promise<any>;
}) {
  const copilotTaskRule = {
    findUnique: vi.fn(async () => (opts?.ruleRow === undefined ? null : opts.ruleRow)),
    findFirst: vi.fn(async () => (opts?.ruleRow === undefined ? null : opts.ruleRow)),
  };
  const copilotTask = {
    updateMany: vi.fn(async () => ({ count: 0 })),
  };
  const contact = {
    findUnique: vi.fn(async () => (opts?.contact === undefined ? { id: 'c1' } : opts.contact)),
    findFirst: vi.fn(async () => (opts?.contact === undefined ? null : opts.contact)),
  };
  const prisma: any = { copilotTaskRule, copilotTask, contact };
  const taskService = {
    createTask: vi.fn(opts?.createImpl ?? (async (args: any) => ({ id: 't-new', ...args }))),
  } as unknown as CopilotTaskService;
  const service = new CopilotTaskRulesService(prisma, taskService as any);
  return { service, prisma, taskService: taskService as any };
}

/** 统一事件流 Event 行形状（EventService.emit 落库后广播的载荷） */
function makeEvent(overrides: Partial<Record<string, any>> = {}) {
  return {
    id: 'ev1',
    type: 'trade.order_shipped',
    category: 'trade',
    source: 'mall',
    contactId: 'c1',
    userId: null,
    payload: {
      orderId: 'o1',
      orderNo: 'WS20261210AAAAAA',
      source: 'MINIAPP',
      totalAmountFen: 29900,
      productName: '修护精华',
    },
    dedupeKey: null,
    occurredAt: new Date('2026-12-10T02:00:00Z'),
    ...overrides,
  } as any;
}

describe('CopilotTaskRulesService 存量规则迁移回归（trade.order_shipped → REPURCHASE）', () => {
  it('无登记行回落代码默认：35 天延迟 + sourceType=ORDER + orderId 幂等键 + subjectRef（与原硬编码链同构）', async () => {
    const { service, taskService } = createRuleService();

    const outcomes = await service.process(makeEvent());

    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ matched: true, action: 'CREATE', taskId: 't-new' });
    const args = taskService.createTask.mock.calls[0][0];
    expect(args.contactId).toBe('c1');
    expect(args.taskType).toBe('REPURCHASE');
    expect(args.sourceType).toBe('ORDER');
    expect(args.sourceId).toBe('o1'); // 幂等键与存量 createRepurchaseForOrder 同构
    expect(args.subjectRef).toBe('o1');
    expect(args.payload).toMatchObject({
      orderNo: 'WS20261210AAAAAA',
      productName: '修护精华',
      ruleEventType: 'trade.order_shipped',
    });
    expect(args.payload.fulfilledAt).toBe('2026-12-10T02:00:00.000Z'); // 侧边栏「已购 N 天」兼容键
    // 触发时间 = 履约时间 + 35 天（锚定 occurredAt，非处理时刻）
    const delta = new Date(args.triggerAt).getTime() - new Date('2026-12-10T02:00:00Z').getTime();
    expect(delta).toBe(35 * DAY_MS);
    // 标题按默认模板渲染
    expect(args.title).toContain('修护精华');
    expect(args.title).toContain('35 天');
  });

  it('无客户档案跳过（存量行为：小程序自主单无跟进对象）', async () => {
    const { service, taskService } = createRuleService({ contact: null });

    const outcomes = await service.process(makeEvent({ contactId: null }));

    expect(outcomes[0]).toMatchObject({ action: 'SKIPPED' });
    expect(taskService.createTask).not.toHaveBeenCalled();
  });

  it('登记行 delayMinutes 覆盖代码默认（运营改延迟即时生效）', async () => {
    const { service, taskService } = createRuleService({
      ruleRow: { enabled: true, delayMinutes: 7 * 24 * 60, titleTemplate: null, assignTo: null },
    });

    await service.process(makeEvent());

    const args = taskService.createTask.mock.calls[0][0];
    const delta = new Date(args.triggerAt).getTime() - new Date('2026-12-10T02:00:00Z').getTime();
    expect(delta).toBe(7 * DAY_MS);
  });

  it('登记行停用 → SKIPPED 不建任务（启停开关生效）', async () => {
    const { service, taskService } = createRuleService({
      ruleRow: { enabled: false, delayMinutes: null, titleTemplate: null, assignTo: null },
    });

    const outcomes = await service.process(makeEvent());

    expect(outcomes[0]).toMatchObject({ action: 'SKIPPED', reason: '规则已停用' });
    expect(taskService.createTask).not.toHaveBeenCalled();
  });

  it('登记行标题模板覆盖默认（渲染变量）', async () => {
    const { service, taskService } = createRuleService({
      ruleRow: {
        enabled: true,
        delayMinutes: null,
        titleTemplate: '【自定义】{{productName}} 空瓶唤醒',
        assignTo: null,
      },
    });

    await service.process(makeEvent());

    expect(taskService.createTask.mock.calls[0][0].title).toBe('【自定义】修护精华 空瓶唤醒');
  });

  it('白名单外事件不处理', async () => {
    const { service, taskService } = createRuleService();

    const outcomes = await service.process(makeEvent({ type: 'trade.order_paid' }));

    expect(outcomes[0]).toMatchObject({ matched: false, action: 'UNKNOWN' });
    expect(taskService.createTask).not.toHaveBeenCalled();
  });
});

describe('CopilotTaskRulesService 幂等（P2002 由 CopilotTaskService.createTask 承担）', () => {
  it('重复事件重放：createTask 内幂等回查返回已存在任务，不重复建', async () => {
    const { service, taskService } = createRuleService({
      createImpl: async () => ({ id: 't-existing' }),
    });

    const outcomes = await service.process(makeEvent());
    const outcomes2 = await service.process(makeEvent({ id: 'ev-duplicate' }));

    expect(outcomes[0].action).toBe('CREATE');
    expect(outcomes2[0]).toMatchObject({ action: 'CREATE', taskId: 't-existing' });
    expect(taskService.createTask).toHaveBeenCalledTimes(2);
    // 两次调用的幂等键完全一致（同 sourceType+sourceId+taskType）
    expect(taskService.createTask.mock.calls[1][0].sourceId).toBe(
      taskService.createTask.mock.calls[0][0].sourceId,
    );
  });
});

describe('CopilotTaskRulesService 关单（CLOSE 规则）', () => {
  it('订单取消：按 subjectRef=orderId 关闭未完成复购任务，handledBy 记 rule: 前缀', async () => {
    const { service, prisma } = createRuleService();
    prisma.copilotTask.updateMany = vi.fn(async () => ({ count: 2 }));

    const outcomes = await service.process(
      makeEvent({ type: 'trade.order_cancelled', payload: { orderId: 'o1', orderNo: 'WS1' } }),
    );

    expect(outcomes[0]).toMatchObject({ matched: true, action: 'CLOSE', closedCount: 2 });
    const args = prisma.copilotTask.updateMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ subjectRef: 'o1', status: 'PENDING' });
    expect(args.where.taskType).toMatchObject({ in: ['REPURCHASE'] });
    expect(args.data).toMatchObject({ status: 'CLOSED', handledBy: 'rule:trade.order_cancelled' });
  });

  it('订单退款：同事件两条规则逐条执行（先关复购任务，再建安抚任务）', async () => {
    const { service, taskService, prisma } = createRuleService();
    prisma.copilotTask.updateMany = vi.fn(async () => ({ count: 1 }));

    const outcomes = await service.process(
      makeEvent({ type: 'trade.order_refunded', payload: { orderId: 'o1', orderNo: 'WS1' } }),
    );

    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]).toMatchObject({ action: 'CLOSE' });
    expect(outcomes[1]).toMatchObject({ action: 'CREATE' });
    const createArgs = taskService.createTask.mock.calls[0][0];
    expect(createArgs.taskType).toBe('AFTERSALE_FOLLOW_UP');
    expect(createArgs.sourceType).toBe('EVENT');
    expect(createArgs.sourceId).toBe('o1');
    expect(createArgs.subjectRef).toBe('o1');
    // 立即跟进（delayMinutes=0）：triggerAt=occurredAt
    expect(createArgs.triggerAt).toEqual(new Date('2026-12-10T02:00:00Z'));
  });

  it('缺关单键跳过（payload 无 orderId）', async () => {
    const { service, prisma } = createRuleService();
    prisma.copilotTask.updateMany = vi.fn(async () => ({ count: 0 }));

    const outcomes = await service.process(
      makeEvent({ type: 'trade.order_cancelled', payload: {} }),
    );

    expect(outcomes[0]).toMatchObject({ action: 'SKIPPED' });
    expect(prisma.copilotTask.updateMany).not.toHaveBeenCalled();
  });
});

describe('CopilotTaskRulesService 新客首访（identity.user_registered）', () => {
  it('幂等键取事件顶层 userId，延迟 1 天', async () => {
    const { service, taskService } = createRuleService();

    await service.process(
      makeEvent({
        type: 'identity.user_registered',
        contactId: 'c1',
        userId: 'u1',
        payload: { channel: 'WECHAT' },
      }),
    );

    const args = taskService.createTask.mock.calls[0][0];
    expect(args.taskType).toBe('WELCOME_FOLLOW_UP');
    expect(args.sourceType).toBe('EVENT');
    expect(args.sourceId).toBe('u1');
    expect(args.subjectRef).toBe('u1');
    const delta = new Date(args.triggerAt).getTime() - new Date('2026-12-10T02:00:00Z').getTime();
    expect(delta).toBe(DAY_MS);
  });

  it('缺 userId（幂等键不完整）跳过', async () => {
    const { service, taskService } = createRuleService();

    const outcomes = await service.process(
      makeEvent({ type: 'identity.user_registered', userId: null }),
    );

    expect(outcomes[0]).toMatchObject({ action: 'SKIPPED' });
    expect(taskService.createTask).not.toHaveBeenCalled();
  });
});

describe('CopilotTaskRulesService.onEventReceived（事件总线入口）', () => {
  it('白名单事件进入 process；异常吞掉不炸总线（记日志）', async () => {
    const { service, taskService, prisma } = createRuleService();
    taskService.createTask = vi.fn(async () => {
      throw new Error('db down');
    }) as any;
    prisma.contact.findUnique = vi.fn(async () => ({ id: 'c1' }));

    // 不应抛出
    await expect(service.onEventReceived(makeEvent())).resolves.toBeUndefined();

    // 非白名单事件直接忽略
    await expect(
      service.onEventReceived(makeEvent({ type: 'behavior.page_viewed' })),
    ).resolves.toBeUndefined();
  });
});

describe('CopilotTaskRulesService M4：trade.order_delivered → WEAR_FOLLOW_UP', () => {
  it('默认 3 天延迟 + ORDER/orderId 幂等键 + 标题含商品名', async () => {
    const { service, taskService } = createRuleService();

    const outcomes = await service.process(
      makeEvent({
        type: 'trade.order_delivered',
        source: 'retail',
        payload: {
          orderId: 'o_delivered',
          orderNo: 'SO20261220AAAAAA',
          source: 'STORE',
          totalAmountFen: 29900,
          productName: '羊毛大衣',
          salesEmployeeId: 'emp1',
        },
      }),
    );

    expect(outcomes[0]).toMatchObject({ matched: true, action: 'CREATE' });
    const args = taskService.createTask.mock.calls[0][0];
    expect(args).toMatchObject({
      contactId: 'c1',
      taskType: 'WEAR_FOLLOW_UP',
      sourceType: 'ORDER',
      sourceId: 'o_delivered',
      subjectRef: 'o_delivered',
    });
    const delta = new Date(args.triggerAt).getTime() - new Date('2026-12-10T02:00:00Z').getTime();
    expect(delta).toBe(3 * DAY_MS);
    expect(args.title).toContain('羊毛大衣');
    expect(args.title).toContain('回访');
  });

  it('事件无 contactId 但带 userId：经 OneID 关联 Contact 建企微待办', async () => {
    const { service, taskService } = createRuleService({ contact: { id: 'c_by_user' } });

    const outcomes = await service.process(
      makeEvent({
        type: 'trade.order_delivered',
        source: 'retail',
        contactId: null,
        userId: 'u_1',
        payload: { orderId: 'o2', orderNo: 'SO2', totalAmountFen: 100 },
      }),
    );

    expect(outcomes[0]).toMatchObject({ matched: true, action: 'CREATE' });
    const args = taskService.createTask.mock.calls[0][0];
    expect(args.contactId).toBe('c_by_user');
    expect(args.taskType).toBe('WEAR_FOLLOW_UP');
  });
});
