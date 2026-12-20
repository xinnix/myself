import { z } from 'zod';

// ============================================
// 跟进任务规则登记表 —— 代码侧真源（ROADMAP「场景注册表」拍板同款：配置参数与文案，不配置逻辑）
//
// 事件白名单与规则逻辑（建任务/关单）写在代码（本文件 COPILOT_TASK_RULE_DEFS），
// 数据库表 copilot_task_rules 只承载运营参数（启停/延迟分钟/标题模板/派给谁），
// 行值覆盖代码默认（列可空 = 回落默认）。已登记规则的参数调整零发版；
// 新事件接入 = 改本白名单 + 代码执行器，走常规发版。
// ============================================

/** 规则动作：逻辑在代码，登记表只标 CREATE（建任务）/ CLOSE（按关单键关任务） */
export const COPILOT_TASK_RULE_ACTIONS = ['CREATE', 'CLOSE'] as const;
export type CopilotTaskRuleAction = (typeof COPILOT_TASK_RULE_ACTIONS)[number];

export const COPILOT_TASK_RULE_ACTION_META: Record<CopilotTaskRuleAction, string> = {
  CREATE: '生成任务',
  CLOSE: '关闭任务',
};

/** 派给谁（登记表 assignTo）。myself 派单唯一语义 = 客户归属销售（Contact.ownerEmployeeId），
 * 单值起步；后续多派单语义在此扩值。 */
export const COPILOT_TASK_RULE_ASSIGN_TOS = ['CONTACT_OWNER'] as const;
export type CopilotTaskRuleAssignTo = (typeof COPILOT_TASK_RULE_ASSIGN_TOS)[number];

export const COPILOT_TASK_RULE_ASSIGN_TO_META: Record<CopilotTaskRuleAssignTo, string> = {
  CONTACT_OWNER: '客户归属销售',
};

// ─── 事件白名单（EVENT_CATALOG 子集，适合任务化的事件键）────────────────────
// 新键必须先在 event-catalog.ts 登记，否则 emit 静默丢弃。

export const COPILOT_TASK_RULE_EVENT_TYPES = [
  'trade.order_shipped',
  'trade.order_delivered',
  'trade.order_cancelled',
  'trade.order_refunded',
  'identity.user_registered',
] as const;
export type CopilotTaskRuleEventType = (typeof COPILOT_TASK_RULE_EVENT_TYPES)[number];

// ─── 规则定义（代码默认值；DB 行按四参数覆盖）──────────────────────────────

export interface CopilotTaskRuleDef {
  eventType: CopilotTaskRuleEventType;
  name: string;
  /** 逻辑在代码：CREATE 建任务 / CLOSE 按关单键关闭未完成任务 */
  action: CopilotTaskRuleAction;
  /** CREATE：生成的任务类型（CLOSE 规则无） */
  taskType?: string;
  /** CLOSE：关闭哪些任务类型 */
  closeTaskTypes?: string[];
  /** CLOSE：用事件键取关单键（匹配任务 subjectRef） */
  closeMatchKey?: string;
  /** CREATE：建任务写入的 CopilotTaskSourceType；sourceId 取事件键 sourceKey（CLOSE 规则无） */
  sourceType?: string;
  /** CREATE：幂等键来源键名（事件载荷键；userId/contactId 取事件顶层身份键） */
  sourceKey?: string;
  /** CREATE：任务 subjectRef（关单键）来源键名 */
  subjectKey?: string;
  assignTo: CopilotTaskRuleAssignTo;
  /** 代码默认延迟（分钟）；DB 行 delayMinutes 非空时覆盖 */
  delayMinutes: number;
  titleTemplate: string;
  description?: string;
}

/** 幂等/关单键取值视图：事件载荷 + 顶层身份键并入（sourceKey/subjectKey/closeMatchKey 统一从这里取） */
export interface RuleEventVars {
  [key: string]: unknown;
}

const DAY_MINUTES = 24 * 60;

/**
 * 首批规则（2026-12 反哺 item 25）：
 * - 复购跟进 = 存量 createRepurchaseForOrder 迁移（行为不回退：幂等键仍 ORDER+orderId、
 *   默认延迟仍 35 天、无企微客户档案仍跳过；延迟/启停改由登记行可配）；
 * - 取消/退款关单 = 复购任务按 subjectRef（orderId）收敛，避免对已流失交易催复购；
 * - 退款安抚 / 新客首访 = 登记式引擎首批新规则样本（同事件多规则逐条执行）。
 */
