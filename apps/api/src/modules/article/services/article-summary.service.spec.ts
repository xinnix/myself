import { describe, expect, it, vi } from 'vitest';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import { ArticleSummaryService } from './article-summary.service';

const DIGEST = { points: ['要点一', '要点二', '要点三'], takeaway: '和你有关的行动提示' };

function makeResolver(overrides: Record<string, unknown> = {}) {
  return {
    resolve: vi.fn().mockResolvedValue({
      sceneKey: 'article_digest',
      enabled: true,
      apiUrl: 'https://llm.example',
      apiKey: 'sk-test',
      model: 'test-model',
      temperature: 0.4,
      llmConfigId: null,
      thinkingParam: null,
      source: 'llm_config',
      ...overrides,
    }),
  };
}

const PUBLISHED_ARTICLE = {
  id: 'a1',
  title: '标题',
  content: '正文',
  category: '护肤',
  aiSummary: null,
};

describe('ArticleSummaryService.getOrGenerate', () => {
  it('文章顾客不可见（未发布/已删）→ 404', async () => {
    const svc = new ArticleSummaryService(
      { article: { findFirst: vi.fn().mockResolvedValue(null) } } as any,
      makeResolver() as any,
      {} as any,
    );
    await expect(svc.getOrGenerate('a1')).rejects.toThrow(NotFoundException);
  });

  it('有缓存直接返回，不调 LLM', async () => {
    const chatJson = vi.fn();
    const cached = { ...DIGEST, generatedAt: '2026-12-09T00:00:00.000Z' };
    const svc = new ArticleSummaryService(
      {
        article: {
          findFirst: vi.fn().mockResolvedValue({ ...PUBLISHED_ARTICLE, aiSummary: cached }),
        },
      } as any,
      makeResolver() as any,
      { chatJson } as any,
    );
    const res = await svc.getOrGenerate('a1');
    expect(res).toEqual(cached);
    expect(chatJson).not.toHaveBeenCalled();
  });

  it('懒生成成功：chatJson 一次 + updateMany 带 aiSummary DbNull 条件（并发防重复落库）', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const svc = new ArticleSummaryService(
      { article: { findFirst: vi.fn().mockResolvedValue(PUBLISHED_ARTICLE), updateMany } } as any,
      makeResolver() as any,
      { chatJson: vi.fn().mockResolvedValue(JSON.stringify(DIGEST)) } as any,
    );
    const res = await svc.getOrGenerate('a1');
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', aiSummary: { equals: Prisma.DbNull } },
      data: { aiSummary: expect.objectContaining({ points: DIGEST.points }) },
    });
    expect(res.points).toEqual(DIGEST.points);
    expect(res.generatedAt).toBeTruthy();
    expect(res.model).toBe('test-model');
  });

  it('并发首读写输（updateMany count=0）→ 回读已落库那份', async () => {
    const winner = { ...DIGEST, generatedAt: '2026-12-09T00:00:00.000Z', model: 'winner' };
    const svc = new ArticleSummaryService(
      {
        article: {
          findFirst: vi.fn().mockResolvedValue(PUBLISHED_ARTICLE),
          updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          findUnique: vi.fn().mockResolvedValue({ aiSummary: winner }),
        },
      } as any,
      makeResolver() as any,
      { chatJson: vi.fn().mockResolvedValue(JSON.stringify(DIGEST)) } as any,
    );
    const res = await svc.getOrGenerate('a1');
    expect(res).toEqual(winner);
  });

  it('场景未启用/未配置 → 503 不写缓存', async () => {
    const updateMany = vi.fn();
    const svc = new ArticleSummaryService(
      { article: { findFirst: vi.fn().mockResolvedValue(PUBLISHED_ARTICLE), updateMany } } as any,
      makeResolver({ enabled: false, apiUrl: null, apiKey: null }) as any,
      {} as any,
    );
    await expect(svc.getOrGenerate('a1')).rejects.toThrow(ServiceUnavailableException);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('LLM 出参解析失败 → 503 不写缓存（下次进页可重试）', async () => {
    const updateMany = vi.fn();
    const svc = new ArticleSummaryService(
      { article: { findFirst: vi.fn().mockResolvedValue(PUBLISHED_ARTICLE), updateMany } } as any,
      makeResolver() as any,
      { chatJson: vi.fn().mockResolvedValue('不是 JSON') } as any,
    );
    await expect(svc.getOrGenerate('a1')).rejects.toThrow(ServiceUnavailableException);
    expect(updateMany).not.toHaveBeenCalled();
  });
});

describe('ArticleSummaryService.regenerate', () => {
  it('admin 重生成：无条件覆盖现有缓存', async () => {
    const update = vi.fn().mockResolvedValue({});
    const svc = new ArticleSummaryService(
      {
        article: {
          findFirst: vi.fn().mockResolvedValue({ ...PUBLISHED_ARTICLE, status: 'OFFLINE' }),
          update,
        },
      } as any,
      makeResolver() as any,
      { chatJson: vi.fn().mockResolvedValue(JSON.stringify(DIGEST)) } as any,
    );
    const res = await svc.regenerate('a1');
    // 不限发布状态（admin 对草稿也可预生成），update 而非 updateMany
    expect(update).toHaveBeenCalledWith({
      where: { id: 'a1' },
      data: { aiSummary: expect.objectContaining({ takeaway: DIGEST.takeaway }) },
    });
    expect(res.points).toEqual(DIGEST.points);
  });
});
