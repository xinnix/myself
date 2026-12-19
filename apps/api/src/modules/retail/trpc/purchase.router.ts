import { z } from 'zod';
import {
  PurchaseOrderDraftSchema,
  PurchaseOrderStatusSchema,
  RecognizePurchaseOrderSchema,
  ReceivePurchaseOrderSchema,
} from '@myself/shared';
import {
  getPurchaseRecognitionService,
  getPurchaseService,
  permissionProcedure,
  router,
} from '../../../trpc/trpc';

const pagination = {
  page: z.number().int().positive().optional(),
  pageSize: z.number().int().positive().max(100).optional(),
  limit: z.number().int().positive().max(100).optional(),
};

export const purchaseRouter = router({
  list: permissionProcedure('purchase', 'read')
    .input(
      z
        .object({
          ...pagination,
          status: PurchaseOrderStatusSchema.optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getPurchaseService().list({
        page: input?.page,
        pageSize: input?.pageSize ?? input?.limit,
        status: input?.status,
        search: input?.search,
      }),
    ),

  get: permissionProcedure('purchase', 'read')
    .input(z.object({ id: z.string().min(1) }))
    .query(async ({ input }) => getPurchaseService().get(input.id)),

  recognize: permissionProcedure('purchase', 'create')
    .input(RecognizePurchaseOrderSchema)
    .mutation(async ({ input }) => getPurchaseRecognitionService().recognize(input.imageUrl)),

  create: permissionProcedure('purchase', 'create')
    .input(PurchaseOrderDraftSchema)
    .mutation(async ({ input, ctx }) => getPurchaseService().createDraft(input, ctx.user?.id)),

  updateDraft: permissionProcedure('purchase', 'update')
    .input(PurchaseOrderDraftSchema.extend({ id: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const { id, ...draft } = input;
      return getPurchaseService().updateDraft(id, draft, ctx.user?.id);
    }),

  submit: permissionProcedure('purchase', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => getPurchaseService().submit(input.id, ctx.user?.id)),

  receive: permissionProcedure('purchase', 'update')
    .input(ReceivePurchaseOrderSchema.extend({ id: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const { id, ...payload } = input;
      return getPurchaseService().receive(id, payload, ctx.user?.id);
    }),

  close: permissionProcedure('purchase', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => getPurchaseService().close(input.id, ctx.user?.id)),

  cancel: permissionProcedure('purchase', 'update')
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ input, ctx }) => getPurchaseService().cancel(input.id, ctx.user?.id)),
});
