-- ============================================================
-- M1 商品与库存地基（补丁 2）
-- 1) 供应商条码允许跨色码复用（Q4：条码不统一），唯一性交给吊牌码 sku_code
-- 2) 余额表加 DB 层非负约束（应用层条件更新之外的第二道保险）
-- ============================================================

DROP INDEX "product_skus_barcode_key";

ALTER TABLE "stock_balances"
ADD CONSTRAINT "stock_balances_quantity_non_negative" CHECK ("quantity" >= 0);
