import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { PurchaseFlag, RecognitionLine, RecognitionResult } from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { FileStorageService } from '../../../shared/services/file-storage.service';
import { LlmClientService } from '../../../shared/services/llm-client.service';

/**
 * 采购单识别管线（assessment.md §5.3）：
 * - AI 只产草稿，人校对才落库；
 * - 提示词约定紧凑单行 JSON，且不写示例值；
 * - 解析失败只做一次自修复重试；
 * - 可疑项全部由规则标记（不采用模型自评置信度）。
 */
const SYSTEM_PROMPT = [
  '你负责识别服装批发采购单图片，只输出紧凑的单行 JSON，不要 Markdown 代码块、注释或解释。',
  'JSON 结构：{"supplierName":string|null,"totalAmountFen":integer|null,"lines":[{"styleNo":string,"name":string,"color":string,"unitCostFen":integer|null,"lineAmountFen":integer|null,"rawText":string,"items":[{"size":string,"expectedQty":integer}]}]}',
  '字段含义：styleNo=款号，name=品名，color=颜色，unitCostFen=单价（单位：分，整数），lineAmountFen=该行金额（单位：分，整数），rawText=该行原始文字，items 为配码明细（size=尺码，expectedQty=数量）。',
  '配码（如多个尺码各若干件）必须拆成多个 items；看不清或单据没有的字段用空字符串、0 或 null，禁止编造；不要输出约定以外的字段。',
].join('\n');
const USER_CONTENT = '识别这张采购单图片，按约定 JSON 结构输出。';
const REPAIR_CONTENT =
  '上次输出无法按约定解析。请重新只输出紧凑单行 JSON，不要任何解释或代码块，字段必须符合约定结构。';

function toIntOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num);
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

interface NormalizedRecognition {
  supplierName: string | null;
  totalAmountFen: number | null;
  lines: Array<{
    styleNo: string;
    name: string;
    color: string;
    unitCostFen: number | null;
    lineAmountFen: number | null;
    rawText: string | null;
    items: Array<{ size: string; expectedQty: number }>;
  }>;
}

function normalizeRaw(raw: unknown): NormalizedRecognition | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.lines)) return null;
  const lines = obj.lines
    .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === 'object')
    .map((l) => {
      const rawItems = Array.isArray(l.items) ? l.items : [];
      const items = rawItems
        .filter((i): i is Record<string, unknown> => Boolean(i) && typeof i === 'object')
        .map((i) => ({
          size: toText(i.size),
          expectedQty: toIntOrNull(i.expectedQty) ?? 0,
        }));
      return {
        styleNo: toText(l.styleNo),
        name: toText(l.name),
        color: toText(l.color),
        unitCostFen: toIntOrNull(l.unitCostFen),
        lineAmountFen: toIntOrNull(l.lineAmountFen),
        rawText: typeof l.rawText === 'string' ? l.rawText : null,
        items,
      };
    });
  return {
    supplierName: toText(obj.supplierName) || null,
    totalAmountFen: toIntOrNull(obj.totalAmountFen),
    lines,
  };
}

/**
 * 规则可疑项（纯函数，便于单测）：
 * 缺单价 / 数量为零 / 行金额与单价×数量不符 / 款号为空 / 款号已存在（补货）/
 * 同单颜色重复 / 合计对不上。
 */
export function applyRecognitionRules(
  raw: NormalizedRecognition,
  existingStyleNos: Set<string>,
): RecognitionResult {
  const orderFlags: PurchaseFlag[] = [];
  const colorCounts = new Map<string, number>();
  for (const line of raw.lines) {
    if (line.color) colorCounts.set(line.color, (colorCounts.get(line.color) ?? 0) + 1);
  }

  let computedTotalFen = 0;
  let allLinesHaveAmount = true;

  const lines: RecognitionLine[] = raw.lines.map((line, index) => {
    const flags: PurchaseFlag[] = [];
    const rowNo = index + 1;
    const totalQty = line.items.reduce((sum, item) => sum + item.expectedQty, 0);

    if (!line.styleNo) {
      flags.push({ code: 'MISSING_STYLE_NO', message: `第 ${rowNo} 行款号为空` });
    }
    if (line.unitCostFen === null || line.unitCostFen <= 0) {
      flags.push({ code: 'MISSING_PRICE', message: `第 ${rowNo} 行缺单价` });
    }
    if (totalQty <= 0 || line.items.length === 0) {
      flags.push({ code: 'ZERO_QTY', message: `第 ${rowNo} 行数量为零` });
    } else if (line.items.some((item) => item.expectedQty <= 0)) {
      flags.push({ code: 'ZERO_QTY', message: `第 ${rowNo} 行存在数量为零的尺码` });
    }
    if (
      line.lineAmountFen !== null &&
      line.unitCostFen !== null &&
      line.lineAmountFen !== line.unitCostFen * totalQty
    ) {
      flags.push({ code: 'LINE_AMOUNT_MISMATCH', message: `第 ${rowNo} 行金额不等于单价×数量` });
    }
    if (line.styleNo && existingStyleNos.has(line.styleNo)) {
      flags.push({ code: 'EXISTING_STYLE', message: `第 ${rowNo} 行款号已存在（补货）` });
    }
    if (line.color && (colorCounts.get(line.color) ?? 0) > 1) {
      flags.push({ code: 'DUPLICATE_COLOR', message: `第 ${rowNo} 行颜色在本单内重复` });
    }

    if (line.lineAmountFen !== null) {
      computedTotalFen += line.lineAmountFen;
    } else if (line.unitCostFen !== null) {
      computedTotalFen += line.unitCostFen * totalQty;
    } else {
      allLinesHaveAmount = false;
    }

    return {
      styleNo: line.styleNo,
      name: line.name,
      color: line.color,
      unitCostFen: line.unitCostFen,
      lineAmountFen: line.lineAmountFen,
      rawText: line.rawText,
      items: line.items,
      flags,
    };
  });

  if (
    raw.totalAmountFen !== null &&
    allLinesHaveAmount &&
    computedTotalFen !== raw.totalAmountFen
  ) {
    orderFlags.push({
      code: 'TOTAL_MISMATCH',
      message: `单据合计 ${raw.totalAmountFen} 分与识别明细合计 ${computedTotalFen} 分不一致`,
    });
  }

  return {
    supplierName: raw.supplierName,
    totalAmountFen: raw.totalAmountFen,
    lines,
    flags: orderFlags,
  };
}

