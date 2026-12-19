import { useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Descriptions,
  Input,
  InputNumber,
  Popconfirm,
  Result,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useNavigate, useParams } from 'react-router-dom';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { fmtMoney, fmtTime, PURCHASE_STATUS_META } from '../utils';

type Flag = { code: string; message: string };

type OrderItem = {
  id: string;
  styleNo: string;
  name: string;
  color: string;
  size: string;
  skuCode: string | null;
  skuId: string | null;
  expectedQty: number;
  receivedQty: number;
  defectiveQty: number;
  costFen: number;
  sku?: {
    id: string;
    skuCode: string;
    product?: { id: string; name: string; status: string };
  } | null;
};

type OrderLine = {
  id: string;
  styleNo: string;
  name: string;
  color: string;
  unitCostFen: number;
  imageUrl: string | null;
  rawText: string | null;
  flags?: Flag[];
  items: OrderItem[];
};

type ReceiptItem = {
  id: string;
  quantity: number;
  defectiveQty: number;
  defectReason: string | null;
  isOverage: boolean;
  purchaseOrderItem?: { styleNo: string; name: string; color: string; size: string };
};

type Receipt = {
  id: string;
  receiptNo: string;
  operatorId: string | null;
  remark: string | null;
  createdAt: string;
  items: ReceiptItem[];
};

type OrderDetail = {
  id: string;
  orderNo: string;
  status: string;
  supplierName: string | null;
  receiptImageUrl: string | null;
  remark: string | null;
  totalQuantity: number;
  totalAmountFen: number;
  flags?: Flag[];
  submittedAt: string | null;
  receivedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  createdBy?: { id: string; username: string } | null;
  lines: OrderLine[];
  receipts: Receipt[];
};

type ReceiveRowState = { received: number | null; defective: number | null; reason: string };

