import { z } from 'zod';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AgentToolDef, ToolExecContext } from './types';
import type { CopilotTaskService } from '../../task/services/copilot-task.service';

/**
 * 跟进任务写操作工具（反哺 item 25：催办/改期，meiliclub M4-A 同款能力）。
 *
 * 底线：
 * - inputSchema 不收范围参数（只有 taskId），执行身份服务端解析：Boss/Aibot 会话的
 *   ctx.adminId（Admin.id）→ Admin.wecomUserid → Employee.wecomUserid（同一企微成员）
 *   解析销售身份；解析不到（管理员未绑定企微销售）直接报错，模型据此礼貌回告；
 * - 归属/范围判定全部在 CopilotTaskService（仅任务归属销售或无主可操作，
 *   范围外按 404 不泄露存在性），工具层不做第二套判定；
 * - 注册表把异常以 isError 回喂模型，执行成败均有审计（audit 日志）。
 */
export function createCopilotTaskTools(
  prisma: PrismaService,
  tasks: CopilotTaskService,
): AgentToolDef[] {
  return [urgeTaskTool(prisma, tasks), rescheduleTaskTool(prisma, tasks)];
}

/** 会话身份 → 企微销售 Employee：Admin.wecomUserid ↔ Employee.wecomUserid 同一企微成员 */
async function resolveEmployee(prisma: PrismaService, ctx: ToolExecContext) {
  if (!ctx.adminId) throw new Error('会话上下文缺失（adminId）');
  const admin = await prisma.admin.findUnique({
    where: { id: ctx.adminId },
    select: { wecomUserid: true },
  });
  if (!admin?.wecomUserid) {
    throw new Error('当前账号未绑定企微成员身份，无法操作销售任务');
  }
  const employee = await prisma.employee.findUnique({
    where: { wecomUserid: admin.wecomUserid },
    select: { id: true, name: true },
  });
  if (!employee) {
    throw new Error('当前账号未绑定企微销售身份，仅任务归属销售可操作');
  }
  return employee;
}

/** 催办任务：urgeCount 累计落 payload（不改任务状态与内容） */
function urgeTaskTool(prisma: PrismaService, tasks: CopilotTaskService): AgentToolDef {
  return {
    name: 'urge_task',
    label: '催办任务',
    platform: 'myself',
    description:
      '催办一条跟进任务，记录催办痕迹（累计催办次数 + 催办人），适合任务临期未办、顾客追问进度时使用。仅任务归属的销售可催办（无主任务任何销售可催办）；需要任务的 id（先从任务列表/详情拿到）；催办不会改变任务的状态。',
    inputSchema: z.object({
      taskId: z.string().min(1).max(64).describe('要催办的任务 id'),
      note: z
        .string()
        .max(200)
        .optional()
        .describe('催办备注（如「顾客今天到店，请优先处理」），可省略'),
    }),
    execute: async (args, ctx) => {
      const { taskId, note } = (args ?? {}) as { taskId?: string; note?: string };
      if (!taskId) throw new Error('taskId 不能为空');
      const employee = await resolveEmployee(prisma, ctx);
      const task = await tasks.urge(taskId, employee.id, note);
      const payload = (task.payload ?? {}) as Record<string, unknown>;
      const urgeCount = typeof payload.urgeCount === 'number' ? payload.urgeCount : undefined;
      return {
        summary: `已催办「${task.title ?? taskId}」${urgeCount != null ? `（累计催办 ${urgeCount} 次）` : ''}`,
        taskId: task.id,
        title: task.title,
        status: task.status,
        urgeCount,
      };
    },
  };
}

/** 任务改期：只动 triggerAt（不改内容/状态），原因落 payload 审计 */
function rescheduleTaskTool(prisma: PrismaService, tasks: CopilotTaskService): AgentToolDef {
  return {
    name: 'reschedule_task',
    label: '任务改期',
    platform: 'myself',
    description:
      '把一条跟进任务改期到新的触发时间（只改时间，不改任务内容）。仅任务归属的销售可改期（无主任务任何销售可改期）。需要任务 id 与新的触发时间 triggerAt（ISO 8601 字符串，如 2026-12-12T10:00:00+08:00），可附一句改期原因；用户说「改到周五」这类模糊时间时先换算成具体日期时间再调用。',
    inputSchema: z.object({
      taskId: z.string().min(1).max(64).describe('要改期的任务 id'),
      triggerAt: z.string().min(1).max(40).describe('新的触发时间（ISO 8601 字符串）'),
      reason: z.string().max(200).optional().describe('改期原因，可省略'),
    }),
    execute: async (args, ctx) => {
      const { taskId, triggerAt, reason } = (args ?? {}) as {
        taskId?: string;
        triggerAt?: string;
        reason?: string;
      };
      if (!taskId) throw new Error('taskId 不能为空');
      if (!triggerAt) throw new Error('triggerAt 不能为空，请传 ISO 8601 时间字符串');
      const trigger = new Date(triggerAt);
      if (Number.isNaN(trigger.getTime())) {
        throw new Error('triggerAt 格式不正确，请传 ISO 8601 时间字符串');
      }
      const employee = await resolveEmployee(prisma, ctx);
      const task = await tasks.reschedule(taskId, employee.id, {
        triggerAt: trigger,
        reason,
      });
      return {
        summary: `已把「${task.title ?? taskId}」改期到 ${task.triggerAt.toISOString()}`,
        taskId: task.id,
        title: task.title,
        status: task.status,
        triggerAt: task.triggerAt.toISOString(),
      };
    },
  };
}
