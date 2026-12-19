import { useState } from 'react';
import { Card, Col, DatePicker, Row, Select, Space, Statistic, Table, Typography } from 'antd';
import type { ColumnType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { fmtMoney } from '../../purchase/utils';

type PerformanceRow = {
  date: string;
  employeeId: string;
  employeeName: string;
  storeId: string | null;
  storeName: string;
  orderCount: number;
  quantity: number;
  amountFen: number;
};

type PerformanceResult = {
  rows: PerformanceRow[];
  totals: { amountFen: number; orderCount: number; quantity: number };
};

const columns: ColumnType<PerformanceRow>[] = [
  { title: '日期', dataIndex: 'date', key: 'date', width: 120 },
  { title: '员工', dataIndex: 'employeeName', key: 'employeeName', width: 140 },
  { title: '门店', dataIndex: 'storeName', key: 'storeName' },
  { title: '订单数', dataIndex: 'orderCount', key: 'orderCount', width: 100 },
  { title: '件数', dataIndex: 'quantity', key: 'quantity', width: 100 },
  {
    title: '销售额',
    dataIndex: 'amountFen',
    key: 'amountFen',
    width: 140,
    render: (v: number) => fmtMoney(v),
  },
];

/** 业绩报表（评估 §6.5）：直接聚合订单，业绩只认扫码开单的销售员工 */
export function PerformancePage() {
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>([
    dayjs().startOf('month'),
    dayjs().endOf('day'),
  ]);
  const [storeId, setStoreId] = useState<string>();
  const [employeeId, setEmployeeId] = useState<string>();

  const listParams = storeId || employeeId ? { page: 1, limit: 100 } : { page: 1, limit: 100 };
  const { data: storesData } = useTrpcQuery<{ items: { id: string; name: string }[] }>(
    'store.getMany',
    listParams,
  );
  const { data: employeesData } = useTrpcQuery<{ items: { id: string; name: string }[] }>(
    'employee.getMany',
    listParams,
  );

  const { data, isLoading } = useTrpcQuery<PerformanceResult>('performance.summary', {
    startDate: range?.[0] ? range[0].startOf('day').toISOString() : undefined,
    endDate: range?.[1] ? range[1].endOf('day').toISOString() : undefined,
    storeId,
    employeeId,
  });

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Typography.Title level={4} style={{ margin: 0 }}>
        业绩报表
      </Typography.Title>
      <Space wrap>
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => setRange(v as [Dayjs, Dayjs] | null)}
          allowClear
        />
        <Select
          allowClear
          placeholder="全部门店"
          style={{ width: 200 }}
          value={storeId}
          onChange={setStoreId}
          options={(storesData?.items ?? []).map((s) => ({ value: s.id, label: s.name }))}
        />
        <Select
          allowClear
          placeholder="全部员工"
          style={{ width: 200 }}
          value={employeeId}
          onChange={setEmployeeId}
          options={(employeesData?.items ?? []).map((e) => ({ value: e.id, label: e.name }))}
        />
      </Space>
      <Row gutter={16}>
        <Col span={8}>
          <Card>
            <Statistic title="订单数" value={data?.totals.orderCount ?? 0} />
          </Card>
        </Col>
        <Col span={8}>
          <Card>
            <Statistic title="销售件数" value={data?.totals.quantity ?? 0} />
          </Card>
        </Col>
        <Col span={8}>
          <Card>
            <Statistic title="销售额" value={fmtMoney(data?.totals.amountFen ?? 0)} />
          </Card>
        </Col>
      </Row>
      <Table<PerformanceRow>
        rowKey={(r) => `${r.date}-${r.employeeId}-${r.storeId ?? 'none'}`}
        loading={isLoading}
        columns={columns}
        dataSource={data?.rows ?? []}
        pagination={false}
      />
    </Space>
  );
}
