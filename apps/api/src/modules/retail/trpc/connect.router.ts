import { z } from 'zod';
import { TryOnFitSchema } from '@myself/shared';
import {
  getRetailFollowUpService,
  getTryOnService,
  permissionProcedure,
  router,
} from '../../../trpc/trpc';

const pagination = {
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
  // Refine dataProvider 自定义方法统一传 limit
  limit: z.number().int().positive().max(100).optional(),
};

function normalizePagination<T extends { pageSize?: number; limit?: number }>(input: T) {
  return { ...input, pageSize: input.pageSize ?? input.limit };
}

/** M4 连接：试穿反馈与回访任务（管理端只读列表） */
export const connectRouter = router({
  tryOns: permissionProcedure('tryon', 'read')
    .input(
      z
        .object({
          ...pagination,
          storeId: z.string().optional(),
          employeeId: z.string().optional(),
          fit: TryOnFitSchema.optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => getTryOnService().listAdmin(normalizePagination(input ?? {}))),

  followUps: permissionProcedure('followup', 'read')
    .input(
      z
        .object({
          ...pagination,
          storeId: z.string().optional(),
          employeeId: z.string().optional(),
          status: z.enum(['PENDING', 'DONE', 'DISMISSED']).optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getRetailFollowUpService().listAdmin(normalizePagination(input ?? {})),
    ),
});
