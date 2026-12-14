-- ============================================================
-- M1 商品与库存地基（补丁）
-- 1) OrderItem 增加 SKU 快照列：历史订单不随 SKU 改名/停用漂移
-- 2) 总仓单例：同库最多一个未删除的 WAREHOUSE
-- ============================================================

ALTER TABLE "order_items" ADD COLUMN "sku_code_snapshot" TEXT,
ADD COLUMN "sku_color_snapshot" TEXT,
ADD COLUMN "sku_size_snapshot" TEXT;

-- 库级总仓单例（Prisma schema 不支持部分索引，手写于此；migrate diff 会忽略）
CREATE UNIQUE INDEX "stores_warehouse_singleton"
ON "stores" ("type")
WHERE "type" = 'WAREHOUSE' AND "deleted_at" IS NULL;
