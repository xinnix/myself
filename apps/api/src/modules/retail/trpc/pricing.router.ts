import { z } from 'zod';
import {
  ApplyPricingSchema,
  BatchChangePriceSchema,
  PublishProductsSchema,
  SetProductPriceSchema,
  SetSkuPriceSchema,
} from '@myself/shared';
import { getPricingService, permissionProcedure, router } from '../../../trpc/trpc';

export const pricingRouter = router({
  list: permissionProcedure('pricing', 'read')
    .input(
      z
        .object({
          page: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().max(100).optional(),
          limit: z.number().int().positive().max(100).optional(),
          stage: z.enum(['pending', 'priced', 'published']).optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getPricingService().list({
        page: input?.page,
        pageSize: input?.pageSize ?? input?.limit,
        stage: input?.stage,
        search: input?.search,
      }),
    ),

  applyBatch: permissionProcedure('pricing', 'update')
    .input(ApplyPricingSchema)
    .mutation(async ({ input, ctx }) => getPricingService().applyBatchPricing(input, ctx.user?.id)),

  setProductPrice: permissionProcedure('pricing', 'update')
    .input(SetProductPriceSchema)
    .mutation(async ({ input, ctx }) => getPricingService().setProductPrice(input, ctx.user?.id)),

  setSkuPrice: permissionProcedure('pricing', 'update')
    .input(SetSkuPriceSchema)
    .mutation(async ({ input, ctx }) => getPricingService().setSkuPrice(input, ctx.user?.id)),

  /** 批量改价（促销 / 换季）：独立权限 pricing:change，必须填写原因并全量审计 */
  changeBatch: permissionProcedure('pricing', 'change')
    .input(BatchChangePriceSchema)
    .mutation(async ({ input, ctx }) => getPricingService().changeBatch(input, ctx.user?.id)),

  priceChanges: permissionProcedure('pricing', 'read')
    .input(
      z
        .object({
          page: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().max(100).optional(),
          limit: z.number().int().positive().max(100).optional(),
          targetType: z.enum(['PRODUCT', 'SKU']).optional(),
          batchNo: z.string().optional(),
          productId: z.string().optional(),
          skuId: z.string().optional(),
          search: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) =>
      getPricingService().listPriceChanges({
        ...(input ?? {}),
        pageSize: input?.pageSize ?? input?.limit,
      }),
    ),

  publish: permissionProcedure('pricing', 'update')
    .input(PublishProductsSchema)
    .mutation(async ({ input, ctx }) => getPricingService().publish(input, ctx.user?.id)),
});
