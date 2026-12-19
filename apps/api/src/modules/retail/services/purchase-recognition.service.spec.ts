import { describe, expect, it, vi } from 'vitest';
import { PurchaseRecognitionService, applyRecognitionRules } from './purchase-recognition.service';

const baseRaw = () => ({
  supplierName: '杭州批发',
  totalAmountFen: 2000,
  lines: [
    {
      styleNo: 'A100',
      name: '针织开衫',
      color: '米白',
      unitCostFen: 1000,
      lineAmountFen: 2000,
      rawText: 'A100 针织开衫 米白 1000',
      items: [
        { size: 'S', expectedQty: 1 },
        { size: 'M', expectedQty: 1 },
      ],
    },
  ],
});

describe('applyRecognitionRules', () => {
  it('正常单据不加任何可疑标记', () => {
    const result = applyRecognitionRules(baseRaw(), new Set());
    expect(result.flags).toEqual([]);
    expect(result.lines[0].flags).toEqual([]);
  });

  it('缺款号 / 缺单价 / 数量为零 / 行金额不符 / 补货命中 / 同单颜色重复 / 合计不符 全部按规则标记', () => {
    const raw = {
      supplierName: null,
      totalAmountFen: 9999,
      lines: [
        {
          styleNo: '',
          name: 'A',
          color: '黑',
          unitCostFen: null,
          lineAmountFen: 100,
          rawText: null,
          items: [{ size: 'M', expectedQty: 0 }],
        },
        {
          styleNo: 'B2',
          name: 'B',
          color: '黑',
          unitCostFen: 500,
          lineAmountFen: 800,
          rawText: null,
          items: [{ size: 'M', expectedQty: 2 }],
        },
      ],
    };
    const result = applyRecognitionRules(raw, new Set(['B2']));
    const first = new Set(result.lines[0].flags.map((f) => f.code));
    expect(first.has('MISSING_STYLE_NO')).toBe(true);
    expect(first.has('MISSING_PRICE')).toBe(true);
    expect(first.has('ZERO_QTY')).toBe(true);
    const second = new Set(result.lines[1].flags.map((f) => f.code));
    expect(second.has('LINE_AMOUNT_MISMATCH')).toBe(true);
    expect(second.has('EXISTING_STYLE')).toBe(true);
    expect(second.has('DUPLICATE_COLOR')).toBe(true);
    expect(result.flags.map((f) => f.code)).toContain('TOTAL_MISMATCH');
  });

  it('行金额空缺时用单价×数量计入合计比对', () => {
    const raw = baseRaw();
    raw.lines[0].lineAmountFen = null;
    raw.totalAmountFen = 2000;
    const result = applyRecognitionRules(raw, new Set());
    expect(result.flags).toEqual([]);
  });
});

describe('PurchaseRecognitionService', () => {
  function build(llm: Record<string, unknown>, existing: string[] = []) {
    const fileStorage = {
      readFile: vi.fn(async () => Buffer.from('fake-image')),
    };
    const prisma = {
      product: {
        findMany: vi.fn(async () => existing.map((styleNo) => ({ styleNo }))),
      },
    };
    const service = new PurchaseRecognitionService(
      prisma as never,
      fileStorage as never,
      llm as never,
    );
    return { service, fileStorage, prisma };
  }

  it('未配置 LLM 时直接报错，不影响手工录入', async () => {
    const { service } = build({ isConfigured: () => false });
    await expect(service.recognize('https://x/p.png')).rejects.toThrow('采购单识别未配置');
  });

  it('视觉识别返回约定 JSON → 解析并查已有款号打补货标记', async () => {
    const llm = {
      isConfigured: () => true,
      chatJsonVision: vi.fn(async () =>
        JSON.stringify({
          supplierName: '杭州批发',
          totalAmountFen: 2000,
          lines: [
            {
              styleNo: 'A100',
              name: '针织开衫',
              color: '米白',
              unitCostFen: 1000,
              lineAmountFen: 2000,
              rawText: 'A100',
              items: [{ size: 'M', expectedQty: 2 }],
            },
          ],
        }),
      ),
      chatJson: vi.fn(),
    };
    const { service, prisma } = build(llm, ['A100']);
    const result = await service.recognize('https://cdn.test/images/purchase-receipts/a.jpg');
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].items[0]).toEqual({ size: 'M', expectedQty: 2 });
    expect(result.lines[0].flags.map((f) => f.code)).toContain('EXISTING_STYLE');
    expect(prisma.product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { styleNo: { in: ['A100'] }, deletedAt: null } }),
    );
    expect(llm.chatJsonVision).toHaveBeenCalledTimes(1);
  });

  it('首次输出非法 JSON 时只自修复重试一次', async () => {
    const good = JSON.stringify({
      supplierName: null,
      totalAmountFen: null,
      lines: [
        {
          styleNo: 'C3',
          name: '衬衫',
          color: '蓝',
          unitCostFen: 800,
          lineAmountFen: null,
          rawText: '',
          items: [{ size: 'L', expectedQty: 1 }],
        },
      ],
    });
    const llm = {
      isConfigured: () => true,
      chatJsonVision: vi.fn(async () => '这不是 JSON'),
      chatJson: vi.fn(async () => good),
    };
    const { service } = build(llm);
    const result = await service.recognize('images/purchase-receipts/a.jpg');
    expect(result.lines[0].styleNo).toBe('C3');
    expect(llm.chatJsonVision).toHaveBeenCalledTimes(1);
    expect(llm.chatJson).toHaveBeenCalledTimes(1);
    const messages = (llm.chatJson.mock.calls[0] as unknown as [{ messages: any[] }])[0].messages;
    expect(messages).toHaveLength(4);
    expect(messages[3].content).toContain('紧凑单行 JSON');
  });

  it('自修复后仍非法 → 报错，不落库', async () => {
    const llm = {
      isConfigured: () => true,
      chatJsonVision: vi.fn(async () => 'not json'),
      chatJson: vi.fn(async () => 'still not json'),
    };
    const { service } = build(llm);
    await expect(service.recognize('images/purchase-receipts/a.jpg')).rejects.toThrow(
      '模型输出不是约定 JSON',
    );
    expect(llm.chatJson).toHaveBeenCalledTimes(1);
  });
});
