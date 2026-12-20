import type { ColumnType } from 'antd/es/table';
import { Space, Tag, Typography } from 'antd';
import { StandardListPage } from '../../../shared/components/StandardListPage';

type TaskRow = {
  id: string;
  taskType: string;
  status: string;
  title: string;
  draftMessage: string;
  sentMessage: string | null;
  customerName: string | null;
  phone: string | null;
  skuCode: string | null;
  createdAt: string;
  doneAt: string | null;
  assignee: { id: string; name: string } | null;
  store: { id: string; name: string } | null;
  user: {
    id: string;
    nickname: string | null;
    username: string | null;
    phone: string | null;
  } | null;
  contact: { id: string; nickname: string | null; phone: string | null } | null;
};

const TYPE_META: Record<string, { label: string; color: string }> = {
  ARRIVAL_NOTICE: { label: '到货通知', color: 'blue' },
  NEW_ARRIVAL: { label: '新品推荐', color: 'cyan' },
  SEASON_CAMPAIGN: { label: '换季经营', color: 'purple' },
  RECALL: { label: '沉默召回', color: 'orange' },
};

const STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待确认', color: 'orange' },
  DONE: { label: '已确认发送', color: 'green' },
  DISMISSED: { label: '已忽略', color: 'default' },
};

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

const columns: ColumnType<TaskRow>[] = [
  {
    title: '类型',
    dataIndex: 'taskType',
    key: 'taskType',
    width: 110,
    render: (v: string) => {
      const m = TYPE_META[v];
      return <Tag color={m?.color}>{m?.label ?? v}</Tag>;
    },
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 110,
    render: (v: string) => {
      const m = STATUS_META[v];
      return <Tag color={m?.color}>{m?.label ?? v}</Tag>;
    },
  },
  { title: '任务', dataIndex: 'title', key: 'title', width: 220 },
  {
    title: '顾客',
    key: 'customer',
    width: 150,
    render: (_v, r) => {
      const name =
        r.customerName ||
        r.user?.nickname ||
        r.user?.username ||
        r.contact?.nickname ||
        '未绑定顾客';
      const phone = r.phone || r.user?.phone || r.contact?.phone;
      return phone ? `${name} · ${phone}` : name;
    },
  },
  { title: '归属员工', key: 'assignee', width: 100, render: (_v, r) => r.assignee?.name ?? '-' },
  { title: '门店', key: 'store', width: 110, render: (_v, r) => r.store?.name ?? '-' },
  {
    title: '话术草稿（系统起草，店员确认后发送）',
    key: 'draftMessage',
    render: (_v, r) => (
      <Space direction="vertical" size={2}>
        <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{r.draftMessage}</Typography.Text>
        {r.sentMessage ? (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            店员确认文案：{r.sentMessage}
          </Typography.Text>
        ) : null}
      </Space>
    ),
  },
  { title: '创建时间', dataIndex: 'createdAt', key: 'createdAt', width: 160, render: fmtTime },
  { title: '处理时间', dataIndex: 'doneAt', key: 'doneAt', width: 160, render: fmtTime },
];

/** 复购任务（M5）：到货通知 / 新品 / 换季 / 召回，管理端只读 */
export function OutreachTaskListPage() {
  return (
    <StandardListPage<TaskRow>
      resource="repurchase"
      title="复购任务"
      meta={{ method: 'outreachTasks' }}
      columns={columns}
      hideCreateButton
      searchFields={[{ field: 'search', placeholder: '顾客 / 标题 / 吊牌码 / 手机号' }]}
      filterFields={[
        {
          field: 'taskType',
          type: 'select',
          placeholder: '任务类型',
          options: Object.entries(TYPE_META).map(([value, v]) => ({ value, label: v.label })),
        },
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          options: Object.entries(STATUS_META).map(([value, v]) => ({ value, label: v.label })),
        },
      ]}
    />
  );
}
