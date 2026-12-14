import { z } from 'zod';
import { StockMovementTypeSchema, StockSourceTypeSchema } from '@myself/shared';
import { permissionProcedure, router, getStockService } from '../../../trpc/trpc';

const pagination = {
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
  // Refine dataProvider 自定义方法统一传 limit
  limit: z.number().int().positive().max(100).optional(),
};

function normalizePagination<T extends { pageSize?: number; limit?: number }>(input: T) {
  return { ...input, pageSize: input.pageSize ?? input.limit };
}

export const inventoryRouter = router({
  /** 库位下拉：总仓 + 门店 */
  locations: permissionProcedure('inventory', 'read').query(async ({ ctx }) => {
    return ctx.prisma.store.findMany({
      where: { deletedAt: null },
      orderBy: [{ type: 'asc' }, { sort: 'asc' }],
      select: { id: true, name: true, code: true, type: true, status: true },
    });
  }),

  balances: permissionProcedure('inventory', 'read')
    .input(
      z
        .object({
          ...pagination,
          locationId: z.string().optional(),
          search: z.string().optional(),
          onlyInStock: z.boolean().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => getStockService().listBalances(normalizePagination(input ?? {}))),

  movements: permissionProcedure('inventory', 'read')
    .input(
      z
        .object({
          ...pagination,
          locationId: z.string().optional(),
          skuId: z.string().optional(),
          type: StockMovementTypeSchema.optional(),
          sourceType: StockSourceTypeSchema.optional(),
          sourceId: z.string().optional(),
          search: z.string().optional(),
          startDate: z.string().optional(),
          endDate: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => getStockService().listMovements(normalizePagination(input ?? {}))),
});
