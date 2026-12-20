import type { ColumnType } from 'antd/es/table';
import { Space, Tag } from 'antd';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { fmtMoney } from '../../purchase/utils';

type FollowUpRow = {
  id: string;
  orderNo: string;
  title: string;
  status: string;
  dueAt: string;
  doneAt: string | null;
  payload: { productName?: string | null; totalAmountFen?: number } | null;
  assignee: { id: string; name: string } | null;
  order: {
    store: { id: string; name: string } | null;
    user: {
      id: string;
      nickname: string | null;
      username: string | null;
      phone: string | null;
    } | null;
  } | null;
};

const STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待回访', color: 'orange' },
  DONE: { label: '已回访', color: 'green' },
  DISMISSED: { label: '已忽略', color: 'default' },
};

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

const columns: ColumnType<FollowUpRow>[] = [
  { title: '到期时间', dataIndex: 'dueAt', key: 'dueAt', width: 170, render: fmtTime },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 100,
    render: (v: string) => {
      const m = STATUS_META[v];
      return <Tag color={m?.color}>{m?.label ?? v}</Tag>;
    },
  },
  { title: '任务', dataIndex: 'title', key: 'title' },
  {
    title: '订单号',
    key: 'orderNo',
    width: 190,
    render: (_v, r) => (
      <Space size={4}>
        <span>{r.orderNo}</span>
        {r.payload?.totalAmountFen !== undefined ? (
          <span style={{ color: '#888' }}>{fmtMoney(r.payload.totalAmountFen)}</span>
        ) : null}
      </Space>
    ),
  },
  { title: '归属员工', key: 'assignee', width: 110, render: (_v, r) => r.assignee?.name ?? '-' },
  { title: '门店', key: 'store', width: 120, render: (_v, r) => r.order?.store?.name ?? '-' },
  {
    title: '顾客',
    key: 'customer',
    width: 140,
    render: (_v, r) => {
      if (!r.order?.user) return '（未绑定账号）';
      return (
        r.order.user.nickname || r.order.user.username || r.order.user.phone || r.order.user.id
      );
    },
  },
  { title: '完成时间', dataIndex: 'doneAt', key: 'doneAt', width: 170, render: fmtTime },
];

/** 回访任务（M4）：交付满 N 天后给归属店员建的回访任务，管理端只读 */
export function FollowUpListPage() {
  return (
    <StandardListPage<FollowUpRow>
      resource="connect"
      title="回访任务"
      meta={{ method: 'followUps' }}
      columns={columns}
      hideCreateButton
      searchFields={[{ field: 'search', placeholder: '订单号 / 任务标题' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '任务状态',
          options: Object.entries(STATUS_META).map(([value, v]) => ({ value, label: v.label })),
        },
      ]}
    />
  );
}
