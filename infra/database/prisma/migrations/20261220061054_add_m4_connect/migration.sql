-- CreateEnum
CREATE TYPE "TryOnFit" AS ENUM ('TOO_LARGE', 'EXACT', 'TOO_SMALL');

-- CreateEnum
CREATE TYPE "RetailFollowUpTaskType" AS ENUM ('WEAR_FOLLOW_UP');

-- CreateEnum
CREATE TYPE "RetailFollowUpTaskStatus" AS ENUM ('PENDING', 'DONE', 'DISMISSED');

-- AlterEnum
ALTER TYPE "AdvisorAssignSource" ADD VALUE 'STORE_SALE';

-- AlterEnum
ALTER TYPE "CopilotTaskType" ADD VALUE 'WEAR_FOLLOW_UP';

-- CreateTable
CREATE TABLE "try_on_feedbacks" (
    "id" TEXT NOT NULL,
    "store_id" TEXT,
    "employee_id" TEXT,
    "user_id" TEXT,
    "contact_id" TEXT,
    "customer_name" TEXT,
    "order_id" TEXT,
    "product_id" TEXT NOT NULL,
    "sku_id" TEXT NOT NULL,
    "sku_code" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "fit" "TryOnFit" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "try_on_feedbacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_follow_up_tasks" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "order_no" TEXT NOT NULL,
    "user_id" TEXT,
    "contact_id" TEXT,
    "assignee_id" TEXT,
    "store_id" TEXT,
    "task_type" "RetailFollowUpTaskType" NOT NULL DEFAULT 'WEAR_FOLLOW_UP',
    "status" "RetailFollowUpTaskStatus" NOT NULL DEFAULT 'PENDING',
    "title" TEXT NOT NULL,
    "payload" JSONB,
    "due_at" TIMESTAMP(3) NOT NULL,
    "done_at" TIMESTAMP(3),
    "handled_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "retail_follow_up_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "try_on_feedbacks_user_id_created_at_idx" ON "try_on_feedbacks"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "try_on_feedbacks_contact_id_created_at_idx" ON "try_on_feedbacks"("contact_id", "created_at");

-- CreateIndex
CREATE INDEX "try_on_feedbacks_sku_id_created_at_idx" ON "try_on_feedbacks"("sku_id", "created_at");

-- CreateIndex
CREATE INDEX "try_on_feedbacks_store_id_created_at_idx" ON "try_on_feedbacks"("store_id", "created_at");

-- CreateIndex
CREATE INDEX "try_on_feedbacks_employee_id_created_at_idx" ON "try_on_feedbacks"("employee_id", "created_at");

-- CreateIndex
CREATE INDEX "retail_follow_up_tasks_assignee_id_status_due_at_idx" ON "retail_follow_up_tasks"("assignee_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "retail_follow_up_tasks_status_due_at_idx" ON "retail_follow_up_tasks"("status", "due_at");

-- CreateIndex
CREATE INDEX "retail_follow_up_tasks_store_id_status_idx" ON "retail_follow_up_tasks"("store_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "retail_follow_up_tasks_order_id_task_type_key" ON "retail_follow_up_tasks"("order_id", "task_type");

-- AddForeignKey
ALTER TABLE "try_on_feedbacks" ADD CONSTRAINT "try_on_feedbacks_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "try_on_feedbacks" ADD CONSTRAINT "try_on_feedbacks_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "try_on_feedbacks" ADD CONSTRAINT "try_on_feedbacks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "try_on_feedbacks" ADD CONSTRAINT "try_on_feedbacks_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "try_on_feedbacks" ADD CONSTRAINT "try_on_feedbacks_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "try_on_feedbacks" ADD CONSTRAINT "try_on_feedbacks_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "try_on_feedbacks" ADD CONSTRAINT "try_on_feedbacks_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "product_skus"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_follow_up_tasks" ADD CONSTRAINT "retail_follow_up_tasks_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_follow_up_tasks" ADD CONSTRAINT "retail_follow_up_tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 权限初始化（与 infra/shared/src/admin-nav.ts GRANT_GROUPS、seed.ts 对齐）
INSERT INTO "permissions" ("id", "resource", "action", "description") VALUES
  ('perm_tryon_read', 'tryon', 'read', '查看试穿反馈'),
  ('perm_followup_read', 'followup', 'read', '查看回访任务')
ON CONFLICT ("resource", "action") DO NOTHING;

-- 跟进任务规则初始化（生产只跑 migrate deploy 不跑 seed，规则行随迁移走）
INSERT INTO "copilot_task_rules"
  ("id", "event_type", "name", "enabled", "delay_minutes", "title_template", "assign_to",
   "action", "task_type", "close_task_types", "close_match_key", "source_type", "source_key",
   "subject_key", "description", "created_at", "updated_at")
VALUES
  ('rule_wear_followup_delivered', 'trade.order_delivered', '穿着回访 → 交付 3 天后', true, NULL, NULL, NULL,
   'CREATE', 'WEAR_FOLLOW_UP', NULL, NULL, 'ORDER', 'orderId', 'orderId',
   '门店单交付完成后建穿着回访任务（默认 3 天，可配置）；无企微档案的顾客由 retail_follow_up_tasks 承接员工端待办。', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("event_type", "task_type") DO NOTHING;
