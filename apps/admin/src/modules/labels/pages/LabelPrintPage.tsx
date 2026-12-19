import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Input,
  InputNumber,
  QRCode,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import JsBarcode from 'jsbarcode';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { fmtMoney, PURCHASE_STATUS_META } from '../../purchase/utils';

type OrderBrief = {
  id: string;
  orderNo: string;
  status: string;
  supplierName: string | null;
};

type LabelItem = {
  skuId: string;
  skuCode: string;
  barcodeValue: string;
  qrUrl: string;
  productId: string;
  productName: string;
  styleNo: string | null;
  color: string;
  size: string;
  priceFen: number;
  productStatus: string;
  priced: boolean;
  stockQuantity: number;
};

function Barcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const isAscii = value.length > 0 && [...value].every((ch) => ch.charCodeAt(0) <= 0x7f);

  useEffect(() => {
    if (!ref.current || !isAscii) return;
    try {
      JsBarcode(ref.current, value, {
        format: 'CODE128',
        width: 1.35,
        height: 42,
        displayValue: false,
        margin: 0,
      });
    } catch {
      // 渲染失败时由下方兜底文案展示条码值
    }
  }, [value, isAscii]);

  if (!isAscii) {
    return (
      <Typography.Text type="secondary" style={{ fontSize: 11 }}>
        条码值（含非 ASCII 字符，打印端需按 UTF-8 编码）：{value}
      </Typography.Text>
    );
  }
  return <svg ref={ref} style={{ maxWidth: '100%' }} />;
}

function LabelCard({ item, quantity }: { item: LabelItem; quantity: number }) {
  return (
    <div
      className="price-label-card"
      style={{
        width: 320,
        minHeight: 230,
        border: '1px dashed #bbb',
        borderRadius: 4,
        padding: 12,
        background: '#fff',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        breakInside: 'avoid',
      }}
    >
      <div>
        <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.3 }}>{item.productName}</div>
        <div style={{ fontSize: 12, color: '#666', marginTop: 2 }}>
          {item.styleNo || '-'} · {item.color} / {item.size}
        </div>
      </div>
      <div style={{ fontSize: 24, fontWeight: 700, margin: '4px 0' }}>
        {fmtMoney(item.priceFen)}
      </div>
      <Barcode value={item.barcodeValue} />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 6,
        }}
      >
        <div style={{ fontSize: 11, color: '#555', wordBreak: 'break-all' }}>{item.skuCode}</div>
        <QRCode value={item.qrUrl} size={58} />
      </div>
      {quantity > 1 ? (
        <div style={{ fontSize: 11, color: '#999', marginTop: 2 }}>× {quantity}</div>
      ) : null}
    </div>
  );
}

