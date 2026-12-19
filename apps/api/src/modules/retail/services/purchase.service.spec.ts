import { describe, expect, it, vi } from 'vitest';
import { PurchaseService } from './purchase.service';

function buildService() {
  const tx = {
    $queryRaw: vi.fn(async () => []),
    purchaseOrder: {
      findUnique: vi.fn(),
      update: vi.fn(async (_args: any) => ({})),
    },
    purchaseOrderItem: { update: vi.fn(async (_args: any) => ({})) },
    purchaseReceipt: {
      create: vi.fn(async ({ data }: any) => ({
        id: 'receipt-1',
        receiptNo: data.receiptNo,
      })),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (cb: any) => cb(tx)),
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
  };
  const stock = {
    getCentralWarehouseId: vi.fn(async () => 'wh-1'),
    applyMovement: vi.fn(async () => ({ id: 'mov-1' })),
  };
  const service = new PurchaseService(prisma as any, stock as any);
  service.get = vi.fn(async () => ({ id: 'po-1', status: 'PARTIAL' })) as any;
  return { service, prisma, tx, stock };
}

function orderWith(items: any[], overrides: Record<string, any> = {}) {
  return {
    id: 'po-1',
    orderNo: 'PO261219AAAAAA',
    status: 'SUBMITTED',
    receivedAt: null,
    items,
    ...overrides,
  };
}

function item(overrides: Record<string, any> = {}) {
  return {
    id: 'item-1',
    styleNo: 'A100',
    name: '针织开衫',
    color: '米白',
    size: 'M',
    skuId: 'sku-1',
    skuCode: 'A100-米白-M',
    expectedQty: 5,
    receivedQty: 0,
    defectiveQty: 0,
    costFen: 1000,
    ...overrides,
  };
}

describe('PurchaseService.receive（验货入库）', () => {
  it('部分入库 → 写 PURCHASE_IN 流水（sourceId=入库批次）、状态 PARTIAL', async () => {
    const { service, tx, stock } = buildService();
    tx.purchaseOrder.findUnique.mockResolvedValue(orderWith([item()]));

    await service.receive(
      'po-1',
      { items: [{ itemId: 'item-1', receivedQty: 2, defectiveQty: 0 }] },
      'admin-1',
    );

    expect(stock.applyMovement).toHaveBeenCalledTimes(1);
    expect(stock.applyMovement).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        locationId: 'wh-1',
        skuId: 'sku-1',
        delta: 2,
        type: 'PURCHASE_IN',
        sourceType: 'PURCHASE',
        sourceId: 'receipt-1',
        unitCostFen: 1000,
        operatorType: 'ADMIN',
        operatorId: 'admin-1',
      }),
    );
    expect(tx.purchaseOrderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { receivedQty: 2, defectiveQty: 0 },
    });
    expect(tx.purchaseOrder.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'po-1' },
        data: expect.objectContaining({ status: 'PARTIAL' }),
      }),
    );
  });

  it('收满剩余数量 → 状态 RECEIVED 并写 receivedAt', async () => {
    const { service, tx } = buildService();
    const existing = item({ receivedQty: 3 });
    tx.purchaseOrder.findUnique.mockResolvedValue(orderWith([existing], { status: 'PARTIAL' }));

    await service.receive('po-1', {
      items: [{ itemId: 'item-1', receivedQty: 2, defectiveQty: 0 }],
    });

    expect(tx.purchaseOrderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { receivedQty: 5, defectiveQty: 0 },
    });
    const orderUpdate = tx.purchaseOrder.update.mock.calls[0][0];
    expect(orderUpdate.data.status).toBe('RECEIVED');
    expect(orderUpdate.data.receivedAt).toBeInstanceOf(Date);
  });

  it('整行瑕疵 → 不写库存流水，但登记瑕疵数并完成该行', async () => {
    const { service, tx, stock } = buildService();
    tx.purchaseOrder.findUnique.mockResolvedValue(orderWith([item({ expectedQty: 2 })]));

    await service.receive('po-1', {
      items: [{ itemId: 'item-1', receivedQty: 0, defectiveQty: 2, defectReason: '破洞' }],
    });

    expect(stock.applyMovement).not.toHaveBeenCalled();
    expect(tx.purchaseReceipt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          items: {
            create: [
              expect.objectContaining({
                quantity: 0,
                defectiveQty: 2,
                defectReason: '破洞',
                isOverage: false,
              }),
            ],
          },
        }),
      }),
    );
    expect(tx.purchaseOrderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { receivedQty: 0, defectiveQty: 2 },
    });
    expect(tx.purchaseOrder.update.mock.calls[0][0].data.status).toBe('RECEIVED');
  });

  it('多送按实收记 → 入库数记全额，标多收 isOverage', async () => {
    const { service, tx, stock } = buildService();
    tx.purchaseOrder.findUnique.mockResolvedValue(orderWith([item({ expectedQty: 2 })]));

    await service.receive('po-1', {
      items: [{ itemId: 'item-1', receivedQty: 3, defectiveQty: 0 }],
    });

    expect(stock.applyMovement).toHaveBeenCalledWith(tx, expect.objectContaining({ delta: 3 }));
    const receiptData = tx.purchaseReceipt.create.mock.calls[0][0].data;
    expect(receiptData.items.create[0].isOverage).toBe(true);
    expect(tx.purchaseOrderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { receivedQty: 3, defectiveQty: 0 },
    });
  });

  it('已入库/已关单不能再收货', async () => {
    const { service, tx } = buildService();
    tx.purchaseOrder.findUnique.mockResolvedValue(orderWith([item()], { status: 'RECEIVED' }));
    await expect(
      service.receive('po-1', { items: [{ itemId: 'item-1', receivedQty: 1, defectiveQty: 0 }] }),
    ).rejects.toThrow('只有待收货或部分入库的采购单可以入库');
  });

  it('瑕疵数超过欠数 → 拒绝', async () => {
    const { service, tx } = buildService();
    tx.purchaseOrder.findUnique.mockResolvedValue(orderWith([item({ expectedQty: 2 })]));
    await expect(
      service.receive('po-1', {
        items: [{ itemId: 'item-1', receivedQty: 0, defectiveQty: 3 }],
      }),
    ).rejects.toThrow('瑕疵数不能超过欠数');
  });

  it('不属于该采购单的明细 → 拒绝', async () => {
    const { service, tx } = buildService();
    tx.purchaseOrder.findUnique.mockResolvedValue(orderWith([item()]));
    await expect(
      service.receive('po-1', { items: [{ itemId: 'other', receivedQty: 1, defectiveQty: 0 }] }),
    ).rejects.toThrow('入库明细不属于该采购单');
  });
});

