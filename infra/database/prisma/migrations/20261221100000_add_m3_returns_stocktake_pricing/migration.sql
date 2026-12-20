-- CreateEnum
CREATE TYPE "ReturnOrderType" AS ENUM ('RETURN', 'EXCHANGE');

-- CreateEnum
CREATE TYPE "ReturnOrderStatus" AS ENUM ('COMPLETED');

-- CreateEnum
CREATE TYPE "ReturnRefundMethod" AS ENUM ('CASH', 'ALIPAY', 'ORIGINAL');

-- CreateEnum
CREATE TYPE "StocktakeStatus" AS ENUM ('COMPLETED');

-- CreateEnum
CREATE TYPE "PriceChangeTargetType" AS ENUM ('PRODUCT', 'SKU');

-- AlterEnum
ALTER TYPE "StockSourceType" ADD VALUE 'RETURN';

-- CreateTable
CREATE TABLE "return_orders" (
    "id" TEXT NOT NULL,
    "return_no" TEXT NOT NULL,
    "type" "ReturnOrderType" NOT NULL DEFAULT 'RETURN',
    "status" "ReturnOrderStatus" NOT NULL DEFAULT 'COMPLETED',
    "order_id" TEXT NOT NULL,
    "order_no" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "sales_employee_id" TEXT,
    "refund_method" "ReturnRefundMethod" NOT NULL DEFAULT 'ORIGINAL',
    "refund_amount_fen" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "exchange_order_id" TEXT,
    "exchange_order_no" TEXT,
    "operator_type" TEXT,
    "operator_id" TEXT,
    "remark" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "return_order_items" (
    "id" TEXT NOT NULL,
    "return_order_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "sku_code" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_fen" INTEGER NOT NULL,
    "total_amount_fen" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stocktakes" (
    "id" TEXT NOT NULL,
    "stocktake_no" TEXT NOT NULL,
    "status" "StocktakeStatus" NOT NULL DEFAULT 'COMPLETED',
    "location_id" TEXT NOT NULL,
    "remark" TEXT,
    "operator_type" TEXT,
    "operator_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stocktakes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stocktake_items" (
    "id" TEXT NOT NULL,
    "stocktake_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "sku_code" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "system_qty" INTEGER NOT NULL,
    "counted_qty" INTEGER NOT NULL,
    "diff_qty" INTEGER NOT NULL,
    "reason" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stocktake_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_changes" (
    "id" TEXT NOT NULL,
    "batch_no" TEXT NOT NULL,
    "target_type" "PriceChangeTargetType" NOT NULL,
    "product_id" TEXT,
    "sku_id" TEXT,
    "sku_code" TEXT,
    "product_name" TEXT NOT NULL,
    "old_price_fen" INTEGER,
    "new_price_fen" INTEGER,
    "reason" TEXT NOT NULL,
    "operator_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "return_orders_return_no_key" ON "return_orders"("return_no");

-- CreateIndex
CREATE INDEX "return_orders_order_id_idx" ON "return_orders"("order_id");

-- CreateIndex
CREATE INDEX "return_orders_store_id_created_at_idx" ON "return_orders"("store_id", "created_at");

-- CreateIndex
CREATE INDEX "return_orders_sales_employee_id_created_at_idx" ON "return_orders"("sales_employee_id", "created_at");

-- CreateIndex
CREATE INDEX "return_orders_created_at_idx" ON "return_orders"("created_at");

-- CreateIndex
CREATE INDEX "return_order_items_return_order_id_idx" ON "return_order_items"("return_order_id");

-- CreateIndex
CREATE INDEX "return_order_items_order_item_id_idx" ON "return_order_items"("order_item_id");

-- CreateIndex
CREATE INDEX "return_order_items_sku_id_idx" ON "return_order_items"("sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "stocktakes_stocktake_no_key" ON "stocktakes"("stocktake_no");

-- CreateIndex
CREATE INDEX "stocktakes_location_id_created_at_idx" ON "stocktakes"("location_id", "created_at");

-- CreateIndex
CREATE INDEX "stocktakes_created_at_idx" ON "stocktakes"("created_at");

-- CreateIndex
CREATE INDEX "stocktake_items_stocktake_id_idx" ON "stocktake_items"("stocktake_id");

-- CreateIndex
CREATE INDEX "stocktake_items_sku_id_idx" ON "stocktake_items"("sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "stocktake_items_stocktake_id_sku_id_key" ON "stocktake_items"("stocktake_id", "sku_id");

-- CreateIndex
CREATE INDEX "price_changes_batch_no_idx" ON "price_changes"("batch_no");

-- CreateIndex
CREATE INDEX "price_changes_product_id_created_at_idx" ON "price_changes"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "price_changes_sku_id_created_at_idx" ON "price_changes"("sku_id", "created_at");

-- CreateIndex
CREATE INDEX "price_changes_created_at_idx" ON "price_changes"("created_at");

-- AddForeignKey
ALTER TABLE "return_orders" ADD CONSTRAINT "return_orders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_orders" ADD CONSTRAINT "return_orders_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_orders" ADD CONSTRAINT "return_orders_sales_employee_id_fkey" FOREIGN KEY ("sales_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_orders" ADD CONSTRAINT "return_orders_exchange_order_id_fkey" FOREIGN KEY ("exchange_order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_order_items" ADD CONSTRAINT "return_order_items_return_order_id_fkey" FOREIGN KEY ("return_order_id") REFERENCES "return_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_order_items" ADD CONSTRAINT "return_order_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "return_order_items" ADD CONSTRAINT "return_order_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stocktakes" ADD CONSTRAINT "stocktakes_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stocktake_items" ADD CONSTRAINT "stocktake_items_stocktake_id_fkey" FOREIGN KEY ("stocktake_id") REFERENCES "stocktakes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stocktake_items" ADD CONSTRAINT "stocktake_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_changes" ADD CONSTRAINT "price_changes_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- 权限初始化（与 infra/shared/src/admin-nav.ts GRANT_GROUPS、seed.ts 对齐）
INSERT INTO "permissions" ("id", "resource", "action", "description") VALUES
  ('perm_inventory_adjust', 'inventory', 'adjust', '库存盘点（盘盈盘亏调整）'),
  ('perm_pricing_change', 'pricing', 'change', '批量改价（促销 / 换季调价，含审计）'),
  ('perm_return_order_read', 'returnOrder', 'read', '查看退货换货单'),
  ('perm_return_order_create', 'returnOrder', 'create', '登记退货 / 换货')
ON CONFLICT ("resource", "action") DO NOTHING;
