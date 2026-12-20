import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../../prisma/prisma.service';
import { UserReminderService } from '../../service-desk/services/user-reminder.service';

/** 任务触发后保留天数：超期未处理自动降级 EXPIRED，不再重复提醒（PRD F7） */
const TASK_EXPIRE_AFTER_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 任务创建入参（通用入口：系统事件钩子 / 规则引擎 / admin 手建共用） */
export interface CreateCopilotTaskInput {
  contactId: string;
  taskType:
    | 'REPURCHASE'
    | 'FOLLOW_UP'
    | 'ESCALATION'
    | 'AFTERSALE_FOLLOW_UP'
    | 'WELCOME_FOLLOW_UP'
    | 'WEAR_FOLLOW_UP';
  sourceType?: 'ORDER' | 'ADMIN_MANUAL' | 'KF_ESCALATION' | 'AGENT_TRIGGER' | 'EVENT' | null; // 与 sourceId 组成幂等键；null = 无触发源（手建可多条）
  sourceId?: string | null;
  title?: string | null;
  payload?: Record<string, unknown>;
  triggerAt?: Date;
  assigneeId?: string | null; // 显式派单覆盖（如 KF 升级转接指定顾问）；缺省回落 Contact.ownerEmployeeId
  subjectRef?: string | null; // 关单键（规则引擎 CREATE 写入业务对象 id；CLOSE 规则按它收敛）
}

@Injectable()
export class CopilotTaskService {
  private readonly logger = new Logger(CopilotTaskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly userReminder: UserReminderService,
  ) {}

  /**
   * 通用任务生成入口：解析 Contact 归属销售派单（无主 = assigneeId NULL，侧边栏全员可见兜底）。
   * 幂等：[sourceType, sourceId, taskType] 联合唯一（仅自动触发源有），重复静默跳过；
   * contact 不存在抛 NotFound（admin 手建需要 UI 反馈），其余异常向上抛。
   */
  async createTask(input: CreateCopilotTaskInput): Promise<{ id: string }> {
    const contact = await this.prisma.contact.findUnique({
      where: { id: input.contactId },
      select: { id: true, ownerEmployeeId: true },
    });
    if (!contact) throw new NotFoundException('客户档案不存在');

    try {
      const task = await this.prisma.copilotTask.create({
        data: {
          contactId: input.contactId,
          taskType: input.taskType,
          sourceType: input.sourceType ?? null,
          sourceId: input.sourceId ?? null,
          title: input.title ?? null,
          subjectRef: input.subjectRef ?? null,
          triggerAt: input.triggerAt ?? new Date(),
          // 派单：显式指定优先（升级转接指定顾问），缺省归属销售；无主留空
          assigneeId: input.assigneeId !== undefined ? input.assigneeId : contact.ownerEmployeeId,
          payload: (input.payload ?? {}) as any,
        },
      });
      this.logger.log(
        `销售任务已生成: ${input.taskType} contact=${input.contactId} assignee=${input.assigneeId ?? contact.ownerEmployeeId ?? '无主'}`,
      );
      return { id: task.id };
    } catch (err: any) {
      if (err?.code === 'P2002') {
        this.logger.log(`销售任务已存在，幂等跳过: ${input.taskType} source=${input.sourceId}`);
        const existing = await this.prisma.copilotTask.findFirst({
          where: {
            taskType: input.taskType,
            sourceType: input.sourceType ?? null,
            sourceId: input.sourceId ?? null,
          },
          select: { id: true },
        });
        return { id: existing?.id ?? '' };
      }
      throw err;
    }
  }

  /**
   * 到期待跟进列表（侧边栏「待跟进」置顶数据源）。
   * 可见性：派单任务仅归属销售可见，无主任务任何销售可见（谁接待谁跟进）。
   * include 客户名/externalUserId：跨客户待办需要显示客户并支持跳转会话。
   */
  listDueForContact(contactId: string, opts?: { assigneeId?: string | null }) {
    const where: Record<string, unknown> = {
      contactId,
      status: 'PENDING',
      triggerAt: { lte: new Date() },
    };
    if (opts?.assigneeId) {
      where.OR = [{ assigneeId: null }, { assigneeId: opts.assigneeId }];
    } else {
      where.assigneeId = null; // 无法确认身份（非 Employee 白名单成员）→ 仅无主任务
    }
    return this.prisma.copilotTask.findMany({
      where,
      orderBy: { triggerAt: 'asc' },
      take: 20,
      include: { contact: { select: { nickname: true, externalUserId: true, openId: true } } },
    });
  }

  /**
   * 成员维度的全部到期任务（跨客户全局待办，侧边栏置顶区数据源）。
   * 可见性规则与 listDueForContact 一致；take 50（跨客户面比单客户面大）。
   */
  listDueForAssignee(opts?: { assigneeId?: string | null }) {
    const where: Record<string, unknown> = {
      status: 'PENDING',
      triggerAt: { lte: new Date() },
    };
    if (opts?.assigneeId) {
      where.OR = [{ assigneeId: null }, { assigneeId: opts.assigneeId }];
    } else {
      where.assigneeId = null;
    }
    return this.prisma.copilotTask.findMany({
      where,
      orderBy: { triggerAt: 'asc' },
      take: 50,
      include: { contact: { select: { nickname: true, externalUserId: true, openId: true } } },
    });
  }

