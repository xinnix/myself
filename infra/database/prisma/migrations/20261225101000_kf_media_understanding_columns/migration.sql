-- CreateEnum
CREATE TYPE "MessageMediaStatus" AS ENUM ('PENDING', 'DOWNLOADING', 'DOWNLOADED', 'UNDERSTOOD', 'FAILED', 'EXPIRED', 'SKIPPED');

-- AlterTable
ALTER TABLE "conversation_messages" ADD COLUMN     "media_asset_url" TEXT,
ADD COLUMN     "media_status" "MessageMediaStatus",
ADD COLUMN     "media_text" TEXT;

-- 初始化客服图片理解场景行（生产只跑 migrate deploy 不跑 seed，场景行随迁移走；
-- 幂等 ON CONFLICT：已有同 scene_key 配置不覆盖）
INSERT INTO "agent_profiles" ("id", "scene_key", "name", "enabled", "thinking_enabled", "created_at", "updated_at")
VALUES ('agent_profile_kf_media_vision', 'kf_media_vision', '客服图片理解', true, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("scene_key") DO NOTHING;
