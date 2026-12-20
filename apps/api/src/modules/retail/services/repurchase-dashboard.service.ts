import { BadRequestException, Injectable } from '@nestjs/common';
import type { GetRepurchaseDashboardInput } from '@myself/shared';
import { PrismaService } from '../../../prisma/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;
export const REPURCHASE_DEFAULT_WINDOW_DAYS = 90;

interface OrderAggRaw {
  storeId: string | null;
  employeeId: string | null;
  orderCount: number;
  quantity: number;
  amountFen: string | number;
}

interface CohortAggRaw {
  storeId: string | null;
  employeeId: string | null;
  payingCustomers: number;
  repurchaseCustomers: number;
}

interface CohortCustomerRaw {
  key: string;
  isRepurchase: boolean;
}

export interface RepurchaseBreakdownRow {
  storeId: string | null;
  storeName: string;
  employeeId: string | null;
  employeeName: string;
  orderCount: number;
  quantity: number;
  amountFen: number;
  averageOrderFen: number;
  payingCustomers: number;
  repurchaseCustomers: number;
  repurchaseRate: number;
}

/**
 * M5 复购经营看板（只基于自有数据）：
 * - 经营：营收 / 订单数 / 件数 / 客单价；
 * - 90 天复购率：窗口内下过支付单的已识别顾客中，此前买过或在窗口内买过 ≥2 次的占比，
 *   按该顾客窗口内首单的门店 / 销售员工归因；散客（无 userId/contactId）排除；
 * - 漏斗：支付单、有顾客记忆人数、已完成回访/触达任务数、复购顾客数；
 * - 加微相关依赖真实企微好友数据，当前返回占位（仅观察、不考核）。
 */
