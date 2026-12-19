import { useEffect, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Input,
  InputNumber,
  Space,
  Spin,
  Typography,
  Upload,
} from 'antd';
import {
  ArrowLeftOutlined,
  CameraOutlined,
  DeleteOutlined,
  PlusOutlined,
  ScanOutlined,
} from '@ant-design/icons';
import { useNavigate, useParams } from 'react-router-dom';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { newKey } from '../utils';

type Flag = { code: string; message: string };
type EditorItem = { key: string; size: string; expectedQty: number };
type EditorLine = {
  key: string;
  styleNo: string;
  name: string;
  color: string;
  unitCostYuan: number | null;
  imageUrl: string;
  rawText: string;
  flags: Flag[];
  items: EditorItem[];
};

type OrderDetail = {
  id: string;
  orderNo: string;
  status: string;
  supplierName: string | null;
  receiptImageUrl: string | null;
  remark: string | null;
  flags?: Flag[];
  lines: Array<{
    styleNo: string;
    name: string;
    color: string;
    unitCostFen: number;
    imageUrl: string | null;
    rawText: string | null;
    flags?: Flag[];
    items: Array<{ size: string; expectedQty: number }>;
  }>;
};

type RecognitionResult = {
  supplierName?: string | null;
  flags: Flag[];
  lines: Array<{
    styleNo: string;
    name: string;
    color: string;
    unitCostFen?: number | null;
    rawText?: string | null;
    flags: Flag[];
    items: Array<{ size: string; expectedQty: number }>;
  }>;
};

function emptyLine(): EditorLine {
  return {
    key: newKey(),
    styleNo: '',
    name: '',
    color: '',
    unitCostYuan: null,
    imageUrl: '',
    rawText: '',
    flags: [],
    items: [{ key: newKey(), size: '', expectedQty: 1 }],
  };
}

async function uploadImage(file: File, type: string): Promise<string> {
  const accessToken = localStorage.getItem('accessToken');
  if (!accessToken) throw new Error('登录已失效，请重新登录');
  const formData = new FormData();
  formData.append('file', file);
  formData.append('type', type);
  const res = await fetch('/api/upload/image', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: formData,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.data?.url) {
    throw new Error(json?.message || `上传失败: HTTP ${res.status}`);
  }
  return json.data.url as string;
}

