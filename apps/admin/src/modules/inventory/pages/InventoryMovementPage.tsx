import type { ColumnType } from 'antd/es/table';
import { Tag } from 'antd';
import { StandardListPage } from '../../../shared/components/StandardListPage';

type InventoryMovementRow = {
  id: string;
  type: string;
  quantity: number;
  balanceAfter: number;
  sourceType: string;
  sourceNo: string | null;
  operatorType: string | null;
  createdAt: string;
  location: { id: string; name: string; type: string };
  sku: {
    skuCode: string;
    color: string;
    size: string;
    product: { name: string; styleNo: string | null };
  };
};

const MOVEMENT_TYPE: Record<string, { label: string; color: string }> = {
  PURCHASE_IN: { label: '采购入库', color: 'green' },
  TRANSFER_OUT: { label: '调拨出库', color: 'orange' },
  TRANSFER_IN: { label: '调拨入库', color: 'cyan' },
  SALE: { label: '销售出库', color: 'red' },
  SALE_RELEASE: { label: '关单回补', color: 'blue' },
  RETURN: { label: '退货入库', color: 'purple' },
  ADJUST: { label: '调整', color: 'default' },
};

const SOURCE_TYPE: Record<string, string> = {
  ORDER: '订单',
  TRANSFER: '调拨',
  STOCKTAKE: '盘点',
  IMPORT: '期初导入',
  PURCHASE: '采购',
};

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

const columns: ColumnType<InventoryMovementRow>[] = [
  { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: fmtTime },
  {
    title: '类型',
    dataIndex: 'type',
    key: 'type',
    width: 100,
    render: (v: string) => {
      const item = MOVEMENT_TYPE[v];
      return <Tag color={item?.color}>{item?.label ?? v}</Tag>;
    },
  },
  {
    title: '库位',
    key: 'location',
    width: 120,
    render: (_v, r) => r.location?.name,
  },
  {
    title: '款号 / 品名',
    key: 'product',
    render: (_v, r) =>
      `${r.sku?.product?.styleNo ? `${r.sku.product.styleNo} · ` : ''}${r.sku?.product?.name ?? '-'}`,
  },
  { title: '吊牌码', key: 'skuCode', width: 150, render: (_v, r) => r.sku?.skuCode },
  {
    title: '颜色 / 尺码',
    key: 'spec',
    width: 120,
    render: (_v, r) => `${r.sku?.color ?? '-'} / ${r.sku?.size ?? '-'}`,
  },
  {
    title: '变动',
    dataIndex: 'quantity',
    key: 'quantity',
    width: 80,
    render: (v: number) => (
      <span style={{ color: v >= 0 ? '#389e0d' : '#cf1322', fontWeight: 600 }}>
        {v > 0 ? `+${v}` : v}
      </span>
    ),
  },
  { title: '结存', dataIndex: 'balanceAfter', key: 'balanceAfter', width: 80 },
  {
    title: '来源',
    key: 'source',
    width: 200,
    render: (_v, r) => (
      <span>
        {SOURCE_TYPE[r.sourceType] ?? r.sourceType}
        {r.sourceNo ? ` · ${r.sourceNo}` : ''}
      </span>
    ),
  },
  {
    title: '操作人',
    key: 'operator',
    width: 110,
    render: (_v, r) => r.operatorType ?? '-',
  },
];

export function InventoryMovementPage() {
  return (
    <StandardListPage<InventoryMovementRow>
      resource="inventory"
      title="库存流水"
      meta={{ method: 'movements' }}
      columns={columns}
      hideCreateButton
      searchFields={[{ field: 'search', placeholder: '单据号 / 吊牌码 / 品名' }]}
      filterFields={[
        {
          field: 'type',
          type: 'select',
          placeholder: '变动类型',
          options: Object.entries(MOVEMENT_TYPE).map(([value, v]) => ({
            value,
            label: v.label,
          })),
        },
        {
          field: 'sourceType',
          type: 'select',
          placeholder: '来源单据',
          options: Object.entries(SOURCE_TYPE).map(([value, label]) => ({ value, label })),
        },
      ]}
    />
  );
}
