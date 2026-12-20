-- CreateEnum
CREATE TYPE "StockInterestStatus" AS ENUM ('PENDING', 'NOTIFIED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StockInterestSource" AS ENUM ('STAFF', 'TRYON', 'ADMIN');

-- CreateEnum
CREATE TYPE "RetailOutreachTaskType" AS ENUM ('ARRIVAL_NOTICE', 'NEW_ARRIVAL', 'SEASON_CAMPAIGN', 'RECALL');

-- CreateEnum
CREATE TYPE "RetailOutreachTaskStatus" AS ENUM ('PENDING', 'DONE', 'DISMISSED');

-- CreateTable
CREATE TABLE "stock_interests" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "sku_code" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "user_id" TEXT,
    "contact_id" TEXT,
    "customer_name" TEXT,
    "phone" TEXT,
    "note" TEXT,
    "source" "StockInterestSource" NOT NULL DEFAULT 'STAFF',
    "status" "StockInterestStatus" NOT NULL DEFAULT 'PENDING',
    "created_by_id" TEXT,
    "created_by_type" TEXT,
    "notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_interests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_outreach_tasks" (
    "id" TEXT NOT NULL,
    "task_type" "RetailOutreachTaskType" NOT NULL,
    "status" "RetailOutreachTaskStatus" NOT NULL DEFAULT 'PENDING',
    "dedupe_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "draft_message" TEXT NOT NULL,
    "sent_message" TEXT,
    "payload" JSONB,
    "user_id" TEXT,
    "contact_id" TEXT,
    "customer_name" TEXT,
    "phone" TEXT,
    "assignee_id" TEXT,
    "store_id" TEXT,
    "product_id" TEXT,
    "sku_id" TEXT,
    "sku_code" TEXT,
    "campaign_id" TEXT,
    "stock_interest_id" TEXT,
    "due_at" TIMESTAMP(3),
    "done_at" TIMESTAMP(3),
    "handled_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retail_outreach_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_campaigns" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'SEASON',
    "season" TEXT,
    "category" TEXT,
    "size" TEXT,
    "message_template" TEXT NOT NULL,
    "target_count" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_interests_store_id_status_idx" ON "stock_interests"("store_id", "status");

-- CreateIndex
CREATE INDEX "stock_interests_sku_id_status_idx" ON "stock_interests"("sku_id", "status");

-- CreateIndex
CREATE INDEX "stock_interests_user_id_status_idx" ON "stock_interests"("user_id", "status");

-- CreateIndex
CREATE INDEX "stock_interests_contact_id_status_idx" ON "stock_interests"("contact_id", "status");

-- CreateIndex
CREATE INDEX "stock_interests_created_at_idx" ON "stock_interests"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "retail_outreach_tasks_dedupe_key_key" ON "retail_outreach_tasks"("dedupe_key");

-- CreateIndex
CREATE INDEX "retail_outreach_tasks_assignee_id_status_idx" ON "retail_outreach_tasks"("assignee_id", "status");

-- CreateIndex
CREATE INDEX "retail_outreach_tasks_store_id_status_idx" ON "retail_outreach_tasks"("store_id", "status");

-- CreateIndex
CREATE INDEX "retail_outreach_tasks_task_type_status_idx" ON "retail_outreach_tasks"("task_type", "status");

-- CreateIndex
CREATE INDEX "retail_outreach_tasks_status_due_at_idx" ON "retail_outreach_tasks"("status", "due_at");

-- CreateIndex
CREATE INDEX "retail_outreach_tasks_created_at_idx" ON "retail_outreach_tasks"("created_at");

-- CreateIndex
CREATE INDEX "retail_campaigns_created_at_idx" ON "retail_campaigns"("created_at");

-- AddForeignKey
ALTER TABLE "stock_interests" ADD CONSTRAINT "stock_interests_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_interests" ADD CONSTRAINT "stock_interests_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_interests" ADD CONSTRAINT "stock_interests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_interests" ADD CONSTRAINT "stock_interests_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "retail_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_outreach_tasks" ADD CONSTRAINT "retail_outreach_tasks_stock_interest_id_fkey" FOREIGN KEY ("stock_interest_id") REFERENCES "stock_interests"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- 权限初始化（与 infra/shared/src/admin-nav.ts GRANT_GROUPS、seed.ts 对齐）
INSERT INTO "permissions" ("id", "resource", "action", "description") VALUES
  ('perm_repurchase_read', 'repurchase', 'read', '查看复购经营看板 / 复购任务 / 缺货登记'),
  ('perm_repurchase_manage', 'repurchase', 'manage', '生成新品 / 换季 / 召回任务草稿')
ON CONFLICT ("resource", "action") DO NOTHING;
