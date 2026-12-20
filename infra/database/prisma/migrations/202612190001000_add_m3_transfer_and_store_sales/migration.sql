-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('DRAFT', 'PICKING', 'SHIPPED', 'RECEIVED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OfflinePaymentMethod" AS ENUM ('CASH', 'ALIPAY');

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "bound_at" TIMESTAMP(3),
ADD COLUMN     "store_id" TEXT,
ADD COLUMN     "wechat_openid" TEXT,
ALTER COLUMN "wecom_userid" DROP NOT NULL;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "offline_payment_method" "OfflinePaymentMethod",
ADD COLUMN     "offline_received_amount_fen" INTEGER,
ADD COLUMN     "sales_employee_id" TEXT;

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" TEXT NOT NULL,
    "transfer_no" TEXT NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'DRAFT',
    "from_location_id" TEXT NOT NULL,
    "to_location_id" TEXT NOT NULL,
    "remark" TEXT,
    "created_by_id" TEXT,
    "shipped_by_id" TEXT,
    "shipped_by_type" TEXT,
    "shipped_at" TIMESTAMP(3),
    "received_by_id" TEXT,
    "received_by_type" TEXT,
    "received_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_items" (
    "id" TEXT NOT NULL,
    "transfer_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "sku_code" TEXT NOT NULL,
    "product_name" TEXT,
    "color" TEXT,
    "size" TEXT,
    "planned_qty" INTEGER NOT NULL DEFAULT 0,
    "picked_qty" INTEGER NOT NULL DEFAULT 0,
    "shipped_qty" INTEGER NOT NULL DEFAULT 0,
    "received_qty" INTEGER NOT NULL DEFAULT 0,
    "difference_qty" INTEGER NOT NULL DEFAULT 0,
    "difference_reason" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_transfer_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_invites" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "employee_id" TEXT NOT NULL,
    "store_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "bound_openid" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_invites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_transfer_no_key" ON "stock_transfers"("transfer_no");

-- CreateIndex
CREATE INDEX "stock_transfers_status_idx" ON "stock_transfers"("status");

-- CreateIndex
CREATE INDEX "stock_transfers_from_location_id_idx" ON "stock_transfers"("from_location_id");

-- CreateIndex
CREATE INDEX "stock_transfers_to_location_id_idx" ON "stock_transfers"("to_location_id");

-- CreateIndex
CREATE INDEX "stock_transfers_created_at_idx" ON "stock_transfers"("created_at");

-- CreateIndex
CREATE INDEX "stock_transfer_items_transfer_id_idx" ON "stock_transfer_items"("transfer_id");

-- CreateIndex
CREATE INDEX "stock_transfer_items_sku_id_idx" ON "stock_transfer_items"("sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_items_transfer_id_sku_id_key" ON "stock_transfer_items"("transfer_id", "sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_invites_code_key" ON "staff_invites"("code");

-- CreateIndex
CREATE INDEX "staff_invites_employee_id_idx" ON "staff_invites"("employee_id");

-- CreateIndex
CREATE INDEX "staff_invites_expires_at_idx" ON "staff_invites"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "employees_wechat_openid_key" ON "employees"("wechat_openid");

-- CreateIndex
CREATE INDEX "orders_sales_employee_id_idx" ON "orders"("sales_employee_id");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_sales_employee_id_fkey" FOREIGN KEY ("sales_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_invites" ADD CONSTRAINT "staff_invites_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 权限初始化（与 infra/shared/src/admin-nav.ts GRANT_GROUPS、seed.ts 对齐）
INSERT INTO "permissions" ("id", "resource", "action", "description") VALUES
  ('perm_transfer_read', 'transfer', 'read', '查看调拨发货单'),
  ('perm_transfer_create', 'transfer', 'create', '新建调拨发货单'),
  ('perm_transfer_update', 'transfer', 'update', '拣货 / 发货 / 收货确认 / 取消 / 结案'),
  ('perm_performance_read', 'performance', 'read', '查看门店与员工业绩'),
  ('perm_staff_read', 'staff', 'read', '查看员工端账号与绑定状态'),
  ('perm_staff_manage', 'staff', 'manage', '分配所属门店 / 生成员工端邀请码')
ON CONFLICT ("resource", "action") DO NOTHING;