export function PurchaseOrderEditorPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const { message } = AntApp.useApp();
  const [supplierName, setSupplierName] = useState('');
  const [remark, setRemark] = useState('');
  const [receiptImageUrl, setReceiptImageUrl] = useState('');
  const [orderFlags, setOrderFlags] = useState<Flag[]>([]);
  const [lines, setLines] = useState<EditorLine[]>([emptyLine()]);
  const [recognizing, setRecognizing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [initialized, setInitialized] = useState(false);

  const detailQuery = useTrpcQuery<OrderDetail>(
    'purchase.get',
    { id },
    { enabled: isEdit && !initialized },
  );

  useEffect(() => {
    const order = detailQuery.data;
    if (!order || initialized) return;
    setSupplierName(order.supplierName ?? '');
    setRemark(order.remark ?? '');
    setReceiptImageUrl(order.receiptImageUrl ?? '');
    setOrderFlags(order.flags ?? []);
    setLines(
      order.lines.map((line) => ({
        key: newKey(),
        styleNo: line.styleNo,
        name: line.name,
        color: line.color,
        unitCostYuan: line.unitCostFen / 100,
        imageUrl: line.imageUrl ?? '',
        rawText: line.rawText ?? '',
        flags: line.flags ?? [],
        items: line.items.map((item) => ({
          key: newKey(),
          size: item.size,
          expectedQty: item.expectedQty,
        })),
      })),
    );
    setInitialized(true);
  }, [detailQuery.data, initialized]);

  const createMut = useTrpcMutation<{ id: string }>('purchase.create');
  const updateMut = useTrpcMutation<{ id: string }>('purchase.updateDraft');
  const submitMut = useTrpcMutation('purchase.submit');
  const recognizeMut = useTrpcMutation<RecognitionResult>('purchase.recognize');

  function updateLine(key: string, patch: Partial<EditorLine>) {
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function updateItem(lineKey: string, itemKey: string, patch: Partial<EditorItem>) {
    setLines((prev) =>
      prev.map((line) =>
        line.key === lineKey
          ? {
              ...line,
              items: line.items.map((item) =>
                item.key === itemKey ? { ...item, ...patch } : item,
              ),
            }
          : line,
      ),
    );
  }

  function addItem(lineKey: string) {
    setLines((prev) =>
      prev.map((line) =>
        line.key === lineKey
          ? { ...line, items: [...line.items, { key: newKey(), size: '', expectedQty: 1 }] }
          : line,
      ),
    );
  }

  function removeItem(lineKey: string, itemKey: string) {
    setLines((prev) =>
      prev.map((line) =>
        line.key === lineKey
          ? { ...line, items: line.items.filter((item) => item.key !== itemKey) }
          : line,
      ),
    );
  }

  async function handleReceiptUpload(file: File): Promise<boolean> {
    if (uploading) return false;
    setUploading(true);
    try {
      const url = await uploadImage(file, 'purchase-receipts');
      setReceiptImageUrl(url);
      message.success('采购单图片已上传');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '图片上传失败');
    } finally {
      setUploading(false);
    }
    return false;
  }

  async function handleLinePhoto(lineKey: string, file: File): Promise<boolean> {
    try {
      const url = await uploadImage(file, 'purchase-items');
      updateLine(lineKey, { imageUrl: url });
      message.success('实物照片已上传');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '图片上传失败');
    }
    return false;
  }

  async function handleRecognize() {
    if (!receiptImageUrl) {
      message.warning('请先上传采购单图片');
      return;
    }
    setRecognizing(true);
    try {
      const result = await recognizeMut.mutateAsync({ imageUrl: receiptImageUrl });
      if (result.supplierName) setSupplierName(result.supplierName);
      setOrderFlags(result.flags ?? []);
      setLines(
        result.lines.map((line) => ({
          key: newKey(),
          styleNo: line.styleNo ?? '',
          name: line.name ?? '',
          color: line.color ?? '',
          unitCostYuan: line.unitCostFen ? line.unitCostFen / 100 : null,
          imageUrl: '',
          rawText: line.rawText ?? '',
          flags: line.flags ?? [],
          items:
            line.items?.length > 0
              ? line.items.map((item) => ({
                  key: newKey(),
                  size: item.size,
                  expectedQty: item.expectedQty,
                }))
              : [{ key: newKey(), size: '', expectedQty: 1 }],
        })),
      );
      message.success('识别完成，请人工校对后再提交');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '识别失败，请手动录入');
    } finally {
      setRecognizing(false);
    }
  }

  function buildPayload() {
    return {
      supplierName: supplierName.trim() || null,
      receiptImageUrl: receiptImageUrl || null,
      remark: remark.trim() || null,
      flags: orderFlags,
      lines: lines.map((line) => ({
        styleNo: line.styleNo.trim(),
        name: line.name.trim(),
        color: line.color.trim(),
        unitCostFen: Math.round((line.unitCostYuan ?? 0) * 100),
        imageUrl: line.imageUrl || null,
        rawText: line.rawText || null,
        flags: line.flags,
        items: line.items.map((item) => ({
          size: item.size.trim(),
          expectedQty: item.expectedQty ?? 0,
        })),
      })),
    };
  }

  async function handleSave(submitAfter: boolean) {
    if (saving) return;
    if (!lines.length) {
      message.warning('请至少添加一条采购条目');
      return;
    }
    setSaving(true);
    let savedId = id;
    try {
      const payload = buildPayload();
      if (isEdit && id) {
        await updateMut.mutateAsync({ id, ...payload });
      } else {
        const created = await createMut.mutateAsync(payload);
        savedId = created.id;
      }
      if (submitAfter && savedId) {
        await submitMut.mutateAsync({ id: savedId });
        message.success('采购单已提交，款与 SKU 骨架已生成');
      } else {
        message.success('草稿已保存');
      }
      navigate(`/purchases/${savedId}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
      if (savedId && savedId !== id) navigate(`/purchases/${savedId}`);
    } finally {
      setSaving(false);
    }
  }

  if (isEdit && detailQuery.isLoading && !initialized) {
    return (
      <div style={{ padding: 48, textAlign: 'center' }}>
        <Spin />
      </div>
    );
  }

  const orderNo = detailQuery.data?.orderNo;
  const editable = !isEdit || detailQuery.data?.status === 'DRAFT';

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
        <Space>
          <Button icon={<ArrowLeftOutlined />} onClick={() => navigate(-1)}>
            返回
          </Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {isEdit ? `编辑采购单 ${orderNo ?? ''}` : '新建采购单'}
          </Typography.Title>
        </Space>
        {editable ? (
          <Space>
            <Button loading={saving} onClick={() => handleSave(false)}>
              保存草稿
            </Button>
            <Button type="primary" loading={saving} onClick={() => handleSave(true)}>
              保存并提交（建款）
            </Button>
          </Space>
        ) : (
          <Alert type="info" showIcon message="采购单已提交，不能在此编辑" />
        )}
      </Space>

      <Card title="采购单信息">
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Space wrap>
            <span>供应商：</span>
            <Input
              placeholder="供货商名称（选填）"
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              style={{ width: 280 }}
              disabled={!editable}
            />
            <Upload
              accept="image/*"
              showUploadList={false}
              beforeUpload={(file) => handleReceiptUpload(file as File)}
              disabled={uploading || !editable}
            >
              <Button icon={<CameraOutlined />} loading={uploading} disabled={!editable}>
                上传采购单原图
              </Button>
            </Upload>
            <Button
              icon={<ScanOutlined />}
              onClick={handleRecognize}
              loading={recognizing}
              disabled={!receiptImageUrl || !editable}
            >
              识别单据
            </Button>
          </Space>
          {receiptImageUrl ? (
            <img
              src={receiptImageUrl}
              alt="采购单原图"
              style={{ maxHeight: 220, maxWidth: '100%', objectFit: 'contain', borderRadius: 6 }}
            />
          ) : null}
          <Input.TextArea
            rows={2}
            placeholder="备注（选填）"
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
            disabled={!editable}
          />
          {orderFlags.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              message="单据级可疑项"
              description={orderFlags.map((f) => f.message).join('；')}
            />
          ) : null}
          <Typography.Text type="secondary">
            可手动逐条录入，或上传原图后点「识别单据」生成草稿再校对。提交时会按款号自动建款/SKU（补货挂到原款），
            未定价前不会出现在小程序。
          </Typography.Text>
        </Space>
      </Card>

      {lines.map((line, lineIndex) => (
        <Card
          key={line.key}
          title={`条目 ${lineIndex + 1}${line.styleNo ? ` · ${line.styleNo}` : ''}`}
          extra={
            editable ? (
              <Button
                danger
                size="small"
                icon={<DeleteOutlined />}
                onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                disabled={lines.length <= 1}
              >
                删除条目
              </Button>
            ) : null
          }
        >
          <Space direction="vertical" size="small" style={{ width: '100%' }}>
            {line.flags.length > 0 ? (
              <Alert
                type="warning"
                showIcon
                message={line.flags.map((f) => f.message).join('；')}
              />
            ) : null}
            <Space wrap>
              <span>款号：</span>
              <Input
                value={line.styleNo}
                onChange={(e) => updateLine(line.key, { styleNo: e.target.value })}
                style={{ width: 140 }}
                disabled={!editable}
              />
              <span>品名：</span>
              <Input
                value={line.name}
                onChange={(e) => updateLine(line.key, { name: e.target.value })}
                style={{ width: 180 }}
                disabled={!editable}
              />
              <span>颜色：</span>
              <Input
                value={line.color}
                onChange={(e) => updateLine(line.key, { color: e.target.value })}
                style={{ width: 110 }}
                disabled={!editable}
              />
              <span>单价（元）：</span>
              <InputNumber
                value={line.unitCostYuan}
                min={0}
                precision={2}
                onChange={(v) => updateLine(line.key, { unitCostYuan: v })}
                style={{ width: 110 }}
                disabled={!editable}
              />
              {editable ? (
                <Upload
                  accept="image/*"
                  showUploadList={false}
                  beforeUpload={(file) => handleLinePhoto(line.key, file as File)}
                >
                  <Button size="small" icon={<CameraOutlined />}>
                    {line.imageUrl ? '更换实物照片' : '拍实物照片'}
                  </Button>
                </Upload>
              ) : null}
            </Space>
            {line.imageUrl ? (
              <img
                src={line.imageUrl}
                alt="实物照片"
                style={{ height: 90, borderRadius: 4, objectFit: 'cover' }}
              />
            ) : null}
            {line.rawText ? (
              <Typography.Text type="secondary">识别原文：{line.rawText}</Typography.Text>
            ) : null}

            <Space direction="vertical" size={4} style={{ width: '100%' }}>
              {line.items.map((item) => (
                <Space key={item.key} wrap>
                  <Input
                    placeholder="尺码（如 M）"
                    value={item.size}
                    onChange={(e) => updateItem(line.key, item.key, { size: e.target.value })}
                    style={{ width: 120 }}
                    disabled={!editable}
                  />
                  <InputNumber
                    placeholder="数量"
                    min={0}
                    value={item.expectedQty}
                    onChange={(v) => updateItem(line.key, item.key, { expectedQty: v ?? 0 })}
                    style={{ width: 100 }}
                    disabled={!editable}
                  />
                  {editable ? (
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => removeItem(line.key, item.key)}
                      disabled={line.items.length <= 1}
                    />
                  ) : null}
                </Space>
              ))}
              {editable ? (
                <Button size="small" icon={<PlusOutlined />} onClick={() => addItem(line.key)}>
                  添加尺码（配码）
                </Button>
              ) : null}
            </Space>
          </Space>
        </Card>
      ))}

      {editable ? (
        <Button
          icon={<PlusOutlined />}
          onClick={() => setLines((prev) => [...prev, emptyLine()])}
          block
          type="dashed"
        >
          添加采购条目（款 × 色）
        </Button>
      ) : null}
    </Space>
  );
}
