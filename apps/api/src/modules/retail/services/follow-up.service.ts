import { Injectable, Logger } from '@nestjs/common';
import { renderScenarioTemplate } from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/** 交付后回访默认延迟：3 天（与 copilot_task_rules 规则行默认一致） */
export const WEAR_FOLLOW_UP_DEFAULT_DELAY_MINUTES = 3 * 24 * 60;
const WEAR_FOLLOW_UP_TITLE =
  '{{#productName}}「{{productName}}」{{/productName}}已交付，请回访穿着是否合适';

export interface DeliveredOrderSnapshot {
  id: string;
  orderNo: string;
  userId?: string | null;
  contactId?: string | null;
  storeId?: string | null;
  salesEmployeeId?: string | null;
  totalAmountFen: number;
  productName?: string | null;
  deliveredAt: Date;
}

export interface ListFollowUpParams {
  page?: number;
  pageSize?: number;
  status?: string;
  employeeId?: string;
  storeId?: string;
  search?: string;
}

/**
 * 零售回访任务（M4）：门店单确认交付后，按规则延迟（默认 3 天）给归属店员建回访任务。
 * 面向自有数据（无企微 Contact 也能工作，Q7 场景员工端可见）；
 * 有企微档案的顾客同时经统一事件流 trade.order_delivered → CopilotTask 走侧边栏待办。
 * 幂等键 (orderId, taskType)：重复交付/重放不重复建任务。
 */
@Injectable()
export class RetailFollowUpService {
  private readonly logger = new Logger(RetailFollowUpService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 读取任务规则登记行（启停/延迟/标题模板；无行则回落代码默认） */
  private async loadRule() {
    return this.prisma.copilotTaskRule
      .findFirst({
        where: { eventType: 'trade.order_delivered', taskType: 'WEAR_FOLLOW_UP' },
        select: { enabled: true, delayMinutes: true, titleTemplate: true },
      })
      .catch(() => null);
  }

  /** 交付完成时建回访任务（无归属员工则跳过；规则停用则跳过） */
  async createForDeliveredOrder(
    order: DeliveredOrderSnapshot,
  ): Promise<{ id: string; created: boolean } | null> {
    if (!order.salesEmployeeId) return null;

    const rule = await this.loadRule();
    if (rule && !rule.enabled) return null;

    const delayMinutes = rule?.delayMinutes ?? WEAR_FOLLOW_UP_DEFAULT_DELAY_MINUTES;
    const dueAt = new Date(order.deliveredAt.getTime() + delayMinutes * 60_000);
    const productName = order.productName ?? '';
    const title =
      renderScenarioTemplate(rule?.titleTemplate ?? WEAR_FOLLOW_UP_TITLE, {
        productName,
        orderNo: order.orderNo,
      }) || '交付后穿着回访';

    try {
      const task = await this.prisma.retailFollowUpTask.create({
        data: {
          orderId: order.id,
          orderNo: order.orderNo,
          userId: order.userId ?? null,
          contactId: order.contactId ?? null,
          assigneeId: order.salesEmployeeId,
          storeId: order.storeId ?? null,
          title,
          dueAt,
          payload: {
            orderId: order.id,
            orderNo: order.orderNo,
            productName: order.productName ?? null,
            totalAmountFen: order.totalAmountFen,
            deliveredAt: order.deliveredAt.toISOString(),
            delayMinutes,
          },
        },
        select: { id: true },
      });
      this.logger.log(
        `回访任务已生成: order=${order.orderNo} assignee=${order.salesEmployeeId} dueAt=${dueAt.toISOString()}`,
      );
      return { id: task.id, created: true };
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const existing = await this.prisma.retailFollowUpTask.findUnique({
          where: {
            orderId_taskType: { orderId: order.id, taskType: 'WEAR_FOLLOW_UP' },
          },
          select: { id: true },
        });
        return existing ? { id: existing.id, created: false } : null;
      }
      throw err;
    }
  }

  /** 员工端：我的回访任务（按到期时间升序；默认全部状态，可按状态筛选） */
  async listForStaff(employeeId: string, opts?: { status?: string }) {
    const status =
      opts?.status === 'PENDING' || opts?.status === 'DONE' || opts?.status === 'DISMISSED'
        ? opts.status
        : undefined;
    return this.prisma.retailFollowUpTask.findMany({
      where: { assigneeId: employeeId, ...(status ? { status } : {}) },
      orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
      take: 100,
      include: {
        order: {
          select: {
            id: true,
            orderNo: true,
            totalAmountFen: true,
            status: true,
            createdAt: true,
            user: { select: { id: true, nickname: true, username: true, phone: true } },
            items: {
              select: {
                quantity: true,
                product: { select: { name: true, styleNo: true } },
                sku: { select: { skuCode: true, color: true, size: true } },
              },
            },
          },
        },
      },
    });
  }

  /** 员工端完成/忽略回访任务（只允许处理自己的任务；CAS PENDING 防并发） */
  async completeForStaff(taskId: string, employeeId: string, action: 'sent' | 'dismissed') {
    const status = action === 'sent' ? 'DONE' : 'DISMISSED';
    const { count } = await this.prisma.retailFollowUpTask.updateMany({
      where: { id: taskId, assigneeId: employeeId, status: 'PENDING' },
      data: { status, doneAt: new Date(), handledBy: `employee:${employeeId}` },
    });
    if (count === 0) throw new Error('任务不存在或已处理');
    return this.prisma.retailFollowUpTask.findUnique({ where: { id: taskId } });
  }

  /** 管理端只读列表（分页 + 门店/员工/状态筛选） */
  async listAdmin(params: ListFollowUpParams) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Record<string, unknown> = {};
    if (params.status) where.status = params.status;
    if (params.employeeId) where.assigneeId = params.employeeId;
    if (params.storeId) where.storeId = params.storeId;
    if (params.search?.trim()) {
      const search = params.search.trim();
      where.OR = [
        { orderNo: { contains: search, mode: 'insensitive' } },
        { title: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.retailFollowUpTask.findMany({
        where,
        orderBy: [{ dueAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          assignee: { select: { id: true, name: true } },
          order: {
            select: {
              store: { select: { id: true, name: true } },
              user: { select: { id: true, nickname: true, username: true, phone: true } },
            },
          },
        },
      }),
      this.prisma.retailFollowUpTask.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }
}
