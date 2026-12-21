import { z } from 'zod';
import {
  CreateSeasonCampaignSchema,
  GenerateNewArrivalTasksSchema,
  GenerateRecallTasksSchema,
  GetRepurchaseDashboardSchema,
  RetailOutreachTaskStatusSchema,
  RetailOutreachTaskTypeSchema,
  StockInterestStatusSchema,
} from '@myself/shared';
import {
  getOutreachTaskService,
  getRecallSchedulerService,
  getSeasonSchedulerService,
  getRepurchaseDashboardService,
  getStockInterestService,
  permissionProcedure,
  router,
} from '../../../trpc/trpc';

const pagination = {
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
  limit: z.number().int().positive().max(100).optional(),
};

function normalizePagination<T extends { pageSize?: number; limit?: number }>(input: T) {
  return { ...input, pageSize: input.pageSize ?? input.limit };
}

/** M5 复购经营：看板 / 触达任务 / 缺货登记 / 换季草稿（管理端只读 + 生成草稿） */
export const repurchaseRouter = router({
  dashboard: permissionProcedure('repurchase', 'read')
    .input(GetRepurchaseDashboardSchema.optional())
    .query(async ({ input }) => getRepurchaseDashboardService().dashboard(input ?? {})),

  outreachTasks: permissionProcedure('repurchase', 'read')
    .input(
      z
        .object({
          ...pagination,
          taskType: RetailOutreachTaskTypeSchema.optional(),
          status: RetailOutreachTaskStatusSchema.optional(),
          storeId: z.string().optional(),
          employeeId: z.string().optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getOutreachTaskService().listAdmin(normalizePagination(input ?? {})),
    ),

  stockInterests: permissionProcedure('repurchase', 'read')
    .input(
      z
        .object({
          ...pagination,
          status: StockInterestStatusSchema.optional(),
          storeId: z.string().optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getStockInterestService().listAdmin(normalizePagination(input ?? {})),
    ),

  campaigns: permissionProcedure('repurchase', 'read').query(async () =>
    getOutreachTaskService().listCampaigns(),
  ),

  /** 沉默召回定时调度配置（每日 06:00 Asia/Shanghai；阈值与低打扰冷却口径） */
  recallSchedule: permissionProcedure('repurchase', 'read').query(async () =>
    getRecallSchedulerService().recallConfig(),
  ),

  /** 换季草稿定时调度配置（每日 06:30 Asia/Shanghai；周期与默认筛选/文案口径） */
  seasonSchedule: permissionProcedure('repurchase', 'read').query(async () =>
    getSeasonSchedulerService().seasonConfig(),
  ),

  generateNewArrivalTasks: permissionProcedure('repurchase', 'manage')
    .input(GenerateNewArrivalTasksSchema)
    .mutation(async ({ input }) => getOutreachTaskService().generateNewArrivalTasks(input)),

  createSeasonCampaign: permissionProcedure('repurchase', 'manage')
    .input(CreateSeasonCampaignSchema)
    .mutation(async ({ ctx, input }) =>
      getOutreachTaskService().createSeasonCampaign(ctx.user?.id ?? null, input),
    ),

  generateRecallTasks: permissionProcedure('repurchase', 'manage')
    .input(GenerateRecallTasksSchema.optional())
    .mutation(async ({ ctx, input }) => {
      // 手动触发与定时调度共用同一份阈值/频控配置口径
      const config = getRecallSchedulerService().recallConfig();
      return getOutreachTaskService().generateRecallTasks({
        ...(input ?? {}),
        defaultCycleDays: input?.defaultCycleDays ?? config.defaultCycleDays,
        multiplier: input?.multiplier ?? config.multiplier,
        cooldownDays: input?.cooldownDays ?? config.cooldownDays,
        adminId: ctx.user?.id ?? null,
        trigger: 'MANUAL',
      });
    }),
});
