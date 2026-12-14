/**
 * 顾客记忆 user_id 存量回填（一次性/可反复执行，幂等）
 *
 * 把 contact 维度的存量记忆按「人」回填 user 维度（决策逻辑见 memory-user-backfill-plan.ts）：
 * ① contact.userId 直挂（OneID 桥接权威）→ 回填
 * ② contact.phone → User.phone 唯一命中 → 回填
 * ③ 歧义/缺匹配/键冲突/墓碑 → 保持挂 contact 不动（宁可少回填不可错绑；
 *    union 注入不丢这些行，仅不落 user 键）
 *
 * 运行：pnpm --filter @myself/api exec tsx scripts/memory-user-backfill.ts [--dry-run]
 * 幂等：条件更新（仅 userId 为空的行），RETIRED 墓碑不回填；
 * 行序按 status 升序（ACTIVE → NEEDS_REVIEW → SUPERSEDED），同人多 contact 键冲突时
 * 可注入行优先拿到 user 键，落败行保持挂 contact。
 */
import { config } from 'dotenv';
config({ path: '../../.env' });
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@myself/database';
import {
  planMemoryUserBackfill,
  type BackfillMemoryRow,
} from '../src/modules/contact-memory/services/memory-user-backfill-plan';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

  try {
    // phone → user ids 预聚合（User.phone 无唯一约束，必须数命中个数判唯一）
    const users = await prisma.user.findMany({
      where: { phone: { not: null } },
      select: { id: true, phone: true },
    });
    const usersByPhone = new Map<string, string[]>();
    for (const u of users) {
      const list = usersByPhone.get(u.phone!) ?? [];
      list.push(u.id);
      usersByPhone.set(u.phone!, list);
    }

    // user 维度已占用键（唯一索引防冲突）
    const userRows = await prisma.contactMemory.findMany({
      where: { userId: { not: null } },
      select: { userId: true, stableKey: true },
    });
    const occupiedUserKeys = new Set(userRows.map((r) => `${r.userId}:${r.stableKey}`));

    // 待回填行：contact 维度且未挂 user；RETIRED 墓碑不跟随人（人工删除即删除）
    const rows: BackfillMemoryRow[] = await prisma.contactMemory.findMany({
      where: { userId: null, contactId: { not: null }, status: { not: 'RETIRED' } },
      orderBy: { status: 'asc' },
      select: {
        id: true,
        contactId: true,
        userId: true,
        stableKey: true,
        contact: { select: { userId: true, phone: true } },
      },
    });

    const decisions = planMemoryUserBackfill(rows, { usersByPhone, occupiedUserKeys });
    const counts = { backfill: 0, ambiguous: 0, skipped: 0, already: 0 };
    const skipReasons: Record<string, number> = {};
    for (const d of decisions) {
      if (d.action === 'backfill') {
        counts.backfill++;
        if (!dryRun) {
          try {
            // 条件更新（userId 为空才写），幂等 + 防并发双跑
            await prisma.contactMemory.updateMany({
              where: { id: d.memoryId, userId: null },
              data: { userId: d.userId },
            });
          } catch {
            // 唯一键兜底（理论上 plan 已防）：计入冲突跳过，行保持挂 contact
            counts.skipped++;
          }
        }
      } else if (d.reason === 'phone_not_unique') {
        counts.ambiguous++;
        skipReasons[d.reason] = (skipReasons[d.reason] ?? 0) + 1;
      } else if (d.reason === 'already_user_dim') {
        counts.already++;
      } else {
        counts.skipped++;
        skipReasons[d.reason] = (skipReasons[d.reason] ?? 0) + 1;
      }
    }

    console.log(
      `${dryRun ? '[DRY-RUN] ' : ''}待回填行=${rows.length} → 回填=${counts.backfill} ` +
        `歧义=${counts.ambiguous} 跳过=${counts.skipped}（明细 ${JSON.stringify(skipReasons)}）` +
        ` 已挂user维=${counts.already}`,
    );
    if (!dryRun) {
      const userDimTotal = await prisma.contactMemory.count({ where: { userId: { not: null } } });
      const total = await prisma.contactMemory.count();
      console.log(`回填后: contact_memories=${total} 挂user维=${userDimTotal}`);
    } else {
      console.log('dry-run 不写库；确认计数无误后去掉 --dry-run 正式执行。');
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main();
