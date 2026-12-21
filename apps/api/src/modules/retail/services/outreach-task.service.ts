import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type {
  CreateSeasonCampaignInput,
  GenerateNewArrivalTasksInput,
  GenerateRecallTasksInput,
} from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  buildNewArrivalDraft,
  buildRecallDraft,
  customerDisplayName,
  renderOutreachTemplate,
} from './outreach-copy';

const DAY_MS = 24 * 60 * 60 * 1000;
export const RECALL_DEFAULT_CYCLE_DAYS = 60;
export const RECALL_DEFAULT_MULTIPLIER = 1.5;
export const RECALL_DEFAULT_COOLDOWN_DAYS = 30;

export const DEFAULT_SEASON_TEMPLATE =
  '{{customerName}}，换季新品已到店，{{season}}新款有空来看看，需要帮您留码随时说。';

export interface ListOutreachTaskParams {
  page?: number;
  pageSize?: number;
  taskType?: string;
  status?: string;
  storeId?: string;
  employeeId?: string;
  search?: string;
}

type OrderCustomerFields = {
  userId: string | null;
  contactId: string | null;
  contact: {
    id: string;
    userId: string | null;
    ownerEmployeeId: string | null;
    nickname: string | null;
    phone: string | null;
  } | null;
  user: { id: string; nickname: string | null; phone: string | null } | null;
};

function customerKeyOf(order: OrderCustomerFields): string | null {
  if (order.userId) return order.userId;
  if (order.contact?.userId) return order.contact.userId;
  if (order.contactId) return `contact:${order.contactId}`;
  return null;
}

function identityOf(order: OrderCustomerFields) {
  const userId = order.userId ?? order.contact?.userId ?? null;
  const contactId = order.contactId ?? null;
  const customerName = customerDisplayName({
    userName: order.user?.nickname,
    contactName: order.contact?.nickname,
    phone: order.user?.phone ?? order.contact?.phone,
  });
  const phone = order.user?.phone ?? order.contact?.phone ?? null;
  return { userId, contactId, customerName: customerName || null, phone };
}

/**
 * M5 复购经营任务（新品 / 换季 / 召回）与员工端确认：
 * - 系统只按自有数据规则起草任务，绝不自动发送消息（铁律 6）；
 * - 每次生成都靠 dedupeKey 唯一键幂等，重复点击/并发不重复建任务；
 * - 员工确认「已发送」只记录本人确认与最终文案，不调用任何微信/企微发送接口。
 */