export const COPILOT_TASK_RULE_DEFS: readonly CopilotTaskRuleDef[] = [
  {
    eventType: 'trade.order_shipped',
    name: '复购跟进 → 发货 35 天后',
    action: 'CREATE',
    taskType: 'REPURCHASE',
    sourceType: 'ORDER',
    sourceKey: 'orderId',
    subjectKey: 'orderId',
    assignTo: 'CONTACT_OWNER',
    delayMinutes: 35 * DAY_MINUTES,
    titleTemplate: '{{#productName}}{{productName}} {{/productName}}已发货 35 天，请做复购跟进',
    description:
      '存量规则迁移：原 createRepurchaseForOrder 硬编码（默认 35 天，平台参数/服务场景可配）。',
  },
  {
    eventType: 'trade.order_delivered',
    name: '穿着回访 → 交付 3 天后',
    action: 'CREATE',
    taskType: 'WEAR_FOLLOW_UP',
    sourceType: 'ORDER',
    sourceKey: 'orderId',
    subjectKey: 'orderId',
    assignTo: 'CONTACT_OWNER',
    delayMinutes: 3 * DAY_MINUTES,
    titleTemplate:
      '{{#productName}}「{{productName}}」{{/productName}}已交付 3 天，请回访穿着是否合适',
    description:
      '门店单交付完成后建穿着回访任务（默认 3 天，可配）；无企微档案的顾客由 retail_follow_up_tasks 承接员工端待办。',
  },
  {
    eventType: 'trade.order_cancelled',
    name: '订单取消 → 关闭复购任务',
    action: 'CLOSE',
    closeTaskTypes: ['REPURCHASE'],
    closeMatchKey: 'orderId',
    assignTo: 'CONTACT_OWNER',
    delayMinutes: 0,
    titleTemplate: '订单已取消，关闭复购跟进任务',
    description: '按 subjectRef（orderId）关闭该订单未完成的复购任务。',
  },
  {
    eventType: 'trade.order_refunded',
    name: '订单退款 → 关闭复购任务',
    action: 'CLOSE',
    closeTaskTypes: ['REPURCHASE'],
    closeMatchKey: 'orderId',
    assignTo: 'CONTACT_OWNER',
    delayMinutes: 0,
    titleTemplate: '订单已退款，关闭复购跟进任务',
    description: '同事件第二条规则另建退款安抚任务（逐条执行）。',
  },
  {
    eventType: 'trade.order_refunded',
    name: '退款安抚 → 立即跟进',
    action: 'CREATE',
    taskType: 'AFTERSALE_FOLLOW_UP',
    sourceType: 'EVENT',
    sourceKey: 'orderId',
    subjectKey: 'orderId',
    assignTo: 'CONTACT_OWNER',
    delayMinutes: 0,
    titleTemplate: '{{#productName}}「{{productName}}」{{/productName}}订单已退款，请做安抚回访',
    description: '与关单规则同事件逐条执行：先关复购任务，再建安抚任务。',
  },
  {
    eventType: 'identity.user_registered',
    name: '新客首访 → 注册 1 天后',
    action: 'CREATE',
    taskType: 'WELCOME_FOLLOW_UP',
    sourceType: 'EVENT',
    sourceKey: 'userId',
    subjectKey: 'userId',
    assignTo: 'CONTACT_OWNER',
    delayMinutes: DAY_MINUTES,
    titleTemplate: '新会员 {{customerName}} 注册 1 天，请做首访激活',
    description: '延迟 1 天；无归属销售时任务无主（侧边栏全员可见兜底）。',
  },
];

// ─── 管理端更新契约（strict 只放行四个可配字段；逻辑字段不可改）──────────────

/** update 只放行四个可配字段；strict 拒绝 action/taskType/closeTaskTypes 等逻辑字段。
 * 列可空 = 回落代码默认（NULL 即恢复出厂）。 */
export const UpdateCopilotTaskRuleSchema = z
  .object({
    enabled: z.boolean(),
    // 三个规则行参数可写 null = 清除覆盖、回落代码默认（管理端「清空字段保存」即此语义）
    delayMinutes: z.number().int().min(0).max(129_600).nullable(), // 上限 90 天
    titleTemplate: z.string().trim().min(1, '标题模板不能为空').max(500).nullable(),
    assignTo: z.enum(COPILOT_TASK_RULE_ASSIGN_TOS).nullable(),
  })
  .strict()
  .partial();

export type UpdateCopilotTaskRuleInput = z.infer<typeof UpdateCopilotTaskRuleSchema>;

/** 幂等/关单键视图合并：事件载荷 + 顶层身份键（userId/contactId）并入 */
export function buildRuleEventVars(
  payload: Record<string, unknown> | null | undefined,
  identity: { userId?: string | null; contactId?: string | null },
): RuleEventVars {
  return {
    ...(payload ?? {}),
    userId: identity.userId ?? undefined,
    contactId: identity.contactId ?? undefined,
  };
}

/** 从取值视图读键（缺失/空串返回 undefined） */
export function readRuleVar(vars: RuleEventVars, key: string | undefined): string | undefined {
  if (!key) return undefined;
  const v = vars[key];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}
