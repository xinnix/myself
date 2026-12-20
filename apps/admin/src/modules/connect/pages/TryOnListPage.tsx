import type { ColumnType } from 'antd/es/table';
import { Tag } from 'antd';
import { StandardListPage } from '../../../shared/components/StandardListPage';

type TryOnRow = {
  id: string;
  skuCode: string;
  productName: string;
  color: string;
  size: string;
  fit: string;
  note: string | null;
  customerName: string | null;
  createdAt: string;
  store: { id: string; name: string } | null;
  employee: { id: string; name: string } | null;
  user: {
    id: string;
    nickname: string | null;
    username: string | null;
    phone: string | null;
  } | null;
  contact: { id: string; nickname: string | null; phone: string | null } | null;
};

const FIT_META: Record<string, { label: string; color: string }> = {
  TOO_LARGE: { label: '偏大', color: 'orange' },
  EXACT: { label: '合适', color: 'green' },
  TOO_SMALL: { label: '偏小', color: 'blue' },
};

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

const columns: ColumnType<TryOnRow>[] = [
  { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: fmtTime },
  { title: '门店', key: 'store', width: 120, render: (_v, r) => r.store?.name ?? '-' },
  { title: '员工', key: 'employee', width: 100, render: (_v, r) => r.employee?.name ?? '-' },
  {
    title: '顾客',
    key: 'customer',
    width: 140,
    render: (_v, r) => {
      const name =
        r.user?.nickname || r.user?.username || r.contact?.nickname || r.customerName || '散客';
      const phone = r.user?.phone || r.contact?.phone;
      return (
        <span>
          {name}
          {phone ? ` · ${phone}` : ''}
        </span>
      );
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
    width: 110,
    render: (_v, r) => `${r.color} / ${r.size}`,
  },
  {
    title: '试穿结果',
    dataIndex: 'fit',
    key: 'fit',
    width: 100,
    render: (v: string) => {
      const m = FIT_META[v];
      return <Tag color={m?.color}>{m?.label ?? v}</Tag>;
    },
  },
  { title: '备注', dataIndex: 'note', key: 'note', render: (v: string | null) => v || '-' },
];

/** 试穿反馈（M4「当场建档」）：管理端只读查看 */
export function TryOnListPage() {
  return (
    <StandardListPage<TryOnRow>
      resource="connect"
      title="试穿反馈"
      meta={{ method: 'tryOns' }}
      columns={columns}
      hideCreateButton
      searchFields={[{ field: 'search', placeholder: '吊牌码 / 品名 / 顾客 / 备注' }]}
      filterFields={[
        {
          field: 'fit',
          type: 'select',
          placeholder: '试穿结果',
          options: Object.entries(FIT_META).map(([value, v]) => ({ value, label: v.label })),
        },
      ]}
    />
  );
}
