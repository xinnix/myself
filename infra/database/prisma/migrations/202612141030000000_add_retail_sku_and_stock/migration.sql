-- ============================================================
-- M1 商品与库存地基
-- 1) 新增 ProductSku / StockBalance / StockMovement
-- 2) Product 加款号/季节/成本；Store 加类型；OrderItem/CartItem 加 SKU
-- 3) 数据回填：存量商品生成默认 SKU、预置总仓、购物车回填 sku_id
-- 说明：数据回填必须手写在迁移内（生产只跑 migrate deploy）
-- ============================================================

-- CreateEnum
CREATE TYPE "StoreType" AS ENUM ('WAREHOUSE', 'SHOP');

-- CreateEnum
CREATE TYPE "ProductSkuStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('PURCHASE_IN', 'TRANSFER_OUT', 'TRANSFER_IN', 'SALE', 'SALE_RELEASE', 'RETURN', 'ADJUST');

-- CreateEnum
CREATE TYPE "StockSourceType" AS ENUM ('ORDER', 'TRANSFER', 'STOCKTAKE', 'IMPORT', 'PURCHASE');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "cost_fen" INTEGER,
ADD COLUMN     "season" TEXT,
ADD COLUMN     "style_no" TEXT;

-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "type" "StoreType" NOT NULL DEFAULT 'SHOP';

-- AlterTable（先加可空列，回填后再收紧）
ALTER TABLE "order_items" ADD COLUMN     "sku_id" TEXT;
ALTER TABLE "cart_items" ADD COLUMN     "sku_id" TEXT;

-- CreateTable
CREATE TABLE "product_skus" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "sku_code" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "barcode" TEXT,
    "cost_fen" INTEGER NOT NULL DEFAULT 0,
    "price_fen" INTEGER,
    "status" "ProductSkuStatus" NOT NULL DEFAULT 'ACTIVE',
    "is_placeholder" BOOLEAN NOT NULL DEFAULT false,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "product_skus_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_balances" (
    "id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" TEXT NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "location_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "balance_after" INTEGER NOT NULL,
    "source_type" "StockSourceType" NOT NULL,
    "source_id" TEXT NOT NULL,
    "source_no" TEXT,
    "unit_cost_fen" INTEGER,
    "operator_type" TEXT,
    "operator_id" TEXT,
    "remark" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_skus_sku_code_key" ON "product_skus"("sku_code");

-- CreateIndex
CREATE UNIQUE INDEX "product_skus_barcode_key" ON "product_skus"("barcode");

-- CreateIndex
CREATE INDEX "product_skus_product_id_idx" ON "product_skus"("product_id");

-- CreateIndex
CREATE INDEX "product_skus_barcode_idx" ON "product_skus"("barcode");

-- CreateIndex
CREATE INDEX "product_skus_status_idx" ON "product_skus"("status");

-- CreateIndex
CREATE UNIQUE INDEX "product_skus_product_id_color_size_key" ON "product_skus"("product_id", "color", "size");

-- CreateIndex
CREATE INDEX "stock_balances_sku_id_idx" ON "stock_balances"("sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_balances_location_id_sku_id_key" ON "stock_balances"("location_id", "sku_id");

-- CreateIndex
CREATE INDEX "stock_movements_sku_id_created_at_idx" ON "stock_movements"("sku_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_location_id_created_at_idx" ON "stock_movements"("location_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_source_type_source_id_idx" ON "stock_movements"("source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_source_type_source_id_type_sku_id_key" ON "stock_movements"("source_type", "source_id", "type", "sku_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_style_no_key" ON "products"("style_no");

-- ============================================================
-- 数据回填
-- ============================================================

-- 预置总仓（D8：复用 Store，type=WAREHOUSE；code 唯一，重复执行幂等）
INSERT INTO "stores" ("id", "name", "code", "status", "type", "sort", "created_at", "updated_at")
VALUES ('store-central', '总仓', 'CENTRAL', 'ACTIVE', 'WAREHOUSE', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO UPDATE SET "type" = 'WAREHOUSE';

-- 为每个存量商品生成一个默认 SKU（不可售占位，is_placeholder=true）
INSERT INTO "product_skus" ("id", "product_id", "sku_code", "color", "size", "cost_fen", "price_fen", "status", "is_placeholder", "sort", "created_at", "updated_at")
SELECT
    'sku_default_' || p."id",
    p."id",
    'DEFAULT-' || p."id",
    '默认',
    '均码',
    COALESCE(p."cost_fen", 0),
    NULL,
    'ACTIVE',
    true,
    0,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "products" p
WHERE NOT EXISTS (
    SELECT 1 FROM "product_skus" s WHERE s."product_id" = p."id"
);

-- 购物车行回填到默认 SKU；无法回填的孤儿行删除（外键保证商品存在）
UPDATE "cart_items" c
SET "sku_id" = (
    SELECT s."id" FROM "product_skus" s WHERE s."product_id" = c."product_id" LIMIT 1
)
WHERE c."sku_id" IS NULL;

DELETE FROM "cart_items" WHERE "sku_id" IS NULL;

-- 收紧 cart_items.sku_id + 唯一键切换
ALTER TABLE "cart_items" ALTER COLUMN "sku_id" SET NOT NULL;

DROP INDEX "cart_items_user_id_product_id_key";

CREATE UNIQUE INDEX "cart_items_user_id_sku_id_key" ON "cart_items"("user_id", "sku_id");

CREATE INDEX "cart_items_sku_id_idx" ON "cart_items"("sku_id");

-- CreateIndex
CREATE INDEX "order_items_sku_id_idx" ON "order_items"("sku_id");

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_skus" ADD CONSTRAINT "product_skus_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_balances" ADD CONSTRAINT "stock_balances_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
