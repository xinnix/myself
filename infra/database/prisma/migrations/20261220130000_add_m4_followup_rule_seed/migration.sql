-- 跟进任务规则初始化（生产只跑 migrate deploy 不跑 seed，规则行随迁移走）。
-- 拆到独立迁移：task_type = 'WEAR_FOLLOW_UP' 是 20261220061054_add_m4_connect 中
-- ALTER TYPE ADD VALUE 新增的枚举值，PostgreSQL 要求新枚举值提交后才能使用（否则 55P04）。
INSERT INTO "copilot_task_rules"
  ("id", "event_type", "name", "enabled", "delay_minutes", "title_template", "assign_to",
   "action", "task_type", "close_task_types", "close_match_key", "source_type", "source_key",
   "subject_key", "description", "created_at", "updated_at")
VALUES
  ('rule_wear_followup_delivered', 'trade.order_delivered', '穿着回访 → 交付 3 天后', true, NULL, NULL, NULL,
   'CREATE', 'WEAR_FOLLOW_UP', NULL, NULL, 'ORDER', 'orderId', 'orderId',
   '门店单交付完成后建穿着回访任务（默认 3 天，可配置）；无企微档案的顾客由 retail_follow_up_tasks 承接员工端待办。', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("event_type", "task_type") DO NOTHING;
