import { useState } from 'react';
import {
  App as AntApp,
  Button,
  Card,
  Col,
  DatePicker,
  Descriptions,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';
import { useQueryClient } from '@tanstack/react-query';
import { useTrpcQuery, useTrpcMutation } from '../../../shared/hooks/useTrpcQuery';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { fmtMoney } from '../../purchase/utils';

type Breakdown = {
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
};

type DashboardResult = {
  window: { startDate: string; endDate: string; days: number };
  totals: {
    amountFen: number;
    orderCount: number;
    quantity: number;
    averageOrderFen: number;
    payingCustomers: number;
    repurchaseCustomers: number;
    repurchaseRate: number;
    memoryCustomers: number;
    memoryRate: number;
  };
  byStore: Breakdown[];
  byEmployee: Breakdown[];
  funnel: {
    paidOrders: number;
    payingCustomers: number;
    memoryCustomers: number;
    followUpDoneCount: number;
    outreachDoneCount: number;
    repurchaseCustomers: number;
    wecom: { available: boolean; reason: string };
  };
  notes: string[];
};

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

type RecallScheduleConfig = {
  enabled: boolean;
  defaultCycleDays: number;
  multiplier: number;
  cooldownDays: number;
  schedule: { expression: string; runTime: string; timeZone: string };
};

type SeasonScheduleConfig = {
  enabled: boolean;
  intervalDays: number;
  category: string | null;
  size: string | null;
  messageTemplate: string;
  schedule: { expression: string; runTime: string; timeZone: string };
};

const baseColumns = (dim: 'store' | 'employee'): ColumnType<Breakdown>[] => [
  {
    title: dim === 'store' ? '门店' : '员工',
    dataIndex: dim === 'store' ? 'storeName' : 'employeeName',
    key: 'name',
  },
  { title: '订单数', dataIndex: 'orderCount', key: 'orderCount', width: 90 },
  { title: '销售额', dataIndex: 'amountFen', key: 'amountFen', width: 120, render: fmtMoney },
  {
    title: '客单价',
    dataIndex: 'averageOrderFen',
    key: 'averageOrderFen',
    width: 110,
    render: fmtMoney,
  },
  { title: '支付顾客', dataIndex: 'payingCustomers', key: 'payingCustomers', width: 100 },
  { title: '复购顾客', dataIndex: 'repurchaseCustomers', key: 'repurchaseCustomers', width: 100 },
  {
    title: '90 天复购率',
    dataIndex: 'repurchaseRate',
    key: 'repurchaseRate',
    width: 120,
    render: (v: number) => pct(v),
  },
];

/** 复购经营（M5）：只基于自有数据的看板 + 任务草稿生成（系统只起草，不发送） */
export function RepurchaseDashboardPage() {
  const { message } = AntApp.useApp();
  const queryClient = useQueryClient();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(89, 'day'), dayjs()]);
  const [storeId, setStoreId] = useState<string>();
  const [employeeId, setEmployeeId] = useState<string>();

  const [newArrivalOpen, setNewArrivalOpen] = useState(false);
  const [newArrivalProductId, setNewArrivalProductId] = useState<string>();
  const [seasonOpen, setSeasonOpen] = useState(false);
  const [seasonForm] = Form.useForm();

  const { data: storesData } = useTrpcQuery<{ items: { id: string; name: string }[] }>(
    'store.getMany',
    { page: 1, limit: 100 },
  );
  const { data: employeesData } = useTrpcQuery<{ items: { id: string; name: string }[] }>(
    'employee.getMany',
    { page: 1, limit: 100 },
  );
  const { data: productsData } = useTrpcQuery<{
    items: { id: string; name: string; styleNo: string | null }[];
  }>('product.getMany', { page: 1, limit: 100, where: { status: 'ACTIVE' } });

  const params = {
    startDate: range?.[0] ? range[0].startOf('day').toISOString() : undefined,
    endDate: range?.[1] ? range[1].endOf('day').toISOString() : undefined,
    storeId,
    employeeId,
  };
  const { data, isLoading } = useTrpcQuery<DashboardResult>('repurchase.dashboard', params);
  const { data: recallSchedule } = useTrpcQuery<RecallScheduleConfig>(
    'repurchase.recallSchedule',
    {},
  );
  const { data: seasonSchedule } = useTrpcQuery<SeasonScheduleConfig>(
    'repurchase.seasonSchedule',
    {},
  );

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['repurchase.dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['repurchase.outreachTasks'] });
  };

  const newArrivalMutation = useTrpcMutation<{
    scannedCustomers: number;
    created: number;
    skippedExisting: number;
    skippedNoAssignee: number;
  }>('repurchase.generateNewArrivalTasks', {
    onSuccess: (res) => {
      message.success(
        `已生成新品任务草稿 ${res.created} 条（扫描 ${res.scannedCustomers} 位顾客，已存在 ${res.skippedExisting}，无归属 ${res.skippedNoAssignee}）`,
      );
      setNewArrivalOpen(false);
      invalidate();
    },
    onError: (err: unknown) => message.error(err instanceof Error ? err.message : '生成失败'),
  });

  const seasonMutation = useTrpcMutation<{ created: number; skippedNoAssignee: number }>(
    'repurchase.createSeasonCampaign',
    {
      onSuccess: (res) => {
        message.success(
          `换季草稿已生成 ${res.created} 条任务（无归属跳过 ${res.skippedNoAssignee}），只建任务不发送`,
        );
        setSeasonOpen(false);
        seasonForm.resetFields();
        invalidate();
      },
      onError: (err: unknown) => message.error(err instanceof Error ? err.message : '生成失败'),
    },
  );

  const recallMutation = useTrpcMutation<{
    scannedCustomers: number;
    created: number;
    skippedActiveRecall: number;
    skippedCooldown?: number;
    skippedNotDue: number;
    skippedNoAssignee: number;
  }>('repurchase.generateRecallTasks', {
    onSuccess: (res) => {
      message.success(
        `召回扫描完成：新建 ${res.created} 条（已存在/待处理 ${res.skippedActiveRecall}，冷却中 ${res.skippedCooldown ?? 0}，未到期 ${res.skippedNotDue}，无归属 ${res.skippedNoAssignee}）`,
      );
      invalidate();
    },
    onError: (err: unknown) => message.error(err instanceof Error ? err.message : '扫描失败'),
  });

  const t = data?.totals;

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Typography.Title level={4} style={{ margin: 0 }}>
        复购经营看板
      </Typography.Title>
      <Space wrap>
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => setRange(v as [Dayjs, Dayjs])}
          allowClear={false}
        />
        <Select
          allowClear
          placeholder="全部门店"
          style={{ width: 180 }}
          value={storeId}
          onChange={setStoreId}
          options={(storesData?.items ?? []).map((s) => ({ value: s.id, label: s.name }))}
        />
        <Select
          allowClear
          placeholder="全部员工"
          style={{ width: 180 }}
          value={employeeId}
          onChange={setEmployeeId}
          options={(employeesData?.items ?? []).map((e) => ({ value: e.id, label: e.name }))}
        />
      </Space>

      <Row gutter={16}>
        <Col span={4}>
          <Card size="small">
            <Statistic title="销售额" value={fmtMoney(t?.amountFen ?? 0)} loading={isLoading} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="订单数" value={t?.orderCount ?? 0} loading={isLoading} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic
              title="客单价"
              value={fmtMoney(t?.averageOrderFen ?? 0)}
              loading={isLoading}
            />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic
              title="90 天复购率"
              value={pct(t?.repurchaseRate ?? 0)}
              loading={isLoading}
            />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="有顾客记忆占比" value={pct(t?.memoryRate ?? 0)} loading={isLoading} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic
              title="复购顾客 / 支付顾客"
              value={`${t?.repurchaseCustomers ?? 0} / ${t?.payingCustomers ?? 0}`}
              loading={isLoading}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" title="私域漏斗（自有数据；加微仅观察不考核）">
        <Descriptions column={4} size="small">
          <Descriptions.Item label="支付单数">{data?.funnel.paidOrders ?? 0}</Descriptions.Item>
          <Descriptions.Item label="支付顾客">
            {data?.funnel.payingCustomers ?? 0}
          </Descriptions.Item>
          <Descriptions.Item label="有顾客记忆">
            {data?.funnel.memoryCustomers ?? 0}
          </Descriptions.Item>
          <Descriptions.Item label="已完成回访任务">
            {data?.funnel.followUpDoneCount ?? 0}
          </Descriptions.Item>
          <Descriptions.Item label="已确认复购触达">
            {data?.funnel.outreachDoneCount ?? 0}
          </Descriptions.Item>
          <Descriptions.Item label="复购顾客">
            {data?.funnel.repurchaseCustomers ?? 0}
          </Descriptions.Item>
          <Descriptions.Item label="加微（观察项）" span={2}>
            {data?.funnel.wecom.available ? (
              <Tag color="green">已接入</Tag>
            ) : (
              <Tag color="default">待企微配置</Tag>
            )}{' '}
            <Typography.Text type="secondary">{data?.funnel.wecom.reason}</Typography.Text>
          </Descriptions.Item>
        </Descriptions>
      </Card>

      <PermissionGuard permission="repurchase:manage">
        <Card size="small" title="复购任务草稿生成（只建任务，由店员本人确认后发送）">
          <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            {recallSchedule
              ? `沉默召回服务端定时扫描：${
                  recallSchedule.enabled
                    ? `${recallSchedule.schedule.runTime}（${recallSchedule.schedule.timeZone}）`
                    : '已关闭（可在「平台参数 → 沉默召回调度」开启）'
                }；阈值 = 个人周期（默认 ${recallSchedule.defaultCycleDays} 天）× ${recallSchedule.multiplier}；同顾客 ${recallSchedule.cooldownDays} 天内不重复生成；只建草稿任务，系统不发送消息。`
              : '沉默召回定时扫描配置加载中…'}
          </Typography.Text>
          <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
            {seasonSchedule
              ? `换季草稿服务端定时扫描：${
                  seasonSchedule.enabled
                    ? `${seasonSchedule.schedule.runTime}（${seasonSchedule.schedule.timeZone}）`
                    : '已关闭（可在「平台参数 → 换季草稿调度」开启）'
                }；每 ${seasonSchedule.intervalDays} 天最多自动生成一份，按上海时区当前季节（如 2026秋冬）圈定${
                  seasonSchedule.category ? `「${seasonSchedule.category}」` : ''
                }${seasonSchedule.size ? `「${seasonSchedule.size}」码` : ''}历史购买顾客；只建草稿任务，系统不发送消息。`
              : '换季草稿定时扫描配置加载中…'}
          </Typography.Text>
          <Space wrap>
            <Button onClick={() => setNewArrivalOpen(true)}>生成新品推荐草稿</Button>
            <Button onClick={() => setSeasonOpen(true)}>生成换季经营草稿</Button>
            <Popconfirm
              title="扫描生成沉默召回任务草稿？系统只建任务，不会发送消息。"
              onConfirm={() => recallMutation.mutate({})}
            >
              <Button loading={recallMutation.isPending}>扫描生成召回任务</Button>
            </Popconfirm>
          </Space>
        </Card>
      </PermissionGuard>

      <Card size="small" title="按门店">
        <Table<Breakdown>
          rowKey={(r) => r.storeId ?? 'none'}
          loading={isLoading}
          columns={baseColumns('store')}
          dataSource={data?.byStore ?? []}
          pagination={false}
          size="small"
        />
      </Card>

      <Card size="small" title="按员工">
        <Table<Breakdown>
          rowKey={(r) => r.employeeId ?? 'none'}
          loading={isLoading}
          columns={baseColumns('employee')}
          dataSource={data?.byEmployee ?? []}
          pagination={false}
          size="small"
        />
      </Card>

      <Typography.Text type="secondary">
        {(data?.notes ?? []).map((n) => (
          <div key={n}>{n}</div>
        ))}
      </Typography.Text>

      <Modal
        title="生成新品推荐草稿"
        open={newArrivalOpen}
        onCancel={() => setNewArrivalOpen(false)}
        onOk={() =>
          newArrivalProductId
            ? newArrivalMutation.mutate({ productId: newArrivalProductId })
            : message.warning('请选择已上架商品')
        }
        confirmLoading={newArrivalMutation.isPending}
        okText="生成草稿"
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            按同品类 + 同尺码命中有购买记录的顾客，归因到历史销售员工；只建任务草稿，不自动发送。
          </Typography.Text>
          <Select
            style={{ width: '100%' }}
            placeholder="选择已上架商品"
            value={newArrivalProductId}
            onChange={setNewArrivalProductId}
            options={(productsData?.items ?? []).map((p) => ({
              value: p.id,
              label: `${p.name}${p.styleNo ? `（${p.styleNo}）` : ''}`,
            }))}
          />
        </Space>
      </Modal>

      <Modal
        title="生成换季经营草稿"
        open={seasonOpen}
        onCancel={() => setSeasonOpen(false)}
        onOk={() => seasonForm.submit()}
        confirmLoading={seasonMutation.isPending}
        okText="生成草稿"
      >
        <Form
          form={seasonForm}
          layout="vertical"
          onFinish={(values) =>
            seasonMutation.mutate({
              name: values.name,
              season: values.season || undefined,
              category: values.category || undefined,
              size: values.size || undefined,
              messageTemplate: values.messageTemplate || undefined,
            })
          }
        >
          <Form.Item
            name="name"
            label="草稿名称"
            rules={[{ required: true, message: '请输入名称' }]}
          >
            <Input maxLength={100} placeholder="如：2030 秋冬换季" />
          </Form.Item>
          <Space style={{ width: '100%' }} wrap>
            <Form.Item name="season" label="季节（选填）">
              <Input placeholder="如：2030秋冬" />
            </Form.Item>
            <Form.Item name="category" label="品类（选填）">
              <Input placeholder="如：大衣" />
            </Form.Item>
            <Form.Item name="size" label="尺码（选填）">
              <Input placeholder="如：M" />
            </Form.Item>
          </Space>
          <Form.Item name="messageTemplate" label="文案模板（选填）">
            <Input.TextArea
              rows={3}
              placeholder="支持 {{customerName}} {{storeName}} {{employeeName}} {{season}}；留空用默认文案"
            />
          </Form.Item>
          <Typography.Text type="secondary">
            只生成任务草稿，店员确认后才由本人发送；系统不发送任何消息。
          </Typography.Text>
        </Form>
      </Modal>
    </Space>
  );
}
