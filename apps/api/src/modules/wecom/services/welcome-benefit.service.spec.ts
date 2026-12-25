import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  truncateUtf8Bytes,
  WELCOME_DEFAULT_CARD_KEY,
  WelcomeBenefitService,
} from './welcome-benefit.service';

const ACTIVE_TEMPLATE = {
  id: 'tpl1',
  name: '焕新礼遇',
  status: 'ACTIVE',
  deletedAt: null,
  totalCount: null,
  validDays: 7,
  product: { name: '润透保湿套组', coverImage: 'images/x.jpg', status: 'ACTIVE' },
};

/** 默认策略：SUGGEST_COUPON + 绑 ACTIVE_TEMPLATE（欢迎福利合法形态） */
const COUPON_STRATEGY = {
  id: 'strat1',
  name: '包裹卡新客礼',
  status: 'ENABLED',
  deletedAt: null,
  action: 'SUGGEST_COUPON',
  couponTemplateId: 'tpl1',
  couponTemplate: ACTIVE_TEMPLATE,
};

/** 在售商品（商品卡默认取到） */
const ACTIVE_PRODUCT = {
  id: 'p1',
  name: '焕能精华',
  slug: 'huanneng-jinghua',
  coverImage: 'images/p.jpg',
  images: ['images/p2.jpg'],
  status: 'ACTIVE',
  deletedAt: null,
};

