import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import { ArticleAiSummarySchema, type ArticleAiSummary } from '@myself/shared';
import type { z } from 'zod';
import { AgentResolverService } from '../../../shared/services/agent-resolver.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';
import { PrismaService } from '../../../prisma/prisma.service';

/** 提示词要求的产物结构（generatedAt/model 由服务端落缓存时补，不进模型出参） */
const DIGEST_OUTPUT_SCHEMA = ArticleAiSummarySchema.omit({ generatedAt: true, model: true });
type DigestOutput = z.infer<typeof DIGEST_OUTPUT_SCHEMA>;

/**
 * 文章 AI 总结（资讯互动，反哺自 meiliclub M5-N2 staff_info_digest，场景键 article_digest）：
 * 顾客首开详情懒生成三要点 + takeaway。失败必须返回明确错误（503「总结暂不可用」）
 * 且**不写缓存**（下次可重试），不走模板兜底——单独一个薄服务：
 * 场景解析 → LLM JSON 单次调用 → zod 校验 → 条件落 articles.aiSummary。
 * 缓存写入带 aiSummary: null 条件（updateMany），并发首读只一次落库。
 */
@Injectable()
export class ArticleSummaryService {
  private readonly logger = new Logger(ArticleSummaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly agentResolver: AgentResolverService,
    private readonly llmClient: LlmClientService,
  ) {}

  /** 顾客懒生成入口：有缓存直接返回；无缓存生成（并发首读只一次落库） */
  async getOrGenerate(articleId: string): Promise<ArticleAiSummary> {
    const article = await this.prisma.article.findFirst({
      where: { id: articleId, status: 'PUBLISHED', deletedAt: null },
      select: { id: true, title: true, content: true, category: true, aiSummary: true },
    });
    if (!article) throw new NotFoundException('文章不存在');
    if (article.aiSummary) return article.aiSummary as ArticleAiSummary;
    return this.generateAndCache(article);
  }

  /** admin 手动重生成：无条件覆盖现有缓存 */
  async regenerate(articleId: string): Promise<ArticleAiSummary> {
    const article = await this.prisma.article.findFirst({
      where: { id: articleId, deletedAt: null },
      select: { id: true, title: true, content: true, category: true },
    });
    if (!article) throw new NotFoundException('文章不存在');
    return this.generateAndCache(article, { overwrite: true });
  }

  /** 生成 + 落缓存；任何失败 503 且缓存不动（下次进页可重试） */
  private async generateAndCache(
    article: { id: string; title: string; content: string | null; category: string | null },
    opts: { overwrite?: boolean } = {},
  ): Promise<ArticleAiSummary> {
    const resolved = await this.agentResolver.resolve('article_digest');
    if (!resolved.enabled || !resolved.apiUrl || !resolved.apiKey) {
      throw new ServiceUnavailableException('总结暂不可用，以原文为准');
    }

    let summary: ArticleAiSummary;
    try {
      const raw = await this.llmClient.chatJson({
        messages: [
          {
            role: 'system',
            content:
              '你是电商私域的内容助手。根据文章正文提炼阅读总结，输出 JSON：' +
              '{"points": ["要点1", "要点2", "要点3"], "takeaway": "一句话"}。' +
              'points 恰好 3 条、每条一句话（不超过 40 字）；takeaway 结合文章分类写一句「和你有关」的行动提示。' +
              '只依据正文，不编造数据；只输出 JSON。',
          },
          {
            role: 'user',
            content: JSON.stringify({
              title: article.title,
              category: article.category,
              content: (article.content ?? '').slice(0, 8000),
            }),
          },
        ],
        model: resolved.model,
        temperature: resolved.temperature ?? 0.4,
        maxTokens: 512,
        timeoutMs: 15_000,
        apiUrl: resolved.apiUrl,
        apiKey: resolved.apiKey,
        thinkingParam: resolved.thinkingParam,
        trace: {
          sceneKey: 'article_digest',
          llmConfigId: resolved.llmConfigId ?? undefined,
          refType: 'article',
          refId: article.id,
        },
      });

      let digest: DigestOutput;
      try {
        // chatJson 出口已做围栏/夹带清洗，这里只管解析与结构校验
        digest = DIGEST_OUTPUT_SCHEMA.parse(JSON.parse(raw));
      } catch {
        throw new Error('summary output parse failed');
      }

      summary = {
        ...digest,
        generatedAt: new Date().toISOString(),
        ...(resolved.model ? { model: resolved.model } : {}),
      };
    } catch (err) {
      this.logger.warn(
        `[article] article_digest 生成失败（不缓存，可重试）: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException('总结暂不可用，以原文为准');
    }

    // 条件落缓存：并发首读只写一次，写输了的拿已落库那份（admin 重生成则无条件覆盖）
    if (opts.overwrite) {
      await this.prisma.article.update({
        where: { id: article.id },
        data: { aiSummary: summary as Prisma.InputJsonValue },
      });
      return summary;
    }
    const written = await this.prisma.article.updateMany({
      // Json 列 IS NULL 过滤须用显式 JsonNullValueFilter（Prisma 7：裸 null 走校验错误）
      where: { id: article.id, aiSummary: { equals: Prisma.DbNull } },
      data: { aiSummary: summary as Prisma.InputJsonValue },
    });
    if (written.count === 0) {
      const fresh = await this.prisma.article.findUnique({
        where: { id: article.id },
        select: { aiSummary: true },
      });
      return (fresh?.aiSummary as ArticleAiSummary) ?? summary;
    }
    return summary;
  }
}
