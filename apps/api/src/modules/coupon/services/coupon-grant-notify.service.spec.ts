import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { CouponGrantNotifyService } from './coupon-grant-notify.service';

const FUTURE = new Date(Date.now() + 7 * 24 * 3600 * 1000);

function buildInput(overrides: Record<string, any> = {}) {
  return {
    grantId: 'g1',
    userId: 'u1',
    couponToken: 'tok123',
    templateName: '新人礼券',
    coverImage: 'images/x.png',
    expireAt: FUTURE,
    ...overrides,
  };
}

function buildDeps() {
  const prisma = {
    contact: { findFirst: vi.fn().mockResolvedValue(null) },
    conversationSession: { findFirst: vi.fn().mockResolvedValue(null) },
    user: { findUnique: vi.fn().mockResolvedValue(null) },
    couponGrant: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
  };
  const settings = { get: vi.fn((key: string) => '') };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('at'),
    uploadTempImage: vi.fn().mockResolvedValue({ media_id: 'm1' }),
    sendKfMessage: vi.fn().mockResolvedValue({ errcode: 0 }),
  };
  const wechat = { sendSubscribeMessage: vi.fn().mockResolvedValue({ ok: true }) };
  return { prisma, settings, wecomApi, wechat };
}

function buildService(deps: ReturnType<typeof buildDeps>) {
  return new CouponGrantNotifyService(
    deps.prisma as any,
    deps.settings as any,
    deps.wecomApi as any,
    deps.wechat as any,
  );
}

describe('CouponGrantNotifyService 双通道站外通知', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('KF 命中：48h 窗口内发小程序卡片 → 置 NOTIFIED（CLAIMED 竞态不覆盖）', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c1', externalUserId: 'wo1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    deps.settings.get.mockImplementation((key: string) => (key === 'MINIAPP_APPID' ? 'wxapp' : ''));
    const svc = buildService(deps);
    const hit = await svc.notifyGrant(buildInput());
    expect(hit).toBeUndefined();
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalledWith(
      'at',
      expect.objectContaining({
        touser: 'wo1',
        open_kfid: 'kf1',
        msgtype: 'miniprogram',
        miniprogram: expect.objectContaining({
          appid: 'wxapp',
          pagepath: 'pages/coupon/redeem.html?token=tok123',
        }),
      }),
    );
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'NOTIFIED', notifiedAt: expect.any(Date) },
    });
    // KF 命中即返回，不落订阅消息
    expect(deps.wechat.sendSubscribeMessage).not.toHaveBeenCalled();
  });

  it('无关联企微客户 → 降级订阅消息', async () => {
    const deps = buildDeps();
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'o1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    const svc = buildService(deps);
    await svc.notifyGrant(buildInput());
    expect(deps.wechat.sendSubscribeMessage).toHaveBeenCalledWith(
      'o1',
      'tmpl1',
      { thing1: { value: '新人礼券' }, time2: { value: expect.any(String) } },
      'pages/index',
    );
    expect(deps.prisma.couponGrant.updateMany).toHaveBeenCalledWith({
      where: { id: 'g1', touchStatus: { not: 'CLAIMED' } },
      data: { touchStatus: 'NOTIFIED', notifiedAt: expect.any(Date) },
    });
  });

  it('不在 48h 窗口 → 降级订阅消息', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c1', externalUserId: 'wo1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue(null);
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'o1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    const svc = buildService(deps);
    await svc.notifyGrant(buildInput());
    expect(deps.wecomApi.sendKfMessage).not.toHaveBeenCalled();
    expect(deps.wechat.sendSubscribeMessage).toHaveBeenCalled();
  });

  it('KF send_msg 失败 → 降级订阅消息', async () => {
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c1', externalUserId: 'wo1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'MINIAPP_APPID' ? 'wxapp' : key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    deps.wecomApi.sendKfMessage.mockResolvedValue({ errcode: 95018, errmsg: 'restricted' });
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'o1' });
    const svc = buildService(deps);
    await svc.notifyGrant(buildInput());
    expect(deps.wecomApi.sendKfMessage).toHaveBeenCalled();
    expect(deps.wechat.sendSubscribeMessage).toHaveBeenCalled();
  });

  it('订阅失败（43101 未授权）→ 留 PENDING 不置 NOTIFIED、不抛错', async () => {
    const deps = buildDeps();
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'o1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    deps.wechat.sendSubscribeMessage.mockResolvedValue({ ok: false, errcode: 43101 });
    const svc = buildService(deps);
    await expect(svc.notifyGrant(buildInput())).resolves.toBeUndefined();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('模板未配置（SUBSCRIBE_TMPL_COUPON 空）→ 整链路静默跳过，不查用户不发消息', async () => {
    const deps = buildDeps();
    const svc = buildService(deps);
    await expect(svc.notifyGrant(buildInput())).resolves.toBeUndefined();
    expect(deps.prisma.user.findUnique).not.toHaveBeenCalled();
    expect(deps.wechat.sendSubscribeMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('用户无 openid → 静默留 PENDING', async () => {
    const deps = buildDeps();
    deps.prisma.user.findUnique.mockResolvedValue({ openid: null });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    const svc = buildService(deps);
    await expect(svc.notifyGrant(buildInput())).resolves.toBeUndefined();
    expect(deps.wechat.sendSubscribeMessage).not.toHaveBeenCalled();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });

  it('thing1 超 20 字截断（微信模板字段上限）', async () => {
    const deps = buildDeps();
    deps.prisma.user.findUnique.mockResolvedValue({ openid: 'o1' });
    deps.settings.get.mockImplementation((key: string) =>
      key === 'SUBSCRIBE_TMPL_COUPON' ? 'tmpl1' : '',
    );
    const svc = buildService(deps);
    await svc.notifyGrant(
      buildInput({ templateName: '一二三四五六七八九十一二三四五六七八九十超长券名' }),
    );
    const data = deps.wechat.sendSubscribeMessage.mock.calls[0][2] as Record<
      string,
      { value: string }
    >;
    expect(data.thing1.value).toHaveLength(20);
  });

  it('全链路异常不外抛（降级红线）：封面拉取失败也静默返回', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    const deps = buildDeps();
    deps.prisma.contact.findFirst.mockResolvedValue({ id: 'c1', externalUserId: 'wo1' });
    deps.prisma.conversationSession.findFirst.mockResolvedValue({ openKfId: 'kf1' });
    deps.settings.get.mockImplementation((key: string) => (key === 'MINIAPP_APPID' ? 'wxapp' : ''));
    const svc = buildService(deps);
    await expect(svc.notifyGrant(buildInput())).resolves.toBeUndefined();
    expect(deps.prisma.couponGrant.updateMany).not.toHaveBeenCalled();
  });
});
