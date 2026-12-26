-- DropForeignKey
ALTER TABLE "coupons" DROP CONSTRAINT "coupons_contact_id_fkey";

-- AlterTable
ALTER TABLE "coupons" ADD COLUMN     "issuedVia" TEXT NOT NULL DEFAULT 'SIDEBAR',
ALTER COLUMN "contact_id" DROP NOT NULL,
ALTER COLUMN "issued_by_member_userid" DROP NOT NULL;

-- CreateTable
CREATE TABLE "coupon_grants" (
    "id" TEXT NOT NULL,
    "coupon_id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "source_channel" TEXT NOT NULL,
    "touch_status" TEXT NOT NULL DEFAULT 'PENDING',
    "source_ref" TEXT,
    "displayed_at" TIMESTAMP(3),
    "display_count" INTEGER NOT NULL DEFAULT 0,
    "notified_at" TIMESTAMP(3),
    "claimed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupon_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "points_notices" (
    "id" TEXT NOT NULL,
    "ledger_id" TEXT NOT NULL,
    "owner_user_id" TEXT NOT NULL,
    "touch_status" TEXT NOT NULL DEFAULT 'PENDING',
    "displayed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "points_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coupon_grants_coupon_id_key" ON "coupon_grants"("coupon_id");

-- CreateIndex
CREATE INDEX "coupon_grants_owner_user_id_touch_status_idx" ON "coupon_grants"("owner_user_id", "touch_status");

-- CreateIndex
CREATE UNIQUE INDEX "points_notices_ledger_id_key" ON "points_notices"("ledger_id");

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_grants" ADD CONSTRAINT "coupon_grants_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_grants" ADD CONSTRAINT "coupon_grants_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "points_notices" ADD CONSTRAINT "points_notices_ledger_id_fkey" FOREIGN KEY ("ledger_id") REFERENCES "points_ledgers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "points_notices" ADD CONSTRAINT "points_notices_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
