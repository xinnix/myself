import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@myself/database';
import { StockImportRowSchema } from '@myself/shared';
import { createHash } from 'crypto';
import ExcelJS from 'exceljs';
import { Readable } from 'stream';
import { PrismaService } from '../../../prisma/prisma.service';
import { StockService } from './stock.service';

const MAX_IMPORT_ROWS = 1000;

/** 表头别名 → 字段（兼容中文表头与英文键；金额同时接受「分」「元」两种口径） */
const HEADER_ALIASES: Record<string, string> = {
  款号: 'styleNo',
  styleNo: 'styleNo',
  style_no: 'styleNo',
  品名: 'name',
  商品名称: 'name',
  name: 'name',
  颜色: 'color',
  color: 'color',
  尺码: 'size',
  码数: 'size',
  size: 'size',
  吊牌码: 'skuCode',
  吊牌编码: 'skuCode',
  skuCode: 'skuCode',
  sku_code: 'skuCode',
  供应商条码: 'barcode',
  条码: 'barcode',
  barcode: 'barcode',
  成本: 'costYuan',
  成本元: 'costYuan',
  '成本(元)': 'costYuan',
  '成本（元）': 'costYuan',
  成本分: 'costFen',
  '成本(分)': 'costFen',
  '成本（分）': 'costFen',
  costFen: 'costFen',
  零售价: 'priceYuan',
  零售价元: 'priceYuan',
  '零售价(元)': 'priceYuan',
  '零售价（元）': 'priceYuan',
  零售价分: 'priceFen',
  '零售价(分)': 'priceFen',
  '零售价（分）': 'priceFen',
  priceFen: 'priceFen',
  总仓数量: 'quantity',
  数量: 'quantity',
  库存: 'quantity',
  quantity: 'quantity',
  季节: 'season',
  season: 'season',
};

interface RawRow {
  rowNumber: number;
  styleNo: string;
  name: string;
  color: string;
  size: string;
  skuCode: string;
  barcode?: string;
  costFen?: number;
  priceFen?: number;
  quantity: number;
  season?: string;
}

interface RowError {
  row: number;
  message: string;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const rich = value as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (typeof rich.text === 'string') return rich.text.trim();
    if (Array.isArray(rich.richText))
      return rich.richText
        .map((t) => t.text)
        .join('')
        .trim();
    if (rich.result !== undefined) return String(rich.result).trim();
    return '';
  }
  return String(value).trim();
}

function cellNumber(value: ExcelJS.CellValue): number | undefined {
  const text = cellText(value);
  if (!text) return undefined;
  const num = Number(text);
  return Number.isFinite(num) ? num : undefined;
}

function yuanToFen(value: number | undefined): number | undefined {
  if (value === undefined) return undefined;
  return Math.round(value * 100);
}

/**
 * 期初导入：解析 CSV/XLSX → 校验 → 单事务建款/SKU 并入总仓。
 *
 * - 批次幂等：sourceId = sha256(文件内容)，同一文件重复上传不会重复入库。
 * - 增量语义：每行 quantity 作为 ADJUST 增量写入，不覆盖既有余额。
 * - 整批校验：任一行不合法则整批拒绝，返回行号与原因，不写库。
 */
@Injectable()
export class StockImportService {
  private readonly logger = new Logger(StockImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
  ) {}

  async import(
    file: { buffer: Buffer; originalname?: string; mimetype?: string },
    operatorId: string,
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('请上传文件');

    const batchId = createHash('sha256').update(file.buffer).digest('hex');
    const rows = await this.parse(file);
    if (rows.length === 0) throw new BadRequestException('文件没有可导入的数据行');
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(`单次最多导入 ${MAX_IMPORT_ROWS} 行，请拆分文件`);
    }

    const { validRows, errors } = this.validate(rows);
    if (errors.length) {
      // REST 异常过滤器默认只回传 message，行号写进 message 才能在管理端直接看到
      const rowsText = errors
        .slice(0, 20)
        .map((e) => e.row)
        .join('、');
      throw new BadRequestException({
        message: `导入校验失败（${errors.length} 行），第 ${rowsText} 行有误，未写入任何数据`,
        errors: errors.slice(0, 50),
      });
    }