@Injectable()
export class OutreachTaskService {
  private readonly logger = new Logger(OutreachTaskService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async loadActiveEmployeeIds(ids: string[]): Promise<Set<string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return new Set();
    const rows = await this.prisma.employee.findMany({
      where: { id: { in: unique }, isActive: true },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  /** 按已上架商品生成新品推荐任务（按同品类 + 同尺码命中历史购买顾客，归因历史销售/归属顾问） */
  async generateNewArrivalTasks(input: GenerateNewArrivalTasksInput) {
    const product = await this.prisma.product.findFirst({
      where: { id: input.productId, deletedAt: null },
      select: {
        id: true,
        name: true,
        category: true,
        status: true,
        priceFen: true,
        skus: {
          where: { deletedAt: null, isPlaceholder: false, status: 'ACTIVE' },
          select: { size: true },
        },
      },
    });
    if (!product) throw new BadRequestException('商品不存在');
    if (product.status !== 'ACTIVE')
      throw new BadRequestException('只有已上架商品可以生成新品任务');
    const sizes = [...new Set(product.skus.map((s) => s.size))];
    if (sizes.length === 0) {
      return {
        productId: product.id,
        productName: product.name,
        scannedCustomers: 0,
        created: 0,
        skippedExisting: 0,
        skippedNoAssignee: 0,
      };
    }

    const orders = await this.prisma.order.findMany({
      where: {
        status: { in: ['PAID', 'COMPLETED'] },
        OR: [{ userId: { not: null } }, { contactId: { not: null } }],
        items: {
          some: {
            sku: { size: { in: sizes } },
            ...(product.category ? { product: { category: product.category } } : {}),
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        orderNo: true,
        userId: true,
        contactId: true,
        storeId: true,
        salesEmployeeId: true,
        createdAt: true,
        paidAt: true,
        user: { select: { id: true, nickname: true, phone: true } },
        contact: {
          select: {
            id: true,
            userId: true,
            ownerEmployeeId: true,
            nickname: true,
            phone: true,
          },
        },
        items: {
          where: {
            sku: { size: { in: sizes } },
            ...(product.category ? { product: { category: product.category } } : {}),
          },
          select: { sku: { select: { size: true } } },
        },
      },
    });

    const candidates = new Map<
      string,
      {
        key: string;
        identity: ReturnType<typeof identityOf>;
        assigneeId: string | null;
        storeId: string | null;
        sizes: string[];
        orderId: string;
      }
    >();
    for (const order of orders) {
      const key = customerKeyOf(order);
      if (!key || candidates.has(key)) continue;
      const identity = identityOf(order);
      const matchedSizes = [
        ...new Set(order.items.map((i) => i.sku?.size).filter((s): s is string => !!s)),
      ];
      candidates.set(key, {
        key,
        identity,
        assigneeId: order.salesEmployeeId ?? order.contact?.ownerEmployeeId ?? null,
        storeId: order.storeId,
        sizes: matchedSizes,
        orderId: order.id,
      });
    }

    const activeEmployees = await this.loadActiveEmployeeIds(
      [...candidates.values()].map((c) => c.assigneeId ?? ''),
    );

    let created = 0;
    let skippedExisting = 0;
    let skippedNoAssignee = 0;
    for (const c of candidates.values()) {
      if (!c.assigneeId || !activeEmployees.has(c.assigneeId)) {
        skippedNoAssignee += 1;
        continue;
      }
      const draftMessage = buildNewArrivalDraft({
        customerName: c.identity.customerName,
        productName: product.name,
        sizes: c.sizes,
        priceFen: product.priceFen,
      });
      try {
        await this.prisma.retailOutreachTask.create({
          data: {
            taskType: 'NEW_ARRIVAL',
            dedupeKey: `NEW_ARRIVAL:${product.id}:${c.key}`,
            title: `新品推荐：${product.name}`,
            draftMessage,
            payload: {
              productId: product.id,
              productName: product.name,
              sizes: c.sizes,
              priceFen: product.priceFen,
              sourceOrderId: c.orderId,
            },
            userId: c.identity.userId,
            contactId: c.identity.contactId,
            customerName: c.identity.customerName,
            phone: c.identity.phone,
            assigneeId: c.assigneeId,
            storeId: c.storeId,
            productId: product.id,
          },
        });
        created += 1;
      } catch (err: any) {
        if (err?.code === 'P2002') skippedExisting += 1;
        else throw err;
      }
    }

    this.logger.log(
      `新品任务生成: product=${product.id} scanned=${candidates.size} created=${created} existing=${skippedExisting} noAssignee=${skippedNoAssignee}`,
    );
    return {
      productId: product.id,
      productName: product.name,
      scannedCustomers: candidates.size,
      created,
      skippedExisting,
      skippedNoAssignee,
    };
  }

  /**
   * 换季经营草稿：按季节/品类/尺码圈定历史购买顾客，只建任务不发送。
   * 定时调度传入 scheduleKey（幂等键）与 trigger='SCHEDULER'：同一 scheduleKey 只建一份草稿；
   * 调度模式下无可归属顾客时不建空草稿（手动创建保持原行为）。
   */
  async createSeasonCampaign(
    adminId: string | null,
    input: CreateSeasonCampaignInput,
    options?: { trigger?: 'MANUAL' | 'SCHEDULER'; scheduleKey?: string | null },
  ) {
    const season = input.season?.trim() || null;
    const category = input.category?.trim() || null;
    const size = input.size?.trim() || null;
    const template = input.messageTemplate?.trim() || DEFAULT_SEASON_TEMPLATE;
    const trigger = options?.trigger ?? 'MANUAL';
    const scheduleKey = options?.scheduleKey?.trim() || null;
    if (scheduleKey) {
      const existing = await this.prisma.retailCampaign.findUnique({ where: { scheduleKey } });
      if (existing) {
        return { campaign: existing, created: 0, skippedNoAssignee: 0, skippedExisting: true };
      }
    }

    const itemFilter: Record<string, unknown> = {};
    if (season) itemFilter.product = { ...(itemFilter.product as object), season };
    if (category) itemFilter.product = { ...(itemFilter.product as object), category };
    if (size) itemFilter.sku = { size };
    const hasItemFilter = Object.keys(itemFilter).length > 0;

    const orders = await this.prisma.order.findMany({
      where: {
        status: { in: ['PAID', 'COMPLETED'] },
        OR: [{ userId: { not: null } }, { contactId: { not: null } }],
        ...(hasItemFilter ? { items: { some: itemFilter } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        userId: true,
        contactId: true,
        storeId: true,
        salesEmployeeId: true,
        user: { select: { id: true, nickname: true, phone: true } },
        contact: {
          select: {
            id: true,
            userId: true,
            ownerEmployeeId: true,
            nickname: true,
            phone: true,
          },
        },
      },
    });

    const candidates = new Map<
      string,
      {
        key: string;
        identity: ReturnType<typeof identityOf>;
        assigneeId: string | null;
        storeId: string | null;
      }
    >();
    for (const order of orders) {
      const key = customerKeyOf(order);
      if (!key || candidates.has(key)) continue;
      candidates.set(key, {
        key,
        identity: identityOf(order),
        assigneeId: order.salesEmployeeId ?? order.contact?.ownerEmployeeId ?? null,
        storeId: order.storeId,
      });
    }

    const activeEmployees = await this.loadActiveEmployeeIds(
      [...candidates.values()].map((c) => c.assigneeId ?? ''),
    );
    const allCandidates = [...candidates.values()];
    const eligible = allCandidates.filter(
      (c) => !!c.assigneeId && activeEmployees.has(c.assigneeId),
    );
    const skippedNoAssignee = allCandidates.length - eligible.length;
    // 定时调度没有可归属顾客时不建空草稿，避免空草稿占掉一个调度周期
    if (trigger === 'SCHEDULER' && eligible.length === 0) {
      this.logger.log(
        `换季草稿跳过: trigger=SCHEDULER season=${season ?? ''} scanned=${allCandidates.length} noAssignee=${skippedNoAssignee}`,
      );
      return { campaign: null, created: 0, skippedNoAssignee, skippedExisting: false };
    }
    const employeeIds = [
      ...new Set(eligible.map((c) => c.assigneeId).filter((v): v is string => !!v)),
    ];
    const storeIds = [...new Set(eligible.map((c) => c.storeId).filter((v): v is string => !!v))];
    const [employees, stores] = await Promise.all([
      employeeIds.length
        ? this.prisma.employee.findMany({
            where: { id: { in: employeeIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as { id: string; name: string }[]),
      storeIds.length
        ? this.prisma.store.findMany({
            where: { id: { in: storeIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const employeeName = new Map(employees.map((e) => [e.id, e.name]));
    const storeName = new Map(stores.map((s) => [s.id, s.name]));

    let campaign;
    try {
      campaign = await this.prisma.retailCampaign.create({
        data: {
          name: input.name.trim(),
          type: 'SEASON',
          season,
          category,
          size,
          messageTemplate: template,
          createdById: adminId,
          scheduleKey,
        },
        select: {
          id: true,
          name: true,
          type: true,
          season: true,
          category: true,
          size: true,
          scheduleKey: true,
          createdAt: true,
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002' && scheduleKey) {
        const existing = await this.prisma.retailCampaign.findUnique({ where: { scheduleKey } });
        if (existing) {
          return { campaign: existing, created: 0, skippedNoAssignee, skippedExisting: true };
        }
      }
      throw err;
    }

    let created = 0;
    for (const c of eligible) {
      const draftMessage = renderOutreachTemplate(template, {
        customerName: c.identity.customerName ?? '您',
        storeName: c.storeId ? (storeName.get(c.storeId) ?? '') : '',
        employeeName: c.assigneeId ? (employeeName.get(c.assigneeId) ?? '') : '',
        season: season ?? '',
        category: category ?? '',
        name: input.name.trim(),
      });
      try {
        await this.prisma.retailOutreachTask.create({
          data: {
            taskType: 'SEASON_CAMPAIGN',
            dedupeKey: `SEASON:${campaign.id}:${c.key}`,
            title: `换季经营：${input.name.trim()}`,
            draftMessage,
            payload: {
              campaignId: campaign.id,
              campaignName: input.name.trim(),
              season,
              category,
              size,
              generatedBy: adminId ?? null,
              trigger,
              scheduleKey,
            },
            userId: c.identity.userId,
            contactId: c.identity.contactId,
            customerName: c.identity.customerName,
            phone: c.identity.phone,
            assigneeId: c.assigneeId,
            storeId: c.storeId,
            campaignId: campaign.id,
          },
        });
        created += 1;
      } catch (err: any) {
        if (err?.code !== 'P2002') throw err;
      }
    }

    await this.prisma.retailCampaign.update({
      where: { id: campaign.id },
      data: { targetCount: created },
    });

    this.logger.log(
      `换季草稿生成: campaign=${campaign.id} name=${input.name} scanned=${candidates.size} created=${created} noAssignee=${skippedNoAssignee}`,
    );
    return {
      campaign: { ...campaign, targetCount: created },
      created,
      skippedNoAssignee,
      skippedExisting: false,
    };
  }

  /**
   * 沉默召回（铁律：低打扰、只建任务）：
   * 个人复购周期 = 历史相邻支付单平均间隔；不足 2 单回落默认 60 天；
   * 距上次购买超过 周期 × 1.5 则给归属店员建一条召回草稿；
   * 同一顾客已有 PENDING 召回或同一 dormant 段（lastOrderId 相同）只建一次；
   * 同一顾客距上次召回任务创建不足 cooldownDays（默认 30 天）不再生成。
   */
  async generateRecallTasks(
    input: GenerateRecallTasksInput & {
      adminId?: string | null;
      trigger?: 'MANUAL' | 'SCHEDULER';
    } = {},
  ) {
    const asOf = input.asOf ? new Date(input.asOf) : new Date();
    if (Number.isNaN(asOf.getTime())) throw new BadRequestException('asOf 时间格式不正确');
    const defaultCycleDays = input.defaultCycleDays ?? RECALL_DEFAULT_CYCLE_DAYS;
    const multiplier = input.multiplier ?? RECALL_DEFAULT_MULTIPLIER;
    const cooldownDays = Math.max(0, input.cooldownDays ?? RECALL_DEFAULT_COOLDOWN_DAYS);

    const orders = await this.prisma.order.findMany({
      where: {
        status: { in: ['PAID', 'COMPLETED'] },
        OR: [{ userId: { not: null } }, { contactId: { not: null } }],
      },
      orderBy: [{ createdAt: 'asc' }],
      select: {
        id: true,
        orderNo: true,
        userId: true,
        contactId: true,
        storeId: true,
        salesEmployeeId: true,
        createdAt: true,
        paidAt: true,
        user: { select: { id: true, nickname: true, phone: true } },
        contact: {
          select: {
            id: true,
            userId: true,
            ownerEmployeeId: true,
            nickname: true,
            phone: true,
          },
        },
        items: {
          select: {
            quantity: true,
            product: { select: { name: true } },
          },
        },
      },
    });

    type Group = {
      key: string;
      orders: typeof orders;
    };
    const groups = new Map<string, Group>();
    for (const order of orders) {
      const key = customerKeyOf(order);
      if (!key) continue;
      const existing = groups.get(key);
      if (existing) existing.orders.push(order);
      else groups.set(key, { key, orders: [order] });
    }

    const candidates: Array<{
      key: string;
      identity: ReturnType<typeof identityOf>;
      assigneeId: string | null;
      storeId: string | null;
      lastOrder: (typeof orders)[number];
      cycleDays: number;
      thresholdDays: number;
      daysSinceLast: number;
    }> = [];
    let skippedNotDue = 0;

    for (const group of groups.values()) {
      const sorted = [...group.orders].sort(
        (a, b) => (a.paidAt ?? a.createdAt).getTime() - (b.paidAt ?? b.createdAt).getTime(),
      );
      const last = sorted[sorted.length - 1];
      const lastAt = last.paidAt ?? last.createdAt;
      const daysSinceLast = (asOf.getTime() - lastAt.getTime()) / DAY_MS;
      if (daysSinceLast <= 0) continue;

      let cycleDays = defaultCycleDays;
      if (sorted.length >= 2) {
        const firstAt = sorted[0].paidAt ?? sorted[0].createdAt;
        const spanDays = (lastAt.getTime() - firstAt.getTime()) / DAY_MS;
        if (spanDays > 0) cycleDays = Math.max(1, spanDays / (sorted.length - 1));
      }
      const thresholdDays = cycleDays * multiplier;
      if (daysSinceLast <= thresholdDays) {
        skippedNotDue += 1;
        continue;
      }

      const identity = identityOf(last);
      candidates.push({
        key: group.key,
        identity,
        assigneeId: last.salesEmployeeId ?? last.contact?.ownerEmployeeId ?? null,
        storeId: last.storeId,
        lastOrder: last,
        cycleDays,
        thresholdDays,
        daysSinceLast,
      });
    }

    const candidateKeys = candidates.map((c) => `RECALL:${c.key}:${c.lastOrder.id}`);
    const existing = await this.prisma.retailOutreachTask.findMany({
      where: {
        taskType: 'RECALL',
        OR: [{ status: 'PENDING' }, { dedupeKey: { in: candidateKeys } }],
      },
      select: { dedupeKey: true, userId: true, contactId: true },
    });
    const existingKeys = new Set(existing.map((e) => e.dedupeKey));
    const pending = await this.prisma.retailOutreachTask.findMany({
      where: { taskType: 'RECALL', status: 'PENDING' },
      select: { userId: true, contactId: true },
    });
    const pendingPeople = new Set(
      pending.map((p) => (p.userId ? `u:${p.userId}` : `c:${p.contactId ?? ''}`)),
    );

    const activeEmployees = await this.loadActiveEmployeeIds(
      candidates.map((c) => c.assigneeId ?? ''),
    );

    // 低打扰频控：同顾客距上次召回任务创建不足 cooldownDays 不再生成
    const recentPeople = new Set<string>();
    if (cooldownDays > 0) {
      const since = new Date(asOf.getTime() - cooldownDays * DAY_MS);
      const recent = await this.prisma.retailOutreachTask.findMany({
        where: { taskType: 'RECALL', createdAt: { gte: since } },
        select: { userId: true, contactId: true },
      });
      for (const r of recent) {
        recentPeople.add(r.userId ? `u:${r.userId}` : `c:${r.contactId ?? ''}`);
      }
    }

    let created = 0;
    let skippedActiveRecall = 0;
    let skippedCooldown = 0;
    let skippedNoAssignee = 0;
    for (const c of candidates) {
      const dedupeKey = `RECALL:${c.key}:${c.lastOrder.id}`;
      const personKey = c.identity.userId
        ? `u:${c.identity.userId}`
        : `c:${c.identity.contactId ?? ''}`;
      if (existingKeys.has(dedupeKey) || pendingPeople.has(personKey)) {
        skippedActiveRecall += 1;
        continue;
      }
      if (recentPeople.has(personKey)) {
        skippedCooldown += 1;
        continue;
      }
      if (!c.assigneeId || !activeEmployees.has(c.assigneeId)) {
        skippedNoAssignee += 1;
        continue;
      }
      const lastProductName = c.lastOrder.items[0]?.product?.name ?? null;
      const draftMessage = buildRecallDraft({
        customerName: c.identity.customerName,
        lastProductName,
        daysSinceLast: Math.floor(c.daysSinceLast),
      });
      try {
        await this.prisma.retailOutreachTask.create({
          data: {
            taskType: 'RECALL',
            dedupeKey,
            title: `沉默召回：${c.identity.customerName ?? '老顾客'}`,
            draftMessage,
            payload: {
              lastOrderId: c.lastOrder.id,
              lastOrderNo: c.lastOrder.orderNo,
              lastOrderAt: (c.lastOrder.paidAt ?? c.lastOrder.createdAt).toISOString(),
              daysSinceLast: Math.floor(c.daysSinceLast),
              cycleDays: Math.round(c.cycleDays * 10) / 10,
              thresholdDays: Math.round(c.thresholdDays * 10) / 10,
              multiplier,
              defaultCycleDays,
              cooldownDays,
              generatedBy: input.adminId ?? null,
              trigger: input.trigger ?? 'MANUAL',
            },
            userId: c.identity.userId,
            contactId: c.identity.contactId,
            customerName: c.identity.customerName,
            phone: c.identity.phone,
            assigneeId: c.assigneeId,
            storeId: c.storeId,
          },
        });
        created += 1;
      } catch (err: any) {
        if (err?.code === 'P2002') skippedActiveRecall += 1;
        else throw err;
      }
    }

    this.logger.log(
      `召回任务扫描: asOf=${asOf.toISOString()} trigger=${input.trigger ?? 'MANUAL'} customers=${groups.size} created=${created} active=${skippedActiveRecall} cooldown=${skippedCooldown} notDue=${skippedNotDue} noAssignee=${skippedNoAssignee}`,
    );
    return {
      asOf: asOf.toISOString(),
      scannedCustomers: groups.size,
      created,
      skippedActiveRecall,
      skippedCooldown,
      skippedNotDue,
      skippedNoAssignee,
    };
  }

  /** 员工端：我的复购任务（含到货通知/新品/换季/召回），PENDING 优先 */
  async listForStaff(employeeId: string, opts?: { status?: string }) {
    const status =
      opts?.status === 'PENDING' || opts?.status === 'DONE' || opts?.status === 'DISMISSED'
        ? opts.status
        : undefined;
    return this.prisma.retailOutreachTask.findMany({
      where: { assigneeId: employeeId, ...(status ? { status } : {}) },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    });
  }

  /** 员工端确认：记录本人已发送（可附编辑后的文案）或忽略；系统不发送任何消息 */
  async completeForStaff(
    taskId: string,
    employeeId: string,
    action: 'sent' | 'dismissed',
    sentMessage?: string | null,
  ) {
    const status = action === 'sent' ? 'DONE' : 'DISMISSED';
    const { count } = await this.prisma.retailOutreachTask.updateMany({
      where: { id: taskId, assigneeId: employeeId, status: 'PENDING' },
      data: {
        status,
        doneAt: new Date(),
        handledBy: `employee:${employeeId}`,
        sentMessage: action === 'sent' ? sentMessage?.trim() || null : null,
      },
    });
    if (count === 0) throw new BadRequestException('任务不存在或已处理');
    return this.prisma.retailOutreachTask.findUnique({ where: { id: taskId } });
  }

  /** 管理端只读列表（分页 + 类型/状态/门店/员工/搜索） */
  async listAdmin(params: ListOutreachTaskParams) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Record<string, unknown> = {};
    if (params.taskType) where.taskType = params.taskType;
    if (params.status) where.status = params.status;
    if (params.storeId) where.storeId = params.storeId;
    if (params.employeeId) where.assigneeId = params.employeeId;
    if (params.search?.trim()) {
      const search = params.search.trim();
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { draftMessage: { contains: search, mode: 'insensitive' } },
        { customerName: { contains: search, mode: 'insensitive' } },
        { skuCode: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.retailOutreachTask.findMany({
        where,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          assignee: { select: { id: true, name: true } },
          store: { select: { id: true, name: true } },
          user: { select: { id: true, nickname: true, username: true, phone: true } },
          contact: { select: { id: true, nickname: true, phone: true } },
          campaign: { select: { id: true, name: true } },
        },
      }),
      this.prisma.retailOutreachTask.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  /** 管理端：换季草稿列表 */
  async listCampaigns(limit = 50) {
    return this.prisma.retailCampaign.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  /** 最近一份定时调度生成的换季草稿（用于周期判断） */
  async latestScheduledCampaign() {
    return this.prisma.retailCampaign.findFirst({
      where: { scheduleKey: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, season: true, scheduleKey: true, createdAt: true },
    });
  }
}
