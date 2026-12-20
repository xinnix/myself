import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PurchaseOrderStatus } from '@myself/database';
import type {
  PurchaseOrderDraftInput,
  PurchaseOrderLineInput,
  ReceivePurchaseOrderInput,
} from '@myself/shared';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { StockService } from './stock.service';
import { StockInterestService } from './stock-interest.service';

function generateNo(prefix: 'PO' | 'PR'): string {
  const date = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const random = randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}${date}${random}`;
}

function normalizeText(value?: string | null): string {
  return (value ?? '').trim();
}

@Injectable()
export class PurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
    private readonly stockInterestService?: StockInterestService,
  ) {}

  /** 提交前校验：款号/品名/颜色/单价/数量必须齐全，且同单款色、同款色尺码不重复 */
  private validateForSubmit(input: PurchaseOrderDraftInput) {
    const seenStyleColors = new Set<string>();
    input.lines.forEach((line, lineIndex) => {
      const row = lineIndex + 1;
      const styleNo = normalizeText(line.styleNo);
      const name = normalizeText(line.name);
      const color = normalizeText(line.color);
      if (!styleNo) throw new BadRequestException(`第 ${row} 条：款号不能为空`);
      if (!name) throw new BadRequestException(`第 ${row} 条：品名不能为空`);
      if (!color) throw new BadRequestException(`第 ${row} 条：颜色不能为空`);
      if (!Number.isInteger(line.unitCostFen) || line.unitCostFen <= 0) {
        throw new BadRequestException(`第 ${row} 条：单价必须大于 0`);
      }
      const scKey = `${styleNo}\u0000${color}`;
      if (seenStyleColors.has(scKey)) {
        throw new BadRequestException(`第 ${row} 条：款号 ${styleNo} 颜色 ${color} 在本单重复`);
      }
      seenStyleColors.add(scKey);

      const seenSizes = new Set<string>();
      if (!line.items.length) throw new BadRequestException(`第 ${row} 条：至少填写一个尺码`);
      line.items.forEach((item, itemIndex) => {
        const size = normalizeText(item.size);
        if (!size) {
          throw new BadRequestException(`第 ${row} 条第 ${itemIndex + 1} 个尺码：尺码不能为空`);
        }
        if (!Number.isInteger(item.expectedQty) || item.expectedQty <= 0) {
          throw new BadRequestException(
            `第 ${row} 条尺码 ${size}：数量必须大于 0（暂不需要的尺码请删除）`,
          );
        }
        if (seenSizes.has(size)) {
          throw new BadRequestException(`第 ${row} 条：尺码 ${size} 重复`);
        }
        seenSizes.add(size);
      });
    });
  }

  private parseDraftInput(input: PurchaseOrderDraftInput) {
    const lines = input.lines.map((line: PurchaseOrderLineInput, lineIndex) => {
      const styleNo = normalizeText(line.styleNo);
      const name = normalizeText(line.name);
      const color = normalizeText(line.color);
      const unitCostFen = line.unitCostFen ?? 0;
      const items = line.items.map((item, itemIndex) => ({
        styleNo,
        name,
        color,
        size: normalizeText(item.size),
        expectedQty: item.expectedQty,
        costFen: unitCostFen,
        sort: itemIndex,
      }));
      return {
        styleNo,
        name,
        color,
        unitCostFen,
        imageUrl: line.imageUrl ?? null,
        rawText: line.rawText ?? null,
        flags: (line.flags ?? []) as unknown as Prisma.InputJsonValue,
        sort: lineIndex,
        items,
      };
    });

    const totalQuantity = lines.reduce(
      (sum, line) => sum + line.items.reduce((s, item) => s + item.expectedQty, 0),
      0,
    );
    const totalAmountFen = lines.reduce(
      (sum, line) =>
        sum + line.items.reduce((s, item) => s + item.expectedQty * line.unitCostFen, 0),
      0,
    );
    return { lines, totalQuantity, totalAmountFen };
  }

  private async replaceLines(
    tx: Prisma.TransactionClient,
    orderId: string,
    lines: ReturnType<PurchaseService['parseDraftInput']>['lines'],
  ) {
    await tx.purchaseOrderLine.deleteMany({ where: { purchaseOrderId: orderId } });
    for (const line of lines) {
      await tx.purchaseOrderLine.create({
        data: {
          purchaseOrderId: orderId,
          styleNo: line.styleNo,
          name: line.name,
          color: line.color,
          unitCostFen: line.unitCostFen,
          imageUrl: line.imageUrl,
          rawText: line.rawText,
          flags: line.flags,
          sort: line.sort,
          items: {
            create: line.items.map((item) => ({
              purchaseOrderId: orderId,
              styleNo: item.styleNo,
              name: item.name,
              color: item.color,
              size: item.size,
              expectedQty: item.expectedQty,
              costFen: item.costFen,
              sort: item.sort,
            })),
          },
        },
      });
    }
  }

  async list(params: {
    page?: number;
    pageSize?: number;
    status?: PurchaseOrderStatus;
    search?: string;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Prisma.PurchaseOrderWhereInput = {};
    if (params.status) where.status = params.status;
    if (params.search) {
      const search = params.search;
      where.OR = [
        { orderNo: { contains: search, mode: 'insensitive' } },
        { supplierName: { contains: search, mode: 'insensitive' } },
        { lines: { some: { styleNo: { contains: search, mode: 'insensitive' } } } },
        { lines: { some: { name: { contains: search, mode: 'insensitive' } } } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          createdBy: { select: { id: true, username: true } },
          lines: {
            orderBy: { sort: 'asc' },
            select: {
              id: true,
              styleNo: true,
              name: true,
              color: true,
              unitCostFen: true,
              items: { select: { expectedQty: true, receivedQty: true, defectiveQty: true } },
            },
          },
          _count: { select: { receipts: true } },
        },
      }),
      this.prisma.purchaseOrder.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }

  async get(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        createdBy: { select: { id: true, username: true } },
        updatedBy: { select: { id: true, username: true } },
        lines: {
          orderBy: { sort: 'asc' },
          include: {
            items: {
              orderBy: { sort: 'asc' },
              include: {
                sku: {
                  select: {
                    id: true,
                    skuCode: true,
                    status: true,
                    product: { select: { id: true, name: true, styleNo: true, status: true } },
                  },
                },
              },
            },
          },
        },
        receipts: {
          orderBy: { createdAt: 'desc' },
          include: {
            items: {
              include: {
                purchaseOrderItem: {
                  select: { styleNo: true, name: true, color: true, size: true },
                },
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException('采购单不存在');
    return order;
  }

  async createDraft(input: PurchaseOrderDraftInput, operatorId?: string) {
    const { lines, totalQuantity, totalAmountFen } = this.parseDraftInput(input);
    const orderId = await this.prisma.$transaction(async (tx) => {
      const order = await tx.purchaseOrder.create({
        data: {
          orderNo: generateNo('PO'),
          status: 'DRAFT',
          supplierName: normalizeText(input.supplierName) || null,
          receiptImageUrl: input.receiptImageUrl ?? null,
          remark: input.remark ?? null,
          flags: (input.flags ?? []) as unknown as Prisma.InputJsonValue,
          totalQuantity,
          totalAmountFen,
          createdById: operatorId ?? null,
          updatedById: operatorId ?? null,
        },
        select: { id: true },
      });
      await this.replaceLines(tx, order.id, lines);
      return order.id;
    });
    return this.get(orderId);
  }

  async updateDraft(id: string, input: PurchaseOrderDraftInput, operatorId?: string) {
    const { lines, totalQuantity, totalAmountFen } = this.parseDraftInput(input);
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.purchaseOrder.findUnique({
        where: { id },
        select: { status: true },
      });
      if (!existing) throw new NotFoundException('采购单不存在');
      if (existing.status !== 'DRAFT') {
        throw new BadRequestException('只有草稿状态可以编辑');
      }
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          supplierName: normalizeText(input.supplierName) || null,
          receiptImageUrl: input.receiptImageUrl ?? null,
          remark: input.remark ?? null,
          flags: (input.flags ?? []) as unknown as Prisma.InputJsonValue,
          totalQuantity,
          totalAmountFen,
          updatedById: operatorId ?? null,
        },
      });
      await this.replaceLines(tx, id, lines);
    });
    return this.get(id);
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

  /**
   * 提交即建款：按款号命中已有款（补货挂原款，不新建），否则建 DRAFT 商品；
   * SKU 骨架按 款×色×码 建（skuCode = 款号-色-码；补货命中同款同色同码复用已有 SKU，不改 skuCode）。
   * 全程一个事务；任何冲突整体回滚，采购单保持 DRAFT。
   */
  async submit(id: string, operatorId?: string) {
    this.validateForSubmit((await this.getDraftForSubmit(id)) as PurchaseOrderDraftInput);

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id} FOR UPDATE`;
      const order = await tx.purchaseOrder.findUnique({
        where: { id },
        include: {
          lines: {
            orderBy: { sort: 'asc' },
            include: { items: { orderBy: { sort: 'asc' } } },
          },
        },
      });
      if (!order) throw new NotFoundException('采购单不存在');
      if (order.status !== 'DRAFT') throw new BadRequestException('采购单已提交，不能重复提交');

      const usedSlugs = new Set<string>();
      let totalQuantity = 0;
      let totalAmountFen = 0;

      for (const line of order.lines) {
        const existingProduct = await tx.product.findUnique({
          where: { styleNo: line.styleNo },
          select: {
            id: true,
            images: true,
            coverImage: true,
            deletedAt: true,
            status: true,
          },
        });
        if (existingProduct?.deletedAt) {
          throw new BadRequestException(
            `第 ${line.sort + 1} 条：款号 ${line.styleNo} 已存在但已删除`,
          );
        }

        let productId: string;
        if (existingProduct) {
          productId = existingProduct.id;
          const images =
            line.imageUrl && !existingProduct.images.includes(line.imageUrl)
              ? [...existingProduct.images, line.imageUrl]
              : existingProduct.images;
          await tx.product.update({
            where: { id: productId },
            data: {
              costFen: line.unitCostFen,
              images,
              coverImage: existingProduct.coverImage ?? line.imageUrl ?? null,
              updatedById: operatorId ?? null,
            },
          });
        } else {
          const slug = await this.buildSlug(tx, line.styleNo, usedSlugs);
          const product = await tx.product.create({
            data: {
              name: line.name,
              slug,
              styleNo: line.styleNo,
              costFen: line.unitCostFen,
              priceFen: 0,
              status: 'DRAFT',
              images: line.imageUrl ? [line.imageUrl] : [],
              coverImage: line.imageUrl ?? null,
              createdById: operatorId ?? null,
              updatedById: operatorId ?? null,
            },
            select: { id: true },
          });
          productId = product.id;
        }

        for (const item of line.items) {
          const existingSku = await tx.productSku.findUnique({
            where: {
              productId_color_size: {
                productId,
                color: line.color,
                size: item.size,
              },
            },
            select: { id: true, skuCode: true, deletedAt: true, costFen: true },
          });
          let skuId: string;
          let skuCode: string;
          if (existingSku) {
            if (existingSku.deletedAt) {
              throw new BadRequestException(
                `第 ${line.sort + 1} 条：${line.styleNo} ${line.color}/${item.size} 的 SKU 已删除`,
              );
            }
            skuId = existingSku.id;
            skuCode = existingSku.skuCode;
            if (existingSku.costFen !== line.unitCostFen) {
              await tx.productSku.update({
                where: { id: skuId },
                data: { costFen: line.unitCostFen },
              });
            }
          } else {
            const generatedCode = `${line.styleNo}-${line.color}-${item.size}`;
            const codeTaken = await tx.productSku.findUnique({
              where: { skuCode: generatedCode },
              select: { id: true },
            });
            if (codeTaken) {
              throw new BadRequestException(
                `吊牌码冲突：${generatedCode} 已被其他款色码占用，请检查款号/颜色/尺码`,
              );
            }
            const sku = await tx.productSku.create({
              data: {
                productId,
                skuCode: generatedCode,
                color: line.color,
                size: item.size,
                costFen: line.unitCostFen,
                status: 'ACTIVE',
              },
              select: { id: true, skuCode: true },
            });
            skuId = sku.id;
            skuCode = sku.skuCode;
          }

          await tx.purchaseOrderItem.update({
            where: { id: item.id },
            data: { skuId, skuCode, costFen: line.unitCostFen },
          });

          totalQuantity += item.expectedQty;
          totalAmountFen += item.expectedQty * line.unitCostFen;
        }
      }

      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          submittedAt: new Date(),
          totalQuantity,
          totalAmountFen,
          updatedById: operatorId ?? null,
        },
      });
    });

    return this.get(id);
  }

  private async getDraftForSubmit(id: string): Promise<PurchaseOrderDraftInput> {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        lines: {
          orderBy: { sort: 'asc' },
          include: { items: { orderBy: { sort: 'asc' } } },
        },
      },
    });
    if (!order) throw new NotFoundException('采购单不存在');
    if (order.status !== 'DRAFT') throw new BadRequestException('采购单已提交，不能重复提交');
    if (!order.lines.length) throw new BadRequestException('采购单没有条目，不能提交');
    return {
      supplierName: order.supplierName,
      receiptImageUrl: order.receiptImageUrl,
      remark: order.remark,
      flags: [],
      lines: order.lines.map((line) => ({
        styleNo: line.styleNo,
        name: line.name,
        color: line.color,
        unitCostFen: line.unitCostFen,
        imageUrl: line.imageUrl,
        rawText: line.rawText,
        flags: [],
        items: line.items.map((item) => ({ size: item.size, expectedQty: item.expectedQty })),
      })),
    };
  }

  /**
   * 验货入库（assessment.md §5.4）：一次「完成入库」= 一条 PurchaseReceipt，
   * 同一事务内写库存流水（sourceId=receipt.id）、更新余额（由 StockService 保证）、
   * 更新明细累计数量与采购单状态。实收入库，瑕疵不入库；多收按实收记并标多收；
   * 累计实收 + 瑕疵 >= 应到 视为该行完成，全部完成 → RECEIVED，否则 PARTIAL。
   */
  async receive(id: string, input: ReceivePurchaseOrderInput, operatorId?: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${id} FOR UPDATE`;
      const order = await tx.purchaseOrder.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!order) throw new NotFoundException('采购单不存在');
      if (order.status !== 'SUBMITTED' && order.status !== 'PARTIAL') {
        throw new BadRequestException('只有待收货或部分入库的采购单可以入库');
      }

      const itemMap = new Map(order.items.map((item) => [item.id, item]));
      const seen = new Set<string>();
      const rows: Array<{
        item: (typeof order.items)[number];
        accepted: number;
        defective: number;
        isOverage: boolean;
        defectReason: string | null;
        photoUrl: string | null;
      }> = [];

      for (const row of input.items) {
        if (seen.has(row.itemId)) {
          throw new BadRequestException('同一明细行不能重复提交');
        }
        seen.add(row.itemId);
        const item = itemMap.get(row.itemId);
        if (!item) throw new BadRequestException('入库明细不属于该采购单');
        const accepted = row.receivedQty ?? 0;
        const defective = row.defectiveQty ?? 0;
        if (accepted === 0 && defective === 0) continue;
        if (!item.skuId) throw new BadRequestException('采购单尚未生成 SKU，无法入库');
        const remaining = Math.max(0, item.expectedQty - item.receivedQty - item.defectiveQty);
        if (defective > remaining) {
          throw new BadRequestException(
            `${item.styleNo} ${item.color}/${item.size} 瑕疵数不能超过欠数（${remaining}）`,
          );
        }
        rows.push({
          item,
          accepted,
          defective,
          isOverage: accepted > remaining,
          defectReason: row.defectReason?.trim() || null,
          photoUrl: row.photoUrl ?? null,
        });
      }
      if (!rows.length) throw new BadRequestException('请至少填写一行实收或瑕疵数量');

      const receipt = await tx.purchaseReceipt.create({
        data: {
          receiptNo: generateNo('PR'),
          purchaseOrderId: order.id,
          operatorId: operatorId ?? null,
          remark: input.remark?.trim() || null,
          items: {
            create: rows.map((row) => ({
              purchaseOrderItemId: row.item.id,
              skuId: row.item.skuId,
              quantity: row.accepted,
              defectiveQty: row.defective,
              defectReason: row.defectReason,
              photoUrl: row.photoUrl,
              isOverage: row.isOverage,
            })),
          },
        },
        select: { id: true, receiptNo: true },
      });

      const warehouseId = await this.stockService.getCentralWarehouseId(tx);
      for (const row of rows) {
        if (row.accepted > 0) {
          await this.stockService.applyMovement(tx, {
            locationId: warehouseId,
            skuId: row.item.skuId!,
            delta: row.accepted,
            type: 'PURCHASE_IN',
            sourceType: 'PURCHASE',
            sourceId: receipt.id,
            sourceNo: receipt.receiptNo,
            unitCostFen: row.item.costFen,
            operatorType: 'ADMIN',
            operatorId: operatorId ?? undefined,
            remark: `采购入库 ${order.orderNo}`,
          });
        }
        await tx.purchaseOrderItem.update({
          where: { id: row.item.id },
          data: {
            receivedQty: row.item.receivedQty + row.accepted,
            defectiveQty: row.item.defectiveQty + row.defective,
          },
        });
      }

      // M5 到货提醒：采购入库到总仓时匹配总仓库位缺货登记（门店库位由调拨收货触发）
      if (this.stockInterestService) {
        await this.stockInterestService.notifyArrival(
          tx,
          warehouseId,
          rows
            .filter((row) => row.accepted > 0)
            .map((row) => ({ skuId: row.item.skuId!, quantity: row.accepted })),
        );
      }

      const touched = new Map(rows.map((row) => [row.item.id, row]));
      const allSatisfied = order.items.every((item) => {
        const row = touched.get(item.id);
        const received = row ? item.receivedQty + row.accepted : item.receivedQty;
        const defective = row ? item.defectiveQty + row.defective : item.defectiveQty;
        return received + defective >= item.expectedQty;
      });
      const status: PurchaseOrderStatus = allSatisfied ? 'RECEIVED' : 'PARTIAL';

      await tx.purchaseOrder.update({
        where: { id: order.id },
        data: {
          status,
          receivedAt: allSatisfied ? (order.receivedAt ?? new Date()) : order.receivedAt,
          updatedById: operatorId ?? null,
        },
      });
    });

    return this.get(id);
  }

  /** 关单：未到数量结平，不再追（总部权限；不改库存与流水） */
  async close(id: string, operatorId?: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!order) throw new NotFoundException('采购单不存在');
    if (order.status !== 'SUBMITTED' && order.status !== 'PARTIAL') {
      throw new BadRequestException('只有待收货或部分入库的采购单可以关单');
    }
    await this.prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'CLOSED', closedAt: new Date(), updatedById: operatorId ?? null },
    });
    return this.get(id);
  }

  /** 取消：仅草稿可取消（已提交的款已建、货在途中，只能走收货/关单） */
  async cancel(id: string, operatorId?: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!order) throw new NotFoundException('采购单不存在');
    if (order.status !== 'DRAFT') throw new BadRequestException('只有草稿状态的采购单可以取消');
    await this.prisma.purchaseOrder.update({
      where: { id },
      data: { status: 'CANCELLED', cancelledAt: new Date(), updatedById: operatorId ?? null },
    });
    return this.get(id);
  }
}
