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
    .mutation(async ({ ctx, input }) =>
      getOutreachTaskService().generateRecallTasks({
        ...(input ?? {}),
        adminId: ctx.user?.id ?? null,
      }),
    ),
});
