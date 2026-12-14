import { z } from 'zod';
import {
  COPILOT_TASK_RULE_DEFS,
  COPILOT_TASK_RULE_ACTION_META,
  COPILOT_TASK_RULE_ASSIGN_TO_META,
  UpdateCopilotTaskRuleSchema,
} from '@myself/shared';
import { router, permissionProcedure } from '../../../trpc/trpc';
import { ErrorCodes, NotFoundBusinessException } from '../../../core/exceptions';

/**
 * 跟进任务规则登记表（反哺 item 25，2026-12）管理端路由。
 *
 * 范围收窄（登记式拍板红线）：
 * - 只做既有规则行的启停与参数编辑（enabled/delayMinutes/titleTemplate/assignTo），
 *   不做增删规则行、不做规则逻辑编辑器——事件白名单与处理逻辑恒在代码
 *   （shared COPILOT_TASK_RULE_DEFS），本表只是登记表；
 * - getMany 以 shared 定义为准补齐（库未迁移到规则行也完整可见）；
 * - 生效路径即时：规则引擎（CopilotTaskRulesService.process）每次事件处理现查登记行
 *   （行值优先，列可空回落 DEF），无缓存——保存后下一条事件即按新值执行。
 */
export const copilotTaskRuleRouter = router({
  /** 入参宽松（dataProvider 传 page/limit 等）：规则是白名单全量小表，一律返回 DEF 合并全集 */
  getMany: permissionProcedure('copilottaskrule', 'read')
    .input(
      z
        .object({
          page: z.number().int().positive().optional(),
          limit: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().optional(),
          where: z.any().optional(),
          orderBy: z.any().optional(),
          include: z.any().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx }) => {
      let rows: Array<{
        id: string;
        eventType: string;
        taskType: string | null;
        enabled: boolean;
        delayMinutes: number | null;
        titleTemplate: string | null;
        assignTo: string | null;
        updatedAt: Date;
      }> = [];
      try {
        rows = await ctx.prisma.copilotTaskRule.findMany();
      } catch {
        // 登记表异常时仍返回 shared 默认（管理端可见性优先）
      }

      return COPILOT_TASK_RULE_DEFS.map((def) => {
        const row = rows.find(
          (r) => r.eventType === def.eventType && (r.taskType ?? null) === (def.taskType ?? null),
        );
        return {
          id: row?.id ?? '',
          eventType: def.eventType,
          name: def.name,
          action: def.action,
          actionLabel: COPILOT_TASK_RULE_ACTION_META[def.action],
          taskType: def.taskType ?? null,
          closeTaskTypes: def.closeTaskTypes ?? null,
          assignTo: row?.assignTo ?? def.assignTo,
          assignToLabel: COPILOT_TASK_RULE_ASSIGN_TO_META[row?.assignTo ?? def.assignTo],
          enabled: row?.enabled ?? true,
          // 可空值回落 DEF 展示（admin 表单 placeholder 提示当前默认）
          delayMinutes: row?.delayMinutes ?? null,
          defaultDelayMinutes: def.delayMinutes,
          titleTemplate: row?.titleTemplate ?? null,
          defaultTitleTemplate: def.titleTemplate,
          description: def.description ?? null,
          updatedAt: (row?.updatedAt ?? new Date(0)).toISOString(),
        };
      });
    }),

  /** update 只放行四个可配字段（strict 拒绝 action/taskType 等逻辑字段）；列写 null = 回落代码默认 */
  update: permissionProcedure('copilottaskrule', 'update')
    .input(
      z.object({
        id: z.string().min(1),
        data: UpdateCopilotTaskRuleSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await ctx.prisma.copilotTaskRule.findUnique({ where: { id: input.id } });
      if (!row) {
        throw new NotFoundBusinessException('CopilotTaskRule', input.id, ErrorCodes.NOT_FOUND);
      }
      return ctx.prisma.copilotTaskRule.update({
        where: { id: input.id },
        data: input.data,
      });
    }),
});