@Injectable()
export class RepurchaseDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async dashboard(input: GetRepurchaseDashboardInput) {
    const end = input.endDate ? new Date(input.endDate) : new Date();
    const start = input.startDate
      ? new Date(input.startDate)
      : new Date(end.getTime() - REPURCHASE_DEFAULT_WINDOW_DAYS * DAY_MS);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('日期格式不正确');
    }
    if (start.getTime() > end.getTime()) {
      throw new BadRequestException('开始日期不能晚于结束日期');
    }
    const storeId = input.storeId ?? null;
    const employeeId = input.employeeId ?? null;

    const windowParams = [start, end, storeId, employeeId];

    const orderRows = await this.prisma.$queryRawUnsafe<OrderAggRaw[]>(
      `
      WITH identified AS (
        SELECT o.id, o.store_id, o.sales_employee_id,
               o.total_amount_fen, o.quantity,
               COALESCE(o.paid_at, o.created_at) AS ordered_at
        FROM orders o
        WHERE o.status IN ('PAID', 'COMPLETED')
          AND (o.user_id IS NOT NULL OR o.contact_id IS NOT NULL)
      )
      SELECT wo.store_id AS "storeId",
             wo.sales_employee_id AS "employeeId",
             COUNT(*)::int AS "orderCount",
             COALESCE(SUM(wo.quantity), 0)::int AS quantity,
             COALESCE(SUM(wo.total_amount_fen), 0)::bigint AS "amountFen"
      FROM identified wo
      WHERE wo.ordered_at >= $1 AND wo.ordered_at <= $2
        AND ($3::text IS NULL OR wo.store_id = $3)
        AND ($4::text IS NULL OR wo.sales_employee_id = $4)
      GROUP BY wo.store_id, wo.sales_employee_id
      `,
      ...windowParams,
    );

    const cohortRows = await this.prisma.$queryRawUnsafe<CohortAggRaw[]>(
      `
      WITH identified AS (
        SELECT o.id, o.store_id, o.sales_employee_id,
               COALESCE(o.paid_at, o.created_at) AS ordered_at,
               COALESCE(o.user_id, c.user_id, 'contact:' || o.contact_id) AS customer_key
        FROM orders o
        LEFT JOIN contacts c ON c.id = o.contact_id
        WHERE o.status IN ('PAID', 'COMPLETED')
          AND (o.user_id IS NOT NULL OR o.contact_id IS NOT NULL)
      ),
      window_orders AS (
        SELECT * FROM identified
        WHERE ordered_at >= $1 AND ordered_at <= $2
          AND ($3::text IS NULL OR store_id = $3)
          AND ($4::text IS NULL OR sales_employee_id = $4)
      ),
      cust_window AS (
        SELECT customer_key, COUNT(*)::int AS order_count, MIN(ordered_at) AS first_at
        FROM window_orders GROUP BY customer_key
      ),
      prior AS (
        SELECT DISTINCT customer_key FROM identified WHERE ordered_at < $1
      ),
      cust_repurchase AS (
        SELECT cw.customer_key,
               (cw.order_count >= 2 OR prior.customer_key IS NOT NULL) AS is_repurchase
        FROM cust_window cw LEFT JOIN prior ON prior.customer_key = cw.customer_key
      ),
      cust_attr AS (
        SELECT DISTINCT ON (customer_key) customer_key, store_id, sales_employee_id
        FROM window_orders
        ORDER BY customer_key, ordered_at ASC, id ASC
      )
      SELECT ca.store_id AS "storeId",
             ca.sales_employee_id AS "employeeId",
             COUNT(*)::int AS "payingCustomers",
             COUNT(*) FILTER (WHERE cr.is_repurchase)::int AS "repurchaseCustomers"
      FROM cust_attr ca
      JOIN cust_repurchase cr USING (customer_key)
      GROUP BY ca.store_id, ca.sales_employee_id
      `,
      ...windowParams,
    );

    const customers = await this.prisma.$queryRawUnsafe<CohortCustomerRaw[]>(
      `
      WITH identified AS (
        SELECT o.id, o.store_id, o.sales_employee_id,
               COALESCE(o.paid_at, o.created_at) AS ordered_at,
               COALESCE(o.user_id, c.user_id, 'contact:' || o.contact_id) AS customer_key
        FROM orders o
        LEFT JOIN contacts c ON c.id = o.contact_id
        WHERE o.status IN ('PAID', 'COMPLETED')
          AND (o.user_id IS NOT NULL OR o.contact_id IS NOT NULL)
      ),
      window_orders AS (
        SELECT * FROM identified
        WHERE ordered_at >= $1 AND ordered_at <= $2
          AND ($3::text IS NULL OR store_id = $3)
          AND ($4::text IS NULL OR sales_employee_id = $4)
      ),
      cust_window AS (
        SELECT customer_key, COUNT(*)::int AS order_count FROM window_orders GROUP BY customer_key
      ),
      prior AS (
        SELECT DISTINCT customer_key FROM identified WHERE ordered_at < $1
      )
      SELECT cw.customer_key AS key,
             (cw.order_count >= 2 OR prior.customer_key IS NOT NULL) AS "isRepurchase"
      FROM cust_window cw LEFT JOIN prior ON prior.customer_key = cw.customer_key
      `,
      ...windowParams,
    );

    const storeIds = new Set<string>();
    const employeeIds = new Set<string>();
    for (const r of [...orderRows, ...cohortRows]) {
      if (r.storeId) storeIds.add(r.storeId);
      if (r.employeeId) employeeIds.add(r.employeeId);
    }
    const [stores, employees] = await Promise.all([
      storeIds.size
        ? this.prisma.store.findMany({
            where: { id: { in: [...storeIds] } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as { id: string; name: string }[]),
      employeeIds.size
        ? this.prisma.employee.findMany({
            where: { id: { in: [...employeeIds] } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);
    const storeName = new Map(stores.map((s) => [s.id, s.name]));
    const employeeName = new Map(employees.map((e) => [e.id, e.name]));

    const key = (sid: string | null, eid: string | null) => `${sid ?? ''}|${eid ?? ''}`;
    const breakdown = new Map<
      string,
      {
        storeId: string | null;
        employeeId: string | null;
        orderCount: number;
        quantity: number;
        amountFen: number;
        payingCustomers: number;
        repurchaseCustomers: number;
      }
    >();
    const ensure = (sid: string | null, eid: string | null) => {
      const k = key(sid, eid);
      let row = breakdown.get(k);
      if (!row) {
        row = {
          storeId: sid,
          employeeId: eid,
          orderCount: 0,
          quantity: 0,
          amountFen: 0,
          payingCustomers: 0,
          repurchaseCustomers: 0,
        };
        breakdown.set(k, row);
      }
      return row;
    };
    for (const r of orderRows) {
      const row = ensure(r.storeId, r.employeeId);
      row.orderCount += Number(r.orderCount);
      row.quantity += Number(r.quantity);
      row.amountFen += Number(r.amountFen);
    }
    for (const r of cohortRows) {
      const row = ensure(r.storeId, r.employeeId);
      row.payingCustomers += Number(r.payingCustomers);
      row.repurchaseCustomers += Number(r.repurchaseCustomers);
    }

    const rows: RepurchaseBreakdownRow[] = [...breakdown.values()]
      .filter((r) => r.orderCount > 0 || r.payingCustomers > 0)
      .map((r) => ({
        storeId: r.storeId,
        storeName: r.storeId ? (storeName.get(r.storeId) ?? r.storeId) : '未归属门店',
        employeeId: r.employeeId,
        employeeName: r.employeeId
          ? (employeeName.get(r.employeeId) ?? r.employeeId)
          : '未归属员工',
        orderCount: r.orderCount,
        quantity: r.quantity,
        amountFen: r.amountFen,
        averageOrderFen: r.orderCount > 0 ? Math.round(r.amountFen / r.orderCount) : 0,
        payingCustomers: r.payingCustomers,
        repurchaseCustomers: r.repurchaseCustomers,
        repurchaseRate: r.payingCustomers > 0 ? r.repurchaseCustomers / r.payingCustomers : 0,
      }));

    // 漏斗：有顾客记忆人数（ACTIVE ContactMemory，按 userId/Contact.userId 归并到顾客 key）
    const cohortKeys = new Set(customers.map((c) => c.key));
    const memoryCustomers = await this.countMemoryCustomers([...cohortKeys]);

    const [followUpDone, outreachDone] = await Promise.all([
      this.prisma.retailFollowUpTask.count({
        where: {
          status: 'DONE',
          doneAt: { gte: start, lte: end },
          ...(storeId ? { storeId } : {}),
          ...(employeeId ? { assigneeId: employeeId } : {}),
        },
      }),
      this.prisma.retailOutreachTask.count({
        where: {
          status: 'DONE',
          doneAt: { gte: start, lte: end },
          ...(storeId ? { storeId } : {}),
          ...(employeeId ? { assigneeId: employeeId } : {}),
        },
      }),
    ]);

    const totalOrders = rows.reduce((s, r) => s + r.orderCount, 0);
    const totalQuantity = rows.reduce((s, r) => s + r.quantity, 0);
    const totalAmountFen = rows.reduce((s, r) => s + r.amountFen, 0);
    const payingCustomers = customers.length;
    const repurchaseCustomers = customers.filter((c) => c.isRepurchase).length;

    return {
      window: {
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        days: Math.max(1, Math.round((end.getTime() - start.getTime()) / DAY_MS)),
      },
      totals: {
        amountFen: totalAmountFen,
        orderCount: totalOrders,
        quantity: totalQuantity,
        averageOrderFen: totalOrders > 0 ? Math.round(totalAmountFen / totalOrders) : 0,
        payingCustomers,
        repurchaseCustomers,
        repurchaseRate: payingCustomers > 0 ? repurchaseCustomers / payingCustomers : 0,
        memoryCustomers,
        memoryRate: payingCustomers > 0 ? memoryCustomers / payingCustomers : 0,
      },
      byStore: this.aggregateBy(rows, 'store'),
      byEmployee: this.aggregateBy(rows, 'employee'),
      funnel: {
        paidOrders: totalOrders,
        payingCustomers,
        memoryCustomers,
        followUpDoneCount: followUpDone,
        outreachDoneCount: outreachDone,
        repurchaseCustomers,
        // 加微 / 企微好友数据依赖真实企微配置：仅占位，只观察不考核（D3）
        wecom: {
          available: false,
          reason: '待企微 CorpID/Secret 配置后提供真实好友与加微数据（加微率仅观察，不考核）',
        },
      },
      notes: [
        '复购率：统计窗口内下过支付单的已识别顾客中，此前买过或在窗口内买过≥2 次的占比，按窗口内首单的门店/员工归因；散客（无 userId/contactId）排除。',
        '加微率只观察不考核，不进入任何员工业绩评价。',
        '系统只生成任务与话术草稿，所有顾客消息均由店员本人确认后发送。',
      ],
    };
  }

  private aggregateBy(
    rows: RepurchaseBreakdownRow[],
    dim: 'store' | 'employee',
  ): RepurchaseBreakdownRow[] {
    const map = new Map<
      string,
      {
        storeId: string | null;
        storeName: string;
        employeeId: string | null;
        employeeName: string;
        orderCount: number;
        quantity: number;
        amountFen: number;
        payingCustomers: number;
        repurchaseCustomers: number;
      }
    >();
    for (const r of rows) {
      const k = dim === 'store' ? (r.storeId ?? '') : (r.employeeId ?? '');
      let row = map.get(k);
      if (!row) {
        row = {
          storeId: dim === 'store' ? r.storeId : null,
          storeName: dim === 'store' ? r.storeName : '全部门店',
          employeeId: dim === 'employee' ? r.employeeId : null,
          employeeName: dim === 'employee' ? r.employeeName : '全部员工',
          orderCount: 0,
          quantity: 0,
          amountFen: 0,
          payingCustomers: 0,
          repurchaseCustomers: 0,
        };
        map.set(k, row);
      }
      row.orderCount += r.orderCount;
      row.quantity += r.quantity;
      row.amountFen += r.amountFen;
      row.payingCustomers += r.payingCustomers;
      row.repurchaseCustomers += r.repurchaseCustomers;
    }
    return [...map.values()]
      .map((r) => ({
        ...r,
        averageOrderFen: r.orderCount > 0 ? Math.round(r.amountFen / r.orderCount) : 0,
        repurchaseRate: r.payingCustomers > 0 ? r.repurchaseCustomers / r.payingCustomers : 0,
      }))
      .sort((a, b) => b.amountFen - a.amountFen);
  }

  private async countMemoryCustomers(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    const keySet = new Set(keys);
    const userIds = keys.filter((k) => !k.startsWith('contact:'));
    const contactIds = keys
      .filter((k) => k.startsWith('contact:'))
      .map((k) => k.slice('contact:'.length));
    // 先找出与这些 userId 关联的 Contact（其记忆也可能写在 Contact 维度）
    const contacts = await this.prisma.contact.findMany({
      where: {
        OR: [
          ...(userIds.length ? [{ userId: { in: userIds } }] : []),
          ...(contactIds.length ? [{ id: { in: contactIds } }] : []),
        ],
      },
      select: { id: true, userId: true },
    });
    const allContactIds = [...new Set([...contactIds, ...contacts.map((c) => c.id)])];
    if (userIds.length === 0 && allContactIds.length === 0) return 0;
    const memories = await this.prisma.contactMemory.findMany({
      where: {
        status: 'ACTIVE',
        OR: [
          ...(userIds.length ? [{ userId: { in: userIds } }] : []),
          ...(allContactIds.length ? [{ contactId: { in: allContactIds } }] : []),
        ],
      },
      select: { userId: true, contactId: true },
    });
    const contactUserMap = new Map(contacts.map((c) => [c.id, c.userId]));
    const matched = new Set<string>();
    for (const m of memories) {
      if (m.userId && keySet.has(m.userId)) {
        matched.add(m.userId);
        continue;
      }
      if (m.contactId) {
        const uid = contactUserMap.get(m.contactId);
        if (uid && keySet.has(uid)) matched.add(uid);
        else if (keySet.has(`contact:${m.contactId}`)) matched.add(`contact:${m.contactId}`);
      }
    }
    return matched.size;
  }
}
