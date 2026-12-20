import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import type { CreateStockInterestInput } from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';
import { buildArrivalDraft } from './outreach-copy';

export interface ListStockInterestParams {
  page?: number;
  pageSize?: number;
  storeId?: string;
  status?: string;
  search?: string;
}

/**
 * 缺货登记（M5）：顾客想要的 SKU 在某库位无货时登记；
 * 该库位有货入库（调拨收货 / 采购入库）时在同一事务里匹配 PENDING 登记，
 * 标 NOTIFIED 并生成到货通知任务（系统只起草，店员本人确认后联系顾客）。
 */
@Injectable()
export class StockInterestService {
  private readonly logger = new Logger(StockInterestService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** 员工端登记缺货（本店库位）；有身份时同店同 SKU 已有 PENDING 登记则复用 */
  async createForStaff(
    staff: { employeeId: string; storeId: string | null },
    input: CreateStockInterestInput,
  ) {
    if (!staff.storeId) throw new BadRequestException('您尚未分配所属门店，请联系管理员');
    const storeId = staff.storeId;

    const sku = await this.prisma.productSku.findFirst({
      where: { skuCode: input.skuCode, deletedAt: null },
      select: {
        id: true,
        skuCode: true,
        color: true,
        size: true,
        isPlaceholder: true,
        productId: true,
        product: { select: { id: true, name: true, deletedAt: true } },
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
      if (order.storeId && order.storeId !== storeId) {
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

    if (userId || contactId) {
      const existing = await this.prisma.stockInterest.findFirst({
        where: {
          storeId,
          skuId: sku.id,
          status: 'PENDING',
          ...(userId ? { userId } : { contactId }),
        },
        select: { id: true },
      });
      if (existing) return { ...(await this.getDetail(existing.id)), duplicate: true };
    }

    const created = await this.prisma.stockInterest.create({
      data: {
        storeId,
        skuId: sku.id,
        skuCode: sku.skuCode,
        productName: sku.product.name,
        color: sku.color,
        size: sku.size,
        userId,
        contactId,
        customerName: input.customerName?.trim() || null,
        phone: input.phone?.trim() || null,
        note: input.note?.trim() || null,
        source: 'STAFF',
        status: 'PENDING',
        createdById: staff.employeeId,
        createdByType: 'EMPLOYEE',
      },
      select: { id: true },
    });
    this.logger.log(
      `缺货登记: store=${storeId} sku=${sku.skuCode} interest=${created.id} employee=${staff.employeeId}`,
    );
    return { ...(await this.getDetail(created.id)), duplicate: false };
  }

  private getDetail(id: string) {
    return this.prisma.stockInterest.findUniqueOrThrow({
      where: { id },
      include: {
        store: { select: { id: true, name: true } },
        user: { select: { id: true, nickname: true, username: true, phone: true } },
        contact: { select: { id: true, nickname: true, phone: true } },
      },
    });
  }

  /**
   * 到货钩子：调用方必须在入库同一事务内传入 tx。
   * 匹配该库位 + SKU 的 PENDING 登记，CAS 标 NOTIFIED 并建到货通知任务（幂等键 ARRIVAL:{interestId}）。
   */
  async notifyArrival(
    tx: Prisma.TransactionClient,
    locationId: string,
    arriving: Array<{ skuId: string; quantity: number }>,
  ): Promise<number> {
    const bySku = new Map<string, number>();
    for (const item of arriving) {
      if (item.quantity > 0) bySku.set(item.skuId, (bySku.get(item.skuId) ?? 0) + item.quantity);
    }
    if (bySku.size === 0) return 0;

    const interests = await tx.stockInterest.findMany({
      where: {
        storeId: locationId,
        skuId: { in: [...bySku.keys()] },
        status: 'PENDING',
      },
      orderBy: { createdAt: 'asc' },
    });
    if (interests.length === 0) return 0;

    const store = await tx.store.findUnique({
      where: { id: locationId },
      select: { name: true },
    });
    const storeName = store?.name ?? '门店';

    let notified = 0;
    for (const interest of interests) {
      const cas = await tx.stockInterest.updateMany({
        where: { id: interest.id, status: 'PENDING' },
        data: { status: 'NOTIFIED', notifiedAt: new Date() },
      });
      if (cas.count === 0) continue;

      const customerName = interest.customerName?.trim() || '';
      const draftMessage = buildArrivalDraft({
        customerName,
        productName: interest.productName,
        color: interest.color,
        size: interest.size,
        storeName,
      });
      const assigneeId = interest.createdByType === 'EMPLOYEE' ? interest.createdById : null;
      try {
        await tx.retailOutreachTask.create({
          data: {
            taskType: 'ARRIVAL_NOTICE',
            status: 'PENDING',
            dedupeKey: `ARRIVAL:${interest.id}`,
            title: `到货通知：${interest.productName} ${interest.color}/${interest.size}`,
            draftMessage,
            payload: {
              stockInterestId: interest.id,
              skuCode: interest.skuCode,
              productName: interest.productName,
              color: interest.color,
              size: interest.size,
              storeName,
              arrivedQuantity: bySku.get(interest.skuId) ?? 0,
            },
            userId: interest.userId,
            contactId: interest.contactId,
            customerName: interest.customerName,
            phone: interest.phone,
            assigneeId,
            storeId: interest.storeId,
            skuId: interest.skuId,
            skuCode: interest.skuCode,
            stockInterestId: interest.id,
          },
        });
        notified += 1;
      } catch (err: any) {
        if (err?.code !== 'P2002') throw err;
      }
    }
    if (notified > 0) {
      this.logger.log(`到货提醒: location=${locationId} notified=${notified}`);
    }
    return notified;
  }

  /** 员工端：本店缺货登记（最近 50 条） */
  async listForStaff(staff: { storeId: string | null }) {
    if (!staff.storeId) return [];
    return this.prisma.stockInterest.findMany({
      where: { storeId: staff.storeId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        user: { select: { id: true, nickname: true, username: true, phone: true } },
        contact: { select: { id: true, nickname: true, phone: true } },
      },
    });
  }

  /** 管理端只读列表（分页 + 门店/状态/搜索） */
  async listAdmin(params: ListStockInterestParams) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
    const where: Record<string, unknown> = {};
    if (params.storeId) where.storeId = params.storeId;
    if (params.status) where.status = params.status;
    if (params.search?.trim()) {
      const search = params.search.trim();
      where.OR = [
        { skuCode: { contains: search, mode: 'insensitive' } },
        { productName: { contains: search, mode: 'insensitive' } },
        { customerName: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search } },
      ];
    }
    const [items, total] = await Promise.all([
      this.prisma.stockInterest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          store: { select: { id: true, name: true } },
          user: { select: { id: true, nickname: true, username: true, phone: true } },
          contact: { select: { id: true, nickname: true, phone: true } },
        },
      }),
      this.prisma.stockInterest.count({ where }),
    ]);
    return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
  }
}
