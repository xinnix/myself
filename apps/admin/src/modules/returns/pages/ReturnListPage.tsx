import { useState } from 'react';
import {
  App as AntApp,
  Button,
  Drawer,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { fmtMoney, fmtTime } from '../../purchase/utils';

type ReturnItem = {
  id: string;
  orderItemId: string;
  skuId: string;
  skuCode: string;
  productName: string;
  color: string;
  size: string;
  quantity: number;
  unitPriceFen: number;
  totalAmountFen: number;
};

type ReturnRow = {
  id: string;
  returnNo: string;
  type: string;
  status: string;
  orderId: string;
  orderNo: string;
  storeId: string;
  refundMethod: string;
  refundAmountFen: number;
  reason: string | null;
  remark: string | null;
  exchangeOrderId: string | null;
  exchangeOrderNo: string | null;
  operatorType: string | null;
  operatorId: string | null;
  createdAt: string;
  store: { id: string; name: string };
  salesEmployee: { id: string; name: string } | null;
  order: { id: string; orderNo: string; status: string; totalAmountFen: number };
  exchangeOrder: { id: string; orderNo: string; status: string } | null;
  items: ReturnItem[];
};

const TYPE_META: Record<string, { label: string; color: string }> = {
  RETURN: { label: '退货', color: 'blue' },
  EXCHANGE: { label: '换货', color: 'purple' },
};

const REFUND_METHOD_LABEL: Record<string, string> = {
  CASH: '现金',
  ALIPAY: '支付宝',
  ORIGINAL: '原路退回',
};

type ReturnableOrder = {
  id: string;
  orderNo: string;
  status: string;
  store: { id: string; name: string } | null;
  salesEmployee: { id: string; name: string } | null;
  totalAmountFen: number;
  createdAt: string;
  items: Array<{
    id: string;
    productName: string;
    skuCode: string | null;
    color: string;
    size: string;
    quantity: number;
    returnedQty: number;
    returnableQty: number;
    unitPriceFen: number;
  }>;
};

type ExchangeSku = {
  id: string;
  skuCode: string;
  color: string;
  size: string;
  productName: string;
  priceFen: number;
};

const columns: ColumnType<ReturnRow>[] = [
  { title: '退换单号', dataIndex: 'returnNo', key: 'returnNo', width: 170 },
  {
    title: '类型',
    dataIndex: 'type',
    key: 'type',
    width: 80,
    render: (v: string) => {
      const m = TYPE_META[v] ?? { label: v, color: 'default' };
      return <Tag color={m.color}>{m.label}</Tag>;
    },
  },
  { title: '原订单', dataIndex: 'orderNo', key: 'orderNo', width: 170 },
  { title: '门店', dataIndex: ['store', 'name'], key: 'store', width: 130 },
  {
    title: '退回明细',
    key: 'items',
    render: (_v, r) =>
      (r.items ?? [])
        .map((i) => `${i.productName} ${i.color}/${i.size}（${i.skuCode}）×${i.quantity}`)
        .join('、') || '-',
  },
  {
    title: '退款金额',
    dataIndex: 'refundAmountFen',
    key: 'refundAmountFen',
    width: 110,
    render: (v: number) => fmtMoney(v),
  },
  {
    title: '退款方式',
    dataIndex: 'refundMethod',
    key: 'refundMethod',
    width: 100,
    render: (v: string) => REFUND_METHOD_LABEL[v] ?? v,
  },
  {
    title: '换货新单',
    key: 'exchange',
    width: 170,
    render: (_v, r) =>
      r.exchangeOrderNo ? `${r.exchangeOrderNo}（${r.exchangeOrder?.status ?? ''}）` : '-',
  },
  {
    title: '原销售员工',
    key: 'sales',
    width: 100,
    render: (_v, r) => r.salesEmployee?.name ?? '-',
  },
  {
    title: '操作人',
    key: 'operator',
    width: 130,
    render: (_v, r) => `${r.operatorType === 'EMPLOYEE' ? '员工' : '管理员'} ${r.operatorId ?? ''}`,
  },
  { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: fmtTime },
];

/** 新建退换货弹窗：选已支付/已交付门店订单 → 选退回行与数量（换货再选换入 SKU） */
function CreateReturnModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { message } = AntApp.useApp();
  const [orderId, setOrderId] = useState<string>();
  const [type, setType] = useState<'RETURN' | 'EXCHANGE'>('RETURN');
  const [refundMethod, setRefundMethod] = useState('ORIGINAL');
  const [reason, setReason] = useState('');
  const [qtyByItem, setQtyByItem] = useState<Record<string, number>>({});
  const [exchangeSkuId, setExchangeSkuId] = useState<string>();
  const [exchangeQty, setExchangeQty] = useState<number>(1);
  const create = useTrpcMutation<{ id: string }>('returnOrder.create');

  const { data: orders = [], isLoading: loadingOrders } = useTrpcQuery<ReturnableOrder[]>(
    'returnOrder.returnableOrders',
    undefined,
    { enabled: open },
  );
  const order = orders.find((o) => o.id === orderId);

  const { data: exchangeSkus = [] } = useTrpcQuery<ExchangeSku[]>(
    'returnOrder.exchangeSkus',
    undefined,
    { enabled: open && type === 'EXCHANGE' },
  );

  const selectedItems = Object.entries(qtyByItem)
    .filter(([, qty]) => qty > 0)
    .map(([orderItemId, quantity]) => ({ orderItemId, quantity }));
  const refundAmountFen = selectedItems.reduce((sum, s) => {
    const item = order?.items.find((i) => i.id === s.orderItemId);
    return sum + (item?.unitPriceFen ?? 0) * s.quantity;
  }, 0);

  async function submit() {
    if (!orderId) return message.warning('请选择原订单');
    if (!selectedItems.length) return message.warning('请填写退回数量');
    if (type === 'EXCHANGE' && !exchangeSkuId) return message.warning('请选择换入商品');
    try {
      await create.mutateAsync({
        orderId,
        type,
        refundMethod,
        reason: reason.trim() || undefined,
        items: selectedItems,
        ...(type === 'EXCHANGE'
          ? { exchangeItems: [{ skuId: exchangeSkuId, quantity: exchangeQty }] }
          : {}),
      });
      message.success(type === 'EXCHANGE' ? '换货已登记，已生成新销售单' : '退货已登记');
      setOrderId(undefined);
      setQtyByItem({});
      setReason('');
      setExchangeSkuId(undefined);
      setExchangeQty(1);
      onCreated();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '登记失败');
    }
  }

  return (
    <Modal
      title="登记退货 / 换货"
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      confirmLoading={create.isPending}
      okText="确认登记"
      width={860}
    >
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <Space wrap>
          <span>原订单</span>
          <Select
            showSearch
            style={{ width: 360 }}
            placeholder="选择已支付/已交付门店订单"
            loading={loadingOrders}
            value={orderId}
            optionFilterProp="label"
            onChange={(v) => {
              setOrderId(v);
              setQtyByItem({});
            }}
            options={orders.map((o) => ({
              value: o.id,
              label: `${o.orderNo} · ${o.store?.name ?? '-'} · ${fmtMoney(o.totalAmountFen)}`,
            }))}
          />
          <span>类型</span>
          <Select
            style={{ width: 110 }}
            value={type}
            onChange={(v) => setType(v)}
            options={[
              { value: 'RETURN', label: '退货' },
              { value: 'EXCHANGE', label: '换货' },
            ]}
          />
          <span>退款方式</span>
          <Select
            style={{ width: 120 }}
            value={refundMethod}
            onChange={setRefundMethod}
            options={[
              { value: 'ORIGINAL', label: '原路退回' },
              { value: 'CASH', label: '现金' },
              { value: 'ALIPAY', label: '支付宝' },
            ]}
          />
        </Space>
        {order && (
          <Table<ReturnableOrder['items'][number]>
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={order.items}
            scroll={{ x: 700 }}
            columns={[
              { title: '品名', dataIndex: 'productName' },
              {
                title: '色/码',
                key: 'cs',
                width: 90,
                render: (_v, r) => `${r.color}/${r.size}`,
              },
              { title: '吊牌码', dataIndex: 'skuCode', width: 150 },
              { title: '成交价', dataIndex: 'unitPriceFen', width: 90, render: fmtMoney },
              { title: '购买', dataIndex: 'quantity', width: 60 },
              { title: '已退', dataIndex: 'returnedQty', width: 60 },
              {
                title: '本次退回',
                key: 'qty',
                width: 110,
                render: (_v, r) =>
                  r.returnableQty > 0 ? (
                    <InputNumber
                      size="small"
                      min={0}
                      max={r.returnableQty}
                      value={qtyByItem[r.id] ?? 0}
                      onChange={(v) =>
                        setQtyByItem((prev) => ({ ...prev, [r.id]: Number(v ?? 0) }))
                      }
                    />
                  ) : (
                    <span>已退完</span>
                  ),
              },
            ]}
          />
        )}
        {type === 'EXCHANGE' && (
          <Space wrap>
            <span>换入商品</span>
            <Select
              showSearch
              style={{ width: 360 }}
              placeholder="选择已上架 SKU（按系统价生成新单）"
              value={exchangeSkuId}
              optionFilterProp="label"
              onChange={setExchangeSkuId}
              options={exchangeSkus.map((s) => ({
                value: s.id,
                label: `${s.skuCode} · ${s.productName} ${s.color}/${s.size} · ${fmtMoney(s.priceFen)}`,
              }))}
            />
            <span>数量</span>
            <InputNumber
              min={1}
              max={99}
              value={exchangeQty}
              onChange={(v) => setExchangeQty(Number(v ?? 1))}
            />
            <Typography.Text type="secondary">
              换货 = 本退货单 + 新销售单（PENDING，按系统价，需另行收款/交付）
            </Typography.Text>
          </Space>
        )}
        <Input
          placeholder="原因（选填，如：尺码不合 / 换码）"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Typography.Text type="secondary">
          本次退款金额（按原订单成交价计算）：{fmtMoney(refundAmountFen)}
          ；库存按原扣减库位写 RETURN 反向流水，原订单状态不改写。
        </Typography.Text>
      </Space>
    </Modal>
  );
}

