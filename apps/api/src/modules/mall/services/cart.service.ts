import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@myself/database';
import { z } from 'zod';
import { PrismaService } from '../../../prisma/prisma.service';
import { CartAddSchema, CartUpdateQuantitySchema } from '@myself/shared';

/** 用户购物车商品行数上限（不同商品种数） */
const MAX_CART_ITEMS = 50;
/** 单项数量上限（与 shared CartAdd/CartUpdateQuantitySchema max 对齐） */
const MAX_ITEM_QUANTITY = 99;

function parseOrBadRequest<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    const path = issue?.path.join('.');
    throw new BadRequestException(
      path ? `${path}: ${issue.message}` : issue?.message || '参数错误',
    );
  }
  return result.data;
}

/**
 * 购物车（小程序端服务端存储）：同一 SKU 重复加购 → 数量累加（unique(userId, skuId) upsert）。
 * 商品下架后购物车项保留（list 透出 product.status 供前端置灰），下单由 createMiniappOrder 的
 * ACTIVE 校验兜底。
 *
 * SKU 规则：有真实 SKU 的商品必须带 skuId 加购；存量非服装商品（只有占位 SKU）
 * 继续按商品级加购，挂到占位 SKU 上但不对外显示规格、下单不扣库存。
 */
@Injectable()
export class CartService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const items = await this.prisma.cartItem.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            slug: true,
            coverImage: true,
            priceFen: true,
            status: true,
          },
        },
        sku: {
          select: {
            id: true,
            skuCode: true,
            color: true,
            size: true,
            priceFen: true,
            isPlaceholder: true,
            status: true,
          },
        },
      },
    });
    // 占位 SKU 是内部外键，不暴露给前端（前端据此不显示规格选择）
    return items.map((item) => ({
      ...item,
      sku: item.sku?.isPlaceholder ? null : item.sku,
    }));
  }

  async add(userId: string, dto: unknown) {
    const data = parseOrBadRequest(CartAddSchema, dto);

    const product = await this.prisma.product.findFirst({
      where: { id: data.productId, status: 'ACTIVE', deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new BadRequestException('商品不存在或已下架');

    const sku = await this.resolveCartSku(data.productId, data.skuId);

    const existing = await this.prisma.cartItem.findUnique({
      where: { userId_skuId: { userId, skuId: sku.id } },
    });

    if (existing) {
      return this.prisma.cartItem.update({
        where: { id: existing.id },
        data: { quantity: Math.min(MAX_ITEM_QUANTITY, existing.quantity + data.quantity) },
      });
    }

    // 同一商品换规格后，旧规格行保留（用户自行删除）；行数上限按 SKU 行计
    const count = await this.prisma.cartItem.count({ where: { userId } });
    if (count >= MAX_CART_ITEMS) throw new BadRequestException('购物车已满');

    return this.prisma.cartItem.create({
      data: { userId, productId: data.productId, skuId: sku.id, quantity: data.quantity },
    });
  }

  /**
   * 解析加购 SKU：
   * - 显式 skuId：必须属于该商品、ACTIVE、未删、非占位；
   * - 未给 skuId：商品有真实 SKU → 要求先选码；否则落到占位 SKU（不存在则创建）。
   */
  private async resolveCartSku(productId: string, skuId?: string) {
    if (skuId) {
      const sku = await this.prisma.productSku.findFirst({
        where: {
          id: skuId,
          productId,
          status: 'ACTIVE',
          deletedAt: null,
          isPlaceholder: false,
        },
        select: { id: true },
      });
      if (!sku) throw new BadRequestException('商品规格不存在或已下架');
      return sku;
    }

    const realSku = await this.prisma.productSku.findFirst({
      where: { productId, status: 'ACTIVE', deletedAt: null, isPlaceholder: false },
      select: { id: true },
    });
    if (realSku) throw new BadRequestException('该商品有多个颜色/尺码，请选择规格');

    return this.ensurePlaceholderSku(productId);
  }

  /** 存量商品占位 SKU：每个商品一条，供 CartItem 外键使用；不可售、不公开 */
  private async ensurePlaceholderSku(productId: string) {
    const skuCode = `DEFAULT-${productId}`;
    try {
      return await this.prisma.productSku.upsert({
        where: { skuCode },
        create: {
          productId,
          skuCode,
          color: '默认',
          size: '均码',
          costFen: 0,
          isPlaceholder: true,
          status: 'ACTIVE',
        },
        update: {},
        select: { id: true },
      });
    } catch (error) {
      // 并发首建 P2002：另一请求已插入，回读即可
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.productSku.findUnique({
          where: { skuCode },
          select: { id: true },
        });
        if (existing) return existing;
      }
      throw error;
    }
  }

  async updateQuantity(userId: string, id: string, dto: unknown) {
    const data = parseOrBadRequest(CartUpdateQuantitySchema, dto);
    await this.ownItemOrThrow(userId, id);
    return this.prisma.cartItem.update({ where: { id }, data: { quantity: data.quantity } });
  }

  async remove(userId: string, id: string) {
    await this.ownItemOrThrow(userId, id);
    await this.prisma.cartItem.delete({ where: { id } });
    return { id };
  }

  async clear(userId: string) {
    const res = await this.prisma.cartItem.deleteMany({ where: { userId } });
    return { cleared: res.count };
  }

  /** 归属校验：只允许操作本人购物车项 */
  private async ownItemOrThrow(userId: string, id: string) {
    const item = await this.prisma.cartItem.findFirst({ where: { id, userId } });
    if (!item) throw new NotFoundException('购物车项不存在');
    return item;
  }
}