function buildDeps(overrides: Record<string, any> = {}) {
  const meta = { ...(overrides.meta ?? { liveCodeId: 'lc1' }) };
  const prisma = {
    liveCode: {
      // 显式传 null = 活码行已删；?? 会把 null 换回默认值，必须按键存在性判断
      findUnique: vi.fn().mockResolvedValue(
        'liveCode' in overrides
          ? overrides.liveCode
          : {
              state: 'lf-package',
              welcomeStrategyId: 'strat1',
              welcomeCard: 'welcomeCard' in overrides ? overrides.welcomeCard : null,
            },
      ),
    },
    marketingStrategy: {
      // 显式传 null = 策略停用；?? 会把 null 换回默认值，必须按键存在性判断
      findFirst: vi
        .fn()
        .mockResolvedValue('strategy' in overrides ? overrides.strategy : COUPON_STRATEGY),
    },
    product: {
      // 显式传 null = 商品不存在
      findUnique: vi
        .fn()
        .mockResolvedValue('product' in overrides ? overrides.product : ACTIVE_PRODUCT),
    },
    coupon: {
      count: vi.fn().mockResolvedValue(overrides.issuedCount ?? 0),
      create: overrides.couponCreate ?? vi.fn().mockResolvedValue({ id: 'cpn1', token: 'tok123' }),
    },
    contact: {
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const settings = {
    get: vi.fn(
      (key: string) =>
        overrides.settings?.[key] ??
        (
          {
            MINIAPP_APPID: 'wx123',
            WX_WORK_SIDEBAR_SECRET: 'sec',
            SERVER_URL: 'https://api.x.com',
          } as Record<string, string>
        )[key],
    ),
  };
  const wecomApi = {
    getAccessToken: vi.fn().mockResolvedValue('tk'),
    uploadTempImage: overrides.uploadTempImage ?? vi.fn().mockResolvedValue({ media_id: 'MEDIA' }),
  };
  return { prisma, settings, wecomApi, meta };
}

function createService(deps: ReturnType<typeof buildDeps>) {
  return new WelcomeBenefitService(deps.prisma as any, deps.settings as any, deps.wecomApi as any);
}

/** stub 全局 fetch（封面图拉取） */
function stubFetch(ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({ ok, arrayBuffer: async () => new ArrayBuffer(8) });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('WelcomeBenefitService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // ─── 未配置卡型：存量口径，行为零变化 ───

  it('未配置 + 无活码归因（无 liveCodeId）→ null 且不查活码', async () => {
    const deps = buildDeps({ meta: {} });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
  });

  it('未配置 + 活码未绑券 → null（常态静默）', async () => {
    const deps = buildDeps({
      liveCode: { state: 'kf', welcomeStrategyId: null, welcomeCard: null },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
  });

  it('未配置 + 老客（isKnown）→ SKIPPED 不发券（存量：仅新客发放）', async () => {
    const deps = buildDeps({});
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: true,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitStatus: 'SKIPPED',
            welcomeBenefitSkipReason: '老客户，仅新客发放',
          }),
        }),
      }),
    );
  });

  it('未配置 + 策略停用 → SKIPPED', async () => {
    const deps = buildDeps({ strategy: null });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({ welcomeBenefitStatus: 'SKIPPED' }),
        }),
      }),
    );
  });

  it('未配置 + 积分策略（GRANT_POINTS）→ SKIPPED（新客无 User 落点）', async () => {
    const deps = buildDeps({
      strategy: {
        ...COUPON_STRATEGY,
        action: 'GRANT_POINTS',
        couponTemplate: null,
        couponTemplateId: null,
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitSkipReason: '欢迎福利暂仅支持兑换卡策略',
          }),
        }),
      }),
    );
  });

  it('未配置 + 模板停用 → SKIPPED', async () => {
    const deps = buildDeps({
      strategy: {
        ...COUPON_STRATEGY,
        couponTemplate: { ...ACTIVE_TEMPLATE, status: 'ARCHIVED' },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('未配置 + 券绑定商品下架 → SKIPPED', async () => {
    const deps = buildDeps({
      strategy: {
        ...COUPON_STRATEGY,
        couponTemplate: {
          ...ACTIVE_TEMPLATE,
          product: { ...ACTIVE_TEMPLATE.product, status: 'DRAFT' },
        },
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('未配置 + 发放上限已满 → SKIPPED', async () => {
    const deps = buildDeps({
      strategy: { ...COUPON_STRATEGY, couponTemplate: { ...ACTIVE_TEMPLATE, totalCount: 50 } },
      issuedCount: 50,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('未配置 + 新客绑券 → 发券 + meta ISSUED/token + 券卡带 token 直达页（存量标题不变）', async () => {
    const fetchMock = stubFetch();
    const deps = buildDeps({});
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(deps.prisma.coupon.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          templateId: 'tpl1',
          contactId: 'c1',
          issuedByMemberUserid: 'livecode:lf-package',
        }),
      }),
    );
    expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
    expect(deps.meta.welcomeCouponToken).toBe('tok123');
    expect(result?.kind).toBe('COUPON');
    expect(result?.productName).toBe('润透保湿套组');
    expect(result?.card?.page).toContain('token=tok123');
    expect(result?.card?.title).toBe('新客专享好礼：润透保湿套组');
    expect(result?.card?.picMediaId).toBe('MEDIA');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.x.com/images/x.jpg');
  });

  it('未配置 + 封面/素材上传失败 → 券照发，卡片降级 null（纯文本欢迎语）', async () => {
    stubFetch(false);
    const deps = buildDeps({});
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result?.kind).toBe('COUPON');
    expect(result?.card).toBeNull();
    expect(deps.meta.welcomeBenefitStatus).toBe('ISSUED');
  });

  it('token 唯一冲突 → 重试后再发放（P2002 镜像 SidebarCouponService）', async () => {
    stubFetch();
    let calls = 0;
    const deps = buildDeps({
      couponCreate: vi.fn().mockImplementation(async () => {
        calls += 1;
        if (calls === 1) {
          const err: any = new Error('dup');
          err.code = 'P2002';
          throw err;
        }
        return { id: 'cpn1', token: 'tok456' };
      }),
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result?.productName).toBe('润透保湿套组');
    expect(deps.prisma.coupon.create).toHaveBeenCalledTimes(2);
  });

  it('活码行已删（welcomeCard 坏不了，查无行）→ 沿用现状静默 null', async () => {
    const deps = buildDeps({ liveCode: null });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
  });

  it('活码 welcomeCard 坏 JSON → 按未配置沿用现状（发券卡）', async () => {
    stubFetch();
    const deps = buildDeps({ welcomeCard: 'not-json' });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result?.kind).toBe('COUPON');
    expect(deps.prisma.coupon.create).toHaveBeenCalled();
  });

  it('福利流程异常 → 吞掉返回 null（不阻断欢迎语）', async () => {
    const deps = buildDeps({});
    (deps.prisma.liveCode.findUnique as any).mockRejectedValue(new Error('db down'));
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
  });

  // ─── 显式卡型：NONE ───

  it('活码显式 NONE → 纯文本（不发券不查策略，覆盖绑券现状）', async () => {
    const deps = buildDeps({ welcomeCard: { kind: 'NONE' } });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).not.toHaveBeenCalled();
  });

  it('直加 + 全局默认 NONE → 纯文本', async () => {
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"NONE"}' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
  });

  // ─── 显式卡型：PRODUCT ───

  it('活码显式 PRODUCT + 商品在售 → 商品卡 page 直指详情页（slug 链）', async () => {
    stubFetch();
    const deps = buildDeps({
      welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      liveCode: {
        state: 'lf-package',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      },
      strategy: null,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result?.kind).toBe('PRODUCT');
    expect(result?.productName).toBe('焕能精华');
    expect(result?.card?.title).toBe('焕能精华');
    expect(result?.card?.page).toBe('pages/product/detail.html?slug=huanneng-jinghua');
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('活码显式 PRODUCT + 自定义标题 → 卡片用自定义标题', async () => {
    stubFetch();
    const deps = buildDeps({
      welcomeCard: { kind: 'PRODUCT', productId: 'p1', title: '开学季焕新好物' },
      liveCode: {
        state: 'lf-package',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1', title: '开学季焕新好物' },
      },
      strategy: null,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result?.card?.title).toBe('开学季焕新好物');
  });

  it('活码显式 PRODUCT + 商品下架 → patchSkip 降级纯文本', async () => {
    const deps = buildDeps({
      welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      liveCode: {
        state: 'lf-package',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      },
      strategy: null,
      product: { ...ACTIVE_PRODUCT, status: 'DRAFT' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitSkipReason: '欢迎商品不存在或已下架',
          }),
        }),
      }),
    );
  });

  it('活码显式 PRODUCT + 商品已删 → 降级纯文本', async () => {
    const deps = buildDeps({
      welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      liveCode: {
        state: 'lf-package',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      },
      strategy: null,
      product: null,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toEqual({ kind: 'NONE', card: null });
  });

  it('老客 + 显式 PRODUCT → 商品卡照发（展示型卡片不设新客门槛，券才设）', async () => {
    stubFetch();
    const deps = buildDeps({
      welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      liveCode: {
        state: 'lf-package',
        welcomeStrategyId: null,
        welcomeCard: { kind: 'PRODUCT', productId: 'p1' },
      },
      strategy: null,
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: true,
    });
    expect(result?.kind).toBe('PRODUCT');
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('直加 + 全局默认 PRODUCT → 商品卡（老客同样生效）', async () => {
    stubFetch();
    const deps = buildDeps({
      meta: {},
      settings: {
        [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"PRODUCT","productId":"p1"}',
      },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: true,
    });
    expect(result?.kind).toBe('PRODUCT');
    expect(result?.card?.page).toContain('slug=huanneng-jinghua');
  });

  // ─── 显式卡型：COUPON ───

  it('活码显式 COUPON + 绑券 + 自定义标题 → 既有券链路 + 卡片自定义标题', async () => {
    stubFetch();
    const deps = buildDeps({
      welcomeCard: { kind: 'COUPON', title: '新人专属见面礼' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result?.kind).toBe('COUPON');
    expect(result?.card?.title).toBe('新人专属见面礼');
    expect(result?.card?.page).toContain('token=tok123');
    expect(deps.prisma.coupon.create).toHaveBeenCalled();
  });

  it('活码显式 COUPON 未绑策略 → SKIPPED 记因（显式配置运营可见）', async () => {
    const deps = buildDeps({
      welcomeCard: { kind: 'COUPON' },
      liveCode: { state: 'lf-package', welcomeStrategyId: null, welcomeCard: { kind: 'COUPON' } },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.marketingStrategy.findFirst).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitSkipReason: '券卡需绑定欢迎福利策略',
          }),
        }),
      }),
    );
  });

  it('直加 + 全局默认 COUPON → SKIPPED（本线无全局默认福利策略来源）', async () => {
    const deps = buildDeps({
      meta: {},
      settings: { [WELCOME_DEFAULT_CARD_KEY]: '{"kind":"COUPON"}' },
    });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: false,
    });
    expect(result).toBeNull();
    expect(deps.prisma.liveCode.findUnique).not.toHaveBeenCalled();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitSkipReason: '券卡需活码绑定欢迎福利策略，直加暂不支持',
          }),
        }),
      }),
    );
  });

  it('老客 + 显式 COUPON → SKIPPED（券是新客福利，闸门仍在）', async () => {
    const deps = buildDeps({ welcomeCard: { kind: 'COUPON' } });
    const result = await createService(deps).issueForContact({
      corpId: 'corp',
      contactId: 'c1',
      meta: deps.meta,
      isKnown: true,
    });
    expect(result).toBeNull();
    expect(deps.prisma.coupon.create).not.toHaveBeenCalled();
    expect(deps.prisma.contact.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            welcomeBenefitSkipReason: '老客户，仅新客发放',
          }),
        }),
      }),
    );
  });

  // ─── 标题截断 ───

  it('truncateUtf8Bytes：超 64 字节按字节预算截断且不劈开多字节字符', () => {
    const long = '促'.repeat(40); // 每字 3 字节 → 120 字节
    const out = truncateUtf8Bytes(long, 64);
    expect(Buffer.byteLength(out, 'utf8')).toBeLessThanOrEqual(64);
    expect(out.length).toBe(21); // 21×3=63 ≤ 64
    expect(truncateUtf8Bytes('短标题', 64)).toBe('短标题');
  });
});
