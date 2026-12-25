import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import {
  parseWelcomeCardConfig,
  type WelcomeCardConfig,
  type WelcomeCardKind,
} from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { SettingsService } from '../../settings/settings.service';
import { WecomApiService } from './wecom-api.service';
import { resolveCardCoverUrl } from '../../../shared/utils/wecom-card';
import { resolveServerUrl } from '../../../shared/utils/file-url';

/** 欢迎语发放结果（卡型分派后）：NONE=纯文本无卡；kind 非 NONE 而 card=null = 素材降级纯文本 */
export interface WelcomeBenefit {
  kind: WelcomeCardKind;
  /** 欢迎语小程序卡片；null=纯文本欢迎语（无卡/降级/上传失败） */
  card: { appid: string; title: string; picMediaId: string; page: string } | null;
  /** 文案自然提及的商品名（券福利商品或商品卡商品） */
  productName?: string;
}

/** SystemSetting key：全局默认卡型（JSON，同 WelcomeCardConfigSchema；缺失=沿用券策略现状）。
 *  代码私有 key：不走平台参数页（不进 settings-catalog），仅由活码列表「全局默认欢迎语」设置卡读写 */
export const WELCOME_DEFAULT_CARD_KEY = 'WELCOME_DEFAULT_CARD';

/** 欢迎语券卡默认标题前缀（存量口径，welcomeCard 未配置或 COUPON 无自定义标题时使用） */
const COUPON_CARD_DEFAULT_TITLE = '新客专享好礼';

const TOKEN_RETRY_LIMIT = 3;

/**
 * 加好友欢迎福利与卡型分派（F8 活码 × F13 营销策略钩子 × 全局默认兜底）：
 * 卡型解析——活码绑定优先（扫码添加读 welcomeCard）；无活码归因（扫销售名片/搜索等直加）
 * 读全局默认 SystemSetting WELCOME_DEFAULT_CARD。
 * 未配置一律沿用现状（存量口径）：活码有绑定策略 → 券卡（仅新客）、无 → 无卡；直加 → 无卡。
 * 显式配置（含 NONE）才覆盖；券卡发放资格与「新老客」相关（仅新客，isKnown 闸门），
 * 商品卡/纯文本为展示型卡片，新老客均生效（商品卡零成本，券是成本项才设新客门槛）。
 *
 * COUPON 走既有券链路零改动（策略解析、发券、上限、防双发、审计全在策略侧）；MYSELF 无
 * 全局默认福利策略（isWelcomeDefault），直加显式配 COUPON 无券源，patchSkip 降级。
 * 发放挂在 welcome-message 流程内（claim 之后调用）：欢迎语是券到达客户的唯一通道，
 * welcome_msg 场景未启用则整个欢迎流程（含福利）不执行；welcome_code 缺失（如删好友重加）
 * 整链路自然不发。兑换走既有 Coupon 链路（pages/coupon/redeem），与侧边栏人工发卡共用模板池。
 * 券 token 写 Contact.metadata.welcomeCouponToken；SKIPPED 原因写 metadata（patchSkip）。
 */
@Injectable()
export class WelcomeBenefitService {
  private readonly logger = new Logger(WelcomeBenefitService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly wecomApi: WecomApiService,
  ) {}

