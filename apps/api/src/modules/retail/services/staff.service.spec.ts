import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffService } from './staff.service';

/**
 * 员工端身份 D2 兜底单元测试（mock Prisma/设置/微信）：
 * - 邀请码绑定微信（开发环境 devOpenid 回退）
 * - 过期/已用邀请码拒绝；同一微信不能绑定两个员工
 * - 微信登录与员工 JWT 校验（type=employee）
 */
function makeService(overrides: { wxConfigured?: boolean } = {}) {
  const invites = new Map<string, any>();
  const employees = new Map<string, any>();

  const employee = {
    id: 'emp1',
    name: '小王',
    title: '店员',
    storeId: 'shop1',
    isActive: true,
    boundAt: null as Date | null,
    wechatOpenid: null as string | null,
    store: { id: 'shop1', name: '测试店', type: 'SHOP', status: 'ACTIVE' },
  };
  employees.set(employee.id, employee);
  invites.set('ABCD2345', {
    id: 'inv1',
    code: 'ABCD2345',
    employeeId: 'emp1',
    storeId: 'shop1',
    expiresAt: new Date(Date.now() + 3600_000),
    usedAt: null,
    employee: { id: 'emp1', isActive: true, wechatOpenid: null, name: '小王' },
  });

  const prisma: any = {
    staffInvite: {
      findUnique: vi.fn(async ({ where }: any) => (where.code ? invites.get(where.code) : null)),
      update: vi.fn(async ({ where, data }: any) => {
        const inv = invites.get(where.id) ?? [...invites.values()].find((i) => i.id === where.id);
        Object.assign(inv, data);
        return inv;
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async ({ data }: any) => ({ id: 'inv2', ...data })),
    },
    employee: {
      findUnique: vi.fn(async ({ where, select }: any) => {
        if (where.id) {
          const e = employees.get(where.id);
          if (!e) return null;
          return select ? e : { ...e, ...e.store };
        }
        if (where.wechatOpenid) {
          for (const e of employees.values()) {
            if (e.wechatOpenid === where.wechatOpenid) return e;
          }
          return null;
        }
        return null;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const e = employees.get(where.id);
        Object.assign(e, data);
        return { ...e, store: e.store, wechatOpenid: e.wechatOpenid };
      }),
    },
    $transaction: vi.fn(async (fn: any) => fn(prisma)),
  };

  const settings = {
    get: vi.fn((key: string) =>
      overrides.wxConfigured
        ? key === 'WX_APP_ID'
          ? 'wx-app'
          : key === 'WX_APP_SECRET'
            ? 'wx-secret'
            : undefined
        : undefined,
    ),
  };
  const wechatService = {
    code2Session: vi.fn(async (code: string) => ({ openid: `openid-${code}` })),
  };

  const service = new StaffService(prisma, settings as any, wechatService as any);
  return { service, prisma, wechatService, invites, employees };
}

describe('StaffService（D2 邀请码 + 微信绑定）', () => {
  beforeEach(() => {
    delete process.env.JWT_SECRET;
    process.env.NODE_ENV = 'test';
  });

  it('邀请码 + devOpenid 绑定成功并签发员工令牌，令牌可校验', async () => {
    const { service } = makeService();
    const result = await service.redeemInvite({ code: ' abcd2345 ', devOpenid: 'dev-1' });
    expect(result.bound).toBe(true);
    expect(result.employee.employeeId).toBe('emp1');
    expect(result.employee.storeId).toBe('shop1');

    const principal = await service.verifyToken(result.token);
    expect(principal.employeeId).toBe('emp1');

    const login = await service.login({ devOpenid: 'dev-1' });
    expect(login.token).toBeTruthy();
  });

  it('过期/已用邀请码被拒绝', async () => {
    const { service, invites } = makeService();
    invites.get('ABCD2345').expiresAt = new Date(Date.now() - 1000);
    await expect(service.redeemInvite({ code: 'ABCD2345', devOpenid: 'x' })).rejects.toThrow(
      '已过期',
    );
    invites.get('ABCD2345').expiresAt = new Date(Date.now() + 3600_000);
    invites.get('ABCD2345').usedAt = new Date();
    await expect(service.redeemInvite({ code: 'ABCD2345', devOpenid: 'x' })).rejects.toThrow(
      '已使用',
    );
    await expect(service.redeemInvite({ code: 'NOPE0000', devOpenid: 'x' })).rejects.toThrow(
      '无效',
    );
  });

  it('同一微信不能绑定其他员工；未绑定微信不能登录', async () => {
    const { service, employees } = makeService();
    employees.set('emp2', { ...employees.get('emp1'), id: 'emp2', wechatOpenid: 'dev:taken' });
    await expect(service.redeemInvite({ code: 'ABCD2345', devOpenid: 'taken' })).rejects.toThrow(
      '已绑定其他员工',
    );
    await expect(service.login({ devOpenid: 'nobody' })).rejects.toThrow('尚未绑定');
  });

  it('配置微信 AppID 后走 code2Session；生产未配置时拒绝 devOpenid', async () => {
    const { service, wechatService } = makeService({ wxConfigured: true });
    await expect(service.redeemInvite({ code: 'ABCD2345', wxCode: 'code1' })).resolves.toBeTruthy();
    expect(wechatService.code2Session).toHaveBeenCalledWith('code1');

    const devOnly = makeService();
    process.env.NODE_ENV = 'production';
    await expect(
      devOnly.service.redeemInvite({ code: 'ABCD2345', devOpenid: 'dev-1' }),
    ).rejects.toThrow('未配置小程序 AppID/Secret');
  });

  it('伪造或管理员类型令牌被拒绝', async () => {
    const { service } = makeService();
    const jwt = (await import('jsonwebtoken')).default;
    const { JWT_DEV_FALLBACK_SECRET } = await import('../../../shared/jwt-fallback');
    const secret = process.env.JWT_SECRET || JWT_DEV_FALLBACK_SECRET;
    const badType = jwt.sign({ sub: 'emp1', type: 'admin' }, secret);
    await expect(service.verifyToken(badType)).rejects.toThrow('无效的员工端令牌');
    await expect(service.verifyToken('garbage')).rejects.toThrow('登录已失效');
  });
});
