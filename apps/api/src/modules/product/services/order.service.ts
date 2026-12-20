import { Injectable, Logger, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '@myself/database';
import { BaseService } from '../../../common/base.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderNoService } from '../../../common/order-no.service';
import { PointsService } from '../../points/services/points.service';
import { WechatService } from '../../wechat/wechat.service';
import { CustomerProfileService } from '../../customer-profile/services/customer-profile.service';
import { EventService } from '../../event/services/event.service';
import { UserReminderService } from '../../service-desk/services/user-reminder.service';
import { StockService } from '../../retail/services/stock.service';
import { AdvisorAssignService } from '../../employee/services/advisor-assign.service';
import { RetailFollowUpService } from '../../retail/services/follow-up.service';

/** 待支付订单有效期（毫秒）；积分换购单建单时固化到 expireAt（gift.service 引用） */
export const ORDER_EXPIRE_MS = 2 * 60 * 60 * 1000;

/** 多商品合单的商品种数上限（与 shared CreateOrder/CreateMiniappOrderSchema max 对齐） */
export const MAX_ORDER_ITEMS = 10;

/** 单商品数量上限（与 shared OrderItemInputSchema max 对齐） */
const MAX_ITEM_QUANTITY = 99;

/** 收货人手机号打码：保留前 3 位与后 4 位（微信要求掩码传输，最后 4 位不能打） */
function maskPhone(phone: string): string {
  return phone.length >= 8 ? `${phone.slice(0, 3)}****${phone.slice(-4)}` : '****';
}

/** 上报失败的错误文案截断长度（入库字段 wechat_shipping_error） */
const SHIP_ERROR_MAX_LEN = 500;

@Injectable()
export class OrderService extends BaseService<'order'> {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    prisma: PrismaService,
    private readonly orderNoService: OrderNoService,
    private readonly pointsService: PointsService,
    private readonly wechatService: WechatService,
    private readonly customerProfileService: CustomerProfileService,
    private readonly eventService: EventService,
    private readonly userReminder: UserReminderService,
    private readonly stockService: StockService,
    @Optional()
    private readonly advisorAssignService?: AdvisorAssignService,
    @Optional()
    private readonly retailFollowUpService?: RetailFollowUpService,
  ) {
    super(prisma, 'order');
  }

  /**
   * M4 支付即连接（自制数据部分）：订单已支付且扫码开单人有销售员工时，
   * 把顾客专属顾问指向卖方（已有归属保持不变）。best-effort，失败不阻断支付。
   */
  private async linkAdvisorToSeller(order: {
    id: string;
    orderNo: string;
    userId: string | null;
    contactId: string | null;
    salesEmployeeId: string | null;
  }): Promise<void> {
    if (!this.advisorAssignService || !order.salesEmployeeId) return;
    if (!order.userId && !order.contactId) return;
    try {
      await this.advisorAssignService.assignBySeller({
        employeeId: order.salesEmployeeId,
        userId: order.userId,
        contactId: order.contactId,
        orderId: order.id,
        orderNo: order.orderNo,
      });
    } catch (err: any) {
      this.logger.warn(`顾问指向卖方失败（不影响支付）order=${order.orderNo}: ${err?.message}`);
    }
  }

  /** 统一事件流打点（vision §4.3）：best-effort、EventService.emit 内部永不抛出，fire-and-forget */
  private emitTradeEvent(
    type:
      | 'trade.order_created'
      | 'trade.order_paid'
      | 'trade.order_refunded'
      | 'trade.order_cancelled',
    order: {
      id: string;
      orderNo: string;
      totalAmountFen: number;
      contactId: string | null;
      userId: string | null;
      source: string;
    },
    extra?: {
      dedupeKey?: string;
      occurredAt?: Date;
      reason?: string;
      items?: { productId: string; qty: number }[];
    },
  ): void {
    void this.eventService.emit({
      type,
      source: order.source === 'KF_SESSION' ? 'kf' : 'mall',
      contactId: order.contactId ?? undefined,
      userId: order.userId ?? undefined,
      dedupeKey: extra?.dedupeKey,
      occurredAt: extra?.occurredAt,
      payload: {
        orderId: order.id,
        orderNo: order.orderNo,
        amountFen: order.totalAmountFen,
        ...(extra?.reason ? { reason: extra.reason } : {}),
        ...(extra?.items ? { items: extra.items.slice(0, 20) } : {}),
      },
    });
  }

  /**
   * 明细归一化：以 (productId, skuId) 为合并键（同款不同色码各自成行），
   * clamp 数量 [1,99]、SKU 行数 [1,10]，快照价格。
   *
   * 服装商品（存在非占位 SKU）必须显式给 skuId；存量非服装商品（只有占位 SKU）
   * 继续按商品级下单，不跟踪库存。KF/POS 链路没有选码能力，M1 对服装商品直接拒绝，
   * 绝不静默落到占位 SKU 扣减。
   * requireActive=true 时校验商品 ACTIVE 且未删（小程序/收银台）；KF 逼单路径不校验（既有行为）。
   */
  private async resolveOrderLines(
    inputs: { productId: string; skuId?: string; quantity?: number }[],
    opts: { requireActive: boolean },
  ): Promise<
    {
      product: { id: string; name: string; slug: string; priceFen: number };
      sku: {
        id: string;
        skuCode: string;
        color: string;
        size: string;
        priceFen: number | null;
      } | null;
      unitPriceFen: number;
      quantity: number;
    }[]
  > {
    if (!inputs.length) throw new Error('请选择商品');

    // 先按原始标识合并（skuId 优先；同款不同色码不合并）
    const merged = new Map<string, { productId: string; skuId?: string; quantity: number }>();
    for (const item of inputs.slice(0, MAX_ORDER_ITEMS)) {
      const quantity = Math.min(MAX_ITEM_QUANTITY, Math.max(1, Math.trunc(item.quantity ?? 1)));
      const key = item.skuId ? `sku:${item.skuId}` : `product:${item.productId}`;
      const existing = merged.get(key);
      if (existing) {
        existing.quantity = Math.min(MAX_ITEM_QUANTITY, existing.quantity + quantity);
      } else {
        merged.set(key, { productId: item.productId, skuId: item.skuId, quantity });
      }
    }

    // id 优先、slug 兜底（沿用 LLM 推荐链路传 slug 的既有语义）
    const productKeys = [...new Set([...merged.values()].map((v) => v.productId))];
    const products = await this.prisma.product.findMany({
      where: { OR: [{ id: { in: productKeys } }, { slug: { in: productKeys } }] },
      select: { id: true, name: true, slug: true, priceFen: true, status: true, deletedAt: true },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    const bySlug = new Map(products.map((p) => [p.slug, p]));
    const productIds = [...new Set(products.map((p) => p.id))];

    const skuIds = [
      ...new Set([...merged.values()].map((v) => v.skuId).filter(Boolean)),
    ] as string[];
    const skus = skuIds.length
      ? await this.prisma.productSku.findMany({
          where: { id: { in: skuIds } },
          select: {
            id: true,
            productId: true,
            skuCode: true,
            color: true,
            size: true,
            priceFen: true,
            status: true,
            deletedAt: true,
            isPlaceholder: true,
          },
        })
      : [];
    const skuById = new Map(skus.map((s) => [s.id, s]));

    // 服装商品判定：存在未删除的非占位 SKU（不论上下架），必须选码
    const realSkuRows = productIds.length
      ? await this.prisma.productSku.findMany({
          where: { productId: { in: productIds }, isPlaceholder: false, deletedAt: null },
          select: { productId: true },
        })
      : [];
    const hasRealSku = new Set(realSkuRows.map((s) => s.productId));

    const lines: {
      product: { id: string; name: string; slug: string; priceFen: number };
      sku: {
        id: string;
        skuCode: string;
        color: string;
        size: string;
        priceFen: number | null;
      } | null;
      unitPriceFen: number;
      quantity: number;
    }[] = [];

    for (const entry of merged.values()) {
      const product = byId.get(entry.productId) ?? bySlug.get(entry.productId);
      if (!product) throw new Error('Product not found');
      if (opts.requireActive && (product.status !== 'ACTIVE' || product.deletedAt)) {
        throw new Error('Product not found or not active');
      }

      let sku: {
        id: string;
        skuCode: string;
        color: string;
        size: string;
        priceFen: number | null;
      } | null = null;
      if (entry.skuId) {
        const found = skuById.get(entry.skuId);
        if (
          !found ||
          found.productId !== product.id ||
          found.status !== 'ACTIVE' ||
          found.deletedAt ||
          found.isPlaceholder
        ) {
          throw new Error('商品规格不存在或已下架');
        }
        sku = found;
      } else if (hasRealSku.has(product.id)) {
        throw new Error('该商品有多个颜色/尺码，请选择规格后下单');
      }

      const unitPriceFen = sku?.priceFen ?? product.priceFen;
      const lineKey = sku?.id ?? product.id;
      const existing = lines.find((l) => (l.sku?.id ?? l.product.id) === lineKey);
      if (existing) {
        existing.quantity = Math.min(MAX_ITEM_QUANTITY, existing.quantity + entry.quantity);
      } else {
        lines.push({ product, sku, unitPriceFen, quantity: entry.quantity });
      }
    }
    if (lines.length > MAX_ORDER_ITEMS) throw new Error(`商品种数最多 ${MAX_ORDER_ITEMS} 种`);
    return lines;
  }

  /** 订单明细落库形状：SKU id + 色码快照（SKU 后续改名/停用不影响历史单） */
  private toOrderItemData(
    orderId: string,
    line: {
      product: { id: string };
      sku: { id: string; skuCode: string; color: string; size: string } | null;
      unitPriceFen: number;
      quantity: number;
    },
  ) {
    return {
      orderId,
      productId: line.product.id,
      skuId: line.sku?.id,
      skuCodeSnapshot: line.sku?.skuCode,
      skuColorSnapshot: line.sku?.color,
      skuSizeSnapshot: line.sku?.size,
      quantity: line.quantity,
      unitPriceFen: line.unitPriceFen,
      totalAmountFen: line.unitPriceFen * line.quantity,
    };
  }

  /**
   * 客服会话建单（AI 逼单/打包工具调用）：关联 Contact 与会话。
   * 支持多商品明细（items）；单商品入参（productId）自动归一化为单条明细。
   */
  async createOrder(data: {
    contactId: string;
    productId?: string;
    items?: { productId: string; skuId?: string; quantity?: number }[];
    sessionId?: string;
    quantity?: number;
    metadata?: any;
    userId?: string;
  }) {
    const inputs = data.items?.length
      ? data.items
      : [{ productId: data.productId as string, quantity: data.quantity }];
    const lines = await this.resolveOrderLines(inputs, { requireActive: false });
    const orderNo = await this.orderNoService.generate();
    const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);

    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'KF_SESSION',
          contactId: data.contactId,
          // 冗余字段写首商品（旧消费方兜底）；quantity=总件数；金额权威 = Σ items
          productId: lines[0].product.id,
          sessionId: data.sessionId,
          quantity: totalQuantity,
          unitPriceFen: lines[0].unitPriceFen,
          totalAmountFen: lines.reduce((sum, l) => sum + l.unitPriceFen * l.quantity, 0),
          status: 'PENDING',
          expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
          metadata: data.metadata,
          createdById: data.userId,
        },
      });
      await tx.orderItem.createMany({
        data: lines.map((l) => this.toOrderItemData(order.id, l)),
      });
    });

    const created = await this.model.findUnique({
      where: { orderNo },
      include: {
        product: true,
        contact: true,
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
            sku: { select: { skuCode: true, color: true, size: true } },
          },
        },
      },
    });
    if (created) {
      this.emitTradeEvent('trade.order_created', created, {
        items: created.items.map((i) => ({ productId: i.productId, qty: i.quantity })),
      });
    }
    return created;
  }

  /**
   * 小程序商城下单：地址快照 + 支付截止时间。
   * 支持多商品明细（items，购物车结算）；单商品入参（productId）自动归一化。
   */
  async createMiniappOrder(data: {
    userId: string;
    productId?: string;
    quantity?: number;
    items?: { productId: string; skuId?: string; quantity?: number }[];
    addressId: string;
  }) {
    const inputs = data.items?.length
      ? data.items
      : [{ productId: data.productId as string, quantity: data.quantity }];
    const lines = await this.resolveOrderLines(inputs, { requireActive: true });

    const address = await this.prisma.address.findFirst({
      where: { id: data.addressId, userId: data.userId, deletedAt: null },
    });
    if (!address) throw new Error('收货地址不存在');

    const orderNo = await this.orderNoService.generate();
    const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);

    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'MINIAPP',
          userId: data.userId,
          productId: lines[0].product.id,
          quantity: totalQuantity,
          unitPriceFen: lines[0].unitPriceFen,
          totalAmountFen: lines.reduce((sum, l) => sum + l.unitPriceFen * l.quantity, 0),
          status: 'PENDING',
          addressSnapshot: {
            receiver: address.receiver,
            phone: address.phone,
            province: address.province,
            city: address.city,
            district: address.district,
            detail: address.detail,
          },
          expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
        },
      });
      await tx.orderItem.createMany({
        data: lines.map((l) => this.toOrderItemData(order.id, l)),
      });

      // D9：下单即扣总仓（同一事务，扣减失败整单回滚）
      const warehouse = await this.stockService.getCentralWarehouse(tx);
      if (warehouse.status !== 'ACTIVE') throw new Error('总仓已停用，暂时无法下单');
      await this.stockService.reserveOrderStock(tx, {
        orderId: order.id,
        orderNo,
        locationId: warehouse.id,
        lines: lines
          .filter((l) => l.sku !== null)
          .map((l) => ({ skuId: l.sku!.id, quantity: l.quantity })),
        operatorType: 'SYSTEM',
        remark: '小程序下单占用',
      });
    });

    const created = await this.model.findUnique({
      where: { orderNo },
      include: {
        product: true,
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
            sku: { select: { skuCode: true, color: true, size: true } },
          },
        },
      },
    });
    if (created) {
      this.emitTradeEvent('trade.order_created', created, {
        items: created.items.map((i) => ({ productId: i.productId, qty: i.quantity })),
      });
    }
    return created;
  }

  /**
   * 门店收银台开单（admin /pos）：不关联用户（等客户扫码领取绑定），无地址快照（到店自提）。
   * 商品须 ACTIVE 未删（与小程序同口径，收银台不接受下架商品）；金额服务端权威计算。
   * 后续支付复用小程序 claimOrder → prepay → JSAPI 回调 markPaidByOrderNo 全链路。
   */
  async createStoreOrder(data: {
    storeId: string;
    items: { productId: string; skuId?: string; quantity?: number }[];
    createdById?: string;
    salesEmployeeId?: string;
    remark?: string;
  }) {
    const store = await this.prisma.store.findFirst({
      where: { id: data.storeId, deletedAt: null },
      select: { id: true, name: true, status: true, type: true },
    });
    if (!store) throw new Error('门店不存在');
    if (store.status !== 'ACTIVE') throw new Error('门店已停业，无法开单');
    if (store.type !== 'SHOP') throw new Error('总仓不能作为门店开单');

    // 业绩只认扫码开单的人（铁律 4）：销售员工由服务端入口注入，并校验确实属于本店
    if (data.salesEmployeeId) {
      const employee = await this.prisma.employee.findUnique({
        where: { id: data.salesEmployeeId },
        select: { id: true, isActive: true, storeId: true },
      });
      if (!employee || !employee.isActive) throw new Error('销售员工不存在或已停用');
      if (employee.storeId !== data.storeId) throw new Error('销售员工不属于该门店');
    }

    const lines = await this.resolveOrderLines(data.items, { requireActive: true });
    const orderNo = await this.orderNoService.generate();
    const totalQuantity = lines.reduce((sum, l) => sum + l.quantity, 0);

    await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNo,
          source: 'STORE',
          storeId: data.storeId,
          salesEmployeeId: data.salesEmployeeId ?? null,
          // 冗余字段写首商品（旧消费方兜底）；quantity=总件数；金额权威 = Σ items
          productId: lines[0].product.id,
          quantity: totalQuantity,
          unitPriceFen: lines[0].unitPriceFen,
          totalAmountFen: lines.reduce((sum, l) => sum + l.unitPriceFen * l.quantity, 0),
          status: 'PENDING',
          expireAt: new Date(Date.now() + ORDER_EXPIRE_MS),
          metadata: data.remark ? { posRemark: data.remark } : undefined,
          createdById: data.createdById ?? null,
        },
      });
      await tx.orderItem.createMany({
        data: lines.map((l) => this.toOrderItemData(order.id, l)),
      });

      // M3（D9）：门店开单即扣本店库存（同一事务，扣减失败整单回滚）；
      // 存量非服装商品无真实 SKU（sku=null），不跟踪库存，跳过扣减。
      const stockLines = lines
        .filter((l) => l.sku !== null)
        .map((l) => ({ skuId: l.sku!.id, quantity: l.quantity }));
      await this.stockService.reserveOrderStock(tx, {
        orderId: order.id,
        orderNo,
        locationId: data.storeId,
        lines: stockLines,
        operatorType: data.salesEmployeeId ? 'EMPLOYEE' : 'ADMIN',
        operatorId: data.salesEmployeeId ?? data.createdById,
        remark: '门店开单占用',
      });
    });

    const created = await this.model.findUnique({
      where: { orderNo },
      include: {
        product: true,
        store: { select: { id: true, name: true } },
        salesEmployee: { select: { id: true, name: true } },
        items: {
          include: {
            product: {
              select: { id: true, name: true, slug: true, coverImage: true, priceFen: true },
            },
            sku: { select: { skuCode: true, color: true, size: true } },
          },
        },
      },
    });
    if (created) {
      this.emitTradeEvent('trade.order_created', created, {
        items: created.items.map((i) => ({ productId: i.productId, qty: i.quantity })),
      });
    }
    return created;
  }

  /**
   * 支付成功编排（支付回调调用）：
   * 事务内 Order→PAID、Contact→CONVERTED、Session→CONVERTED 全链路同步。
   * 已 PAID 的重复回调幂等返回；金额与订单不符时拒绝入账（抛错 → 回调返回 FAIL）。
   */
  async markPaidByOrderNo(orderNo: string, transactionId: string, expectedAmountFen?: number) {
    let transitioned = false; // 幂等跳过的重复回调不打事件
    const updated = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { orderNo } });
      if (!order) throw new Error('Order not found');

      if (expectedAmountFen !== undefined && order.totalAmountFen !== expectedAmountFen) {
        this.logger.error(
          `回调金额不符，拒绝入账: 订单 ${orderNo} 应为 ${order.totalAmountFen} 分，回调 ${expectedAmountFen} 分`,
        );
        throw new Error(
          `Amount mismatch for order ${orderNo}: expected ${order.totalAmountFen}, got ${expectedAmountFen}`,
        );
      }

      if (order.status === 'PAID') {
        this.logger.log(`订单 ${orderNo} 已是 PAID，幂等跳过`);
        return order;
      }
      if (order.status !== 'PENDING') {
        throw new Error(`Order status is ${order.status}, expected PENDING`);
      }

      // CAS：与超时关单竞争时只有一方能推进状态，避免「已回补库存的单被覆盖成 PAID」
      const cas = await tx.order.updateMany({
        where: { id: order.id, status: 'PENDING' },
        data: {
          status: 'PAID',
          paidAt: new Date(),
          paidTransactionId: transactionId,
        },
      });
      if (cas.count === 0) {
        const current = await tx.order.findUnique({ where: { id: order.id } });
        if (current?.status === 'PAID') {
          this.logger.log(`订单 ${orderNo} 已是 PAID，幂等跳过`);
          return current;
        }
        throw new Error(`Order status is ${current?.status ?? 'UNKNOWN'}, expected PENDING`);
      }
      const updated = await tx.order.findUniqueOrThrow({ where: { id: order.id } });

      if (order.contactId) {
        await tx.contact.update({
          where: { id: order.contactId },
          data: {
            status: 'CONVERTED',
            convertedAt: new Date(),
            paidAmountFen: { increment: order.totalAmountFen },
          },
        });
      }

      // 用户侧累计消费（会员等级匹配依据，与积分同主体）
      if (order.userId) {
        await tx.user.update({
          where: { id: order.userId },
          data: { totalPaidFen: { increment: order.totalAmountFen } },
        });
      }

      if (order.sessionId) {
        await tx.conversationSession.update({
          where: { id: order.sessionId },
          data: { state: 'CONVERTED' },
        });
      }

      // 支付发分：幂等键 ORDER_PAID:${order.id}，兑换单（积分/兑换卡）不发分
      if (order.source !== 'POINTS_REDEEM' && order.source !== 'COUPON_REDEEM') {
        await this.pointsService.earnForOrder(tx, order);
      }

      transitioned = true;
      return updated;
    });

    if (transitioned) {
      this.emitTradeEvent('trade.order_paid', updated, {
        dedupeKey: `order-paid:${updated.id}`,
        occurredAt: updated.paidAt ?? undefined,
      });
      // M4：支付成功后把顾客专属顾问指向扫码开单的卖方（新客才生效，老客归属不变）
      await this.linkAdvisorToSeller(updated);
    }

    // 客户画像异步更新（fire-and-forget）：换购/普通现金单经本方法入账；
    // 纯积分/兑换卡单 gift/coupon.service 直建 PAID 不经此路径，由每日 Cron 兜底
    void this.customerProfileService
      .scheduleUpdate({
        contactId: updated.contactId,
        userId: updated.userId,
        trigger: 'order_paid',
      })
      .catch((err: Error) =>
        this.logger.warn(`客户画像更新失败(订单 ${updated.orderNo}): ${err?.message}`),
      );

    return updated;
  }

  /**
   * 发货履约（admin）：PAID→SHIPPED + 履约钩子打点 trade.order_shipped（F7，
   * 跟进任务由规则引擎按登记规则排期）。
   * 打点 best-effort 失败不阻断发货（见 EventService）。
   * 有微信支付单号且用户有 openid 时，同步上报微信发货信息（失败不阻断，落 wechatShippingError 可重试）。
   */
  async shipOrder(
    id: string,
    data: { shipCompany: string; shipCompanyCode?: string; shipNo: string },
  ) {
    const updated = await this.model.update({
      where: { id },
      data: {
        status: 'SHIPPED',
        shipCompany: data.shipCompany,
        shipCompanyCode: data.shipCompanyCode,
        shipNo: data.shipNo,
        shippedAt: new Date(),
      },
      include: {
        product: { select: { name: true } },
        gift: { select: { name: true } },
        user: { select: { openid: true } },
        items: { include: { product: { select: { name: true } } } },
      },
    });

    // 复购任务商品名：多商品取首商品名 + 件数概要
    const itemNames = updated.items.map((i) => i.product?.name).filter((n): n is string => !!n);
    const productName =
      itemNames.length > 1
        ? `${itemNames[0]} 等${itemNames.length}件商品`
        : (itemNames[0] ?? updated.product?.name ?? updated.gift?.name);

    // 发货打点：跟进任务规则引擎的排期锚点（trade.order_shipped → 复购跟进等登记规则）。
    // emit 永不抛出（EventService best-effort），不阻断发货主流程——原 createRepurchaseForOrder 同语义。
    void this.eventService.emit({
      type: 'trade.order_shipped',
      source: updated.source === 'KF_SESSION' ? 'kf' : 'mall',
      contactId: updated.contactId ?? undefined,
      userId: updated.userId ?? undefined,
      dedupeKey: `order-shipped:${updated.id}`, // 同订单重复发货只广播一次（任务幂等由 ORDER+orderId 兜底）
      payload: {
        orderId: updated.id,
        orderNo: updated.orderNo,
        source: updated.source,
        totalAmountFen: updated.totalAmountFen,
        productName: productName ?? null,
      },
    });

    // C 端服务动态：发货提醒（站内展示，best-effort 不阻断）
    if (updated.userId) {
      await this.userReminder.deriveShipped({
        userId: updated.userId,
        orderId: updated.id,
        orderNo: updated.orderNo,
        productName,
        shipCompany: updated.shipCompany,
        shipNo: updated.shipNo,
      });
    }

    await this.tryUploadWechatShipping(updated);

    return updated;
  }

  /**
   * 重试上报微信发货信息（admin「重试同步」+ cron 兜底共用）。
   * 已上报过的单只复核 get_order，绝不重新 upload（每支付单仅一次重发机会）；
   * 仅当微信侧显示未发货（数据漂移）时才补一次 upload。
   */
  async syncWechatShipping(orderId: string) {
    const order = await this.model.findUnique({
      where: { id: orderId },
      include: {
        product: { select: { name: true } },
        gift: { select: { name: true } },
        user: { select: { openid: true } },
        items: { include: { product: { select: { name: true } } } },
      },
    });
    if (!order) throw new Error('Order not found');
    if (!order.paidTransactionId) return order; // 非微信支付单（积分兑换等），无需上报

    if (order.wechatShippingUploadedAt) {
      const state = await this.wechatService.getOrderShippingState(order.paidTransactionId);
      if (state === 1) {
        this.logger.warn(`订单 ${order.orderNo} 本地已标记上报但微信侧待发货，尝试补报一次`);
        await this.tryUploadWechatShipping(order);
      } else if (state !== null) {
        this.logger.log(`订单 ${order.orderNo} 微信侧发货状态 ${state}，无需重报`);
      }
      return this.model.findUnique({ where: { id: orderId } });
    }

    await this.tryUploadWechatShipping(order);
    return this.model.findUnique({ where: { id: orderId } });
  }

  /**
   * 上报微信发货信息（shipOrder / confirmDelivery 后置步骤）。失败只落 wechatShippingError，
   * 不抛错不阻断主流程。非微信支付单（无 paidTransactionId）或用户无 openid 时静默跳过。
   * opts.pickup=true 为门店到店自提单：logistics_type=4（用户自提），无物流单号，
   * tracking_no 以订单号占位（微信仅展示用）。
   */
  private async tryUploadWechatShipping(
    order: {
      id: string;
      orderNo: string;
      quantity: number;
      shippedAt: Date | null;
      paidTransactionId: string | null;
      shipCompanyCode: string | null;
      shipNo: string | null;
      addressSnapshot: unknown;
      product?: { name: string } | null;
      gift?: { name: string } | null;
      user?: { openid: string | null } | null;
      items?: { quantity: number; product?: { name: string } | null }[];
    },
    opts?: { pickup?: boolean },
  ) {
    const openid = order.user?.openid;
    if (!order.paidTransactionId || !openid) return;

    // 本地 dev 开关：测试单微信侧不计入可管理订单（errcode 10060001），上报必然失败，
    // 且反复调真实微信 API 会与生产互踢 access_token。只落错误文本可追溯，不置成功。
    if (process.env.WECHAT_SHIPPING_UPLOAD_DISABLED === 'true') {
      await this.model.update({
        where: { id: order.id },
        data: { wechatShippingError: 'WECHAT_SHIPPING_UPLOAD_DISABLED=true，本地跳过上报' },
      });
      return;
    }

    // 首次上报前设置发货消息跳转路径（幂等，进程内一次）
    await this.wechatService.setMsgJumpPath();

    // 多商品拼明细（120 字符微信侧截断）；存量单（无 items）回落旧逻辑
    const itemDesc = (
      order.items?.length
        ? order.items.map((i) => `${i.product?.name ?? '商品'}×${i.quantity}`).join('，')
        : `${order.product?.name ?? order.gift?.name ?? '商品'}×${order.quantity}`
    ).slice(0, 120);
    const snapshot = (order.addressSnapshot ?? null) as { phone?: string } | null;
    try {
      let result: 'ok' | 'already_shipped';
      if (opts?.pickup) {
        result = await this.wechatService.uploadShippingInfo({
          transactionId: order.paidTransactionId,
          openid,
          trackingNo: order.orderNo,
          expressCompany: '门店自提',
          itemDesc,
          logisticsType: 4, // 用户自提
        });
      } else {
        if (!order.shipCompanyCode || !order.shipNo) {
          throw new Error('缺少物流公司编码或单号，无法上报微信');
        }
        result = await this.wechatService.uploadShippingInfo({
          transactionId: order.paidTransactionId,
          openid,
          trackingNo: order.shipNo,
          expressCompany: order.shipCompanyCode,
          itemDesc,
          receiverContact: snapshot?.phone ? maskPhone(snapshot.phone) : undefined,
        });
      }
      await this.model.update({
        where: { id: order.id },
        data: {
          wechatShippingUploadedAt: order.shippedAt ?? new Date(),
          wechatShippingError: null,
        },
      });
      this.logger.log(
        `订单 ${order.orderNo} 微信发货信息上报${result === 'ok' ? '成功' : '命中已发货'}`,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.error(`订单 ${order.orderNo} 微信发货信息上报失败: ${msg}`);
      await this.model.update({
        where: { id: order.id },
        data: { wechatShippingError: msg.slice(0, SHIP_ERROR_MAX_LEN) },
      });
    }
  }

  /**
   * 用户确认收货（小程序端）。微信支付单须经 get_order 复核（官方安全要求）；
   * 无支付单号的单（积分兑换/兑换卡）直接完成。
   */
  async confirmReceipt(orderNo: string, userId: string) {
    const order = await this.model.findFirst({ where: { orderNo, userId } });
    if (!order) throw new Error('订单不存在');
    if (order.status === 'COMPLETED') return order; // 幂等
    if (order.status !== 'SHIPPED') {
      throw new Error(`订单状态为 ${order.status}，无法确认收货`);
    }

    if (order.paidTransactionId) {
      const state = await this.wechatService.getOrderShippingState(order.paidTransactionId);
      if (state === null || (state !== 3 && state !== 4)) {
        throw new Error('请先在微信确认收货弹窗中完成确认');
      }
    }

    const updated = await this.model.update({
      where: { id: order.id },
      data: { status: 'COMPLETED', confirmedAt: new Date() },
    });
    await this.deriveCompletedReminders(updated, updated.confirmedAt ?? new Date());
    return updated;
  }

  /**
   * 线下收款登记（D1，评估 §13 Q5）：店员收现金/支付宝，直接登记实收并把订单置 PAID。
   * 登记单通常无顾客身份（userId 为空）；CAS PENDING→PAID 防与取消/超时关单竞争。
   */
  async markOfflinePaid(
    orderId: string,
    method: 'CASH' | 'ALIPAY',
    receivedAmountFen?: number,
    operator?: { type: string; id?: string },
  ) {
    let transitioned = false;
    const updated = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new Error('订单不存在');
      if (order.source !== 'STORE') throw new Error('仅门店订单支持线下收款登记');
      if (order.status === 'PAID' || order.status === 'COMPLETED') return order;
      if (order.status !== 'PENDING') {
        throw new Error(`订单状态为 ${order.status}，无法登记收款`);
      }
      const received = receivedAmountFen === undefined ? order.totalAmountFen : receivedAmountFen;
      if (!Number.isInteger(received) || received < 0) {
        throw new Error('实收金额不能为负');
      }

      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const cas = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: {
          status: 'PAID',
          paidAt: new Date(),
          paidTransactionId: `OFFLINE:${method}:${orderId}`,
          offlinePaymentMethod: method,
          offlineReceivedAmountFen: received,
          metadata: {
            ...meta,
            ...(operator?.id
              ? { offlineRecordedByType: operator.type, offlineRecordedById: operator.id }
              : {}),
          },
        },
      });
      if (cas.count === 0) {
        const current = await tx.order.findUnique({ where: { id: orderId } });
        if (current?.status === 'PAID' || current?.status === 'COMPLETED') return current;
        throw new Error(`订单状态为 ${current?.status ?? 'UNKNOWN'}，无法登记收款`);
      }
      const current = await tx.order.findUniqueOrThrow({ where: { id: orderId } });

      if (order.userId) {
        await tx.user.update({
          where: { id: order.userId },
          data: { totalPaidFen: { increment: order.totalAmountFen } },
        });
        await this.pointsService.earnForOrder(tx, current);
      }
      transitioned = true;
      return current;
    });

    if (transitioned) {
      this.emitTradeEvent('trade.order_paid', updated, {
        dedupeKey: `order-paid:${updated.id}`,
        occurredAt: updated.paidAt ?? undefined,
      });
      await this.linkAdvisorToSeller(updated);
    }
    return updated;
  }

  /**
   * 门店待支付单取消（店员主动取消，评估 §6.4 失败分支）：
   * CAS PENDING→CANCELLED 成功后按原 SALE 流水库位回补库存（幂等）。
   */
  async cancelPendingStoreOrder(
    orderId: string,
    reason?: string,
    operator?: { type: string; id?: string },
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order) throw new Error('订单不存在');
      if (order.source !== 'STORE') throw new Error('仅门店订单支持此操作');
      if (order.status === 'CANCELLED') return null;
      if (order.status !== 'PENDING') {
        throw new Error(`订单状态为 ${order.status}，无法取消`);
      }
      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const closed = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          metadata: {
            ...meta,
            cancelReason: reason?.trim() || '店员取消订单',
            ...(operator?.id ? { cancelledByType: operator.type, cancelledById: operator.id } : {}),
          },
        },
      });
      if (closed.count === 0) return null;

      await this.stockService.releaseOrderStock(tx, orderId);
      this.logger.log(`门店订单 ${order.orderNo} 已取消，库存已回补`);
      return order;
    });
    if (result) {
      this.emitTradeEvent('trade.order_cancelled', result, {
        dedupeKey: `order-cancelled:${result.id}`,
        reason: reason?.trim() || '店员取消订单',
      });
    }
    return result;
  }

  /**
   * 门店单到店交付确认（admin /pos）：PAID→COMPLETED 条件推进（CAS，幂等重入安全）。
   * 不走 SHIPPED（无物流语义），confirmedAt 复用为交付时间；
   * 后置 best-effort 上报微信发货信息（logistics_type=4 用户自提，合规要求），
   * 不触发复购任务（那是发货履约钩子，到店交付无物流语义）。
   */
  async confirmDelivery(orderId: string) {
    const confirmedAt = new Date();
    const closed = await this.model.updateMany({
      where: { id: orderId, status: 'PAID' },
      data: { status: 'COMPLETED', confirmedAt },
    });
    if (closed.count === 0) {
      const order = await this.model.findUnique({ where: { id: orderId } });
      if (!order) throw new Error('Order not found');
      if (order.status === 'COMPLETED') return order; // 幂等
      throw new Error(`订单状态为 ${order.status}，无法确认交付`);
    }

    const updated = await this.model.findUnique({
      where: { id: orderId },
      include: {
        product: { select: { name: true } },
        gift: { select: { name: true } },
        user: { select: { openid: true } },
        items: { include: { product: { select: { name: true } } } },
      },
    });
    if (!updated) throw new Error('Order not found');

    // C 端服务动态「已完成」（STORE 单领取后必有 userId）
    await this.deriveCompletedReminders(updated, confirmedAt);

    // M4 回访任务：交付完成事件（统一事件流 → 有企微档案的顾客走 CopilotTask 侧边栏待办）
    const itemNames = updated.items.map((i) => i.product?.name).filter((n): n is string => !!n);
    const productName =
      itemNames.length > 1
        ? `${itemNames[0]} 等${itemNames.length}件商品`
        : (itemNames[0] ?? updated.product?.name ?? updated.gift?.name ?? null);

    void this.eventService.emit({
      type: 'trade.order_delivered',
      source: 'retail',
      contactId: updated.contactId ?? undefined,
      userId: updated.userId ?? undefined,
      dedupeKey: `order-delivered:${updated.id}`,
      occurredAt: confirmedAt,
      payload: {
        orderId: updated.id,
        orderNo: updated.orderNo,
        source: updated.source,
        totalAmountFen: updated.totalAmountFen,
        productName,
        ...(updated.storeId ? { storeId: updated.storeId } : {}),
        ...(updated.salesEmployeeId ? { salesEmployeeId: updated.salesEmployeeId } : {}),
      },
    });

    // M4：自有数据回访任务（员工端可见；无归属店员跳过；失败不阻断交付）
    if (this.retailFollowUpService) {
      try {
        await this.retailFollowUpService.createForDeliveredOrder({
          id: updated.id,
          orderNo: updated.orderNo,
          userId: updated.userId,
          contactId: updated.contactId,
          storeId: updated.storeId,
          salesEmployeeId: updated.salesEmployeeId,
          totalAmountFen: updated.totalAmountFen,
          productName,
          deliveredAt: confirmedAt,
        });
      } catch (err: any) {
        this.logger.warn(
          `交付回访任务生成失败（不影响交付）order=${updated.orderNo}: ${err?.message}`,
        );
      }
    }

    // 微信发货信息（用户自提）：微信侧永久「待发货」会引发未发货投诉/退款，须补报
    await this.tryUploadWechatShipping(updated, { pickup: true });

    return updated;
  }

  /**
   * 0 元兑换单核销（线下提货，backlog Phase 2.5 #7 收窄版）：凭订单号原子核销。
   * 仅接受积分/兑换卡来源且 0 元的单（0 元单建单即 PAID、无支付环节，PENDING 0 元仅防御兼容），
   * CAS 条件更新防并发双核销，终态语义对齐 F12 confirmDelivery 自提单（不走 SHIPPED）。
   * 幂等：已 COMPLETED 的重复核销直接返回，无副作用；
   * 协同：CANCELLED/退款中/已退款单拒绝（不在 CAS 白名单），核销后取消退积分路径
   * 随 COMPLETED 状态被 cancelRedeemOrder 守卫拒绝；超时关单 Cron 只扫 PENDING，互不干扰。
   */
  async verifyRedeemOrder(orderNo: string) {
    const verifiedAt = new Date();
    const cas = await this.model.updateMany({
      where: {
        orderNo,
        source: { in: ['POINTS_REDEEM', 'COUPON_REDEEM'] },
        totalAmountFen: 0,
        status: { in: ['PAID', 'PENDING'] },
      },
      data: { status: 'COMPLETED', confirmedAt: verifiedAt },
    });

    const order = await this.model.findUnique({
      where: { orderNo },
      select: {
        id: true,
        orderNo: true,
        status: true,
        source: true,
        totalAmountFen: true,
        userId: true,
        productId: true,
        giftId: true,
      },
    });
    if (!order) throw new Error('订单不存在');

    if (cas.count === 0) {
      if (order.source !== 'POINTS_REDEEM' && order.source !== 'COUPON_REDEEM') {
        throw new Error('仅兑换卡/礼品订单支持核销');
      }
      if (order.totalAmountFen > 0) {
        throw new Error('含现金的换购单不支持 0 元核销');
      }
      if (order.status === 'COMPLETED') return order; // 幂等重放
      throw new Error(`订单状态为 ${order.status}，无法核销`);
    }

    this.logger.log(`0 元兑换单 ${order.orderNo}（${order.source}）已核销`);
    await this.deriveCompletedReminders(order, verifiedAt);
    return order;
  }

  /** COMPLETED 落地后的 C 端服务动态派生（确认收货 / 微信侧懒同步两条路径共用） */
  private async deriveCompletedReminders(
    order: {
      userId: string | null;
      id: string;
      orderNo: string;
      productId: string | null;
      giftId: string | null;
    },
    confirmedAt: Date,
  ) {
    if (!order.userId) return;
    try {
      const product = order.productId
        ? await this.prisma.product.findUnique({
            where: { id: order.productId },
            // slug：收货/复购动态直达商品详情；description：使用指引提取源（reminder-copy）
            select: { name: true, slug: true, description: true },
          })
        : null;
      const gift =
        !product && order.giftId
          ? await this.prisma.gift.findUnique({
              where: { id: order.giftId },
              select: { name: true },
            })
          : null;
      await this.userReminder.deriveCompleted(
        {
          userId: order.userId,
          orderId: order.id,
          orderNo: order.orderNo,
          productName: product?.name ?? gift?.name,
          productSlug: product?.slug,
          description: product?.description,
        },
        confirmedAt,
      );
    } catch (err) {
      this.logger.warn?.(`订单 ${order.orderNo} 服务动态派生失败: ${(err as Error).message}`);
    }
  }

  /**
   * 惰性同步微信侧状态（用户查订单详情时调用）：
   * SHIPPED 单若微信侧已确认收货/交易完成（用户从微信服务消息确认、或超时自动确认），落地 COMPLETED。
   */
  async syncFromWechatIfNeeded(orderId: string) {
    const order = await this.model.findUnique({ where: { id: orderId } });
    if (!order || order.status !== 'SHIPPED' || !order.paidTransactionId) return order;

    const state = await this.wechatService.getOrderShippingState(order.paidTransactionId);
    if (state === 3 || state === 4) {
      this.logger.log(`订单 ${order.orderNo} 微信侧已确认收货（state=${state}），同步落地`);
      const updated = await this.model.update({
        where: { id: orderId },
        data: { status: 'COMPLETED', confirmedAt: new Date() },
      });
      await this.deriveCompletedReminders(updated, updated.confirmedAt ?? new Date());
      return updated;
    }
    return order;
  }

  /** cron 兜底：重试上报失败的发货单（10 分钟一轮，单轮上限 20 单） */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async retryWechatShippingUpload() {
    if (process.env.WECHAT_SHIPPING_UPLOAD_DISABLED === 'true') return; // 本地 dev 静默跳过
    const orders = await this.model.findMany({
      where: {
        status: 'SHIPPED',
        paidTransactionId: { not: null },
        wechatShippingUploadedAt: null,
        updatedAt: { lt: new Date(Date.now() - 5 * 60 * 1000) }, // 避开刚发货的同步上报
      },
      take: 20,
    });
    for (const order of orders) {
      try {
        await this.syncWechatShipping(order.id);
      } catch (error) {
        this.logger.warn(
          `cron 重试订单 ${order.orderNo} 微信上报失败: ${error instanceof Error ? error.message : error}`,
        );
      }
    }
  }

  async markRefunded(orderId: string, amount: number, reason: string) {
    const order = await this.model.findUnique({ where: { id: orderId } });
    if (!order) throw new Error('Order not found');
    if (order.status !== 'PAID') throw new Error(`Order status is ${order.status}, expected PAID`);

    return this.model.update({
      where: { id: orderId },
      data: {
        status: 'REFUNDING',
        refundAmountFen: amount,
        refundReason: reason,
      },
    });
  }

  async handleRefundCallback(orderNo: string) {
    let transitioned = false; // 幂等跳过/非 REFUNDING 忽略均不打事件
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { orderNo } });
      if (!order) throw new Error('Order not found');
      if (order.status === 'REFUNDED') {
        this.logger.log(`订单 ${orderNo} 已是 REFUNDED，幂等跳过`);
        return order;
      }
      if (order.status !== 'REFUNDING') {
        // 微信商户平台手动退款也会回调此 URL，本地非 REFUNDING（如 SHIPPED 在途单）时不无限报错，让微信停止重试
        this.logger.warn(`订单 ${orderNo} 状态为 ${order.status}，非 REFUNDING，忽略退款回调`);
        return order;
      }

      const updated = await tx.order.update({
        where: { orderNo },
        data: {
          status: 'REFUNDED',
          refundedAt: new Date(),
        },
      });

      // SKU 商品回补：只回补真实扣过库存的行（按原 SALE 流水），幂等键 (ORDER, orderId, RETURN, skuId)
      await this.stockService.returnOrderStock(tx, order.id);

      if (order.refundAmountFen && order.contactId) {
        await tx.contact.update({
          where: { id: order.contactId },
          data: { paidAmountFen: { decrement: order.refundAmountFen } },
        });
      }
      // 用户侧累计消费对称扣减（等级依据）
      if (order.refundAmountFen && order.userId) {
        await tx.user.update({
          where: { id: order.userId },
          data: { totalPaidFen: { decrement: order.refundAmountFen } },
        });
      }

      // 积分换购单：现金退款成功后回补积分与库存（与退款发起解耦——发起时不动补偿，
      // 退款 API 失败只需回滚 REFUNDING 状态；补偿幂等键与「取消退积分」共用：
      // 同一单只会走其中一条路径）。整体事务化：补偿失败即回滚 REFUNDED，等微信重试回调。
      if (order.source === 'POINTS_REDEEM' && order.giftId) {
        await tx.gift.updateMany({
          where: { id: order.giftId },
          data: { stock: { increment: order.quantity } },
        });
        const spendLedger = await tx.pointsLedger.findFirst({
          where: { refOrderId: order.id, reasonCode: 'ORDER_REDEEM' },
        });
        if (spendLedger && spendLedger.userId) {
          const refundKey = `ORDER_REDEEM_REFUND:${order.id}`;
          const exists = await tx.pointsLedger.findUnique({
            where: { idempotencyKey: refundKey },
          });
          if (!exists) {
            await this.pointsService.earn(tx, {
              userId: spendLedger.userId,
              delta: -spendLedger.delta,
              reason: '换购退款退回积分',
              reasonCode: 'ORDER_REDEEM_REFUND',
              idempotencyKey: refundKey,
              refOrderId: order.id,
            });
          }
        }
      }

      transitioned = true;
      return updated;
    });
    if (transitioned) {
      this.emitTradeEvent('trade.order_refunded', result, {
        dedupeKey: `order-refunded:${result.id}`,
        occurredAt: result.refundedAt ?? undefined,
        reason: result.refundReason ?? undefined,
      });
    }
    return result;
  }

  /**
   * 关闭超时未支付的积分换购单（payment 模块 OrderExpiryService 在确认微信侧未付后调用；
   * 本类不可引 PaymentModule 否则与 PaymentModule→ProductModule 成环）。
   * 条件更新守卫：并发支付回调已入账时 count=0 放弃关单。回补库存 + 积分（幂等键同取消退积分）。
   */
  async cancelExpiredRedeemOrder(orderId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || order.source !== 'POINTS_REDEEM' || order.status !== 'PENDING') return null;

      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const closed = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          metadata: { ...meta, cancelReason: '超时未支付，系统自动关闭' },
        },
      });
      if (closed.count === 0) return null;

      if (order.giftId) {
        await tx.gift.updateMany({
          where: { id: order.giftId },
          data: { stock: { increment: order.quantity } },
        });
      }

      const spendLedger = await tx.pointsLedger.findFirst({
        where: { refOrderId: order.id, reasonCode: 'ORDER_REDEEM' },
      });
      if (spendLedger && spendLedger.userId) {
        const refundKey = `ORDER_REDEEM_REFUND:${order.id}`;
        const exists = await tx.pointsLedger.findUnique({ where: { idempotencyKey: refundKey } });
        if (!exists) {
          await this.pointsService.earn(tx, {
            userId: spendLedger.userId,
            delta: -spendLedger.delta,
            reason: '换购超时退回积分',
            reasonCode: 'ORDER_REDEEM_REFUND',
            idempotencyKey: refundKey,
            refOrderId: order.id,
          });
        }
      }

      this.logger.log(`积分换购单 ${order.orderNo} 超时未支付，已关单并回补积分/库存`);
      return order;
    });
    if (result) {
      this.emitTradeEvent('trade.order_cancelled', result, {
        dedupeKey: `order-cancelled:${result.id}`,
        reason: '超时未支付，系统自动关闭',
      });
    }
    return result;
  }

  /**
   * 关闭超时未支付的普通 PENDING 单（payment 模块 OrderExpiryService 在确认微信侧未付后调用）。
   * 与 cancelExpiredRedeemOrder 的差异：普通单没有积分补偿；小程序单已在下单时占用总仓库存，
   * 关单 CAS 成功后按原 SALE 流水回补（幂等），KF/门店单无占用则 no-op。
   * source 白名单防误关兑换类单。
   */
  async cancelExpiredOrder(orderId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const order = await tx.order.findUnique({ where: { id: orderId } });
      if (!order || order.status !== 'PENDING') return null;
      if (order.source !== 'KF_SESSION' && order.source !== 'MINIAPP' && order.source !== 'STORE') {
        return null;
      }

      const meta = (order.metadata ?? {}) as Record<string, Prisma.InputJsonValue>;
      const closed = await tx.order.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          metadata: { ...meta, cancelReason: '超时未支付，系统自动关闭' },
        },
      });
      if (closed.count === 0) return null;

      // 只回补真实扣过库存的行（存量单/KF/门店单无 SALE 流水则 no-op）
      await this.stockService.releaseOrderStock(tx, orderId);

      this.logger.log(`订单 ${order.orderNo}（${order.source}）超时未支付，已自动关单`);
      return order;
    });
    if (result) {
      this.emitTradeEvent('trade.order_cancelled', result, {
        dedupeKey: `order-cancelled:${result.id}`,
        reason: '超时未支付，系统自动关闭',
      });
    }
    return result;
  }
}