  /**
   * 发放加好友欢迎福利/组装卡片；不满足条件返回 null 或 kind=NONE（原因写 metadata）。
   * meta 由调用方持有引用：此处写回的 benefit 字段在后续 patchStatus 中一并保留。
   * 发放资格仅由 welcomeSentAt 幂等闸门与 isKnown（券链路）控制，与小程序绑定状态无关。
   */
  async issueForContact(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    /** OneID 归并等待窗口后判定：已绑定小程序 User = 老客（券链路跳过，仅新客发放） */
    isKnown: boolean;
  }): Promise<WelcomeBenefit | null> {
    const { corpId, contactId, meta, isKnown } = params;
    try {
      const plan = await this.resolveCardPlan(meta);
      if (plan.config) {
        switch (plan.config.kind) {
          case 'NONE':
            return { kind: 'NONE', card: null };
          case 'PRODUCT':
            return await this.issueProductCard({ corpId, contactId, meta, config: plan.config });
          case 'COUPON':
            return await this.issueCoupon({ corpId, contactId, meta, isKnown, plan });
        }
      }
      // 未配置沿用现状（存量口径，行为零变化）：直加常态静默；活码未绑策略为常态静默
      if (!plan.viaLiveCode) return null;
      if (!plan.liveCode?.welcomeStrategyId) return null;
      return await this.issueCoupon({ corpId, contactId, meta, isKnown, plan });
    } catch (err: any) {
      this.logger.warn(`欢迎福利发放异常（降级，不影响欢迎语）: ${err.message}`);
      return null;
    }
  }

  /**
   * 卡型解析：活码 welcomeCard / 全局 WELCOME_DEFAULT_CARD 显式配置优先；
   * 解析失败（坏 JSON/坏值）按未配置处理。liveCode 供券策略解析复用（state 来源审计 + 策略 id）。
   */
  private async resolveCardPlan(meta: Record<string, any>): Promise<{
    viaLiveCode: boolean;
    liveCode: { state: string; welcomeStrategyId: string | null } | null;
    config: WelcomeCardConfig | null;
  }> {
    if (meta.liveCodeId) {
      const liveCode = await this.prisma.liveCode.findUnique({
        where: { id: meta.liveCodeId },
        select: { state: true, welcomeStrategyId: true, welcomeCard: true },
      });
      return {
        viaLiveCode: true,
        liveCode: liveCode
          ? { state: liveCode.state, welcomeStrategyId: liveCode.welcomeStrategyId }
          : null,
        config: liveCode ? parseWelcomeCardConfig(liveCode.welcomeCard) : null,
      };
    }
    return {
      viaLiveCode: false,
      liveCode: null,
      config: parseWelcomeCardConfig(this.settings.get(WELCOME_DEFAULT_CARD_KEY)),
    };
  }

  /**
   * 券卡：既有链路（发券、上限、防双发、审计全在策略侧）。
   * 策略来源仅活码绑定（本线无全局默认福利策略）；未配置时活码未绑策略为常态静默（存量口径），
   * 显式 COUPON 未绑策略 patchSkip 记因（运营可见）。券是新客福利：isKnown 跳过（存量闸门）。
   */
  private async issueCoupon(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    isKnown: boolean;
    plan: Awaited<ReturnType<WelcomeBenefitService['resolveCardPlan']>>;
  }): Promise<WelcomeBenefit | null> {
    const { corpId, contactId, meta, isKnown, plan } = params;
    const explicit = Boolean(plan.config);

    if (!plan.viaLiveCode) {
      // 直加（全局默认 COUPON）：本线无全局默认福利策略来源，降级纯文本
      await this.patchSkip(contactId, meta, '券卡需活码绑定欢迎福利策略，直加暂不支持');
      return null;
    }
    if (!plan.liveCode?.welcomeStrategyId) {
      // 显式 COUPON 未绑策略 patchSkip 记因（运营可见）；未配置 = 常态静默（存量口径）
      if (explicit) {
        await this.patchSkip(contactId, meta, '券卡需绑定欢迎福利策略');
      }
      return null;
    }

    if (isKnown) {
      await this.patchSkip(contactId, meta, '老客户，仅新客发放');
      return null;
    }

    // 策略为福利配置源（F13）：仅 SUGGEST_COUPON 可挂欢迎流程——
    // GRANT_POINTS 硬约束挂 USER，加好友时点 OneID 未归并无 User 落点（admin 表单同此约束）
    const strategy = await this.prisma.marketingStrategy.findFirst({
      where: { id: plan.liveCode.welcomeStrategyId, status: 'ENABLED', deletedAt: null },
      include: {
        couponTemplate: {
          include: { product: { select: { name: true, coverImage: true, status: true } } },
        },
      },
    });
    if (!strategy) {
      await this.patchSkip(contactId, meta, '福利策略不存在或未启用');
      return null;
    }

    if (strategy.action !== 'SUGGEST_COUPON' || !strategy.couponTemplateId) {
      await this.patchSkip(contactId, meta, '欢迎福利暂仅支持兑换卡策略');
      return null;
    }

    const template = strategy.couponTemplate;
    if (!template || template.status !== 'ACTIVE' || template.deletedAt) {
      await this.patchSkip(contactId, meta, '福利模板不存在或未启用');
      return null;
    }
    if (!template.product || template.product.status !== 'ACTIVE') {
      await this.patchSkip(contactId, meta, '福利绑定商品已下架');
      return null;
    }
    if (template.totalCount != null) {
      const issued = await this.prisma.coupon.count({ where: { templateId: template.id } });
      if (issued >= template.totalCount) {
        await this.patchSkip(contactId, meta, '福利已达发放上限');
        return null;
      }
    }

    const coupon = await this.createWithRetry({
      templateId: template.id,
      contactId,
      expireAt: new Date(Date.now() + template.validDays * 24 * 60 * 60 * 1000),
      // 渠道自动发放无「发卡销售」：记 livecode:{state} 标记来源（该字段现无查询消费点，仅审计）
      issuedByMemberUserid: `livecode:${plan.liveCode?.state}`,
    });

    Object.assign(meta, {
      welcomeBenefitStatus: 'ISSUED',
      welcomeStrategyId: strategy.id,
      welcomeCouponId: coupon.id,
      welcomeCouponToken: coupon.token,
    });
    await this.prisma.contact
      .update({ where: { id: contactId }, data: { metadata: { ...meta } } })
      .catch((err: Error) =>
        this.logger.warn(`福利状态回写失败 contact=${contactId}: ${err.message}`),
      );
    this.logger.log(
      `欢迎福利发放: livecode=${plan.liveCode?.state} strategy=${strategy.name} template=${template.name} contact=${contactId} token=${coupon.token.slice(0, 8)}...`,
    );

    const productName = template.product?.name ?? template.name;
    const config = plan.config?.kind === 'COUPON' ? plan.config : null;
    return {
      kind: 'COUPON',
      productName,
      card: await this.buildCard(corpId, {
        title: config?.title ?? `${COUPON_CARD_DEFAULT_TITLE}：${productName || '新人福利'}`,
        coverImage: template.product?.coverImage,
        page: `pages/coupon/redeem.html?token=${coupon.token}`,
      }),
    };
  }

  /**
   * 商品卡：发放时校验商品存在且在售（缺失/下架 patchSkip 记因，降级纯文本）；
   * page 复用既有小程序卡参数链（pages/product/detail.html?slug=，企微要求 .html 后缀）
   */
  private async issueProductCard(params: {
    corpId: string;
    contactId: string;
    meta: Record<string, any>;
    config: WelcomeCardConfig;
  }): Promise<WelcomeBenefit> {
    const { corpId, contactId, meta, config } = params;
    try {
      const product = await this.prisma.product.findUnique({
        where: { id: config.productId! },
        select: {
          name: true,
          slug: true,
          coverImage: true,
          images: true,
          status: true,
          deletedAt: true,
        },
      });
      if (!product || product.status !== 'ACTIVE' || product.deletedAt) {
        await this.patchSkip(contactId, meta, '欢迎商品不存在或已下架');
        return { kind: 'NONE', card: null };
      }
      const card = await this.buildCard(corpId, {
        title: config.title || product.name,
        coverImage: product.coverImage ?? product.images[0] ?? null,
        page: `pages/product/detail.html?slug=${product.slug}`,
      });
      if (!card) return { kind: 'NONE', card: null };
      return { kind: 'PRODUCT', card, productName: product.name };
    } catch (err: any) {
      this.logger.warn(`商品卡组装异常（降级纯文本）: ${err.message}`);
      return { kind: 'NONE', card: null };
    }
  }

  /** 欢迎语小程序卡片：上传封面临时素材（失败降级 null → 纯文本欢迎语）；title 按企微 ≤64 字节截断 */
  private async buildCard(
    corpId: string,
    params: { title: string; coverImage?: string | null; page: string },
  ): Promise<WelcomeBenefit['card']> {
    try {
      const appid = this.settings.get('MINIAPP_APPID') ?? '';
      if (!appid) {
        this.logger.warn('未配置 MINIAPP_APPID，欢迎卡降级纯文本');
        return null;
      }
      const coverUrl = resolveCardCoverUrl(
        params.coverImage ?? null,
        resolveServerUrl(this.settings),
      );
      const resp = await fetch(coverUrl);
      if (!resp.ok) throw new Error(`封面图拉取失败 HTTP ${resp.status}`);
      const buffer = Buffer.from(await resp.arrayBuffer());

      const secret = this.settings.get('WX_WORK_SIDEBAR_SECRET') ?? '';
      const accessToken = await this.wecomApi.getAccessToken(corpId, secret);
      const { media_id: picMediaId } = await this.wecomApi.uploadTempImage(
        accessToken,
        buffer,
        'welcome-card.png',
      );
      return {
        appid,
        title: truncateUtf8Bytes(params.title, 64),
        picMediaId,
        page: params.page,
      };
    } catch (err: any) {
      this.logger.warn(`欢迎卡片组装失败（降级纯文本）: ${err.message}`);
      return null;
    }
  }

  private async patchSkip(
    contactId: string,
    meta: Record<string, any>,
    reason: string,
  ): Promise<void> {
    Object.assign(meta, { welcomeBenefitStatus: 'SKIPPED', welcomeBenefitSkipReason: reason });
    await this.prisma.contact
      .update({ where: { id: contactId }, data: { metadata: { ...meta } } })
      .catch((err: Error) =>
        this.logger.warn(`福利跳过状态回写失败 contact=${contactId}: ${err.message}`),
      );
  }

  /** token 唯一冲突时重新生成重试（镜像 SidebarCouponService 模式） */
  private async createWithRetry(data: {
    templateId: string;
    contactId: string;
    expireAt: Date;
    issuedByMemberUserid: string;
  }) {
    let lastErr: unknown;
    for (let i = 0; i < TOKEN_RETRY_LIMIT; i++) {
      try {
        return await this.prisma.coupon.create({
          data: { ...data, token: randomBytes(16).toString('hex') },
        });
      } catch (e: any) {
        // P2002: unique constraint（token 撞车，重试）
        if (e?.code === 'P2002') {
          lastErr = e;
          continue;
        }
        throw e;
      }
    }
    throw lastErr;
  }
}

/** 企微卡标题 ≤64 字节（UTF-8）；按字节预算截断，不劈开多字节字符 */
export function truncateUtf8Bytes(input: string, maxBytes: number): string {
  if (Buffer.byteLength(input, 'utf8') <= maxBytes) return input;
  let out = '';
  let used = 0;
  for (const ch of input) {
    const b = Buffer.byteLength(ch, 'utf8');
    if (used + b > maxBytes) break;
    out += ch;
    used += b;
  }
  return out;
}
