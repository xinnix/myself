import { useState } from 'react';
import {
  App as AntApp,
  Button,
  Card,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnType } from 'antd/es/table';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { fmtMoney, fmtTime } from '../../purchase/utils';

type Stage = 'pending' | 'priced' | 'published';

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
  costFen: number | null;
  priceFen: number;
  pricedAt: string | null;
  status: string;
  updatedAt: string;
  skus: PricingSku[];
};

type PricingList = {
  items: PricingProduct[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

const STAGE_OPTIONS = [
  { label: '待定价', value: 'pending' },
  { label: '已定价待上架', value: 'priced' },
  { label: '已上架', value: 'published' },
];

function costOf(product: PricingProduct): number {
  if (product.costFen && product.costFen > 0) return product.costFen;
  const costs = product.skus.map((s) => s.costFen).filter((c) => c > 0);
  return costs.length ? Math.min(...costs) : 0;
}

function SkuPriceRow({
  sku,
  productPriceFen,
  onSaved,
}: {
  sku: PricingSku;
  productPriceFen: number;
  onSaved: () => void;
}) {
  const { message } = AntApp.useApp();
  const [yuan, setYuan] = useState<number | null>(
    sku.priceFen !== null ? sku.priceFen / 100 : null,
  );
  const setSkuPrice = useTrpcMutation('pricing.setSkuPrice');
  const effective = sku.priceFen ?? productPriceFen;

  async function save(priceFen: number | null) {
    try {
      await setSkuPrice.mutateAsync({ skuId: sku.id, priceFen });
      message.success(priceFen === null ? '已恢复使用款价' : 'SKU 价已保存');
      onSaved();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    }
  }

  return (
    <Space wrap>
      <span style={{ width: 200, display: 'inline-block' }}>{sku.skuCode}</span>
      <span style={{ width: 110, display: 'inline-block' }}>
        {sku.color} / {sku.size}
      </span>
      <span style={{ width: 110, display: 'inline-block' }}>当前 {fmtMoney(effective)}</span>
      <InputNumber
        min={0}
        precision={2}
        placeholder="元"
        value={yuan}
        onChange={(v) => setYuan(v)}
        style={{ width: 120 }}
      />
      <Button
        size="small"
        type="primary"
        onClick={() => {
          if (!yuan || yuan <= 0) {
            message.warning('请输入大于 0 的价格');
            return;
          }
          void save(Math.round(yuan * 100));
        }}
      >
        保存
      </Button>
      {sku.priceFen !== null ? (
        <Button size="small" onClick={() => void save(null)}>
          恢复款价
        </Button>
      ) : null}
    </Space>
  );
}

export function PricingPage() {
  const { message } = AntApp.useApp();
  const [stage, setStage] = useState<Stage>('pending');
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [multiplier, setMultiplier] = useState<number | null>(3);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [priceProduct, setPriceProduct] = useState<PricingProduct | null>(null);
  const [priceYuan, setPriceYuan] = useState<number | null>(null);
  const [skuProduct, setSkuProduct] = useState<PricingProduct | null>(null);

  const query = useTrpcQuery<PricingList>('pricing.list', {
    page,
    pageSize: 50,
    stage,
    search: search || undefined,
  });
  const applyBatch = useTrpcMutation('pricing.applyBatch');
  const setProductPrice = useTrpcMutation('pricing.setProductPrice');
  const publish = useTrpcMutation('pricing.publish');

  const items = query.data?.items ?? [];

  async function handleBatch() {
    if (!selectedKeys.length) {
      message.warning('请先勾选要定价的商品');
      return;
    }
    if (!multiplier || multiplier <= 0) {
      message.warning('请输入大于 0 的倍率');
      return;
    }
    try {
      const res = (await applyBatch.mutateAsync({
        productIds: selectedKeys,
        multiplier,
      })) as { count: number };
      message.success(`已按 ${multiplier} 倍为 ${res.count} 个款定价`);
      setSelectedKeys([]);
      await query.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '批量定价失败');
    }
  }

  async function handleSetPrice() {
    if (!priceProduct) return;
    if (!priceYuan || priceYuan <= 0) {
      message.warning('请输入大于 0 的价格');
      return;
    }
    try {
      await setProductPrice.mutateAsync({
        productId: priceProduct.id,
        priceFen: Math.round(priceYuan * 100),
      });
      message.success('价格已保存');
      setPriceProduct(null);
      await query.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    }
  }

  async function handlePublish(productId: string) {
    try {
      await publish.mutateAsync({ productIds: [productId] });
      message.success('已上架，线上与门店同时可售');
      await query.refetch();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '上架失败');
    }
  }

  const columns: ColumnType<PricingProduct>[] = [
    {
      title: '款号 / 品名',
      key: 'product',
      render: (_v, r) => (
        <Space direction="vertical" size={0}>
          <span>{r.name}</span>
          <Typography.Text type="secondary">{r.styleNo || '-'}</Typography.Text>
        </Space>
      ),
    },
    {
      title: '成本',
      key: 'cost',
      width: 100,
      render: (_v, r) => fmtMoney(costOf(r)),
    },
    {
      title: '建议价',
      key: 'suggested',
      width: 110,
      render: (_v, r) => {
        const cost = costOf(r);
        return cost > 0 && multiplier ? fmtMoney(Math.round(cost * multiplier)) : '-';
      },
    },
    {
      title: '零售价',
      key: 'price',
      width: 110,
      render: (_v, r) => (r.priceFen > 0 ? fmtMoney(r.priceFen) : <Tag>待定</Tag>),
    },
    {
      title: 'SKU',
      key: 'skus',
      render: (_v, r) => (
        <Space size={4} wrap>
          {r.skus.map((sku) => (
            <Tag key={sku.id}>
              {sku.color}/{sku.size}
              {sku.priceFen !== null ? ` ${fmtMoney(sku.priceFen)}` : ''}
            </Tag>
          ))}
        </Space>
      ),
    },
    {
      title: '定价时间',
      dataIndex: 'pricedAt',
      key: 'pricedAt',
      width: 170,
      render: fmtTime,
    },
    {
      title: '操作',
      key: 'actions',
      width: 220,
      render: (_v, r) => (
        <Space size={4} wrap>
          {stage !== 'published' ? (
            <Button
              size="small"
              type="link"
              onClick={() => {
                setPriceProduct(r);
                setPriceYuan(r.priceFen > 0 ? r.priceFen / 100 : null);
              }}
            >
              改价
            </Button>
          ) : null}
          {stage !== 'published' ? (
            <Button size="small" type="link" onClick={() => setSkuProduct(r)}>
              SKU 调价
            </Button>
          ) : null}
          {stage === 'priced' ? (
            <Popconfirm
              title="上架后小程序与门店同时可售，确认上架？"
              onConfirm={() => handlePublish(r.id)}
            >
              <Button size="small" type="primary">
                上架
              </Button>
            </Popconfirm>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Typography.Title level={4} style={{ margin: 0 }}>
        待定价 / 上架
      </Typography.Title>
      <Card>
        <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
          <Space wrap>
            <Segmented
              options={STAGE_OPTIONS}
              value={stage}
              onChange={(value) => {
                setStage(value as Stage);
                setPage(1);
                setSelectedKeys([]);
              }}
            />
            <Input
              placeholder="款号 / 品名"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onPressEnter={() => {
                setPage(1);
                setSearch(searchInput.trim());
                setSelectedKeys([]);
              }}
              style={{ width: 200 }}
              allowClear
              onClear={() => {
                setPage(1);
                setSearch('');
                setSelectedKeys([]);
              }}
            />
            <Button
              onClick={() => {
                setPage(1);
                setSearch(searchInput.trim());
                setSelectedKeys([]);
              }}
            >
              查询
            </Button>
          </Space>
          {stage === 'pending' ? (
            <Space wrap>
              <span>倍率：</span>
              <InputNumber
                min={0.1}
                max={20}
                step={0.5}
                value={multiplier}
                onChange={(v) => setMultiplier(v)}
                style={{ width: 90 }}
              />
              <Button
                type="primary"
                loading={applyBatch.isPending}
                onClick={handleBatch}
                disabled={!selectedKeys.length}
              >
                批量定价（已选 {selectedKeys.length}）
              </Button>
            </Space>
          ) : null}
        </Space>
      </Card>

      <Table<PricingProduct>
        rowKey="id"
        loading={query.isLoading}
        columns={columns}
        dataSource={items}
        rowSelection={
          stage === 'pending'
            ? {
                selectedRowKeys: selectedKeys,
                onChange: (keys) => setSelectedKeys(keys as string[]),
              }
            : undefined
        }
        pagination={{
          current: page,
          pageSize: 50,
          total: query.data?.total ?? 0,
          onChange: (p) => {
            setPage(p);
            setSelectedKeys([]);
          },
          showTotal: (t) => `共 ${t} 个款`,
        }}
        scroll={{ x: 'max-content' }}
      />

      <Modal
        title={priceProduct ? `改价：${priceProduct.name}` : '改价'}
        open={Boolean(priceProduct)}
        onCancel={() => setPriceProduct(null)}
        onOk={handleSetPrice}
        okText="保存"
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            成本 {fmtMoney(priceProduct ? costOf(priceProduct) : 0)}
            {multiplier && priceProduct && costOf(priceProduct) > 0
              ? ` · ${multiplier} 倍建议价 ${fmtMoney(Math.round(costOf(priceProduct) * multiplier))}`
              : ''}
          </Typography.Text>
          <InputNumber
            min={0}
            precision={2}
            addonBefore="¥"
            value={priceYuan}
            onChange={(v) => setPriceYuan(v)}
            style={{ width: 200 }}
          />
        </Space>
      </Modal>

      <Modal
        title={skuProduct ? `SKU 单独调价：${skuProduct.name}` : 'SKU 单独调价'}
        open={Boolean(skuProduct)}
        onCancel={() => setSkuProduct(null)}
        footer={null}
        width={760}
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <Typography.Text type="secondary">
            未单独设置时使用款价 {fmtMoney(skuProduct?.priceFen ?? 0)}。
          </Typography.Text>
          {skuProduct?.skus.map((sku) => (
            <SkuPriceRow
              key={sku.id}
              sku={sku}
              productPriceFen={skuProduct.priceFen}
              onSaved={() => {
                void query.refetch();
              }}
            />
          ))}
        </Space>
      </Modal>
    </Space>
  );
}
