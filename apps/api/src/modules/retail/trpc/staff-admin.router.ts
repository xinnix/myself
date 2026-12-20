import { z } from 'zod';
import {
  CreateStaffEmployeeSchema,
  CreateStaffInviteSchema,
  UpdateStaffStoreSchema,
} from '@myself/shared';
import { getStaffService, permissionProcedure, router } from '../../../trpc/trpc';

export const staffAdminRouter = router({
  list: permissionProcedure('staff', 'read').query(async () => getStaffService().listStaff()),

  createEmployee: permissionProcedure('staff', 'manage')
    .input(CreateStaffEmployeeSchema)
    .mutation(async ({ ctx, input }) => getStaffService().createEmployee(input, ctx.user?.id)),

  updateStore: permissionProcedure('staff', 'manage')
    .input(UpdateStaffStoreSchema)
    .mutation(async ({ input }) => getStaffService().updateStore(input.employeeId, input.storeId)),

  createInvite: permissionProcedure('staff', 'manage')
    .input(CreateStaffInviteSchema)
    .mutation(async ({ ctx, input }) => getStaffService().createInvite(input, ctx.user?.id)),
});
