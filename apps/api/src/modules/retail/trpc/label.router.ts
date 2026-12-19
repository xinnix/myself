import { PreviewLabelsSchema, RecordPrintJobsSchema } from '@myself/shared';
import { getLabelService, permissionProcedure, router } from '../../../trpc/trpc';

export const labelRouter = router({
  preview: permissionProcedure('label', 'read')
    .input(PreviewLabelsSchema)
    .query(async ({ input }) => getLabelService().preview(input)),

  recordPrint: permissionProcedure('label', 'create')
    .input(RecordPrintJobsSchema)
    .mutation(async ({ input, ctx }) => getLabelService().recordPrintJobs(input, ctx.user?.id)),
});