/** 退货单详情抽屉 */
function ReturnDetailDrawer({
  returnId,
  onClose,
}: {
  returnId: string | null;
  onClose: () => void;
}) {
  const { data: row } = useTrpcQuery<ReturnRow>(
    'returnOrder.get',
    { id: returnId },
    { enabled: !!returnId },
  );
  return (
    <Drawer
      title={row ? `退换货单 ${row.returnNo}` : '退换货单'}
      open={!!returnId}
      onClose={onClose}
      width={820}
      destroyOnHidden
    >
      {row && (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Space wrap>
            <Tag color={TYPE_META[row.type]?.color}>{TYPE_META[row.type]?.label ?? row.type}</Tag>
            <span>原订单：{row.orderNo}</span>
            <span>门店：{row.store?.name}</span>
            <span>
              退款：{fmtMoney(row.refundAmountFen)}（
              {REFUND_METHOD_LABEL[row.refundMethod] ?? row.refundMethod}）
            </span>
            <span>时间：{fmtTime(row.createdAt)}</span>
          </Space>
          {row.exchangeOrderNo && (
            <Typography.Text>
              换货新销售单：{row.exchangeOrderNo}（{row.exchangeOrder?.status}）
            </Typography.Text>
          )}
          {row.reason && <Typography.Text type="secondary">原因：{row.reason}</Typography.Text>}
          {row.remark && <Typography.Text type="secondary">备注：{row.remark}</Typography.Text>}
          <Table<ReturnItem>
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={row.items}
            columns={[
              { title: '品名', dataIndex: 'productName' },
              {
                title: '色/码',
                key: 'cs',
                render: (_v, r) => `${r.color}/${r.size}`,
              },
              { title: '吊牌码', dataIndex: 'skuCode' },
              { title: '数量', dataIndex: 'quantity', width: 70 },
              { title: '成交单价', dataIndex: 'unitPriceFen', render: fmtMoney },
              { title: '小计', dataIndex: 'totalAmountFen', render: fmtMoney },
            ]}
          />
        </Space>
      )}
    </Drawer>
  );
}

export function ReturnListPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  return (
    <>
      <StandardListPage<ReturnRow>
        resource="returnOrder"
        title="退货换货"
        meta={{ method: 'list' }}
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'search', placeholder: '退换单号 / 原订单号 / 吊牌码 / 品名' }]}
        filterFields={[
          {
            field: 'type',
            type: 'select',
            placeholder: '类型',
            width: 120,
            options: [
              { value: 'RETURN', label: '退货' },
              { value: 'EXCHANGE', label: '换货' },
            ],
          },
        ]}
        specialActions={
          <PermissionGuard permission="returnOrder:create">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              登记退换货
            </Button>
          </PermissionGuard>
        }
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetailId(record.id)}>
            详情
          </Button>
        )}
      />
      <CreateReturnModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          setCreateOpen(false);
          void queryClient.invalidateQueries();
        }}
      />
      <ReturnDetailDrawer returnId={detailId} onClose={() => setDetailId(null)} />
    </>
  );
}