describe('PurchaseService.submit 校验', () => {
  function draftOrder(lines: any[]) {
    return {
      id: 'po-1',
      status: 'DRAFT',
      supplierName: null,
      receiptImageUrl: null,
      remark: null,
      lines: lines.map((l, i) => ({
        sort: i,
        styleNo: 'A100',
        name: '针织开衫',
        color: '米白',
        unitCostFen: 1000,
        imageUrl: null,
        rawText: null,
        items: [{ size: 'M', expectedQty: 1 }],
        ...l,
      })),
    };
  }

  it('款号为空 / 数量为 0 / 单价为 0 / 重复款色 → 提交前拒绝且不开事务', async () => {
    const cases: Array<[any, string]> = [
      [{ styleNo: '  ' }, '款号不能为空'],
      [{ items: [{ size: 'M', expectedQty: 0 }] }, '数量必须大于 0'],
      [{ unitCostFen: 0 }, '单价必须大于 0'],
    ];
    for (const [patch, expected] of cases) {
      const prisma = {
        purchaseOrder: { findUnique: vi.fn(async () => draftOrder([patch])) },
        $transaction: vi.fn(),
      };
      const service = new PurchaseService(prisma as any, {} as any);
      await expect(service.submit('po-1')).rejects.toThrow(expected);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    }

    const prisma = {
      purchaseOrder: { findUnique: vi.fn(async () => draftOrder([{}, {}])) },
      $transaction: vi.fn(),
    };
    const service = new PurchaseService(prisma as any, {} as any);
    await expect(service.submit('po-1')).rejects.toThrow('在本单重复');
  });

  it('非草稿状态不能提交', async () => {
    const prisma = {
      purchaseOrder: {
        findUnique: vi.fn(async () => ({ ...draftOrder([{}]), status: 'SUBMITTED' })),
      },
      $transaction: vi.fn(),
    };
    const service = new PurchaseService(prisma as any, {} as any);
    await expect(service.submit('po-1')).rejects.toThrow('采购单已提交');
  });
});
