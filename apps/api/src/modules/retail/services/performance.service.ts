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

    const employeeIds = [...new Set(rawRows.map((r) => r.employeeId))];
    const storeIds = [...new Set(rawRows.map((r) => r.storeId).filter(Boolean))] as string[];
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

    const rows: PerformanceRow[] = rawRows.map((r) => ({
      date: r.day,
      employeeId: r.employeeId,
      employeeName: employeeNameMap.get(r.employeeId) ?? r.employeeId,
      storeId: r.storeId,
      storeName: r.storeId ? (storeNameMap.get(r.storeId) ?? r.storeId) : '未归属门店',
      orderCount: Number(r.orderCount),
      quantity: Number(r.quantity),
      amountFen: Number(r.amountFen),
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
