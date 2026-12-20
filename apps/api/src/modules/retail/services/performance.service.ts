import { Injectable } from '@nestjs/common';
import type { GetPerformanceInput } from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';

interface PerformanceRowRaw {
  day: string;
  employeeId: string;
  storeId: string | null;
  orderCount: number;
  quantity: number;
  amountFen: string | number;
}

interface ReturnPerformanceRowRaw {
  day: string;
  employeeId: string;
  storeId: string | null;
  quantity: number;
  amountFen: string | number;
}

export interface PerformanceRow {
  date: string;
  employeeId: string;
  employeeName: string;
  storeId: string | null;
  storeName: string;
  orderCount: number;
  quantity: number;
  amountFen: number;
}

/**
 * 业绩报表（评估 §6.5）：直接聚合订单，不另建业绩表。
 * 口径：status ∈ PAID/COMPLETED，销售员工（salesEmployeeId）非空；
 * 取消/退款/待支付自然排除；按销售日期（Asia/Shanghai 自然日）× 员工 × 门店分组。
 * 退货冲销（M3 后续）：按退货单日期扣减原单销售员工的实退金额与件数（订单数不扣），
 * 原单状态不改写，避免与销售聚合双重扣减。
 */
@Injectable()
export class PerformanceService {
  constructor(private readonly prisma: PrismaService) {}

  async summary(input: GetPerformanceInput) {
    const conditions = [`o.status IN ('PAID', 'COMPLETED')`, `o.sales_employee_id IS NOT NULL`];
    const params: unknown[] = [];

    if (input.startDate) {
      params.push(new Date(input.startDate));
      conditions.push(`o.created_at >= $${params.length}`);
    }
    if (input.endDate) {
      params.push(new Date(input.endDate));
      conditions.push(`o.created_at <= $${params.length}`);
    }
    if (input.storeId) {
      params.push(input.storeId);
      conditions.push(`o.store_id = $${params.length}`);
    }
    if (input.employeeId) {
      params.push(input.employeeId);
      conditions.push(`o.sales_employee_id = $${params.length}`);
    }

    const sql = `
      SELECT
        to_char((o.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day,
        o.sales_employee_id AS "employeeId",
        o.store_id AS "storeId",
        COUNT(*)::int AS "orderCount",
        COALESCE(SUM(o.quantity), 0)::int AS quantity,
        COALESCE(SUM(o.total_amount_fen), 0)::bigint AS "amountFen"
      FROM orders o
      WHERE ${conditions.join(' AND ')}
      GROUP BY 1, 2, 3
      ORDER BY 1 DESC, 2 ASC
    `;
    const rawRows =
      params.length > 0
        ? await this.prisma.$queryRawUnsafe<PerformanceRowRaw[]>(sql, ...params)
        : await this.prisma.$queryRawUnsafe<PerformanceRowRaw[]>(sql);

    // 退货冲销：按退货单创建日期（Asia/Shanghai）× 原销售员工 × 原门店聚合
    const returnConditions = [`r.status = 'COMPLETED'`, `r.sales_employee_id IS NOT NULL`];
    const returnParams: unknown[] = [];
    if (input.startDate) {
      returnParams.push(new Date(input.startDate));
      returnConditions.push(`r.created_at >= $${returnParams.length}`);
    }
    if (input.endDate) {
      returnParams.push(new Date(input.endDate));
      returnConditions.push(`r.created_at <= $${returnParams.length}`);
    }
    if (input.storeId) {
      returnParams.push(input.storeId);
      returnConditions.push(`r.store_id = $${returnParams.length}`);
    }
    if (input.employeeId) {
      returnParams.push(input.employeeId);
      returnConditions.push(`r.sales_employee_id = $${returnParams.length}`);
    }
    const returnSql = `
      SELECT
        to_char((r.created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day,
        r.sales_employee_id AS "employeeId",
        r.store_id AS "storeId",
        COALESCE(SUM(ri.quantity), 0)::int AS quantity,
        COALESCE(SUM(r.refund_amount_fen), 0)::bigint AS "amountFen"
      FROM return_orders r
      JOIN return_order_items ri ON ri.return_order_id = r.id
      WHERE ${returnConditions.join(' AND ')}
      GROUP BY 1, 2, 3
    `;
    const rawReturns =
      returnParams.length > 0
        ? await this.prisma.$queryRawUnsafe<ReturnPerformanceRowRaw[]>(returnSql, ...returnParams)
        : await this.prisma.$queryRawUnsafe<ReturnPerformanceRowRaw[]>(returnSql);

    type MergedRow = {
      date: string;
      employeeId: string;
      storeId: string | null;
      orderCount: number;
      quantity: number;
      amountFen: number;
    };
    const merged = new Map<string, MergedRow>();
    for (const r of rawRows) {
      const key = `${r.day}|${r.employeeId}|${r.storeId ?? ''}`;
      merged.set(key, {
        date: r.day,
        employeeId: r.employeeId,
        storeId: r.storeId,
        orderCount: Number(r.orderCount),
        quantity: Number(r.quantity),
        amountFen: Number(r.amountFen),
      });
    }
    for (const r of rawReturns) {
      const key = `${r.day}|${r.employeeId}|${r.storeId ?? ''}`;
      const existing = merged.get(key);
      const returnQuantity = Number(r.quantity);
      const returnAmount = Number(r.amountFen);
      if (existing) {
        existing.quantity -= returnQuantity;
        existing.amountFen -= returnAmount;
      } else {
        merged.set(key, {
          date: r.day,
          employeeId: r.employeeId,
          storeId: r.storeId,
          orderCount: 0,
          quantity: -returnQuantity,
          amountFen: -returnAmount,
        });
      }
    }
    const mergedRows = [...merged.values()].sort(
      (a, b) => b.date.localeCompare(a.date) || a.employeeId.localeCompare(b.employeeId),
    );

    const employeeIds = [...new Set(mergedRows.map((r) => r.employeeId))];
    const storeIds = [...new Set(mergedRows.map((r) => r.storeId).filter(Boolean))] as string[];
    const [employees, stores] = await Promise.all([
      employeeIds.length
        ? this.prisma.employee.findMany({
            where: { id: { in: employeeIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as { id: string; name: string }[]),
      storeIds.length
        ? this.prisma.store.findMany({
            where: { id: { in: storeIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const employeeNameMap = new Map(employees.map((e) => [e.id, e.name]));
    const storeNameMap = new Map(stores.map((s) => [s.id, s.name]));

    const rows: PerformanceRow[] = mergedRows.map((r) => ({
      date: r.date,
      employeeId: r.employeeId,
      employeeName: employeeNameMap.get(r.employeeId) ?? r.employeeId,
      storeId: r.storeId,
      storeName: r.storeId ? (storeNameMap.get(r.storeId) ?? r.storeId) : '未归属门店',
      orderCount: r.orderCount,
      quantity: r.quantity,
      amountFen: r.amountFen,
    }));

    return {
      rows,
      totals: {
        amountFen: rows.reduce((sum, r) => sum + r.amountFen, 0),
        orderCount: rows.reduce((sum, r) => sum + r.orderCount, 0),
        quantity: rows.reduce((sum, r) => sum + r.quantity, 0),
      },
    };
  }
}
