import { useMemo, useState } from 'react';
import {
  App as AntApp,
  Button,
  Input,
  InputNumber,
  Modal,
  Radio,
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

type PriceChangeRow = {
  id: string;
  batchNo: string;
  targetType: 'PRODUCT' | 'SKU';
  productId: string | null;
  skuId: string | null;
  skuCode: string | null;
  productName: string;
  oldPriceFen: number | null;
  newPriceFen: number | null;
  reason: string;
  operatorId: string | null;
  createdAt: string;
  product: { id: string; name: string; styleNo: string | null } | null;
  sku: { id: string; skuCode: string; color: string; size: string } | null;
};

type PricingSku = {
  id: string;
  skuCode: string;
  color: string;
  size: string;
  costFen: number;
  priceFen: number | null;
  status: string;
};

type PricingProduct = {
  id: string;
  name: string;
  styleNo: string | null;
  priceFen: number;
  status: string;
  skus: PricingSku[];
};

const columns: ColumnType<PriceChangeRow>[] = [
  { title: '批次号', dataIndex: 'batchNo', key: 'batchNo', width: 150 },
  {
    title: '范围',
    dataIndex: 'targetType',
    key: 'targetType',
    width: 80,
    render: (v: string) =>
      v === 'SKU' ? <Tag color="purple">SKU 覆盖价</Tag> : <Tag color="blue">款级价</Tag>,
  },
  {
    title: '款 / SKU',
    key: 'target',
    render: (_v, r) =>
      r.targetType === 'SKU'
        ? `${r.productName} · ${r.skuCode ?? r.sku?.skuCode ?? ''}`
        : r.productName,
  },
  {
    title: '原价',
    dataIndex: 'oldPriceFen',
    key: 'oldPriceFen',
    width: 100,
    render: (v: number | null) => (v === null ? '用款价' : fmtMoney(v)),
  },
  {
    title: '新价',
    dataIndex: 'newPriceFen',
    key: 'newPriceFen',
    width: 100,
    render: (v: number | null) => (v === null ? '恢复款价' : fmtMoney(v)),
  },
  { title: '原因', dataIndex: 'reason', key: 'reason' },
  {
    title: '操作人',
    dataIndex: 'operatorId',
    key: 'operatorId',
    width: 180,
    render: (v: string | null) => v || '-',
  },
  { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: fmtTime },
];

type TargetItem = {
  key: string;
  targetType: 'PRODUCT' | 'SKU';
  targetId: string;
  label: string;
  currentPriceFen: number;
};

/** 批量改价：选范围（款级/SKU 覆盖价）+ 固定价或折扣 + 必填原因，服务端写审计 */
function BatchChangePriceModal({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const { message } = AntApp.useApp();
  const [targetType, setTargetType] = useState<'PRODUCT' | 'SKU'>('PRODUCT');
  const [mode, setMode] = useState<'fixed' | 'discount'>('discount');
  const [fixedYuan, setFixedYuan] = useState<number | null>(null);
  const [discount, setDiscount] = useState<number | null>(8.5);
  const [reason, setReason] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const changeBatch = useTrpcMutation<{ count: number; batchNo: string }>('pricing.changeBatch');

  const { data, isLoading } = useTrpcQuery<{ items: PricingProduct[] }>(
    'pricing.list',
    { page: 1, pageSize: 100, stage: 'published', search: search.trim() || undefined },
    { enabled: open },
  );
  const products = useMemo(() => data?.items ?? [], [data]);

  const targets = useMemo<TargetItem[]>(() => {
    if (targetType === 'PRODUCT') {
      return products.map((p) => ({
        key: p.id,
        targetType: 'PRODUCT' as const,
        targetId: p.id,
        label: `${p.styleNo ? `${p.styleNo} · ` : ''}${p.name}`,
        currentPriceFen: p.priceFen,
      }));
    }
    return products.flatMap((p) =>
      p.skus.map((s) => ({
        key: s.id,
        targetType: 'SKU' as const,
        targetId: s.id,
        label: `${s.skuCode} · ${p.name} ${s.color}/${s.size}`,
        currentPriceFen: s.priceFen ?? p.priceFen,
      })),
    );
  }, [products, targetType]);

  const selected = targets.filter((t) => selectedKeys.includes(t.key));

  function newPriceOf(current: number): number | null {
    if (mode === 'fixed') {
      if (!fixedYuan || fixedYuan <= 0) return null;
      return Math.round(fixedYuan * 100);
    }
    if (!discount || discount <= 0 || discount >= 10) return null;
    return Math.max(1, Math.round(current * discount * 0.1));
  }

  async function submit() {
    if (!selected.length) return message.warning('请至少选择一个改价对象');
    if (!reason.trim()) return message.warning('请填写改价原因');
    const items = selected.map((t) => {
      const price = newPriceOf(t.currentPriceFen);
      return price === null
        ? null
        : { targetType: t.targetType, targetId: t.targetId, newPriceFen: price };
    });
    if (items.some((i) => i === null)) return message.warning('请填写有效的改价数值');
    try {
      const res = await changeBatch.mutateAsync({
        items: items as { targetType: 'PRODUCT' | 'SKU'; targetId: string; newPriceFen: number }[],
        reason: reason.trim(),
      });
      message.success(`已改价 ${res.count} 项（批次 ${res.batchNo}），新开单按新价，历史订单不变`);
      setSelectedKeys([]);
      setReason('');
      onDone();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '改价失败');
    }
  }

  return (
    <Modal
      title="批量改价（促销 / 换季）"
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      confirmLoading={changeBatch.isPending}
      okText="确认改价"
      width={900}
    >
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <Space wrap>
          <span>生效范围</span>
          <Radio.Group
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value);
              setSelectedKeys([]);
            }}
            options={[
              { value: 'PRODUCT', label: '款级价（未覆盖价的 SKU 生效）' },
              { value: 'SKU', label: 'SKU 覆盖价（仅该色码生效）' },
            ]}
            optionType="button"
          />
          <span>改价方式</span>
          <Radio.Group
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            options={[
              { value: 'discount', label: '折扣' },
              { value: 'fixed', label: '固定价' },
            ]}
            optionType="button"
          />
          {mode === 'discount' ? (
            <InputNumber
              min={0.1}
              max={9.9}
              step={0.5}
              addonAfter="折"
              value={discount}
              onChange={(v) => setDiscount(v)}
              style={{ width: 110 }}
            />
          ) : (
            <InputNumber
              min={0.01}
              precision={2}
              addonBefore="¥"
              value={fixedYuan}
              onChange={(v) => setFixedYuan(v)}
              style={{ width: 130 }}
            />
          )}
        </Space>
        <Input
          placeholder="搜索已上架款 / 品名"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          allowClear
          style={{ width: 260 }}
        />
        <Table<TargetItem>
          size="small"
          rowKey="key"
          loading={isLoading}
          dataSource={targets}
          pagination={false}
          scroll={{ y: 280, x: 720 }}
          rowSelection={{
            selectedRowKeys: selectedKeys,
            onChange: (keys) => setSelectedKeys(keys as string[]),
          }}
          columns={[
            { title: targetType === 'SKU' ? '吊牌码 / 款' : '款号 / 品名', dataIndex: 'label' },
            {
              title: '当前价',
              key: 'current',
              width: 110,
              render: (_v, r) => fmtMoney(r.currentPriceFen),
            },
            {
              title: '改后价',
              key: 'next',
              width: 110,
              render: (_v, r) => {
                const next = newPriceOf(r.currentPriceFen);
                return next === null ? '-' : <strong>{fmtMoney(next)}</strong>;
              },
            },
          ]}
        />
        <Input
          placeholder="改价原因（必填，写入审计记录，如：换季 8.5 折）"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <Typography.Text type="secondary">
          改价立即生效并记录审计（操作人 / 原价 / 新价 /
          原因）；历史订单仍按下单成交价快照，门店店员无改价入口。 已选 {selected.length} 项。
        </Typography.Text>
      </Space>
    </Modal>
  );
}

export function PriceChangeListPage() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  return (
    <>
      <StandardListPage<PriceChangeRow>
        resource="pricing"
        title="改价记录"
        meta={{ method: 'priceChanges' }}
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'search', placeholder: '款名 / 吊牌码 / 原因 / 批次号' }]}
        filterFields={[
          {
            field: 'targetType',
            type: 'select',
            placeholder: '范围',
            width: 140,
            options: [
              { value: 'PRODUCT', label: '款级价' },
              { value: 'SKU', label: 'SKU 覆盖价' },
            ],
          },
        ]}
        specialActions={
          <PermissionGuard permission="pricing:change">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
              批量改价
            </Button>
          </PermissionGuard>
        }
      />
      <BatchChangePriceModal
        open={open}
        onClose={() => setOpen(false)}
        onDone={() => {
          setOpen(false);
          void queryClient.invalidateQueries();
        }}
      />
    </>
  );
}