export function PurchaseOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const [receiveRows, setReceiveRows] = useState<Record<string, ReceiveRowState>>({});
  const [receiveRemark, setReceiveRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const detailQuery = useTrpcQuery<OrderDetail>('purchase.get', { id }, { enabled: Boolean(id) });
  const order = detailQuery.data;
  const submitMut = useTrpcMutation('purchase.submit');
  const receiveMut = useTrpcMutation('purchase.receive');
  const closeMut = useTrpcMutation('purchase.close');
  const cancelMut = useTrpcMutation('purchase.cancel');

  async function runAction(name: string, fn: () => Promise<unknown>) {
    if (submitting) return;
    setSubmitting(true);
    try {
      await fn();
      message.success(`${name}成功`);
      await detailQuery.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : `${name}失败`);
    } finally {
      setSubmitting(false);
    }
  }

  if (detailQuery.isLoading) {
    return (
      <div style={{ padding: 48, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }
  if (!order) {
    return (
      <Result
        status="404"
        title="采购单不存在"
        extra={<Button onClick={() => navigate('/purchases')}>返回列表</Button>}
      />
    );
  }

  const meta = PURCHASE_STATUS_META[order.status] ?? { label: order.status, color: 'default' };
  const canReceive = order.status === 'SUBMITTED' || order.status === 'PARTIAL';
  const isDraft = order.status === 'DRAFT';

  function remainingOf(item: OrderItem) {
    return Math.max(0, item.expectedQty - item.receivedQty - item.defectiveQty);
  }

  function rowState(item: OrderItem): ReceiveRowState {
    return (
      receiveRows[item.id] ?? {
        received: remainingOf(item),
        defective: 0,
        reason: '',
      }
    );
  }

  function patchRow(item: OrderItem, patch: Partial<ReceiveRowState>) {
    setReceiveRows((prev) => ({ ...prev, [item.id]: { ...rowState(item), ...patch } }));
  }

  async function handleReceive() {
    const payload = order.lines
      .flatMap((line) => line.items)
      .map((item) => {
        const state = rowState(item);
        return {
          itemId: item.id,
          receivedQty: state.received ?? 0,
          defectiveQty: state.defective ?? 0,
          defectReason: state.reason.trim() || null,
        };
      })
      .filter((row) => row.receivedQty > 0 || row.defectiveQty > 0);
    if (!payload.length) {
      message.warning('请至少填写一行实收或瑕疵数量');
      return;
    }
    setSubmitting(true);
    try {
      const updated = (await receiveMut.mutateAsync({
        id: order.id,
        remark: receiveRemark.trim() || null,
        items: payload,
      })) as OrderDetail;
      message.success(
        updated.status === 'RECEIVED' ? '全部入库完成' : '本次入库已记录，剩余欠数继续挂在待收货',
      );
      setReceiveRows({});
      setReceiveRemark('');
      await detailQuery.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '入库失败');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
        <Space wrap>
          <Button onClick={() => navigate('/purchases')}>返回列表</Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            采购单 {order.orderNo}
          </Typography.Title>
          <Tag color={meta.color}>{meta.label}</Tag>
        </Space>
        <Space wrap>
          {isDraft ? (
            <>
              <Button onClick={() => navigate(`/purchases/${order.id}/edit`)}>编辑草稿</Button>
              <Popconfirm
                title="提交后立即按款号建款与 SKU 骨架，确认提交？"
                onConfirm={() => runAction('提交', () => submitMut.mutateAsync({ id: order.id }))}
              >
                <Button type="primary" loading={submitting}>
                  提交（建款）
                </Button>
              </Popconfirm>
              <Popconfirm
                title="确认取消这张采购单？"
                onConfirm={() => runAction('取消', () => cancelMut.mutateAsync({ id: order.id }))}
              >
                <Button danger>取消采购单</Button>
              </Popconfirm>
            </>
          ) : null}
          {canReceive ? (
            <Popconfirm
              title="关单后未到数量结平、不再追货，确认关单？"
              onConfirm={() => runAction('关单', () => closeMut.mutateAsync({ id: order.id }))}
            >
              <Button loading={submitting}>关闭剩余（关单）</Button>
            </Popconfirm>
          ) : null}
          {order.status === 'RECEIVED' ||
          order.status === 'PARTIAL' ||
          order.status === 'CLOSED' ? (
            <>
              <Button onClick={() => navigate('/pricing')}>去定价 / 上架</Button>
              <Button onClick={() => navigate(`/labels?orderId=${order.id}`)}>去打价签</Button>
            </>
          ) : null}
        </Space>
      </Space>

      {order.flags && order.flags.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          message="单据级可疑项"
          description={order.flags.map((f) => f.message).join('；')}
        />
      ) : null}

      <Card>
        <Descriptions size="small" column={3} bordered>
          <Descriptions.Item label="供应商">{order.supplierName || '-'}</Descriptions.Item>
          <Descriptions.Item label="应到总件数">{order.totalQuantity}</Descriptions.Item>
          <Descriptions.Item label="应到金额">{fmtMoney(order.totalAmountFen)}</Descriptions.Item>
          <Descriptions.Item label="创建人">{order.createdBy?.username || '-'}</Descriptions.Item>
          <Descriptions.Item label="创建时间">{fmtTime(order.createdAt)}</Descriptions.Item>
          <Descriptions.Item label="提交时间">{fmtTime(order.submittedAt)}</Descriptions.Item>
          <Descriptions.Item label="入库完成时间">{fmtTime(order.receivedAt)}</Descriptions.Item>
          <Descriptions.Item label="关单时间">{fmtTime(order.closedAt)}</Descriptions.Item>
          <Descriptions.Item label="备注">{order.remark || '-'}</Descriptions.Item>
        </Descriptions>
        {order.receiptImageUrl ? (
          <div style={{ marginTop: 12 }}>
            <Typography.Text type="secondary">采购单原图：</Typography.Text>
            <div>
              <img
                src={order.receiptImageUrl}
                alt="采购单原图"
                style={{ maxHeight: 180, maxWidth: '100%', borderRadius: 6, marginTop: 6 }}
              />
            </div>
          </div>
        ) : null}
      </Card>

      {order.lines.map((line) => {
        const itemColumns: ColumnType<OrderItem>[] = [
          { title: '尺码', dataIndex: 'size', key: 'size', width: 80 },
          {
            title: '吊牌码',
            dataIndex: 'skuCode',
            key: 'skuCode',
            width: 180,
            render: (v: string | null) => v || '-',
          },
          { title: '应到', dataIndex: 'expectedQty', key: 'expectedQty', width: 80 },
          { title: '实收', dataIndex: 'receivedQty', key: 'receivedQty', width: 80 },
          { title: '瑕疵', dataIndex: 'defectiveQty', key: 'defectiveQty', width: 80 },
          {
            title: '状态',
            key: 'itemStatus',
            width: 120,
            render: (_v, item) => {
              const tags: React.ReactNode[] = [];
              if (item.receivedQty > item.expectedQty) {
                tags.push(
                  <Tag key="over" color="orange">
                    多收 {item.receivedQty - item.expectedQty}
                  </Tag>,
                );
              }
              if (item.receivedQty + item.defectiveQty >= item.expectedQty) {
                tags.push(
                  <Tag key="done" color="success">
                    已完成
                  </Tag>,
                );
              } else if (item.receivedQty + item.defectiveQty > 0) {
                tags.push(<Tag key="part">欠 {remainingOf(item)}</Tag>);
              } else {
                tags.push(<Tag key="wait">待收</Tag>);
              }
              return (
                <Space size={4} wrap>
                  {tags}
                </Space>
              );
            },
          },
        ];
        if (canReceive) {
          itemColumns.push(
            {
              title: '本次实收',
              key: 'inputReceived',
              width: 110,
              render: (_v, item) => (
                <InputNumber
                  min={0}
                  value={rowState(item).received}
                  onChange={(v) => patchRow(item, { received: v })}
                  style={{ width: 90 }}
                />
              ),
            },
            {
              title: '瑕疵 / 原因',
              key: 'inputDefective',
              width: 240,
              render: (_v, item) => (
                <Space size={4}>
                  <InputNumber
                    min={0}
                    value={rowState(item).defective}
                    onChange={(v) => patchRow(item, { defective: v })}
                    style={{ width: 80 }}
                  />
                  <Input
                    placeholder="瑕疵原因"
                    value={rowState(item).reason}
                    onChange={(e) => patchRow(item, { reason: e.target.value })}
                    style={{ width: 140 }}
                  />
                </Space>
              ),
            },
          );
        }

        return (
          <Card
            key={line.id}
            title={
              <Space wrap>
                <span>
                  {line.styleNo} · {line.name}
                </span>
                <Tag>{line.color}</Tag>
                <Typography.Text type="secondary">
                  单价 {fmtMoney(line.unitCostFen)}
                </Typography.Text>
              </Space>
            }
          >
            {line.flags && line.flags.length > 0 ? (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message={line.flags.map((f) => f.message).join('；')}
              />
            ) : null}
            <Space align="start" size="middle" wrap style={{ width: '100%' }}>
              {line.imageUrl ? (
                <img
                  src={line.imageUrl}
                  alt="实物照片"
                  style={{ height: 110, borderRadius: 6, objectFit: 'cover' }}
                />
              ) : null}
              <Table<OrderItem>
                rowKey="id"
                size="small"
                columns={itemColumns}
                dataSource={line.items}
                pagination={false}
                scroll={{ x: 'max-content' }}
                style={{ flex: 1 }}
              />
            </Space>
          </Card>
        );
      })}

      {canReceive ? (
        <Card title="完成本次入库">
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Typography.Text type="secondary">
              默认本次实收等于剩余应到数，可按实点数修改；瑕疵数量只登记、不入库（整行瑕疵不入库）。
              多送按实收记并标「多收」给总部确认。一次入库会写入一条采购入库流水。
            </Typography.Text>
            <Input
              placeholder="本次入库备注（选填，如：快递单号 / 少送说明）"
              value={receiveRemark}
              onChange={(e) => setReceiveRemark(e.target.value)}
              style={{ maxWidth: 480 }}
            />
            <Button type="primary" size="large" loading={submitting} onClick={handleReceive}>
              完成入库
            </Button>
          </Space>
        </Card>
      ) : null}

      <Card title={`入库记录（${order.receipts.length}）`}>
        {order.receipts.length === 0 ? (
          <Typography.Text type="secondary">暂无入库记录</Typography.Text>
        ) : (
          <Space direction="vertical" style={{ width: '100%' }}>
            {order.receipts.map((receipt) => (
              <Card
                key={receipt.id}
                size="small"
                title={`${receipt.receiptNo} · ${fmtTime(receipt.createdAt)}`}
              >
                {receipt.remark ? (
                  <Typography.Paragraph type="secondary">
                    备注：{receipt.remark}
                  </Typography.Paragraph>
                ) : null}
                <Table<ReceiptItem>
                  rowKey="id"
                  size="small"
                  pagination={false}
                  dataSource={receipt.items}
                  columns={[
                    {
                      title: '款号 / 品名',
                      key: 'style',
                      render: (_v, item) =>
                        `${item.purchaseOrderItem?.styleNo ?? ''} · ${item.purchaseOrderItem?.name ?? ''}`,
                    },
                    {
                      title: '色 / 码',
                      key: 'spec',
                      render: (_v, item) =>
                        `${item.purchaseOrderItem?.color ?? ''} / ${item.purchaseOrderItem?.size ?? ''}`,
                    },
                    { title: '实收入库', dataIndex: 'quantity', key: 'quantity', width: 100 },
                    {
                      title: '瑕疵',
                      key: 'defective',
                      width: 180,
                      render: (_v, item) =>
                        item.defectiveQty > 0
                          ? `${item.defectiveQty}${item.defectReason ? `（${item.defectReason}）` : ''}`
                          : '-',
                    },
                    {
                      title: '多收',
                      key: 'overage',
                      width: 80,
                      render: (_v, item) => (item.isOverage ? <Tag color="orange">多收</Tag> : '-'),
                    },
                  ]}
                />
              </Card>
            ))}
          </Space>
        )}
      </Card>
    </Space>
  );
}