  /**
   * 完成/忽略任务（仅 PENDING 可流转，updateMany 条件更新保证并发安全）。
   * handledBy = 实际处理人（企微 userid / admin:<id>），与派单归属 assigneeId 分离。
   */
  async complete(taskId: string, action: 'sent' | 'dismissed', handledBy: string) {
    const status = action === 'sent' ? 'DONE' : 'DISMISSED';
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { id: taskId, status: 'PENDING' },
      data: { status, handledBy, doneAt: new Date() },
    });
    if (count === 0) throw new Error('任务不存在或已处理');

    // C 端顾问服务动态：真发送完成的任务派生（best-effort 不阻断）。
    // 对外文案=真实发送的话术（suggestText）或任务类型模板；内部任务标题（销售口径）不透出 C 端
    if (action === 'sent') {
      try {
        const task = await this.prisma.copilotTask.findUnique({
          where: { id: taskId },
          select: { taskType: true, payload: true, contact: { select: { userId: true } } },
        });
        if (task?.contact?.userId) {
          const payload = task.payload as { suggestText?: unknown } | null;
          await this.userReminder.deriveAdvisorAction({
            userId: task.contact.userId,
            taskId,
            taskType: task.taskType,
            suggestText:
              typeof payload?.suggestText === 'string' && payload.suggestText.trim()
                ? payload.suggestText
                : null,
            doneAt: new Date(),
          });
        }
      } catch (err) {
        this.logger.warn(`顾问服务动态派生失败 (${taskId}): ${(err as Error).message}`);
      }
    }
    return { status };
  }

  /** 每小时扫描：触发后 30 天仍未处理的任务降级 EXPIRED（到期不重复触发） */
  @Cron(CronExpression.EVERY_HOUR)
  async expireStaleTasks() {
    const cutoff = new Date(Date.now() - TASK_EXPIRE_AFTER_DAYS * DAY_MS);
    const { count } = await this.prisma.copilotTask.updateMany({
      where: { status: 'PENDING', triggerAt: { lt: cutoff } },
      data: { status: 'EXPIRED' },
    });
    if (count > 0) this.logger.log(`过期跟进任务降级 ${count} 条`);
  }

  // ─── 催办 / 改期（反哺 item 25，M4-A 同款能力对齐 myself Employee 归属）──────

  /**
   * 归属校验：派单任务仅归属销售可操作；无主任务任何销售可操作（对齐侧边栏可见性
   * 「派单任务仅归属销售可见，无主任务任何销售可见」）。范围外任务按 404 抛出，
   * 不泄露他人派单任务的存在性。
   */
  private async getOperableTask(taskId: string, employeeId: string) {
    const task = await this.prisma.copilotTask.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        title: true,
        status: true,
        triggerAt: true,
        payload: true,
        assigneeId: true,
      },
    });
    if (!task || (task.assigneeId !== null && task.assigneeId !== employeeId)) {
      throw new NotFoundException('任务不存在');
    }
    return task;
  }

  /**
   * 催办：urgeCount 累计落 payload（不改变任务状态与内容）。
   * 仅 PENDING 可催办；操作者身份由渠道层解析为 Employee id 传入。
   */
  async urge(taskId: string, employeeId: string, note?: string) {
    const task = await this.getOperableTask(taskId, employeeId);
    if (task.status !== 'PENDING') throw new NotFoundException('任务不存在或已处理');
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const urgeCount = (typeof payload.urgeCount === 'number' ? payload.urgeCount : 0) + 1;
    const updated = await this.prisma.copilotTask.update({
      where: { id: taskId },
      data: {
        payload: {
          ...payload,
          urgeCount,
          lastUrgedAt: new Date().toISOString(),
          lastUrgedBy: employeeId,
          ...(note ? { urgeNote: note } : {}),
        } as any,
      },
    });
    this.logger.log(`任务已催办: ${taskId} 累计 ${urgeCount} 次 by ${employeeId}`);
    return updated;
  }

  /** 改期：只动 triggerAt（不改内容/状态）；原因落 payload 审计 */
  async reschedule(
    taskId: string,
    employeeId: string,
    input: { triggerAt: Date; reason?: string },
  ) {
    const task = await this.getOperableTask(taskId, employeeId);
    if (task.status !== 'PENDING') throw new NotFoundException('任务不存在或已处理');
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const updated = await this.prisma.copilotTask.update({
      where: { id: taskId },
      data: {
        triggerAt: input.triggerAt,
        payload: {
          ...payload,
          ...(input.reason ? { rescheduleReason: input.reason } : {}),
        } as any,
      },
    });
    this.logger.log(`任务已改期: ${taskId} → ${input.triggerAt.toISOString()} by ${employeeId}`);
    return updated;
  }
}
