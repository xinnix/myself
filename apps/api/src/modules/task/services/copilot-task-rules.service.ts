import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import type { Event } from '@myself/database';
import {
  COPILOT_TASK_RULE_DEFS,
  COPILOT_TASK_RULE_EVENT_TYPES,
  buildRuleEventVars,
  readRuleVar,
  renderScenarioTemplate,
  type CopilotTaskRuleDef,
  type RuleEventVars,
} from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { EVENT_RECEIVED } from '../../event/services/event.service';
// DI 契约：constructor 注入参数必须值导入（import type 会在 emit 时擦除 design:paramtypes，
// Nest 报 UnknownDependenciesException——task.tools.ts 里的 type import 不参与 DI，无此约束）
import { CopilotTaskService } from './copilot-task.service';

/** 事件规则处理结果（诊断/测试用） */
export interface RuleOutcome {
  matched: boolean;
  action: 'CREATE' | 'CLOSE' | 'SKIPPED' | 'UNKNOWN';
  taskId?: string;
  closedCount?: number;
  reason?: string;
}

/** 登记行四参数（运营可改；列可空 = 回落代码默认） */
interface RuleOverrideRow {
  enabled: boolean;
  delayMinutes: number | null;
  titleTemplate: string | null;
  assignTo: string | null;
}

/**
 * 登记式跟进任务规则引擎（反哺 item 25，2026-12；ROADMAP「场景注册表」拍板同款）：
 *
 * - 事件白名单 = 代码里的 COPILOT_TASK_RULE_DEFS（shared 单源），不是库里可增删的通用规则；
 * - DB 表 copilot_task_rules 只管启停/延迟分钟/标题模板/派给谁（运营可改，列可空回落默认）；
 * - 每次事件处理现查登记行（无缓存）：保存即时生效；
 * - 订阅统一事件流 EVENT_RECEIVED（EventService 落库后广播），整体吞异常：
 *   事件打点绝不因规则失败炸回主链路（marketing-engine / agent-trigger 同款）；
 * - CREATE 幂等：sourceType+sourceId+taskType 三元唯一（CopilotTaskService.createTask
 *   内 P2002 幂等回查），sourceId 取业务对象 id（ORDER+orderId 与存量硬编码链同构，
 *   存量复购规则的幂等粒度迁移后不变）；
 * - CLOSE：按 subjectRef（关单键）收敛该业务对象的未完成任务 → CLOSED。
 */
@Injectable()
export class CopilotTaskRulesService {
  private readonly logger = new Logger(CopilotTaskRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly taskService: CopilotTaskService,
  ) {}

  /** 统一事件流到达即评估（只消费白名单事件；payload/身份键形状见 EVENT_CATALOG） */
  @OnEvent(EVENT_RECEIVED, { async: true })
  async onEventReceived(event: Event): Promise<void> {
    if (!(COPILOT_TASK_RULE_EVENT_TYPES as readonly string[]).includes(event.type)) return;
    try {
      const outcomes = await this.process(event);
      const created = outcomes.filter((o) => o.action === 'CREATE');
      if (created.length > 0) {
        this.logger.log(
          `[task-rules] 事件 ${event.type}(${event.id}) 触发建任务 ${created.length} 条`,
        );
      }
    } catch (err) {
      this.logger.warn(
        `[task-rules] 事件规则处理失败 type=${event.type} event=${event.id}: ${(err as Error).message}`,
      );
    }
  }

  /** 规则主入口（@OnEvent 与 spec 直调共用）：同事件多规则逐条执行 */
  async process(
    event: Pick<Event, 'id' | 'type' | 'payload' | 'userId' | 'contactId' | 'occurredAt'>,
  ): Promise<RuleOutcome[]> {
    const defs = COPILOT_TASK_RULE_DEFS.filter((d) => d.eventType === event.type);
    if (defs.length === 0) {
      return [{ matched: false, action: 'UNKNOWN', reason: '事件类型不在白名单' }];
    }
    // 幂等/关单键取值视图：事件载荷 + 顶层身份键并入（sourceKey 可指向 userId/contactId）
    const vars = buildRuleEventVars(event.payload as Record<string, unknown> | null, {
      userId: event.userId,
      contactId: event.contactId,
    });

    const outcomes: RuleOutcome[] = [];
    for (const def of defs) {
      const row = await this.loadRuleRow(def);
      if (row && !row.enabled) {
        outcomes.push({ matched: true, action: 'SKIPPED', reason: '规则已停用' });
        continue;
      }
      outcomes.push(
        def.action === 'CLOSE'
          ? await this.closeTasks(def, vars)
          : await this.createTask(def, row, event, vars),
      );
    }
    return outcomes;
  }

