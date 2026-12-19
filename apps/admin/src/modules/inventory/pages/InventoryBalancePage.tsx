import { useState } from 'react';
import { App as AntApp, Button, Modal, Space, Typography, Upload } from 'antd';
import { InboxOutlined, UploadOutlined } from '@ant-design/icons';
import { useInvalidate } from '@refinedev/core';
import type { ColumnType } from 'antd/es/table';
import { StandardListPage } from '../../../shared/components/StandardListPage';

type InventoryBalanceRow = {
  id: string;
  quantity: number;
  updatedAt: string;
  location: { id: string; name: string; type: string };
  sku: {
    id: string;
    skuCode: string;
    color: string;
    size: string;
    costFen: number;
    priceFen: number | null;
    isPlaceholder: boolean;
    product: { id: string; name: string; styleNo: string | null; priceFen: number };
  };
};

const fmtMoney = (fen?: number | null) =>
  fen === null || fen === undefined ? '-' : `¥${(fen / 100).toFixed(2)}`;
const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

const columns: ColumnType<InventoryBalanceRow>[] = [
  {
    title: '库位',
    key: 'location',
    width: 130,
    render: (_v, r) => (
      <span>
        {r.location?.name}
        {r.location?.type === 'WAREHOUSE' && r.location?.name !== '总仓' ? (
          <Typography.Text type="secondary">（总仓）</Typography.Text>
        ) : null}
      </span>
    ),
  },
  {
    title: '款号 / 品名',
    key: 'product',
    render: (_v, r) => (
      <span>
        {r.sku?.product?.styleNo ? `${r.sku.product.styleNo} · ` : ''}
        {r.sku?.product?.name}
      </span>
    ),
  },
  {
    title: '吊牌码',
    key: 'skuCode',
    width: 160,
    render: (_v, r) => (r.sku?.isPlaceholder ? '（存量商品）' : r.sku?.skuCode),
  },
  {
    title: '颜色 / 尺码',
    key: 'spec',
    width: 130,
    render: (_v, r) => (r.sku?.isPlaceholder ? '-' : `${r.sku?.color} / ${r.sku?.size}`),
  },
  {
    title: '数量',
    dataIndex: 'quantity',
    key: 'quantity',
    width: 90,
    render: (v: number) => <strong>{v}</strong>,
  },
  {
    title: '成本',
    key: 'cost',
    width: 100,
    render: (_v, r) => fmtMoney(r.sku?.costFen),
  },
  {
    title: '零售价',
    key: 'price',
    width: 100,
    render: (_v, r) => fmtMoney(r.sku?.priceFen ?? r.sku?.product?.priceFen),
  },
  {
    title: '更新时间',
    dataIndex: 'updatedAt',
    key: 'updatedAt',
    width: 170,
    render: fmtTime,
  },
];

export function InventoryBalancePage() {
  const { message } = AntApp.useApp();
  const invalidate = useInvalidate();
  const [importOpen, setImportOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [report, setReport] = useState<{
    rowCount: number;
    productCount: number;
    skuCount: number;
    batchId: string;
  } | null>(null);

  async function handleImport(file: File) {
    if (uploading) return false;
    setUploading(true);
    setReport(null);
    try {
      const accessToken = localStorage.getItem('accessToken');
      if (!accessToken) throw new Error('登录已失效，请重新登录');
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/retail/inventory/import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: formData,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) {
        const errors = json?.errors as { row: number; message: string }[] | undefined;
        const detail = errors?.length ? `：第 ${errors.map((e) => e.row).join('、')} 行有误` : '';
        throw new Error((json?.message || `导入失败: HTTP ${res.status}`) + detail);
      }
      setReport(json.data);
      message.success('导入完成');
      invalidate({ resource: 'inventory', invalidates: ['list'] });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '导入失败');
    } finally {
      setUploading(false);
    }
    return false;
  }

  return (
    <>
      <StandardListPage<InventoryBalanceRow>
        resource="inventory"
        title="库存余额"
        meta={{ method: 'balances' }}
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'search', placeholder: '款号 / 品名 / 吊牌码 / 条码' }]}
        specialActions={
          <Button icon={<UploadOutlined />} onClick={() => setImportOpen(true)}>
            期初导入
          </Button>
        }
      />

      <Modal
        title="期初导入（CSV / XLSX）"
        open={importOpen}
        onCancel={() => setImportOpen(false)}
        footer={null}
        destroyOnClose
      >
        <Typography.Paragraph type="secondary">
          列：款号、品名、颜色、尺码、吊牌码、供应商条码、成本(元)、零售价(元)、总仓数量。
          同一文件重复上传不会重复入库；任一行有误整批拒绝。
        </Typography.Paragraph>
        <Upload.Dragger
          accept=".csv,.xlsx"
          multiple={false}
          showUploadList={false}
          beforeUpload={(file) => handleImport(file as File)}
          disabled={uploading}
        >
          <p className="ant-upload-drag-icon">
            <InboxOutlined />
          </p>
          <p className="ant-upload-text">{uploading ? '正在导入…' : '点击或拖拽文件到此处'}</p>
        </Upload.Dragger>
        {report ? (
          <Space direction="vertical" className="mt-4">
            <Typography.Text>
              导入 {report.rowCount} 行，新建/更新 {report.productCount} 款、{report.skuCount} 个
              SKU
            </Typography.Text>
            <Typography.Text type="secondary">批次：{report.batchId.slice(0, 16)}…</Typography.Text>
          </Space>
        ) : null}
      </Modal>
    </>
  );
}