@Injectable()
export class PurchaseRecognitionService {
  private readonly logger = new Logger(PurchaseRecognitionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fileStorage: FileStorageService,
    private readonly llm: LlmClientService,
  ) {}

  private parseOutput(output: string) {
    try {
      return normalizeRaw(JSON.parse(output));
    } catch {
      return null;
    }
  }

  async recognize(imageUrl: string): Promise<RecognitionResult> {
    if (!this.llm.isConfigured()) {
      throw new BadRequestException(
        '采购单识别未配置：请在 平台参数 → AI 接入 配置 LLM_API_URL / LLM_API_KEY（需支持视觉的模型）',
      );
    }
    if (!imageUrl || !/^(https?:\/\/|images\/)/.test(imageUrl)) {
      throw new BadRequestException('采购单图片地址不合法，请先上传采购单图片');
    }

    let buffer: Buffer;
    try {
      buffer = await this.fileStorage.readFile(imageUrl);
    } catch {
      throw new BadRequestException('读取采购单图片失败，请重新上传');
    }
    if (!buffer?.length) throw new BadRequestException('采购单图片为空');
    if (buffer.length > 10 * 1024 * 1024) throw new BadRequestException('采购单图片不能超过 10MB');

    const ext = (imageUrl.split('?')[0].match(/\.(jpe?g|png|webp|gif)$/i)?.[1] ?? 'jpeg')
      .toLowerCase()
      .replace('jpg', 'jpeg');
    const imageDataUrl = `data:image/${ext};base64,${buffer.toString('base64')}`;

    let rawOutput: string;
    try {
      rawOutput = await this.llm.chatJsonVision({
        systemPrompt: SYSTEM_PROMPT,
        userContent: USER_CONTENT,
        imageDataUrl,
        temperature: 0,
        maxTokens: 2048,
        timeoutMs: 60_000,
        trace: { sceneKey: 'purchase_recognition', props: { step: 'recognize' } },
      });
    } catch (e) {
      this.logger.warn(`采购单识别调用失败：${e instanceof Error ? e.message : e}`);
      throw new BadRequestException(
        `采购单识别失败：${e instanceof Error ? e.message : '模型调用失败'}`,
      );
    }

    let parsed = this.parseOutput(rawOutput);
    if (!parsed) {
      // 一次自修复重试：带上模型上次输出，要求重新输出紧凑单行 JSON
      try {
        const repaired = await this.llm.chatJson({
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: USER_CONTENT },
            { role: 'assistant', content: rawOutput },
            { role: 'user', content: REPAIR_CONTENT },
          ],
          temperature: 0,
          maxTokens: 2048,
          timeoutMs: 60_000,
          trace: { sceneKey: 'purchase_recognition', props: { step: 'repair' } },
        });
        parsed = this.parseOutput(repaired);
      } catch (e) {
        this.logger.warn(`采购单识别自修复失败：${e instanceof Error ? e.message : e}`);
      }
    }
    if (!parsed) {
      throw new BadRequestException('采购单识别失败：模型输出不是约定 JSON，请重拍或手动录入');
    }
    if (parsed.lines.length === 0) {
      throw new BadRequestException('未能从图片中识别出采购条目，请手动录入');
    }

    const styleNos = [...new Set(parsed.lines.map((l) => l.styleNo).filter(Boolean))];
    const existing = styleNos.length
      ? await this.prisma.product.findMany({
          where: { styleNo: { in: styleNos }, deletedAt: null },
          select: { styleNo: true },
        })
      : [];
    const existingStyleNos = new Set(
      existing.map((p) => p.styleNo).filter((s): s is string => Boolean(s)),
    );
    return applyRecognitionRules(parsed, existingStyleNos);
  }
}