  /**
   * 复合键查登记行：CREATE 行按 (eventType, taskType)；CLOSE 行 taskType 为 NULL
   * （Prisma 复合唯一输入不接受 null，走 findFirst，唯一性由 partial 索引兜底）。
   * 查行失败回落代码默认（配置查询不中断规则执行）。
   */
  private async loadRuleRow(def: CopilotTaskRuleDef): Promise<RuleOverrideRow | null> {
    const query =
      def.action === 'CLOSE'
        ? this.prisma.copilotTaskRule.findFirst({
            where: { eventType: def.eventType, taskType: null },
          })
        : this.prisma.copilotTaskRule.findUnique({
            where: {
              eventType_taskType: {
                eventType: def.eventType,
                taskType: def.taskType as never,
              },
            },
          });
    return query
      .then((row) =>
        row
          ? {
              enabled: row.enabled,
              delayMinutes: row.delayMinutes,
              titleTemplate: row.titleTemplate,
              assignTo: row.assignTo,
            }
          : null,
      )
      .catch(() => null);
  }

  /** CREATE：建任务（幂等键 sourceType+sourceId+taskType，三元唯一 P2002 幂等跳过） */
  private async createTask(
    def: CopilotTaskRuleDef,
    row: RuleOverrideRow | null,
    event: {
      type: string;
      id: string;
      contactId?: string | null;
      userId?: string | null;
      occurredAt?: Date | null;
    },
    vars: RuleEventVars,
  ): Promise<RuleOutcome> {
    const sourceId = readRuleVar(vars, def.sourceKey);
    if (!sourceId) {
      return { matched: true, action: 'SKIPPED', reason: `缺幂等键 ${def.sourceKey ?? ''}` };
    }
    // 无企微客户档案 → 尝试用 userId 在 OneID 维度找已关联 Contact（M4：加微后侧边栏也能看到订单回访）；
    // 仍找不到则跳过（无企微档案的自有数据顾客由 retail_follow_up_tasks 承接员工端待办）。
    let contactId = event.contactId ?? null;
    if (!contactId && event.userId) {
      const linked = await this.prisma.contact
        .findFirst({ where: { userId: event.userId }, select: { id: true } })
        .catch(() => null);
      contactId = linked?.id ?? null;
    }
    // 无企微客户档案 → 无跟进对象（存量行为：小程序自主单/未注册用户跳过）
    if (!contactId) {
      return { matched: true, action: 'SKIPPED', reason: '无客户档案（contactId），跳过' };
    }
    const contact = await this.prisma.contact
      .findUnique({ where: { id: contactId }, select: { id: true } })
      .catch(() => null);
    if (!contact) {
      return { matched: true, action: 'SKIPPED', reason: '客户档案不存在，跳过' };
    }

    const occurredAt = event.occurredAt ?? new Date();
    const delayMinutes = row?.delayMinutes ?? def.delayMinutes;
    const titleTemplate = row?.titleTemplate ?? def.titleTemplate;
    const assignTo = row?.assignTo ?? def.assignTo;
    const title =
      renderScenarioTemplate(titleTemplate, vars as Record<string, string | null | undefined>) ||
      def.name;
    const triggerAt = new Date(occurredAt.getTime() + delayMinutes * 60_000);
    const payload: Record<string, unknown> = {
      ...((event as { payload?: Record<string, unknown> }).payload ?? {}),
      assignTo,
      ruleEventType: def.eventType,
      eventOccurredAt: occurredAt.toISOString(),
    };
    // 存量复购 payload 兼容键：侧边栏「已购 N 天」从 fulfilledAt 计算
    if (def.taskType === 'REPURCHASE') {
      payload.fulfilledAt = occurredAt.toISOString();
    }

    const result = await this.taskService.createTask({
      contactId,
      taskType: def.taskType as
        | 'REPURCHASE'
        | 'FOLLOW_UP'
        | 'ESCALATION'
        | 'AFTERSALE_FOLLOW_UP'
        | 'WELCOME_FOLLOW_UP'
        | 'WEAR_FOLLOW_UP',
      sourceType: (def.sourceType ?? 'EVENT') as 'ORDER' | 'EVENT',
      sourceId,
      title,
      triggerAt,
      subjectRef: readRuleVar(vars, def.subjectKey) ?? null,
      payload,
    });
    return { matched: true, action: 'CREATE', taskId: result.id };
  }

  /** CLOSE：按关单键关闭该业务对象的未完成任务（事实关闭，非人工处理） */
  private async closeTasks(def: CopilotTaskRuleDef, vars: RuleEventVars): Promise<RuleOutcome> {
    const ref = readRuleVar(vars, def.closeMatchKey);
    if (!ref) {
      return { matched: true, action: 'SKIPPED', reason: `缺关单键 ${def.closeMatchKey ?? ''}` };
    }
    const { count } = await this.prisma.copilotTask.updateMany({
      where: {
        subjectRef: ref,
        taskType: { in: (def.closeTaskTypes ?? []) as never },
        status: 'PENDING',
      },
      data: {
        status: 'CLOSED',
        doneAt: new Date(),
        handledBy: `rule:${def.eventType}`,
      },
    });
    return { matched: true, action: 'CLOSE', closedCount: count };
  }
}
