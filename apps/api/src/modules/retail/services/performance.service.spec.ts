import { describe, expect, it, vi } from 'vitest';
import { PerformanceService } from './performance.service';

/** 业绩报表：按 Asia/Shanghai 自然日分组（与会话时区无关），仅统计 PAID/COMPLETED 且有归属员工的订单 */
function createService(opts?: {
  rows?: Array<{
    day: string;
    employeeId: string;
    storeId: string | null;
    orderCount: number;
    quantity: number;
    amountFen: string | number;
  }>;
  returnRows?: Array<{
    day: string;
    employeeId: string;
    storeId: string | null;
    quantity: number;
    amountFen: string | number;
  }>;
}) {
  const queryRawUnsafe = vi.fn(async (...args: unknown[]) => {
    const sql = String(args[0]);
    return sql.includes('FROM return_orders') ? (opts?.returnRows ?? []) : (opts?.rows ?? []);
  });
  const prisma: any = {
    $queryRawUnsafe: queryRawUnsafe,
    employee: {
      findMany: vi.fn(async () => [{ id: 'emp1', name: '张三' }]),
    },
    store: {
      findMany: vi.fn(async () => [{ id: 'store1', name: '一店' }]),
    },
  };
  return { service: new PerformanceService(prisma), queryRawUnsafe, prisma };
}

describe('PerformanceService.summary', () => {
  it('日期按 UTC 存储 → Asia/Shanghai 自然日转换，不随会话时区漂移', async () => {
    const { service, queryRawUnsafe } = createService();

    await service.summary({});

    const sql = queryRawUnsafe.mock.calls[0][0] as string;
    expect(sql).toContain(
      `to_char((o.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD')`,
    );
  });

  it('映射员工/门店名称与汇总金额，未归属门店兜底', async () => {
    const { service } = createService({
      rows: [
        {
          day: '2026-12-20',
          employeeId: 'emp1',
          storeId: 'store1',
          orderCount: 2,
          quantity: 3,
          amountFen: '59800',
        },
        {
          day: '2026-12-19',
          employeeId: 'emp2',
          storeId: null,
          orderCount: 1,
          quantity: 1,
          amountFen: 19900,
        },
      ],
    });

    const result = await service.summary({});

    expect(result.rows).toEqual([
      {
        date: '2026-12-20',
        employeeId: 'emp1',
        employeeName: '张三',
        storeId: 'store1',
        storeName: '一店',
        orderCount: 2,
        quantity: 3,
        amountFen: 59800,
      },
      {
        date: '2026-12-19',
        employeeId: 'emp2',
        employeeName: 'emp2',
        storeId: null,
        storeName: '未归属门店',
        orderCount: 1,
        quantity: 1,
        amountFen: 19900,
      },
    ]);
    expect(result.totals).toEqual({ amountFen: 79700, orderCount: 3, quantity: 4 });
  });

  it('退货按退货日期冲销原销售员工的件数与金额，订单数不扣', async () => {
    const { service } = createService({
      rows: [
        {
          day: '2026-12-20',
          employeeId: 'emp1',
          storeId: 'store1',
          orderCount: 2,
          quantity: 3,
          amountFen: '59800',
        },
      ],
      returnRows: [
        {
          day: '2026-12-20',
          employeeId: 'emp1',
          storeId: 'store1',
          quantity: 1,
          amountFen: '19900',
        },
        {
          day: '2026-12-21',
          employeeId: 'emp1',
          storeId: 'store1',
          quantity: 1,
          amountFen: '19900',
        },
      ],
    });

    const result = await service.summary({});
    expect(result.rows).toEqual([
      {
        date: '2026-12-21',
        employeeId: 'emp1',
        employeeName: '张三',
        storeId: 'store1',
        storeName: '一店',
        orderCount: 0,
        quantity: -1,
        amountFen: -19900,
      },
      {
        date: '2026-12-20',
        employeeId: 'emp1',
        employeeName: '张三',
        storeId: 'store1',
        storeName: '一店',
        orderCount: 2,
        quantity: 2,
        amountFen: 39900,
      },
    ]);
    expect(result.totals).toEqual({ amountFen: 20000, orderCount: 2, quantity: 1 });
  });

  it('日期/门店/员工筛选条件与参数顺序一致', async () => {
    const { service, queryRawUnsafe } = createService();

    await service.summary({
      startDate: '2026-12-01T00:00:00.000Z',
      endDate: '2026-12-31T15:59:59.999Z',
      storeId: 'store1',
      employeeId: 'emp1',
    });

    const [sql, ...params] = queryRawUnsafe.mock.calls[0];
    expect(sql).toContain(`o.status IN ('PAID', 'COMPLETED')`);
    expect(sql).toContain('o.sales_employee_id IS NOT NULL');
    expect(sql).toContain('o.created_at >= $1');
    expect(sql).toContain('o.created_at <= $2');
    expect(sql).toContain('o.store_id = $3');
    expect(sql).toContain('o.sales_employee_id = $4');
    expect(params).toEqual([
      new Date('2026-12-01T00:00:00.000Z'),
      new Date('2026-12-31T15:59:59.999Z'),
      'store1',
      'emp1',
    ]);
  });
});
