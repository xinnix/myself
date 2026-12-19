import { z } from 'zod';
import {
  CreateTransferSchema,
  ReceiveTransferSchema,
  SetTransferPickedSchema,
  TransferStatusSchema,
} from '@myself/shared';
import { getTransferService, permissionProcedure, router } from '../../../trpc/trpc';

const pagination = {
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
  limit: z.number().int().positive().max(100).optional(),
};

const adminOperator = (ctx: { user?: { id?: string } }) => ({
  type: 'ADMIN' as const,
  id: ctx.user?.id,
});

export const transferRouter = router({
  list: permissionProcedure('transfer', 'read')
    .input(
      z
        .object({
          ...pagination,
          status: TransferStatusSchema.optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getTransferService().list({
        page: input?.page,
        pageSize: input?.pageSize ?? input?.limit,
        status: input?.status,
        search: input?.search,
      }),
    ),

  get: permissionProcedure('transfer', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input }) => getTransferService().get(input.id)),

  create: permissionProcedure('transfer', 'create')
    .input(CreateTransferSchema)
    .mutation(async ({ ctx, input }) => getTransferService().create(input, ctx.user?.id)),

  setPicked: permissionProcedure('transfer', 'update')
    .input(SetTransferPickedSchema.extend({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...payload } = input;
      return getTransferService().setPicked(id, payload, adminOperator(ctx));
    }),

  pickAll: permissionProcedure('transfer', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => getTransferService().pickAll(input.id, adminOperator(ctx))),

  ship: permissionProcedure('transfer', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => getTransferService().ship(input.id, adminOperator(ctx))),

  receive: permissionProcedure('transfer', 'update')
    .input(ReceiveTransferSchema.extend({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const { id, ...payload } = input;
      return getTransferService().receive(id, payload, adminOperator(ctx));
    }),

  cancel: permissionProcedure('transfer', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => getTransferService().cancel(input.id, adminOperator(ctx))),

  close: permissionProcedure('transfer', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => getTransferService().close(input.id, adminOperator(ctx))),
});