    const result = await this.prisma.$transaction(
      async (tx) => {
        const styleCache = new Map<
          string,
          { productId: string; priceFen: number; costFen: number; name: string }
        >();
        const usedSlugs = new Set<string>();
        let skuCount = 0;
        // 重复上传同一文件时不新增流水：用批次已有流水数做差，报告只统计本次新增
        const movementsBefore = await tx.stockMovement.count({
          where: { sourceType: 'IMPORT', sourceId: batchId },
        });

        for (const row of validRows) {
          let style = styleCache.get(row.styleNo);
          if (!style) {
            const existing = await tx.product.findFirst({
              where: { styleNo: row.styleNo },
              select: {
                id: true,
                name: true,
                priceFen: true,
                costFen: true,
                deletedAt: true,
              },
            });
            if (existing?.deletedAt) {
              throw new BadRequestException(
                `款号 ${row.styleNo} 已被已删除的商品占用，请先恢复商品`,
              );
            }
            if (existing) {
              style = {
                productId: existing.id,
                priceFen: row.priceFen ?? existing.priceFen,
                costFen: row.costFen ?? existing.costFen ?? 0,
                name: existing.name,
              };
              // 导入价只补空缺，不覆盖后台已维护的售价
            } else {
              if (row.priceFen === undefined) {
                throw new BadRequestException(`款号 ${row.styleNo} 缺少零售价`);
              }
              const slug = await this.buildSlug(tx, row.styleNo, usedSlugs);
              const product = await tx.product.create({
                data: {
                  name: row.name,
                  slug,
                  styleNo: row.styleNo,
                  season: row.season,
                  costFen: row.costFen ?? 0,
                  priceFen: row.priceFen,
                  status: 'ACTIVE',
                  createdById: operatorId,
                },
                select: { id: true },
              });
              style = {
                productId: product.id,
                priceFen: row.priceFen,
                costFen: row.costFen ?? 0,
                name: row.name,
              };
            }
            styleCache.set(row.styleNo, style);
          }

          const byCode = await tx.productSku.findUnique({
            where: { skuCode: row.skuCode },
            select: { id: true, productId: true, color: true, size: true, deletedAt: true },
          });
          if (byCode && byCode.productId !== style.productId) {
            throw new BadRequestException(`吊牌码 ${row.skuCode} 已属于其他款（款号不一致）`);
          }
          if (byCode?.deletedAt) {
            throw new BadRequestException(`吊牌码 ${row.skuCode} 已被删除的 SKU 占用，请先恢复`);
          }

          let skuId: string;
          if (byCode) {
            skuId = byCode.id;
            await tx.productSku.update({
              where: { id: byCode.id },
              data: {
                color: row.color,
                size: row.size,
                barcode: row.barcode,
                costFen: row.costFen ?? 0,
                priceFen: row.priceFen,
                status: 'ACTIVE',
                isPlaceholder: false,
              },
            });
          } else {
            const sameSpec = await tx.productSku.findUnique({
              where: {
                productId_color_size: {
                  productId: style.productId,
                  color: row.color,
                  size: row.size,
                },
              },
              select: { id: true, skuCode: true, deletedAt: true },
            });
            if (sameSpec) {
              throw new BadRequestException(
                `同款同色同码已存在吊牌码 ${sameSpec.skuCode}（本行 ${row.skuCode}）`,
              );
            }
            const created = await tx.productSku.create({
              data: {
                productId: style.productId,
                skuCode: row.skuCode,
                color: row.color,
                size: row.size,
                barcode: row.barcode,
                costFen: row.costFen ?? 0,
                priceFen: row.priceFen,
                status: 'ACTIVE',
              },
              select: { id: true },
            });
            skuId = created.id;
          }
          skuCount += 1;

          if (row.quantity <= 0) continue;
          const warehouse = await this.stockService.getCentralWarehouse(tx);
          await this.stockService.applyMovement(tx, {
            locationId: warehouse.id,
            skuId,
            delta: row.quantity,
            type: 'ADJUST',
            sourceType: 'IMPORT',
            sourceId: batchId,
            sourceNo: `IMPORT-${batchId.slice(0, 12)}`,
            unitCostFen: row.costFen ?? style.costFen,
            operatorType: 'ADMIN',
            operatorId,
            remark: '期初导入',
          });
        }

        const movementsAfter = await tx.stockMovement.count({
          where: { sourceType: 'IMPORT', sourceId: batchId },
        });
        const movementCount = movementsAfter - movementsBefore;

        return {
          batchId,
          productCount: styleCache.size,
          skuCount,
          movementCount,
        };
      },
      { maxWait: 10_000, timeout: 120_000 },
    );

