import { Button, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { fmtMoney, fmtTime, PURCHASE_STATUS_META } from '../utils';

type ListItem = {
  id: string;
  orderNo: string;
  status: string;
  supplierName: string | null;
  totalQuantity: number;
  totalAmountFen: number;
  createdAt: string;
  lines?: Array<{
    id: string;
    styleNo: string;
    name: string;
    color: string;
    items?: Array<{ expectedQty: number; receivedQty: number; defectiveQty: number }>;
  }>;
};

const columns: ColumnType<ListItem>[] = [
  { title: '采购单号', dataIndex: 'orderNo', key: 'orderNo', width: 170 },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 110,
    render: (s: string) => {
      const meta = PURCHASE_STATUS_META[s] ?? { label: s, color: 'default' };
      return <Tag color={meta.color}>{meta.label}</Tag>;
    },
  },
  {
    title: '供应商 / 备注',
    dataIndex: 'supplierName',
    key: 'supplierName',
    render: (v: string | null) => v || '-',
  },
  {
    title: '条目',
    key: 'lines',
    render: (_v, r) => {
      const lines = r.lines ?? [];
      if (!lines.length) return '-';
      const text = lines
        .slice(0, 2)
        .map((l) => `${l.styleNo || '无款号'} ${l.color || '-'}`)
        .join('、');
      return lines.length > 2 ? `${text} 等 ${lines.length} 条` : text;
    },
  },
  {
    title: '应到 / 已收',
    key: 'qty',
    width: 130,
    render: (_v, r) => {
      const items = (r.lines ?? []).flatMap((l) => l.items ?? []);
      const expected = items.reduce((s, i) => s + i.expectedQty, 0);
      const received = items.reduce((s, i) => s + i.receivedQty, 0);
      return `${received} / ${expected || r.totalQuantity}`;
    },
  },
  {
    title: '金额',
    dataIndex: 'totalAmountFen',
    key: 'totalAmountFen',
    width: 110,
    render: (v: number) => fmtMoney(v),
  },
  {
    title: '创建时间',
    dataIndex: 'createdAt',
    key: 'createdAt',
    width: 170,
    render: fmtTime,
  },
];

export function PurchaseOrderListPage() {
  const navigate = useNavigate();

  return (
    <StandardListPage<ListItem>
      resource="purchase"
      title="采购单"
      meta={{ method: 'list' }}
      columns={columns}
      hideCreateButton
      searchFields={[{ field: 'search', placeholder: '单号 / 供应商 / 款号 / 品名' }]}
      filterFields={[
        {
          field: 'status',
          type: 'select',
          placeholder: '状态',
          width: 130,
          options: Object.entries(PURCHASE_STATUS_META).map(([value, meta]) => ({
            value,
            label: meta.label,
          })),
        },
      ]}
      specialActions={
        <PermissionGuard permission="purchase:create">
          <Button type="primary" icon={<PlusOutlined />} onClick={() => navigate('/purchases/new')}>
            新建采购单
          </Button>
        </PermissionGuard>
      }
      renderRowActions={(record) => (
        <Button type="link" size="small" onClick={() => navigate(`/purchases/${record.id}`)}>
          详情
        </Button>
      )}
    />
  );
}