export function LabelPrintPage() {
  const { message } = AntApp.useApp();
  const [searchParams] = useSearchParams();
  const [orderId, setOrderId] = useState<string>(searchParams.get('orderId') ?? '');
  const [previewOrderId, setPreviewOrderId] = useState<string>(searchParams.get('orderId') ?? '');
  const [printer, setPrinter] = useState('浏览器打印（待 S2 选型）');
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});

  const ordersQuery = useTrpcQuery<{ items: OrderBrief[] }>('purchase.list', {
    page: 1,
    pageSize: 100,
  });
  const previewQuery = useTrpcQuery<{ items: LabelItem[] }>(
    'label.preview',
    { orderId: previewOrderId },
    { enabled: Boolean(previewOrderId) },
  );
  const recordPrint = useTrpcMutation('label.recordPrint');

  const orders = useMemo(
    () =>
      (ordersQuery.data?.items ?? []).filter(
        (o) => o.status !== 'DRAFT' && o.status !== 'CANCELLED',
      ),
    [ordersQuery.data],
  );
  const items = previewQuery.data?.items ?? [];

  const quantityOf = (item: LabelItem) =>
    qtyMap[item.skuId] ?? (item.priced ? item.stockQuantity : 0);

  const printable = items
    .map((item) => ({ item, quantity: quantityOf(item) }))
    .filter(({ quantity }) => quantity > 0);

  async function handleRecordPrint() {
    if (!printable.length) {
      message.warning('没有可打印的价签（请确认已定价且打印张数大于 0）');
      return;
    }
    try {
      const res = (await recordPrint.mutateAsync({
        items: printable.map(({ item, quantity }) => ({ skuId: item.skuId, quantity })),
        template: '40x30',
        printer,
      })) as { count: number };
      message.success(
        `已记录打印：${printable.length} 个 SKU、共 ${printable.reduce((s, p) => s + p.quantity, 0)} 张（${res.count} 条记录）`,
      );
    } catch (err) {
      message.error(err instanceof Error ? err.message : '记录打印失败');
    }
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <style>{`@media print { body * { visibility: hidden; } .label-sheet, .label-sheet * { visibility: visible; } .label-sheet { position: absolute; left: 0; top: 0; width: 100%; } }`}</style>
      <Typography.Title level={4} style={{ margin: 0 }}>
        价签打印
      </Typography.Title>
      <Alert
        type="info"
        showIcon
        message="价签 40×30mm 起：款名、颜色尺码、价格、条码（吊牌码）、二维码（自有 https 链接）。打印张数默认等于总仓在库数，重打同样记录；云打印 / 蓝牙打印机选型待 S2 打样后接入。"
      />
      <Card>
        <Space wrap>
          <span>采购单：</span>
          <Select
            placeholder="选择已提交的采购单"
            value={orderId || undefined}
            onChange={(v) => setOrderId(v)}
            style={{ width: 340 }}
            showSearch
            optionFilterProp="label"
            options={orders.map((o) => ({
              value: o.id,
              label: `${o.orderNo} · ${o.supplierName || '未填供应商'} · ${
                PURCHASE_STATUS_META[o.status]?.label ?? o.status
              }`,
            }))}
          />
          <Button
            type="primary"
            disabled={!orderId}
            loading={previewQuery.isFetching}
            onClick={() => {
              setQtyMap({});
              setPreviewOrderId(orderId);
            }}
          >
            加载价签
          </Button>
          <span>打印机：</span>
          <Input
            value={printer}
            onChange={(e) => setPrinter(e.target.value)}
            style={{ width: 200 }}
          />
        </Space>
      </Card>

      {previewQuery.data ? (
        <Card
          title={`价签预览（${items.length} 个 SKU · 共 ${printable.reduce((s, p) => s + p.quantity, 0)} 张）`}
          extra={
            <Space>
              <Button loading={recordPrint.isPending} onClick={handleRecordPrint}>
                记录打印
              </Button>
              <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
                浏览器打印
              </Button>
            </Space>
          }
        >
          {items.length === 0 ? (
            <Typography.Text type="secondary">该采购单暂无可打印的 SKU</Typography.Text>
          ) : (
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <Space direction="vertical" style={{ width: '100%' }}>
                {items.map((item) => (
                  <Space key={item.skuId} wrap>
                    <span style={{ width: 240, display: 'inline-block' }}>
                      {item.styleNo} · {item.productName} {item.color}/{item.size}
                    </span>
                    <Tag color={item.priced ? 'green' : 'orange'}>
                      {item.priced ? fmtMoney(item.priceFen) : '未定价'}
                    </Tag>
                    <span>在库 {item.stockQuantity}</span>
                    <span>打印张数：</span>
                    <InputNumber
                      min={0}
                      value={quantityOf(item)}
                      onChange={(v) => setQtyMap((prev) => ({ ...prev, [item.skuId]: v ?? 0 }))}
                      style={{ width: 90 }}
                    />
                  </Space>
                ))}
              </Space>
              <div className="label-sheet" style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                {printable.map(({ item, quantity }) => (
                  <LabelCard key={item.skuId} item={item} quantity={quantity} />
                ))}
              </div>
            </Space>
          )}
        </Card>
      ) : null}
    </Space>
  );
}
