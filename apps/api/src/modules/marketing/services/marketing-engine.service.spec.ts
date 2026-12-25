import { describe, expect, it, vi, beforeEach } from 'vitest';
import { MarketingEngineService } from './marketing-engine.service';

const EVENT = { id: 'evt1', type: 'lifecycle.friend_added', contactId: 'c1', userId: null } as any;

const COUPON_STRATEGY = {
  id: 's1',
  name: '加好友券策略',
  action: 'SUGGEST_COUPON',
  subjectType: 'CONTACT',
  decisionMode: 'RULE',
  triggerEventType: 'lifecycle.friend_added',
  frequencyCap: null,
} as any;

function buildDeps(overrides: Record<string, any> = {}) {
  const prisma = {
    marketingRun: {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: 'r1' }),
      update: vi.fn().mockResolvedValue({}),
    },
    couponTemplate: { findFirst: vi.fn().mockResolvedValue({ id: 'tpl1' }) },
    contact: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const settings = { get: vi.fn(() => 'true') };
  const pointsService = {};
  const strategyService = {
    listEnabledByEventType: vi.fn().mockResolvedValue(overrides.strategies ?? [COUPON_STRATEGY]),
  };
  const decisionService = {
    decide: vi.fn().mockResolvedValue({ output: { shouldGrant: true, reason: '命中' } }),
  };
  return { prisma, settings, pointsService, strategyService, decisionService };
}

function buildSvc(deps: ReturnType<typeof buildDeps>) {
  return new MarketingEngineService(
    deps.prisma as any,
    deps.settings as any,
    deps.pointsService as any,
    deps.strategyService as any,
    deps.decisionService as any,
  );
}

describe('MarketingEngineService 主体解析', () => {
  let deps: ReturnType<typeof buildDeps>;

  beforeEach(() => {
    deps = buildDeps();
  });

  it('事件带 contactId → 直接用作 CONTACT 主体，建议行落 SUGGESTED', async () => {
    await buildSvc(deps).onEventReceived(EVENT);
    expect(deps.decisionService.decide).toHaveBeenCalledTimes(1);
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ subjectType: 'CONTACT', subjectId: 'c1' }),
      }),
    );
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUGGESTED' }),
      }),
    );
  });
});

describe('MarketingEngineService CONTACT 主体 OneID 反查兜底', () => {
  /** 测肤类小程序事件：只带 userId，无 contactId */
  const SKIN_EVENT = {
    id: 'evt2',
    type: 'behavior.skin_test_completed',
    contactId: null,
    userId: 'u1',
  } as any;

  let deps: ReturnType<typeof buildDeps>;

  beforeEach(() => {
    deps = buildDeps();
  });

  it('userId 有归并 Contact → 反查解析 contactId，建议行落 SUGGESTED', async () => {
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c9' });
    await buildSvc(deps).onEventReceived(SKIN_EVENT);
    expect(deps.prisma.contact.findFirst).toHaveBeenCalledTimes(1);
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          strategyId: 's1',
          subjectType: 'CONTACT',
          subjectId: 'c9',
        }),
      }),
    );
    expect(deps.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'SUGGESTED' }),
      }),
    );
  });

  it('userId 无归并 Contact → 保持跳过不报错（不建 run 不进决策）', async () => {
    deps.prisma.contact.findFirst.mockResolvedValue(null);
    await buildSvc(deps).onEventReceived(SKIN_EVENT);
    expect(deps.prisma.marketingRun.create).not.toHaveBeenCalled();
    expect(deps.decisionService.decide).not.toHaveBeenCalled();
  });

  it('多 Contact 归并同一 userId → 查询按 lastActiveAt 最新且排除 ARCHIVED（取最新口径）', async () => {
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c-new' });
    await buildSvc(deps).onEventReceived(SKIN_EVENT);
    expect(deps.prisma.contact.findFirst).toHaveBeenCalledWith({
      where: { userId: 'u1', status: { not: 'ARCHIVED' } },
      orderBy: { lastActiveAt: 'desc' },
      select: { id: true },
    });
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ subjectId: 'c-new' }),
      }),
    );
  });

  it('事件已带 contactId → 直接用不反查（OneID 1:1 仅空写，不覆盖已有解析）', async () => {
    await buildSvc(deps).onEventReceived(EVENT);
    expect(deps.prisma.contact.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ subjectId: 'c1' }),
      }),
    );
  });

  it('事件无 userId 也无 contactId → 不触发反查，跳过', async () => {
    await buildSvc(deps).onEventReceived({ ...SKIN_EVENT, userId: null } as any);
    expect(deps.prisma.contact.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.marketingRun.create).not.toHaveBeenCalled();
  });
});

describe('MarketingEngineService GRANT_POINTS 积分到账通知单（PointsNotice）', () => {
  const POINTS_STRATEGY = {
    id: 's2',
    name: '测肤送分',
    action: 'GRANT_POINTS',
    subjectType: 'USER',
    decisionMode: 'RULE',
    triggerEventType: 'behavior.skin_test_completed',
    grantPointsAmount: 100,
    frequencyCap: null,
  } as any;

  const USER_EVENT = {
    id: 'evt3',
    type: 'behavior.skin_test_completed',
    contactId: null,
    userId: 'u1',
  } as any;

  function buildPointsDeps(delta: number) {
    const tx = {
      pointsNotice: { upsert: vi.fn().mockResolvedValue({}) },
    };
    const base = buildDeps({ strategies: [POINTS_STRATEGY] });
    (base.prisma as any).$transaction = vi.fn(async (fn: any) =>
      fn({
        ...tx,
        // pointsService.earn(tx, ...) 直接回打 ledger mock
      }),
    );
    (base.pointsService as any).earn = vi.fn().mockResolvedValue({
      id: 'led1',
      delta,
      balanceAfter: 100,
    });
    return { base, tx };
  }

  it('earn 成功且 delta>0 → 同事务 upsert 通知单（ledgerId 幂等锚点），run 置 EXECUTED', async () => {
    const { base, tx } = buildPointsDeps(100);
    await buildSvc(base).onEventReceived(USER_EVENT);
    expect(tx.pointsNotice.upsert).toHaveBeenCalledWith({
      where: { ledgerId: 'led1' },
      create: { ledgerId: 'led1', ownerUserId: 'u1' },
      update: {},
    });
    expect(base.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'EXECUTED', grantRef: 'led1' }),
      }),
    );
  });

  it('delta<=0（误配置）→ 不建通知单（避免「+0 分」弹窗），入账照常', async () => {
    const { base, tx } = buildPointsDeps(0);
    await buildSvc(base).onEventReceived(USER_EVENT);
    expect(tx.pointsNotice.upsert).not.toHaveBeenCalled();
    expect(base.prisma.marketingRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'EXECUTED' }),
      }),
    );
  });

  it('run 重放（earn P2002 幂等键撞车）→ 事务整体抛错，run 留 PENDING 不误标 EXECUTED', async () => {
    const { base } = buildPointsDeps(100);
    (base.pointsService as any).earn = vi
      .fn()
      .mockRejectedValue(new Error('积分重复入账: MARKETING_GRANT:r1'));
    await buildSvc(base).onEventReceived(USER_EVENT);
    expect(base.prisma.marketingRun.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'EXECUTED' }),
      }),
    );
  });
});
