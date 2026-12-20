import { Injectable, Logger } from '@nestjs/common';
import {
  ContactMemoryExtract,
  ContactMemoryStatus,
  ContactMemoryType,
  MEMORY_ACTIVE_CONFIDENCE,
  MEMORY_PROMPT_MAX_CHARS,
  MEMORY_PROMPT_MAX_ITEMS,
  normalizeMemoryKey,
} from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';

/** 注入/展示组序：禁忌置顶（健康安全优先），授权殿后 */
const TYPE_ORDER: ContactMemoryType[] = [
  'TABOO',
  'PREFERENCE',
  'CYCLE',
  'CONTEXT',
  'HISTORY',
  'AUTHORIZATION',
];

const TYPE_LABEL: Record<ContactMemoryType, string> = {
  PREFERENCE: '偏好',
  TABOO: '禁忌',
  CYCLE: '周期',
  HISTORY: '历史',
  CONTEXT: '场景',
  AUTHORIZATION: '授权',
};

export interface ApplyRunResultContext {
  /** 画像触发来源（落 sourceRef，溯源用） */
  trigger: string;
}

export interface ApplyRunResultStats {
  created: number;
  updated: number;
  superseded: number;
  skippedProtected: number;
}

export interface ManualMemoryInput {
  contactId?: string; // 企微联系人维度主体（与 userId 二选一）
  userId?: string; // 商城 User 维度主体（双轨；contactId 可空后承接无企微联系人场景）
  id?: string; // 有 = 编辑既有条目（自动上锁）
  type: ContactMemoryType;
  subject: string;
  content: string;
  confidence?: number;
}

export interface ManualMemorySource {
  type: 'manual' | 'admin' | 'sidebar' | 'tryon';
  ref?: string; // adminId / member.userId / employeeId（tryon）
}

