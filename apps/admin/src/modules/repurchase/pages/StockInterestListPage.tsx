import type { ColumnType } from 'antd/es/table';
import { Tag } from 'antd';
import { StandardListPage } from '../../../shared/components/StandardListPage';

type StockInterestRow = {
  id: string;
  skuCode: string;
  productName: string;
  color: string;
  size: string;
  customerName: string | null;
  phone: string | null;
  note: string | null;
  source: string;
  status: string;
  createdAt: string;
  notifiedAt: string | null;
  store: { id: string; name: string } | null;
  user: {
    id: string;
    nickname: string | null;
    username: string | null;
    phone: string | null;
  } | null;
  contact: { id: string; nickname: string | null; phone: string | null } | null;
};

const STATUS_META: Record<string, { label: string; color: string }> = {
  PENDING: { label: '等到货', color: 'orange' },
  NOTIFIED: { label: '已到货 / 已通知', color: 'green' },
  CANCELLED: { label: '已取消', color: 'default' },
};

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

const columns: ColumnType<StockInterestRow>[] = [
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 120,
    render: (v: string) => {
      const m = STATUS_META[v];
      return <Tag color={m?.color}>{m?.label ?? v}</Tag>;
    },
  },
  {
    title: '款 / 吊牌码',
    key: 'sku',
    render: (_v, r) => `${r.productName} · ${r.skuCode}`,
  },
  {
    title: '颜色 / 尺码',
    key: 'spec',
    width: 100,
    render: (_v, r) => `${r.color} / ${r.size}`,
  },
  {
    title: '顾客',
    key: 'customer',
    width: 160,
    render: (_v, r) => {
      const name =
        r.customerName || r.user?.nickname || r.user?.username || r.contact?.nickname || '散客';
      const phone = r.phone || r.user?.phone || r.contact?.phone;
      return phone ? `${name} · ${phone}` : name;
    },
  },
  { title: '门店', key: 'store', width: 120, render: (_v, r) => r.store?.name ?? '-' },
  {
    title: '备注',
    dataIndex: 'note',
    key: 'note',
    width: 180,
    render: (v: string | null) => v || '-',
  },
  { title: '登记时间', dataIndex: 'createdAt', key: 'createdAt', width: 160, render: fmtTime },
  {
    title: '到货通知时间',
    dataIndex: 'notifiedAt',
    key: 'notifiedAt',
    width: 160,
    render: fmtTime,
  },
];

/** 缺货登记（M5）：货到对应库位后自动生成到货通知任务，管理端只读 */
export function StockInterestListPage() {
  return (
    <StandardListPage<StockInterestRow>
      resource="repurchase"
      title="缺货登记"
      meta={{ method: 'stockInterests' }}
      columns={columns}
      hideCreateButton
      searchFields={[{ field: 'search', placeholder: '吊牌码 / 款名 / 顾客 / 手机号' }]}
      filterFields={[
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