    this.logger.log(
      `期初导入完成 batch=${batchId.slice(0, 12)} products=${result.productCount} skus=${result.skuCount} movements=${result.movementCount}`,
    );
    return { ...result, rowCount: validRows.length };
  }

  private async parse(file: { buffer: Buffer; originalname?: string; mimetype?: string }) {
    const workbook = new ExcelJS.Workbook();
    const name = (file.originalname ?? '').toLowerCase();
    if (name.endsWith('.csv') || file.mimetype === 'text/csv') {
      await workbook.csv.read(Readable.from(file.buffer));
    } else if (name.endsWith('.xlsx') || file.mimetype?.includes('spreadsheetml')) {
      await workbook.xlsx.load(file.buffer as any);
    } else {
      throw new BadRequestException('仅支持 CSV / XLSX 文件');
    }

    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestException('文件没有工作表');

    const headerMap = new Map<number, string>();
    const headerRow = sheet.getRow(1);
    headerRow.eachCell((cell, col) => {
      const key = HEADER_ALIASES[cellText(cell.value)];
      if (key) headerMap.set(col, key);
    });
    const required = ['styleNo', 'name', 'color', 'size', 'skuCode', 'quantity'];
    const mapped = new Set(headerMap.values());
    const missing = required.filter((key) => !mapped.has(key));
    if (missing.length) {
      const label: Record<string, string> = {
        styleNo: '款号',
        name: '品名',
        color: '颜色',
        size: '尺码',
        skuCode: '吊牌码',
        quantity: '总仓数量',
      };
      throw new BadRequestException(
        `缺少表头：${missing.map((m) => label[m] ?? m).join('、')}（第 1 行）`,
      );
    }

    const rows: RawRow[] = [];
    for (let i = 2; i <= sheet.rowCount; i += 1) {
      const row = sheet.getRow(i);
      const raw: Record<string, ExcelJS.CellValue> = {};
      headerMap.forEach((key, col) => {
        raw[key] = row.getCell(col).value;
      });
      const styleNo = cellText(raw.styleNo);
      const skuCode = cellText(raw.skuCode);
      // 空行跳过（常见于文件末尾）
      if (!styleNo && !skuCode && !cellText(raw.name)) continue;

      const costCents = cellNumber(raw.costFen);
      const costYuan = cellNumber(raw.costYuan);
      const priceCents = cellNumber(raw.priceFen);
      const priceYuan = cellNumber(raw.priceYuan);
      rows.push({
        rowNumber: i,
        styleNo,
        name: cellText(raw.name),
        color: cellText(raw.color),
        size: cellText(raw.size),
        skuCode,
        barcode: cellText(raw.barcode) || undefined,
        costFen: costCents ?? yuanToFen(costYuan),
        priceFen: priceCents ?? yuanToFen(priceYuan),
        quantity: cellNumber(raw.quantity) ?? 0,
        season: cellText(raw.season) || undefined,
      });
    }
    return rows;
  }

  private validate(rows: RawRow[]) {
    const errors: RowError[] = [];
    const seenSkuCodes = new Map<string, number>();
    const styleNames = new Map<string, string>();
    const validRows: RawRow[] = [];

    for (const row of rows) {
      const parsed = StockImportRowSchema.safeParse({
        styleNo: row.styleNo,
        name: row.name,
        color: row.color,
        size: row.size,
        skuCode: row.skuCode,
        barcode: row.barcode,
        costFen: row.costFen,
        priceFen: row.priceFen,
        quantity: row.quantity,
      });
      if (!parsed.success) {
        errors.push({
          row: row.rowNumber,
          message: parsed.error.issues.map((i) => i.message).join('；'),
        });
        continue;
      }
      if (!Number.isInteger(row.quantity)) {
        errors.push({ row: row.rowNumber, message: '总仓数量必须为整数' });
        continue;
      }
      if (seenSkuCodes.has(row.skuCode)) {
        errors.push({
          row: row.rowNumber,
          message: `吊牌码 ${row.skuCode} 与第 ${seenSkuCodes.get(row.skuCode)} 行重复`,
        });
        continue;
      }
      const knownName = styleNames.get(row.styleNo);
      if (knownName && knownName !== row.name) {
        errors.push({
          row: row.rowNumber,
          message: `款号 ${row.styleNo} 的品名与前面的行不一致（${knownName} / ${row.name}）`,
        });
        continue;
      }
      seenSkuCodes.set(row.skuCode, row.rowNumber);
      styleNames.set(row.styleNo, row.name);
      validRows.push(row);
    }

    // 每个款至少要有一行零售价，否则商品无法上架；同款缺价行用该款首个价格补齐
    const priceByStyle = new Map<string, number>();
    for (const row of validRows) {
      if (row.priceFen !== undefined && !priceByStyle.has(row.styleNo)) {
        priceByStyle.set(row.styleNo, row.priceFen);
      }
    }
    for (const [styleNo] of styleNames) {
      if (!priceByStyle.has(styleNo)) {
        const firstRow = validRows.find((r) => r.styleNo === styleNo)?.rowNumber;
        errors.push({ row: firstRow ?? 0, message: `款号 ${styleNo} 缺少零售价` });
      }
    }
    for (const row of validRows) {
      if (row.priceFen === undefined) row.priceFen = priceByStyle.get(row.styleNo);
    }

    return { validRows, errors };
  }

  private async buildSlug(
    tx: Prisma.TransactionClient,
    styleNo: string,
    usedSlugs: Set<string>,
  ): Promise<string> {
    const base =
      `style-${styleNo
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')}`.slice(0, 60) || 'style';
    let slug = base;
    let suffix = 1;
    while (usedSlugs.has(slug) || (await tx.product.findUnique({ where: { slug } }))) {
      suffix += 1;
      slug = `${base}-${suffix}`;
    }
    usedSlugs.add(slug);
    return slug;
  }
}
