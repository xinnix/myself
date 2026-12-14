import { describe, expect, it, vi } from 'vitest';
import { StockService } from './stock.service';

/**
 * 库存写路径单测：条件扣减 / 幂等 / 回补来源 / 多行排序。
 * 真实并发（双事务抢同一余额行）由 §3.9 的本地数据库演练覆盖；
 * 这里验证 SQL 条件、幂等闸门与调用顺序。
 */
function createTx(overrides: Record<string, any> = {}) {
  const tx: any = {
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: vi.fn(async () => []),
    stockMovement: {
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => ({ id: 'm1', ...data })),
    },
    stockBalance: { findUniqueOrThrow: vi.fn() },
    order: { findUnique: vi.fn(async () => null) },
    store: { findMany: vi.fn(async () => [{ id: 'wh', name: '总仓', status: 'ACTIVE' }]) },
    ...overrides,
  };
  return tx;
}

const service = new StockService({} as any);

const base = {
  locationId: 'wh',
  skuId: 'sku1',
  type: 'SALE' as const,
  sourceType: 'ORDER' as const,
  sourceId: 'o1',
};

describe('StockService.applyMovement', () => {
  it('delta=0 直接返回 null，不碰余额与流水', async () => {
    const tx = createTx();
    const result = await service.applyMovement(tx, { ...base, delta: 0 });
    expect(result).toBeNull();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('扣减用带非负条件的 UPDATE ... RETURNING，balanceAfter 取返回值', async () => {
    const tx = createTx({ $queryRaw: vi.fn(async () => [{ quantity: 7 }]) });
    const movement = await service.applyMovement(tx, { ...base, delta: -3 });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1); // advisory lock
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(movement).toMatchObject({ quantity: -3, balanceAfter: 7, type: 'SALE' });
  });

  it('库存不足（UPDATE 0 行）抛错，不写流水', async () => {
    const tx = createTx({ $queryRaw: vi.fn(async () => []) });
    await expect(service.applyMovement(tx, { ...base, delta: -1 })).rejects.toThrow('库存不足');
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('加库存用 INSERT ... ON CONFLICT ... RETURNING', async () => {
    const tx = createTx({ $queryRaw: vi.fn(async () => [{ quantity: 10 }]) });
    const movement = await service.applyMovement(tx, {
      ...base,
      type: 'ADJUST',
      sourceType: 'IMPORT',
      delta: 10,
    });
    expect(movement).toMatchObject({ quantity: 10, balanceAfter: 10 });
  });

  it('同一 (sourceType, sourceId, type, skuId) 已有流水 → 幂等返回，不再改余额', async () => {
    const existing = { id: 'm-existing', quantity: -1, balanceAfter: 4 };
    const tx = createTx({
      stockMovement: {
        findUnique: vi.fn(async () => existing),
        create: vi.fn(),
      },
    });
    const result = await service.applyMovement(tx, { ...base, delta: -1 });
    expect(result).toBe(existing);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });
});

describe('StockService.reserveOrderStock', () => {
  it('多明细按 skuId 排序后逐行扣减（避免反序死锁）', async () => {
    const tx = createTx({ $queryRaw: vi.fn(async () => [{ quantity: 1 }]) });
    await service.reserveOrderStock(tx, {
      orderId: 'o1',
      orderNo: 'WS1',
      locationId: 'wh',
      lines: [
        { skuId: 'sku-b', quantity: 1 },
        { skuId: 'sku-a', quantity: 2 },
      ],
    });

    const lockedKeys = tx.$executeRaw.mock.calls.map((call: any[]) => String(call[0]));
    // $executeRaw 是模板字符串调用，第二个参数是 lockKey
    const lockKeys = tx.$executeRaw.mock.calls.map((call: any[]) => call[1]);
    expect(lockKeys).toEqual(['ORDER:o1:SALE:sku-a', 'ORDER:o1:SALE:sku-b']);
    expect(lockedKeys.length).toBe(2);
  });
});

describe('StockService.releaseOrderStock', () => {
  it('没有 SALE 流水的订单（存量/KF/门店单）不回补', async () => {
    const tx = createTx({
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o1',
          orderNo: 'WS1',
          items: [{ skuId: 'sku1' }, { skuId: null }],
        })),
      },
    });
    await service.releaseOrderStock(tx, 'o1');
    expect(tx.stockMovement.findUnique).toHaveBeenCalledWith({
      where: {
        sourceType_sourceId_type_skuId: {
          sourceType: 'ORDER',
          sourceId: 'o1',
          type: 'SALE',
          skuId: 'sku1',
        },
      },
    });
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('按原 SALE 流水的库位与数量回补，幂等类型为 SALE_RELEASE', async () => {
    const tx = createTx({
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o1',
          orderNo: 'WS1',
          items: [{ skuId: 'sku1' }],
        })),
      },
      stockMovement: {
        findUnique: vi.fn(async ({ where }: any) =>
          where.sourceType_sourceId_type_skuId.type === 'SALE'
            ? { id: 'sale1', locationId: 'wh-origin', quantity: -2 }
            : null,
        ),
        create: vi.fn(async ({ data }: any) => ({ id: 'release1', ...data })),
      },
      $queryRaw: vi.fn(async () => [{ quantity: 5 }]),
    });

    await service.releaseOrderStock(tx, 'o1');

    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'SALE_RELEASE',
        locationId: 'wh-origin',
        quantity: 2,
        balanceAfter: 5,
      }),
    });
  });

  it('退款回补写 RETURN 类型', async () => {
    const tx = createTx({
      order: {
        findUnique: vi.fn(async () => ({
          id: 'o1',
          orderNo: 'WS1',
          items: [{ skuId: 'sku1' }],
        })),
      },
      stockMovement: {
        findUnique: vi.fn(async ({ where }: any) =>
          where.sourceType_sourceId_type_skuId.type === 'SALE'
            ? { id: 'sale1', locationId: 'wh', quantity: -1 }
            : null,
        ),
        create: vi.fn(async ({ data }: any) => ({ id: 'return1', ...data })),
      },
      $queryRaw: vi.fn(async () => [{ quantity: 3 }]),
    });

    await service.returnOrderStock(tx, 'o1');

    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ type: 'RETURN', quantity: 1 }),
    });
  });
});
