import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CartService } from './cart.service';

/**
 * 构造带 mock 依赖的 CartService（prisma 手写 vi.fn() 对象，仿 mall.service.spec）。
 */
function createCartService(opts?: {
  existing?: any;
  count?: number;
  product?: any;
  realSku?: any;
  explicitSku?: any;
}) {
  const cartItem = {
    findMany: vi.fn(async () => []),
    findUnique: vi.fn(async () => opts?.existing ?? null),
    findFirst: vi.fn(async ({ where }: any) =>
      where?.userId === 'u1' ? { id: where.id, userId: 'u1', productId: 'p1', quantity: 1 } : null,
    ),
    create: vi.fn(async (args: any) => ({ id: 'ci-new', ...args.data })),
    update: vi.fn(async (args: any) => ({ id: args.where.id, ...args.data })),
    delete: vi.fn(async (args: any) => ({ id: args.where.id })),
    deleteMany: vi.fn(async () => ({ count: 2 })),
    count: vi.fn(async () => opts?.count ?? 0),
  };
  const product = {
    findFirst: vi.fn(async () => (opts && 'product' in opts ? opts.product : { id: 'p1' })),
  };
  const productSku = {
    // 显式 skuId 走第一条查询；无 skuId 时查是否存在真实 SKU
    findFirst: vi.fn(async ({ where }: any) =>
      where?.id ? (opts?.explicitSku ?? null) : (opts?.realSku ?? null),
    ),
    findUnique: vi.fn(async () => null),
    upsert: vi.fn(async () => ({ id: 'sku-default' })),
  };
  const prisma: any = { cartItem, product, productSku };
  return { service: new CartService(prisma), cartItem, product, productSku };
}

describe('CartService', () => {
  it('add：新商品建行', async () => {
    const { service, cartItem } = createCartService();

    await service.add('u1', { productId: 'p1', quantity: 2 });

    expect(cartItem.create).toHaveBeenCalledWith({
      data: { userId: 'u1', productId: 'p1', skuId: 'sku-default', quantity: 2 },
    });
  });

  it('add：有真实 SKU 的商品未选规格 → 拒绝', async () => {
    const { service, productSku } = createCartService({ realSku: { id: 'sku-real' } });

    await expect(service.add('u1', { productId: 'p1' })).rejects.toThrow('请选择规格');
    expect(productSku.upsert).not.toHaveBeenCalled();
  });

  it('add：显式 skuId 透传到购物车行', async () => {
    const { service, cartItem } = createCartService({ explicitSku: { id: 'sku-real' } });

    await service.add('u1', { productId: 'p1', skuId: 'sku-real', quantity: 1 });

    expect(cartItem.create).toHaveBeenCalledWith({
      data: { userId: 'u1', productId: 'p1', skuId: 'sku-real', quantity: 1 },
    });
  });

  it('add：同商品已存在 → 数量累加（clamp 99）', async () => {
    const { service, cartItem } = createCartService({ existing: { id: 'ci1', quantity: 98 } });

    await service.add('u1', { productId: 'p1', quantity: 5 });

    expect(cartItem.update).toHaveBeenCalledWith({
      where: { id: 'ci1' },
      data: { quantity: 99 }, // 98 + 5 clamp 到 99
    });
  });

  it('add：下架商品拒绝', async () => {
    const { service } = createCartService({ product: null });

    await expect(service.add('u1', { productId: 'p1' })).rejects.toThrow(BadRequestException);
  });

  it('add：购物车行数达上限拒绝', async () => {
    const { service } = createCartService({ count: 50 });

    await expect(service.add('u1', { productId: 'p1' })).rejects.toThrow('购物车已满');
  });

  it('add：非法参数（数量超 99）400', async () => {
    const { service } = createCartService();

    await expect(service.add('u1', { productId: 'p1', quantity: 100 })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('updateQuantity：本人项可改', async () => {
    const { service, cartItem } = createCartService();

    await service.updateQuantity('u1', 'ci1', { quantity: 3 });

    expect(cartItem.update).toHaveBeenCalledWith({ where: { id: 'ci1' }, data: { quantity: 3 } });
  });

  it('updateQuantity：他人项 404（数据隔离）', async () => {
    const { service } = createCartService();

    await expect(service.updateQuantity('u2', 'ci1', { quantity: 3 })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('remove：本人项删除并返回 id', async () => {
    const { service, cartItem } = createCartService();

    const res = await service.remove('u1', 'ci1');

    expect(res).toEqual({ id: 'ci1' });
    expect(cartItem.delete).toHaveBeenCalledWith({ where: { id: 'ci1' } });
  });

  it('clear：清空本人购物车', async () => {
    const { service, cartItem } = createCartService();

    const res = await service.clear('u1');

    expect(res).toEqual({ cleared: 2 });
    expect(cartItem.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1' } });
  });
});
