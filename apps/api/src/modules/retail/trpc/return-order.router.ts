import { z } from 'zod';
import { CreateReturnOrderSchema } from '@myself/shared';
import { getReturnOrderService, permissionProcedure, router } from '../../../trpc/trpc';

const pagination = {
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
  limit: z.number().int().positive().max(100).optional(),
};

/** M3 后续：退换货（管理端列表 / 可退订单 / 登记） */
export const returnOrderRouter = router({
  list: permissionProcedure('returnOrder', 'read')
    .input(
      z
        .object({
          ...pagination,
          storeId: z.string().optional(),
          orderId: z.string().optional(),
          type: z.enum(['RETURN', 'EXCHANGE']).optional(),
          status: z.enum(['COMPLETED']).optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getReturnOrderService().list({
        ...(input ?? {}),
        pageSize: input?.pageSize ?? input?.limit,
      }),
    ),

  get: permissionProcedure('returnOrder', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input }) => getReturnOrderService().get(input.id)),

  exchangeSkus: permissionProcedure('returnOrder', 'create')
    .input(z.object({ search: z.string().optional() }).optional())
    .query(async ({ input }) => getReturnOrderService().searchExchangeSkus(input?.search)),

  returnableOrders: permissionProcedure('returnOrder', 'create')
    .input(z.object({ storeId: z.string().optional() }).optional())
    .query(async ({ input }) => getReturnOrderService().listReturnableOrders(input?.storeId)),

  create: permissionProcedure('returnOrder', 'create')
    .input(CreateReturnOrderSchema)
    .mutation(async ({ ctx, input }) =>
      getReturnOrderService().create(input, { type: 'ADMIN', id: ctx.user?.id }),
    ),
});
