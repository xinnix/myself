import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TRY_ON_FIT_META, type CreateTryOnFeedbackInput } from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContactMemoryService } from '../../contact-memory/services/contact-memory.service';

export interface ListTryOnParams {
  page?: number;
  pageSize?: number;
  storeId?: string;
  employeeId?: string;
  fit?: string;
  search?: string;
}

/**
 * 试穿反馈（M4「当场建档」，评估 §7.3）：
 * 店员记录顾客试穿某 SKU 的合身度与备注；有客户身份（userId/contactId）时
 * 同步写一条带来源的 ContactMemory（sourceType=tryon，人工锁定），
 * 无身份顾客（试了没买、还没加微）也可只留档，后续人工跟进。
 */
@Injectable()
export class TryOnService {
  private readonly logger = new Logger(TryOnService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contactMemory: ContactMemoryService,
  ) {}

  async createForStaff(
    staff: { employeeId: string; storeId: string | null },
    input: CreateTryOnFeedbackInput,
  ) {
    const sku = await this.prisma.productSku.findFirst({
      where: { skuCode: input.skuCode, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        isPlaceholder: true,
        productId: true,
        product: { select: { id: true, name: true, styleNo: true, deletedAt: true } },
      },
    });
    if (!sku || sku.isPlaceholder || sku.product.deletedAt) {
      throw new NotFoundException(`吊牌码 ${input.skuCode} 不存在`);
    }

    let userId = input.userId || null;
    let contactId = input.contactId || null;
    if (input.orderId) {
      const order = await this.prisma.order.findUnique({
        where: { id: input.orderId },
        select: { id: true, userId: true, contactId: true, storeId: true },
      });
      if (!order) throw new NotFoundException('关联订单不存在');
      if (order.storeId && staff.storeId && order.storeId !== staff.storeId) {
        throw new BadRequestException('关联订单不属于当前门店');
      }
      if (!userId && order.userId) userId = order.userId;
      if (!contactId && order.contactId) contactId = order.contactId;
    }
    if (userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!user) throw new BadRequestException('客户不存在');
    }
    if (contactId) {
      const contact = await this.prisma.contact.findUnique({
        where: { id: contactId },
        select: { id: true },
      });
      if (!contact) throw new BadRequestException('客户档案不存在');
    }

    const feedback = await this.prisma.tryOnFeedback.create({
      data: {
        storeId: staff.storeId,
        employeeId: staff.employeeId,
        userId,
        contactId,
        customerName: input.customerName?.trim() || null,
        orderId: input.orderId || null,
        productId: sku.productId,
        skuId: sku.id,
        skuCode: sku.skuCode,
        productName: sku.product.name,
        color: sku.color,
        size: sku.size,
        fit: input.fit,
        note: input.note?.trim() || null,
      },
    });

    let memoryWritten = false;
    if (userId || contactId) {
      try {
        const subjectBase = sku.product.styleNo || sku.product.name;
        const subject = `试穿:${subjectBase}`.slice(0, 12);
        const note = input.note?.trim();
        const content =
          `${sku.product.name} ${sku.color}/${sku.size} ${TRY_ON_FIT_META[input.fit].label}` +
          (note ? `：${note}` : '');
        await this.contactMemory.upsertManual(
          {
            ...(contactId ? { contactId } : { userId: userId! }),
            type: 'PREFERENCE',
            subject,
            content: content.slice(0, 200),
            confidence: 1,
          },
          { type: 'tryon', ref: staff.employeeId },
        );
        memoryWritten = true;
      } catch (err: any) {
        this.logger.warn(`试穿反馈写入客户记忆失败（记录已保存）: ${err?.message}`);
      }
    }

    return { ...feedback, memoryWritten };
  }

  /** 员工端：本店最近试穿记录 */
  async listForStaff(staff: { storeId: string | null }) {
    if (!staff.storeId) return [];
    return this.prisma.tryOnFeedback.findMany({
      where: { storeId: staff.storeId },
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: {
        employee: { select: { id: true, name: true } },
        user: { select: { id: true, nickname: true, username: true, phone: true } },
        contact: { select: { id: true, nickname: true, phone: true } },
      },
    });
  }

  /** 管理端只读列表（分页 + 门店/员工/结果筛选/搜索） */
  async listAdmin(params: ListTryOnParams) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Record<string, unknown> = {};
    if (params.storeId) where.storeId = params.storeId;
    if (params.employeeId) where.employeeId = params.employeeId;
    if (params.fit) where.fit = params.fit;
    if (params.search?.trim()) {
      const search = params.search.trim();
      where.OR = [
        { skuCode: { contains: search, mode: 'insensitive' } },
        { productName: { contains: search, mode: 'insensitive' } },
        { customerName: { contains: search, mode: 'insensitive' } },
        { note: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.tryOnFeedback.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          store: { select: { id: true, name: true } },
          employee: { select: { id: true, name: true } },
          user: { select: { id: true, nickname: true, username: true, phone: true } },
          contact: { select: { id: true, nickname: true, phone: true } },
        },
      }),
      this.prisma.tryOnFeedback.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }
}