/** 注入/展示用的行形状（Prisma ContactMemory 的子集，sidebar/admin/KF 共用） */
export type ContactMemoryRow = {
  id: string;
  type: ContactMemoryType;
  subject: string;
  content: string;
  confidence: number;
  weight: number;
  status: ContactMemoryStatus;
  note: string | null;
  lockedAt: Date | null;
  sourceType: string;
  sourceExcerpt: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * 客户结构化记忆（ContactMemory，vision §8）：合并算法 + prompt 渲染的单源。
 * - 合并：LLM 全量产出按 normalizeMemoryKey diff——「缺失=保留」，删除只认显式 retract；
 *   人工条目（sourceType≠profile_run）与行级锁（lockedAt）免疫 LLM；
 *   RETIRED/SUPERSEDED 键被再次提取时原行复活（审计留同一条链）
 * - 渲染：formatForPrompt 组序固定（禁忌置顶）、带短 ID、双预算截断
 */
@Injectable()
export class ContactMemoryService {
  private readonly logger = new Logger(ContactMemoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 画像运行产出 → 记忆表 diff 合并（防幻觉核心）。
   * 失败由调用方兜底（不影响画像段落落库），这里内部不抛。
   */
  async applyRunResult(
    contactId: string,
    memories: ContactMemoryExtract[],
    retractions: ContactMemoryRetractInput[],
    ctx: ApplyRunResultContext,
  ): Promise<ApplyRunResultStats> {
    const stats: ApplyRunResultStats = {
      created: 0,
      updated: 0,
      superseded: 0,
      skippedProtected: 0,
    };
    if (!memories.length && !retractions.length) return stats;
    try {
      const existing = await this.prisma.contactMemory.findMany({
        where: { contactId, status: { not: 'RETIRED' } },
      });
      const byKey = new Map(
        existing.map((row) => [normalizeMemoryKey(row.type, row.subject), row]),
      );
      const now = new Date();

      for (const m of memories) {
        const row = byKey.get(normalizeMemoryKey(m.type, m.subject));
        const data = {
          content: m.content,
          confidence: m.confidence,
          weight: m.weight, // 重要性跟随最新提取（与 content/confidence 同源联合产出；锁定/人工行走上方保护分支天然不动）
          status: (m.confidence >= MEMORY_ACTIVE_CONFIDENCE
            ? 'ACTIVE'
            : 'NEEDS_REVIEW') as ContactMemoryStatus,
          sourceType: 'profile_run',
          sourceRef: ctx.trigger,
          sourceExcerpt: m.excerpt || null,
          sourceRunAt: now,
        };
        if (!row) {
          // upsert 兜底 RETIRED 键复活（Map 只装了 not RETIRED）
          await this.prisma.contactMemory.upsert({
            where: {
              contactId_stableKey: {
                contactId,
                stableKey: normalizeMemoryKey(m.type, m.subject),
              },
            },
            create: {
              contactId,
              type: m.type,
              subject: m.subject,
              stableKey: normalizeMemoryKey(m.type, m.subject),
              ...data,
            },
            update: { ...data, lockedAt: null, note: null, confirmedAt: null },
          });
          stats.created++;
          continue;
        }
        if (row.lockedAt || row.sourceType !== 'profile_run') {
          stats.skippedProtected++;
          continue;
        }
        await this.prisma.contactMemory.update({
          where: { id: row.id },
          data,
        });
        stats.updated++;
      }

      for (const r of retractions) {
        if (!r.subject) continue;
        const row = byKey.get(normalizeMemoryKey(r.type, r.subject));
        if (!row || row.lockedAt || row.sourceType !== 'profile_run') continue;
        await this.prisma.contactMemory.update({
          where: { id: row.id },
          data: { status: 'SUPERSEDED', note: r.reason || null },
        });
        stats.superseded++;
      }
      if (stats.created || stats.updated || stats.superseded || stats.skippedProtected) {
        this.logger.log(
          `[contact-memory] 合并完成 contact=${contactId} trigger=${ctx.trigger} ` +
            `新建:${stats.created} 更新:${stats.updated} 废弃:${stats.superseded} 受保护跳过:${stats.skippedProtected}`,
        );
      }
      return stats;
    } catch (err: unknown) {
      this.logger.warn(
        `[contact-memory] 合并失败 contact=${contactId}: ${(err as Error)?.message}`,
      );
      return stats;
    }
  }

  /**
   * 注入用可入 prompt 的记忆（ACTIVE + NEEDS_REVIEW，按更新时间新→旧）。
   * 双轨并集（记忆跟着「人」走）：contact 关联了 User 时返回
   * 「userId 直挂 ∪ 该 User 名下全部 Contact 行」的并集（原 contact-only 行为是其子集，不回退）；
   * 未关联 User 的 Contact 保持原 contact-only 查询。
   */
  async listInjectable(contactId: string): Promise<ContactMemoryRow[]> {
    const contact = await this.prisma.contact.findUnique({
      where: { id: contactId },
      select: { userId: true },
    });
    if (contact?.userId) return this.listInjectableForUser(contact.userId);
    return this.listInjectableForContactOnly(contactId);
  }

  /**
   * 注入用记忆（User 维度）：直挂 userId 的行 ∪ 该 userId 名下 Contact 的行。
   * OR 单查询按行天然去重（同一行不会重复出现）；orderBy updatedAt 新→旧。
   */
  async listInjectableForUser(userId: string): Promise<ContactMemoryRow[]> {
    const contactIds = await this.prisma.contact
      .findMany({ where: { userId }, select: { id: true } })
      .then((rows) => rows.map((r) => r.id));
    return this.prisma.contactMemory.findMany({
      where: {
        OR: [{ userId }, ...(contactIds.length ? [{ contactId: { in: contactIds } }] : [])],
        status: { in: ['ACTIVE', 'NEEDS_REVIEW'] },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  private listInjectableForContactOnly(contactId: string): Promise<ContactMemoryRow[]> {
    return this.prisma.contactMemory.findMany({
      where: { contactId, status: { in: ['ACTIVE', 'NEEDS_REVIEW'] } },
      orderBy: { updatedAt: 'desc' },
    });
  }

  /**
   * 渲染「客户记忆卡」prompt 段（注入单源）：组序固定、带短 ID、双预算截断。
   * 空数组返回空串——调用方以空串判断跳过，prompt 其余部分逐字节不变。
   */
  formatForPrompt(memories: ContactMemoryRow[]): string {
    if (!memories.length) return '';
    const lines: string[] = [];
    let chars = 0;
    outer: for (const type of TYPE_ORDER) {
      // 组内按权重高→低（sort 稳定，同权重保持 updatedAt 新→旧）——超预算截断时优先牺牲低权重条目
      const group = memories.filter((m) => m.type === type).sort((a, b) => b.weight - a.weight);
      if (!group.length) continue;
      for (const m of group) {
        if (lines.length >= MEMORY_PROMPT_MAX_ITEMS) break outer;
        const suffix = m.status === 'NEEDS_REVIEW' ? '（待确认）' : '';
        const line = `- [${m.id.slice(-6)}][${TYPE_LABEL[m.type]}] ${m.subject}：${m.content}${suffix}`;
        chars += line.length;
        if (chars > MEMORY_PROMPT_MAX_CHARS) break outer;
        lines.push(line);
      }
    }
    return lines.join('\n');
  }

  /**
   * 人工写入（admin/侧边栏）：create/update 均自动上锁——人工修正默认免疫 LLM，解锁是显式动作。
   * 双轨主体：contactId/userId 二选一（缺一即拒）；编辑时按行自身维度校验 id 归属（防跨客户写）。
   */
  async upsertManual(
    input: ManualMemoryInput,
    source: ManualMemorySource,
  ): Promise<ContactMemoryRow> {
    if (!input.contactId && !input.userId) {
      throw new Error('memory_subject_required');
    }
    const stableKey = normalizeMemoryKey(input.type, input.subject);
    const base = {
      type: input.type,
      subject: input.subject,
      content: input.content,
      confidence: input.confidence ?? 1,
      lockedAt: new Date(),
      status: 'ACTIVE' as ContactMemoryStatus,
    };
    const sourceData = { sourceType: source.type, sourceRef: source.ref ?? null };
    if (input.id) {
      const row = await this.prisma.contactMemory.findUnique({ where: { id: input.id } });
      const inScope =
        !!row &&
        (input.contactId ? row.contactId === input.contactId : row.userId === input.userId);
      if (!inScope) {
        throw new Error('memory_not_found');
      }
      return this.prisma.contactMemory.update({
        where: { id: input.id },
        data: { ...base, stableKey, ...sourceData },
      });
    }
    if (input.contactId) {
      // contact 维度：复合唯一 upsert（同键已存在含 RETIRED 墓碑 → 人工改写即复活并接管）
      return this.prisma.contactMemory.upsert({
        where: { contactId_stableKey: { contactId: input.contactId, stableKey } },
        create: { contactId: input.contactId, stableKey, ...base, ...sourceData },
        update: { ...base, stableKey, ...sourceData },
      });
    }
    // user 维度：Prisma 复合唯一输入不收 null → findFirst + update/create（可空列复合键约定）
    const existing = await this.prisma.contactMemory.findFirst({
      where: { userId: input.userId, stableKey },
    });
    if (existing) {
      return this.prisma.contactMemory.update({
        where: { id: existing.id },
        data: { ...base, stableKey, ...sourceData },
      });
    }
    return this.prisma.contactMemory.create({
      data: { userId: input.userId, stableKey, ...base, ...sourceData },
    });
  }

  /** 待确认 → 已确认（ACTIVE + confirmedAt） */
  async confirm(id: string): Promise<ContactMemoryRow> {
    return this.prisma.contactMemory.update({
      where: { id },
      data: { status: 'ACTIVE', confirmedAt: new Date() },
    });
  }

  /** 行级锁切换（锁定 = LLM 不可改不可废；解锁 = 重新交还自动化） */
  async setLock(id: string, lock: boolean): Promise<ContactMemoryRow> {
    return this.prisma.contactMemory.update({
      where: { id },
      data: { lockedAt: lock ? new Date() : null },
    });
  }

  /** 人工删除：软墓碑 RETIRED（留审计，不物理删） */
  async remove(id: string): Promise<ContactMemoryRow> {
    return this.prisma.contactMemory.update({
      where: { id },
      data: { status: 'RETIRED' },
    });
  }
}

/** retract 输入（与 shared ContactMemoryRetract 同构，避免 api 层多余泛型） */
interface ContactMemoryRetractInput {
  type: ContactMemoryType;
  subject: string;
  reason: string;
}
