import { useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  Drawer,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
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
import { fmtTime } from '../../purchase/utils';
import { TRANSFER_STATUS_META, TRANSFER_STATUS_OPTIONS } from '../utils';

type TransferItem = {
  id: string;
  skuId: string;
  skuCode: string;
  productName: string;
  color: string;
  size: string;
  plannedQty: number;
  pickedQty: number;
  shippedQty: number;
  receivedQty: number;
  differenceQty: number;
  differenceReason: string | null;
};

type TransferRow = {
  id: string;
  transferNo: string;
  status: string;
  remark: string | null;
  fromLocation: { id: string; name: string; type: string };
  toLocation: { id: string; name: string; type: string };
  items: TransferItem[];
  createdAt: string;
  shippedAt: string | null;
  receivedAt: string | null;
  closedAt: string | null;
  cancelledAt: string | null;
};

type InventoryLocation = { id: string; name: string; type: string; status: string };

type BalanceRow = {
  id: string;
  quantity: number;
  sku: {
    id: string;
    skuCode: string;
    color: string;
    size: string;
    product: { name: string; styleNo: string | null };
  };
};

const columns: ColumnType<TransferRow>[] = [
  { title: '调拨单号', dataIndex: 'transferNo', key: 'transferNo', width: 170 },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 140,
    render: (s: string) => {
      const meta = TRANSFER_STATUS_META[s] ?? { label: s, color: 'default' };
      return <Tag color={meta.color}>{meta.label}</Tag>;
    },
  },
  { title: '调出', dataIndex: ['fromLocation', 'name'], key: 'from', width: 140 },
  { title: '调入', dataIndex: ['toLocation', 'name'], key: 'to', width: 140 },
  {
    title: '明细',
    key: 'items',
    render: (_v, r) => {
      const items = r.items ?? [];
      if (!items.length) return '-';
      const text = items
        .slice(0, 2)
        .map((i) => `${i.productName} ${i.color}/${i.size} ×${i.plannedQty}`)
        .join('、');
      return items.length > 2 ? `${text} 等 ${items.length} 条` : text;
    },
  },
  {
    title: '计划 / 已发 / 实收',
    key: 'qty',
    width: 150,
    render: (_v, r) => {
      const sum = (field: keyof TransferItem) =>
        (r.items ?? []).reduce((s, i) => s + (i[field] as number), 0);
      return `${sum('plannedQty')} / ${sum('shippedQty')} / ${sum('receivedQty')}`;
    },
  },
  { title: '创建时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: fmtTime },
];

/** 新建调拨单弹窗：从总仓有货 SKU 中选品，填写调入门店与数量 */
function CreateTransferModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { message } = AntApp.useApp();
  const [toLocationId, setToLocationId] = useState<string>();
  const [search, setSearch] = useState('');
  const [remark, setRemark] = useState('');
  const [selected, setSelected] = useState<Record<string, number>>({});
  const create = useTrpcMutation<{ id: string }>('transfer.create');

  const { data: locations = [] } = useTrpcQuery<InventoryLocation[]>(
    'inventory.locations',
    undefined,
    {
      enabled: open,
    },
  );
  const warehouses = locations.filter((l) => l.type === 'WAREHOUSE');
  const shops = locations.filter((l) => l.type === 'SHOP' && l.status === 'ACTIVE');
  const warehouseId = warehouses[0]?.id;

  const { data: balanceData, isLoading } = useTrpcQuery<{ items: BalanceRow[] }>(
    'inventory.balances',
    { locationId: warehouseId, search: search || undefined, onlyInStock: true, limit: 50 },
    { enabled: open && !!warehouseId },
  );
  const balances = useMemo(
    () => (balanceData?.items ?? []).filter((b) => !b.sku?.skuCode?.startsWith('__')),
    [balanceData],
  );

  const selectedList = Object.entries(selected).map(([skuId, plannedQty]) => {
    const row = balances.find((b) => b.sku.id === skuId);
    return { skuId, plannedQty, sku: row?.sku };
  });

  async function submit() {
    if (!toLocationId) return message.warning('请选择调入门店');
    const items = Object.entries(selected)
      .filter(([, qty]) => qty > 0)
      .map(([skuId, plannedQty]) => ({ skuId, plannedQty }));
    if (!items.length) return message.warning('请至少添加一个 SKU');
    try {
      const created = await create.mutateAsync({
        toLocationId,
        items,
        remark: remark.trim() || undefined,
      });
      message.success('调拨单已创建');
      setSelected({});
      setRemark('');
      setToLocationId(undefined);
      onCreated(created.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    }
  }

  return (
    <Modal
      title="新建调拨单"
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      confirmLoading={create.isPending}
      okText="创建"
      width={760}
      destroyOnHidden={false}
    >
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <Space wrap>
          <span>调入门店</span>
          <Select
            style={{ width: 220 }}
            placeholder="选择门店"
            value={toLocationId}
            onChange={setToLocationId}
            options={shops.map((s) => ({ value: s.id, label: s.name }))}
          />
          <span>调出总仓：{warehouses[0]?.name ?? '-'}</span>
        </Space>
        <Input
          placeholder="搜索 SKU 吊牌码 / 品名 / 款号"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          allowClear
        />
        <Table<BalanceRow>
          size="small"
          rowKey={(r) => r.sku.id}
          loading={isLoading}
          dataSource={balances}
          pagination={false}
          scroll={{ y: 220 }}
          columns={[
            { title: '吊牌码', dataIndex: ['sku', 'skuCode'], width: 160 },
            { title: '品名', dataIndex: ['sku', 'product', 'name'] },
            {
              title: '色/码',
              key: 'cs',
              width: 90,
              render: (_v, r) => `${r.sku.color}/${r.sku.size}`,
            },
            { title: '总仓库存', dataIndex: 'quantity', width: 90 },
            {
              title: '调拨数量',
              key: 'qty',
              width: 120,
              render: (_v, r) => (
                <InputNumber
                  size="small"
                  min={0}
                  max={r.quantity}
                  value={selected[r.sku.id] ?? 0}
                  onChange={(v) => setSelected((prev) => ({ ...prev, [r.sku.id]: Number(v ?? 0) }))}
                />
              ),
            },
          ]}
        />
        <Input
          placeholder="备注（门店 / 物流等）"
          value={remark}
          onChange={(e) => setRemark(e.target.value)}
        />
        <Typography.Text type="secondary">
          已选 {selectedList.filter((s) => s.plannedQty > 0).length} 个 SKU
        </Typography.Text>
      </Space>
    </Modal>
  );
}

/** 调拨单详情抽屉：拣货 / 发货 / 收货（含差异） / 取消 / 结案 */
function TransferDetailDrawer({
  transferId,
  onClose,
}: {
  transferId: string | null;
  onClose: () => void;
}) {
  const { message } = AntApp.useApp();
  const queryClient = useQueryClient();
  const [receiveInput, setReceiveInput] = useState<
    Record<string, { receivedQty: number; differenceReason: string }>
  >({});

  const { data: transfer, refetch } = useTrpcQuery<TransferRow>(
    'transfer.get',
    { id: transferId },
    { enabled: !!transferId },
  );

  const refresh = async () => {
    await refetch();
    await queryClient.invalidateQueries();
  };

  const setPicked = useTrpcMutation('transfer.setPicked');
  const pickAll = useTrpcMutation('transfer.pickAll');
  const ship = useTrpcMutation('transfer.ship');
  const receive = useTrpcMutation('transfer.receive');
  const cancel = useTrpcMutation('transfer.cancel');
  const close = useTrpcMutation('transfer.close');

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      message.success(ok);
      await refresh();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    }
  };

  const status = transfer?.status;
  const editable = status === 'DRAFT' || status === 'PICKING';

  const items = transfer?.items ?? [];

  return (
    <Drawer
      title={transfer ? `调拨单 ${transfer.transferNo}` : '调拨单'}
      open={!!transferId}
      onClose={onClose}
      width={900}
      destroyOnHidden
      extra={
        transfer ? (
          <Space wrap>
            {editable && (
              <>
                <Button
                  onClick={() =>
                    void run(() => pickAll.mutateAsync({ id: transfer.id }), '已一键拣齐')
                  }
                >
                  一键拣齐
                </Button>
                <Popconfirm
                  title="确认发货？将扣减总仓库存，门店在途。"
                  onConfirm={() => run(() => ship.mutateAsync({ id: transfer.id }), '已发货')}
                >
                  <Button type="primary">发货</Button>
                </Popconfirm>
                <Popconfirm
                  title="确认取消该调拨单？"
                  onConfirm={() => run(() => cancel.mutateAsync({ id: transfer.id }), '已取消')}
                >
                  <Button danger>取消</Button>
                </Popconfirm>
              </>
            )}
            {status === 'RECEIVED' && (
              <Button
                type="primary"
                onClick={() => void run(() => close.mutateAsync({ id: transfer.id }), '已结案')}
              >
                结案
              </Button>
            )}
          </Space>
        ) : null
      }
    >
      {transfer && (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Space wrap>
            <Tag color={TRANSFER_STATUS_META[transfer.status]?.color}>
              {TRANSFER_STATUS_META[transfer.status]?.label ?? transfer.status}
            </Tag>
            <span>调出：{transfer.fromLocation.name}</span>
            <span>→ 调入：{transfer.toLocation.name}</span>
            <span>创建：{fmtTime(transfer.createdAt)}</span>
            {transfer.shippedAt && <span>发货：{fmtTime(transfer.shippedAt)}</span>}
            {transfer.receivedAt && <span>收货：{fmtTime(transfer.receivedAt)}</span>}
          </Space>
          {transfer.remark && (
            <Typography.Text type="secondary">备注：{transfer.remark}</Typography.Text>
          )}

          <Table<TransferItem>
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={items}
            scroll={{ x: 820 }}
            columns={[
              { title: '吊牌码', dataIndex: 'skuCode', width: 150 },
              { title: '品名', dataIndex: 'productName' },
              {
                title: '色/码',
                key: 'cs',
                width: 80,
                render: (_v, r) => `${r.color}/${r.size}`,
              },
              { title: '计划', dataIndex: 'plannedQty', width: 60 },
              {
                title: '已拣',
                key: 'picked',
                width: 110,
                render: (_v, r) =>
                  editable ? (
                    <InputNumber
                      size="small"
                      min={0}
                      max={r.plannedQty}
                      defaultValue={r.pickedQty}
                      onBlur={(e) => {
                        const val = Number((e.target as HTMLInputElement).value);
                        if (Number.isInteger(val) && val !== r.pickedQty) {
                          void run(
                            () =>
                              setPicked.mutateAsync({
                                id: transfer.id,
                                itemId: r.id,
                                pickedQty: val,
                              }),
                            '已保存拣货数量',
                          );
                        }
                      }}
                    />
                  ) : (
                    r.pickedQty
                  ),
              },
              { title: '实发', dataIndex: 'shippedQty', width: 60 },
              {
                title: '实收',
                key: 'received',
                width: 120,
                render: (_v, r) => {
                  if (status === 'SHIPPED') {
                    const cur = receiveInput[r.id] ?? {
                      receivedQty: r.shippedQty,
                      differenceReason: '',
                    };
                    return (
                      <InputNumber
                        size="small"
                        min={0}
                        max={r.shippedQty}
                        value={cur.receivedQty}
                        onChange={(v) =>
                          setReceiveInput((prev) => ({
                            ...prev,
                            [r.id]: { ...cur, receivedQty: Number(v ?? 0) },
                          }))
                        }
                      />
                    );
                  }
                  return r.shippedQty === 0 ? '-' : r.receivedQty;
                },
              },
              {
                title: '差异 / 原因',
                key: 'diff',
                width: 200,
                render: (_v, r) => {
                  if (status === 'SHIPPED') {
                    const cur = receiveInput[r.id] ?? {
                      receivedQty: r.shippedQty,
                      differenceReason: '',
                    };
                    const diff = r.shippedQty - cur.receivedQty;
                    if (diff <= 0) return '无差异';
                    return (
                      <Input
                        size="small"
                        placeholder={`差 ${diff} 件，填写原因`}
                        value={cur.differenceReason}
                        onChange={(e) =>
                          setReceiveInput((prev) => ({
                            ...prev,
                            [r.id]: { ...cur, differenceReason: e.target.value },
                          }))
                        }
                      />
                    );
                  }
                  if (!r.differenceQty) return '-';
                  return `${r.differenceQty} 件：${r.differenceReason ?? ''}`;
                },
              },
            ]}
          />

          {status === 'SHIPPED' && (
            <Button
              type="primary"
              onClick={() =>
                void run(
                  () =>
                    receive.mutateAsync({
                      id: transfer.id,
                      items: items.map((i) => {
                        const cur = receiveInput[i.id];
                        return {
                          itemId: i.id,
                          receivedQty: cur ? cur.receivedQty : i.shippedQty,
                          differenceReason: cur?.differenceReason?.trim() || undefined,
                        };
                      }),
                    }),
                  '已确认收货',
                )
              }
            >
              确认收货
            </Button>
          )}
        </Space>
      )}
    </Drawer>
  );
}

export function TransferListPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  return (
    <>
      <StandardListPage<TransferRow>
        resource="transfer"
        title="调拨发货"
        meta={{ method: 'list' }}
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'search', placeholder: '单号 / 门店 / 吊牌码 / 品名' }]}
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '状态',
            width: 150,
            options: TRANSFER_STATUS_OPTIONS,
          },
        ]}
        specialActions={
          <PermissionGuard permission="transfer:create">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建调拨单
            </Button>
          </PermissionGuard>
        }
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetailId(record.id)}>
            详情 / 操作
          </Button>
        )}
      />
      <CreateTransferModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          setCreateOpen(false);
          void queryClient.invalidateQueries();
          setDetailId(id);
        }}
      />
      <TransferDetailDrawer
        transferId={detailId}
        onClose={() => {
          setDetailId(null);
          void queryClient.invalidateQueries();
        }}
      />
    </>
  );
}
