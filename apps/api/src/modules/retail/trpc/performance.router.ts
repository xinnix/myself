import { GetPerformanceSchema } from '@myself/shared';
import { getPerformanceService, permissionProcedure, router } from '../../../trpc/trpc';

export const performanceRouter = router({
  summary: permissionProcedure('performance', 'read')
    .input(GetPerformanceSchema.optional())
    .query(async ({ input }) => getPerformanceService().summary(input ?? {})),
});
