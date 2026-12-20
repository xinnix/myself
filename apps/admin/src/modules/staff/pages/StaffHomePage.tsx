import { useCallback, useEffect, useState } from 'react';
import {
  App as AntApp,
  Button,
  Card,
  Descriptions,
  Image,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { useNavigate } from 'react-router-dom';
import { fmtMoney } from '../../purchase/utils';
import { getStaffToken, setStaffToken, staffRequest } from '../api';

type StaffMe = {
  employeeId: string;
  name: string;
  title: string | null;
  storeId: string | null;
  store: { id: string; name: string; type: string; status: string } | null;
};

type SkuInfo = {
  id: string;
  productId: string;
  skuCode: string;
  productName: string;
  styleNo: string | null;
  color: string;
  size: string;
  priceFen: number;
  storeQuantity: number;
};

type CartLine = SkuInfo & { quantity: number };

type OrderRow = {
  id: string;
  orderNo: string;
  status: string;
  totalAmountFen: number;
  offlinePaymentMethod: string | null;
  offlineReceivedAmountFen: number | null;
  salesEmployee: { id: string; name: string } | null;
  items: Array<{
    id: string;
    quantity: number;
    unitPriceFen: number;
    productName?: string;
    product: { name: string };
    sku: { skuCode: string; color: string; size: string } | null;
  }>;
  createdAt: string;
};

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
  fromLocation: { id: string; name: string };
  toLocation: { id: string; name: string };
  items: TransferItem[];
  createdAt: string;
};

const TRY_ON_FIT_OPTIONS = [
  { value: 'TOO_LARGE', label: '偏大' },
  { value: 'EXACT', label: '合适' },
  { value: 'TOO_SMALL', label: '偏小' },
];

const TRY_ON_FIT_LABEL: Record<string, string> = {
  TOO_LARGE: '偏大',
  EXACT: '合适',
  TOO_SMALL: '偏小',
};

const FOLLOW_UP_STATUS: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待回访', color: 'orange' },
  DONE: { label: '已回访', color: 'green' },
  DISMISSED: { label: '已忽略', color: 'default' },
};

type TryOnRow = {
  id: string;
  skuCode: string;
  productName: string;
  color: string;
  size: string;
  fit: string;
  note: string | null;
  customerName: string | null;
  createdAt: string;
  employee: { id: string; name: string } | null;
  user: {
    id: string;
    nickname: string | null;
    username: string | null;
    phone: string | null;
  } | null;
  contact: { id: string; nickname: string | null; phone: string | null } | null;
};

type FollowUpRow = {
  id: string;
  orderNo: string;
  title: string;
  status: string;
  dueAt: string;
  doneAt: string | null;
  payload: { productName?: string | null } | null;
  order: {
    id: string;
    orderNo: string;
    totalAmountFen: number;
    status: string;
    user: {
      id: string;
      nickname: string | null;
      username: string | null;
      phone: string | null;
    } | null;
    items: Array<{
      quantity: number;
      product: { name: string; styleNo: string | null };
      sku: { skuCode: string; color: string; size: string } | null;
    }>;
  } | null;
};

const ORDER_STATUS: Record<string, { label: string; color: string }> = {
  PENDING: { label: '待支付', color: 'orange' },
  PAID: { label: '已支付', color: 'green' },
  COMPLETED: { label: '已交付', color: 'default' },
  CANCELLED: { label: '已取消', color: 'red' },
  REFUNDED: { label: '已退款', color: 'red' },
};

const TRANSFER_STATUS: Record<string, { label: string; color: string }> = {
  DRAFT: { label: '草稿', color: 'default' },
  PICKING: { label: '拣货中', color: 'processing' },
  SHIPPED: { label: '已发货（在途）', color: 'blue' },
  RECEIVED: { label: '已收货', color: 'green' },
  CLOSED: { label: '已结案', color: 'default' },
  CANCELLED: { label: '已取消', color: 'red' },
};

export function StaffHomePage() {
  const { message } = AntApp.useApp();
  const navigate = useNavigate();
  const [me, setMe] = useState<StaffMe | null>(null);
  const [tab, setTab] = useState('sale');

  const [skuInput, setSkuInput] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [qrResult, setQrResult] = useState<{
    orderNo: string;
    base64: string | null;
    error: string | null;
  } | null>(null);

  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [pickCode, setPickCode] = useState<Record<string, string>>({});
  const [receiveInput, setReceiveInput] = useState<
    Record<string, { receivedQty: number; differenceReason: string }>
  >({});

  const [tryOns, setTryOns] = useState<TryOnRow[]>([]);
  const [tryOnSkuCode, setTryOnSkuCode] = useState('');
  const [tryOnFit, setTryOnFit] = useState('EXACT');
  const [tryOnNote, setTryOnNote] = useState('');
  const [tryOnOrderId, setTryOnOrderId] = useState<string | undefined>(undefined);
  const [tryOnCustomerName, setTryOnCustomerName] = useState('');
  const [submittingTryOn, setSubmittingTryOn] = useState(false);

  const [followUps, setFollowUps] = useState<FollowUpRow[]>([]);

  const [perf, setPerf] = useState<{
    totals: { orderCount: number; quantity: number; amountFen: number };
    rows: Array<{
      date: string;
      storeId: string | null;
      storeName: string;
      orderCount: number;
      quantity: number;
      amountFen: number;
    }>;
  } | null>(null);

  const logout = useCallback(() => {
    setStaffToken(null);
    navigate('/staff/login', { replace: true });
  }, [navigate]);

  const handleError = useCallback(
    (err: unknown) => {
      if (!getStaffToken()) return logout();
      message.error(err instanceof Error ? err.message : '操作失败');
    },
    [logout, message],
  );

  const loadMe = useCallback(async () => {
    if (!getStaffToken()) return navigate('/staff/login', { replace: true });
    try {
      setMe(await staffRequest<StaffMe>('/me'));
    } catch {
      logout();
    }
  }, [logout, navigate]);

  const loadOrders = useCallback(async () => {
    try {
      setOrders(await staffRequest<OrderRow[]>('/orders'));
    } catch (err) {
      handleError(err);
    }
  }, [handleError]);

  const loadTransfers = useCallback(async () => {
    try {
      setTransfers(await staffRequest<TransferRow[]>('/transfers'));
    } catch (err) {
      handleError(err);
    }
  }, [handleError]);

  const loadTryOns = useCallback(async () => {
    try {
      setTryOns(await staffRequest<TryOnRow[]>('/try-ons'));
    } catch (err) {
      handleError(err);
    }
  }, [handleError]);

  const loadFollowUps = useCallback(async () => {
    try {
      setFollowUps(await staffRequest<FollowUpRow[]>('/followups'));
    } catch (err) {
      handleError(err);
    }
  }, [handleError]);

  const loadPerf = useCallback(async () => {
    try {
      setPerf(await staffRequest('/performance/today'));
    } catch (err) {
      handleError(err);
    }
  }, [handleError]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  useEffect(() => {
    if (!me) return;
    if (tab === 'orders') void loadOrders();
    if (tab === 'transfers') void loadTransfers();
    if (tab === 'performance') void loadPerf();
    if (tab === 'tryons') {
      void loadTryOns();
      void loadOrders();
    }
    if (tab === 'followups') void loadFollowUps();
  }, [tab, me, loadOrders, loadTransfers, loadPerf, loadTryOns, loadFollowUps]);

  const isWarehouse = me?.store?.type === 'WAREHOUSE';
  const isShop = me?.store?.type === 'SHOP';

  async function addSku() {
    const code = skuInput.trim();
    if (!code) return;
    try {
      const sku = await staffRequest<SkuInfo>(`/sku/${encodeURIComponent(code)}`);
      setCart((prev) => {
        const hit = prev.find((l) => l.id === sku.id);
        if (hit) {
          return prev.map((l) => (l.id === sku.id ? { ...l, quantity: l.quantity + 1 } : l));
        }
        return [...prev, { ...sku, quantity: 1 }];
      });
      setSkuInput('');
    } catch (err) {
      handleError(err);
    }
  }

  async function submitOrder() {
    if (!cart.length) return message.warning('请先扫码添加商品');
    setSubmitting(true);
    try {
      const order = await staffRequest<OrderRow>('/orders', {
        method: 'POST',
        body: { items: cart.map((l) => ({ skuCode: l.skuCode, quantity: l.quantity })) },
      });
      message.success(`开单成功：${order.orderNo}`);
      setCart([]);
      setTab('orders');
      void loadOrders();
    } catch (err) {
      handleError(err);
    } finally {
      setSubmitting(false);
    }
  }

  async function orderAction(
    id: string,
    action: 'offline-pay' | 'deliver' | 'cancel',
    body?: unknown,
  ) {
    try {
      await staffRequest(`/orders/${id}/${action}`, { method: 'POST', body });
      message.success('操作成功');
      await loadOrders();
    } catch (err) {
      handleError(err);
    }
  }

  async function showClaimQr(order: OrderRow) {
    try {
      const res = await staffRequest<{
        base64: string | null;
        scene: string;
        error: string | null;
      }>(`/orders/${order.id}/claim-qr`, { method: 'POST' });
      setQrResult({ orderNo: order.orderNo, base64: res.base64, error: res.error });
    } catch (err) {
      handleError(err);
    }
  }

  async function transferAction(id: string, action: string, body?: unknown) {
    try {
      await staffRequest(`/transfers/${id}/${action}`, { method: 'POST', body });
      message.success('操作成功');
      await loadTransfers();
    } catch (err) {
      handleError(err);
    }
  }

  async function receiveTransfer(t: TransferRow) {
    const items = t.items.map((i) => {
      const cur = receiveInput[i.id];
      return {
        itemId: i.id,
        receivedQty: cur ? cur.receivedQty : i.shippedQty,
        differenceReason: cur?.differenceReason?.trim() || undefined,
      };
    });
    await transferAction(t.id, 'receive', { items });
  }

  async function submitTryOn() {
    const skuCode = tryOnSkuCode.trim();
    if (!skuCode) return message.warning('请输入或扫描吊牌码');
    setSubmittingTryOn(true);
    try {
      const res = await staffRequest<{ memoryWritten: boolean }>('/try-ons', {
        method: 'POST',
        body: {
          skuCode,
          fit: tryOnFit,
          note: tryOnNote.trim() || undefined,
          orderId: tryOnOrderId || undefined,
          customerName: tryOnCustomerName.trim() || undefined,
        },
      });
      message.success(res.memoryWritten ? '已记录，并写入顾客档案' : '已记录试穿反馈');
      setTryOnSkuCode('');
      setTryOnNote('');
      setTryOnCustomerName('');
      setTryOnOrderId(undefined);
      await loadTryOns();
    } catch (err) {
      handleError(err);
    } finally {
      setSubmittingTryOn(false);
    }
  }

  async function handleFollowUp(id: string, action: 'sent' | 'dismissed') {
    try {
      await staffRequest(`/followups/${id}/complete`, { method: 'POST', body: { action } });
      message.success(action === 'sent' ? '已标记为已回访' : '已忽略');
      await loadFollowUps();
    } catch (err) {
      handleError(err);
    }
  }

  if (!me) {
    return <div style={{ padding: 40, textAlign: 'center' }}>加载中…</div>;
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f5', paddingBottom: 24 }}>
      <div
        style={{
          background: '#fff',
          padding: '12px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          position: 'sticky',
          top: 0,
          zIndex: 10,
        }}
      >
        <div>
          <Typography.Text strong>{me.name}</Typography.Text>{' '}
          <Typography.Text type="secondary">
            {me.store ? `${me.store.name}${isWarehouse ? '（总仓）' : ''}` : '未分配门店'}
          </Typography.Text>
        </div>
        <Button size="small" onClick={logout}>
          退出
        </Button>
      </div>

      <div style={{ maxWidth: 720, margin: '0 auto', padding: 12 }}>
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            {
              key: 'sale',
              label: '扫码开单',
              children: isShop ? (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  <Space.Compact style={{ width: '100%' }}>
                    <Input
                      size="large"
                      placeholder="扫吊牌码 / 输入 SKU 码"
                      value={skuInput}
                      onChange={(e) => setSkuInput(e.target.value)}
                      onPressEnter={() => void addSku()}
                    />
                    <Button size="large" type="primary" onClick={() => void addSku()}>
                      添加
                    </Button>
                  </Space.Compact>
                  {cart.map((line) => (
                    <Card key={line.id} size="small">
                      <Space direction="vertical" style={{ width: '100%' }}>
                        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                          <div>
                            <Typography.Text strong>{line.productName}</Typography.Text>
                            <div>
                              <Typography.Text type="secondary">
                                {line.skuCode} {line.color}/{line.size}
                              </Typography.Text>
                            </div>
                          </div>
                          <Typography.Text strong>{fmtMoney(line.priceFen)}</Typography.Text>
                        </Space>
                        <Space>
                          <Typography.Text type="secondary">
                            本店库存 {line.storeQuantity}
                          </Typography.Text>
                          <Button
                            size="small"
                            onClick={() =>
                              setCart((prev) =>
                                prev
                                  .map((l) =>
                                    l.id === line.id ? { ...l, quantity: l.quantity - 1 } : l,
                                  )
                                  .filter((l) => l.quantity > 0),
                              )
                            }
                          >
                            -
                          </Button>
                          <span>{line.quantity}</span>
                          <Button
                            size="small"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((l) =>
                                  l.id === line.id ? { ...l, quantity: l.quantity + 1 } : l,
                                ),
                              )
                            }
                          >
                            +
                          </Button>
                        </Space>
                      </Space>
                    </Card>
                  ))}
                  <Button
                    type="primary"
                    size="large"
                    block
                    loading={submitting}
                    disabled={!cart.length}
                    onClick={() => void submitOrder()}
                  >
                    开单（合计 {fmtMoney(cart.reduce((s, l) => s + l.priceFen * l.quantity, 0))}）
                  </Button>
                </Space>
              ) : (
                <Typography.Text type="secondary">
                  只有门店员工可以开单，请先在管理后台分配门店。
                </Typography.Text>
              ),
            },
            {
              key: 'orders',
              label: isShop ? '本店订单' : '订单',
              children: isShop ? (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  {orders.length === 0 && (
                    <Typography.Text type="secondary">暂无订单</Typography.Text>
                  )}
                  {orders.map((o) => {
                    const st = ORDER_STATUS[o.status] ?? { label: o.status, color: 'default' };
                    return (
                      <Card
                        key={o.id}
                        size="small"
                        title={
                          <Space wrap>
                            <span>{o.orderNo}</span>
                            <Tag color={st.color}>{st.label}</Tag>
                          </Space>
                        }
                        extra={
                          <Typography.Text strong>{fmtMoney(o.totalAmountFen)}</Typography.Text>
                        }
                      >
                        <Space direction="vertical" style={{ width: '100%' }} size="small">
                          {o.items.map((i) => (
                            <div key={i.id}>
                              {i.product.name}
                              {i.sku ? ` ${i.sku.color}/${i.sku.size}（${i.sku.skuCode}）` : ''} ×
                              {i.quantity}
                            </div>
                          ))}
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            开单员工：{o.salesEmployee?.name ?? '-'}
                            {o.offlinePaymentMethod
                              ? ` · 收款：${o.offlinePaymentMethod === 'CASH' ? '现金' : '支付宝'} ${fmtMoney(o.offlineReceivedAmountFen ?? o.totalAmountFen)}`
                              : ''}
                          </Typography.Text>
                          <Space wrap>
                            {o.status === 'PENDING' && (
                              <>
                                <Popconfirm
                                  title={`确认已收现金 ${fmtMoney(o.totalAmountFen)}？`}
                                  onConfirm={() =>
                                    void orderAction(o.id, 'offline-pay', {
                                      method: 'CASH',
                                      receivedAmountFen: o.totalAmountFen,
                                    })
                                  }
                                >
                                  <Button type="primary" size="small">
                                    现金收款
                                  </Button>
                                </Popconfirm>
                                <Popconfirm
                                  title={`确认已收支付宝 ${fmtMoney(o.totalAmountFen)}？`}
                                  onConfirm={() =>
                                    void orderAction(o.id, 'offline-pay', {
                                      method: 'ALIPAY',
                                      receivedAmountFen: o.totalAmountFen,
                                    })
                                  }
                                >
                                  <Button type="primary" ghost size="small">
                                    支付宝收款
                                  </Button>
                                </Popconfirm>
                                <Popconfirm
                                  title="确认取消该订单？库存将自动回补本店。"
                                  onConfirm={() =>
                                    void orderAction(o.id, 'cancel', { reason: '店员取消' })
                                  }
                                >
                                  <Button danger size="small">
                                    取消
                                  </Button>
                                </Popconfirm>
                              </>
                            )}
                            {o.status === 'PAID' && (
                              <Popconfirm
                                title="确认已把商品交付给顾客？"
                                onConfirm={() => void orderAction(o.id, 'deliver')}
                              >
                                <Button type="primary" size="small">
                                  确认交付
                                </Button>
                              </Popconfirm>
                            )}
                            {o.status === 'PENDING' && (
                              <Button size="small" onClick={() => void showClaimQr(o)}>
                                顾客领取码
                              </Button>
                            )}
                          </Space>
                        </Space>
                      </Card>
                    );
                  })}
                </Space>
              ) : (
                <Typography.Text type="secondary">订单操作仅门店员工可用。</Typography.Text>
              ),
            },
            {
              key: 'transfers',
              label: isWarehouse ? '调拨发货' : '门店收货',
              children: (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  {transfers.length === 0 && (
                    <Typography.Text type="secondary">暂无调拨单</Typography.Text>
                  )}
                  {transfers.map((t) => {
                    const st = TRANSFER_STATUS[t.status] ?? { label: t.status, color: 'default' };
                    const editable = t.status === 'DRAFT' || t.status === 'PICKING';
                    return (
                      <Card
                        key={t.id}
                        size="small"
                        title={
                          <Space wrap>
                            <span>{t.transferNo}</span>
                            <Tag color={st.color}>{st.label}</Tag>
                          </Space>
                        }
                      >
                        <Space direction="vertical" style={{ width: '100%' }} size="small">
                          <Typography.Text>
                            {t.fromLocation.name} → {t.toLocation.name}
                          </Typography.Text>
                          {isWarehouse && editable && (
                            <Space.Compact style={{ width: '100%' }}>
                              <Input
                                placeholder="扫吊牌码拣货 +1"
                                value={pickCode[t.id] ?? ''}
                                onChange={(e) =>
                                  setPickCode((p) => ({ ...p, [t.id]: e.target.value }))
                                }
                                onPressEnter={() => {
                                  const code = (pickCode[t.id] ?? '').trim();
                                  if (!code) return;
                                  void transferAction(t.id, 'pick', {
                                    skuCode: code,
                                    delta: 1,
                                  }).then(() => setPickCode((p) => ({ ...p, [t.id]: '' })));
                                }}
                              />
                              <Button
                                onClick={() => {
                                  const code = (pickCode[t.id] ?? '').trim();
                                  if (code)
                                    void transferAction(t.id, 'pick', { skuCode: code, delta: 1 });
                                }}
                              >
                                扫码 +1
                              </Button>
                            </Space.Compact>
                          )}
                          <Table<TransferItem>
                            size="small"
                            rowKey="id"
                            pagination={false}
                            dataSource={t.items}
                            scroll={{ x: 520 }}
                            columns={[
                              { title: '吊牌码', dataIndex: 'skuCode', width: 130 },
                              {
                                title: '品名/色码',
                                key: 'p',
                                render: (_v, r) => `${r.productName} ${r.color}/${r.size}`,
                              },
                              { title: '计划', dataIndex: 'plannedQty', width: 50 },
                              { title: '已拣', dataIndex: 'pickedQty', width: 50 },
                              { title: '实发', dataIndex: 'shippedQty', width: 50 },
                              ...(t.status === 'SHIPPED' && isShop
                                ? [
                                    {
                                      title: '实收',
                                      key: 'recv',
                                      width: 90,
                                      render: (_v: unknown, r: TransferItem) => {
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
                                              setReceiveInput((p) => ({
                                                ...p,
                                                [r.id]: { ...cur, receivedQty: Number(v ?? 0) },
                                              }))
                                            }
                                          />
                                        );
                                      },
                                    },
                                    {
                                      title: '差异原因',
                                      key: 'reason',
                                      width: 140,
                                      render: (_v: unknown, r: TransferItem) => {
                                        const cur = receiveInput[r.id] ?? {
                                          receivedQty: r.shippedQty,
                                          differenceReason: '',
                                        };
                                        if (r.shippedQty - cur.receivedQty <= 0) return '-';
                                        return (
                                          <Input
                                            size="small"
                                            placeholder="必填"
                                            value={cur.differenceReason}
                                            onChange={(e) =>
                                              setReceiveInput((p) => ({
                                                ...p,
                                                [r.id]: {
                                                  ...cur,
                                                  differenceReason: e.target.value,
                                                },
                                              }))
                                            }
                                          />
                                        );
                                      },
                                    },
                                  ]
                                : []),
                            ]}
                          />
                          {isWarehouse && editable && (
                            <Space wrap>
                              <Button onClick={() => void transferAction(t.id, 'pick-all')}>
                                一键拣齐
                              </Button>
                              <Popconfirm
                                title="确认发货？扣减总仓库存，门店在途。"
                                onConfirm={() => void transferAction(t.id, 'ship')}
                              >
                                <Button type="primary">发货</Button>
                              </Popconfirm>
                            </Space>
                          )}
                          {isShop && t.status === 'SHIPPED' && (
                            <Button type="primary" onClick={() => void receiveTransfer(t)}>
                              确认收货
                            </Button>
                          )}
                        </Space>
                      </Card>
                    );
                  })}
                </Space>
              ),
            },
            {
              key: 'tryons',
              label: '试穿反馈',
              children: (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  <Card size="small" title="记录试穿">
                    <Space direction="vertical" size="small" style={{ width: '100%' }}>
                      <Input
                        placeholder="扫吊牌码 / 输入 SKU 码"
                        value={tryOnSkuCode}
                        onChange={(e) => setTryOnSkuCode(e.target.value)}
                      />
                      <Space wrap style={{ width: '100%' }}>
                        <Select
                          style={{ width: 110 }}
                          value={tryOnFit}
                          options={TRY_ON_FIT_OPTIONS}
                          onChange={setTryOnFit}
                        />
                        <Input
                          style={{ width: 140 }}
                          placeholder="顾客称呼（选填）"
                          value={tryOnCustomerName}
                          onChange={(e) => setTryOnCustomerName(e.target.value)}
                        />
                      </Space>
                      <Select
                        style={{ width: '100%' }}
                        allowClear
                        placeholder="关联本店订单（选填，带出顾客身份）"
                        value={tryOnOrderId}
                        onChange={setTryOnOrderId}
                        options={orders.map((o) => ({
                          value: o.id,
                          label: `${o.orderNo} · ${fmtMoney(o.totalAmountFen)}`,
                        }))}
                      />
                      <Input.TextArea
                        rows={2}
                        placeholder="备注（如：平时穿 M，这件肩宽略大）"
                        value={tryOnNote}
                        onChange={(e) => setTryOnNote(e.target.value)}
                      />
                      <Button
                        type="primary"
                        block
                        loading={submittingTryOn}
                        onClick={() => void submitTryOn()}
                      >
                        保存试穿反馈
                      </Button>
                    </Space>
                  </Card>
                  {tryOns.length === 0 && (
                    <Typography.Text type="secondary">本店暂无试穿记录</Typography.Text>
                  )}
                  {tryOns.map((t) => {
                    const name =
                      t.user?.nickname ||
                      t.user?.username ||
                      t.contact?.nickname ||
                      t.customerName ||
                      '散客';
                    return (
                      <Card key={t.id} size="small">
                        <Space direction="vertical" size={2} style={{ width: '100%' }}>
                          <Space wrap>
                            <Typography.Text strong>{t.productName}</Typography.Text>
                            <Tag>{TRY_ON_FIT_LABEL[t.fit] ?? t.fit}</Tag>
                            <Tag color="blue">
                              {t.color}/{t.size}
                            </Tag>
                          </Space>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            {t.skuCode} · {name} · {t.employee?.name ?? '-'} ·{' '}
                            {new Date(t.createdAt).toLocaleString()}
                          </Typography.Text>
                          {t.note && <Typography.Text>{t.note}</Typography.Text>}
                        </Space>
                      </Card>
                    );
                  })}
                </Space>
              ),
            },
            {
              key: 'followups',
              label: '回访任务',
              children: (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  {followUps.length === 0 && (
                    <Typography.Text type="secondary">暂无回访任务</Typography.Text>
                  )}
                  {followUps.map((f) => {
                    const st = FOLLOW_UP_STATUS[f.status] ?? { label: f.status, color: 'default' };
                    const customer =
                      f.order?.user?.nickname ||
                      f.order?.user?.username ||
                      f.order?.user?.phone ||
                      '未绑定账号顾客';
                    const overdue =
                      f.status === 'PENDING' && new Date(f.dueAt).getTime() <= Date.now();
                    return (
                      <Card
                        key={f.id}
                        size="small"
                        title={
                          <Space wrap>
                            <Tag color={st.color}>{st.label}</Tag>
                            {overdue && <Tag color="red">已到期</Tag>}
                          </Space>
                        }
                        extra={
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            到期 {new Date(f.dueAt).toLocaleString()}
                          </Typography.Text>
                        }
                      >
                        <Space direction="vertical" size="small" style={{ width: '100%' }}>
                          <Typography.Text strong>{f.title}</Typography.Text>
                          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                            订单 {f.orderNo} · {customer}
                            {f.order ? ` · ${fmtMoney(f.order.totalAmountFen)}` : ''}
                          </Typography.Text>
                          {f.order?.items?.length ? (
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {f.order.items
                                .map(
                                  (i) =>
                                    `${i.product.name}${i.sku ? ` ${i.sku.color}/${i.sku.size}` : ''} ×${i.quantity}`,
                                )
                                .join('、')}
                            </Typography.Text>
                          ) : null}
                          {f.status === 'PENDING' && (
                            <Space wrap>
                              <Popconfirm
                                title="确认已亲自联系顾客完成回访？（系统不自动发送消息）"
                                onConfirm={() => void handleFollowUp(f.id, 'sent')}
                              >
                                <Button type="primary" size="small">
                                  已完成回访
                                </Button>
                              </Popconfirm>
                              <Popconfirm
                                title="忽略这条回访任务？"
                                onConfirm={() => void handleFollowUp(f.id, 'dismissed')}
                              >
                                <Button size="small">忽略</Button>
                              </Popconfirm>
                            </Space>
                          )}
                          {f.doneAt && (
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              处理时间：{new Date(f.doneAt).toLocaleString()}
                            </Typography.Text>
                          )}
                        </Space>
                      </Card>
                    );
                  })}
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    发给顾客的消息由你本人确认后发送，系统只生成待办与话术草稿。
                  </Typography.Text>
                </Space>
              ),
            },
            {
              key: 'performance',
              label: '今日业绩',
              children: perf ? (
                <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                  <Card size="small">
                    <Descriptions column={3} size="small">
                      <Descriptions.Item label="订单数">{perf.totals.orderCount}</Descriptions.Item>
                      <Descriptions.Item label="件数">{perf.totals.quantity}</Descriptions.Item>
                      <Descriptions.Item label="销售额">
                        {fmtMoney(perf.totals.amountFen)}
                      </Descriptions.Item>
                    </Descriptions>
                  </Card>
                  {perf.rows.map((r) => (
                    <Card key={`${r.date}-${r.storeId}`} size="small">
                      {r.date} · {r.storeName} · {r.orderCount} 单 / {r.quantity} 件 /{' '}
                      {fmtMoney(r.amountFen)}
                    </Card>
                  ))}
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    业绩只认扫码开单的员工，已取消/待支付订单不计入。
                  </Typography.Text>
                </Space>
              ) : (
                <Typography.Text type="secondary">加载中…</Typography.Text>
              ),
            },
          ]}
        />
      </div>

      <Modal
        title="顾客扫码领取 / 支付"
        open={!!qrResult}
        onCancel={() => setQrResult(null)}
        footer={<Button onClick={() => setQrResult(null)}>关闭</Button>}
      >
        {qrResult && (
          <Space direction="vertical" style={{ width: '100%' }} align="center">
            <Typography.Text strong>订单号：{qrResult.orderNo}</Typography.Text>
            {qrResult.base64 ? (
              <Image src={`data:image/png;base64,${qrResult.base64}`} width={220} alt="小程序码" />
            ) : (
              <Typography.Text type="warning">
                小程序 AppID 尚未配置，暂无法生成小程序码；请向顾客报订单号 {qrResult.orderNo}，
                或直接使用现金 / 支付宝收款登记。
              </Typography.Text>
            )}
          </Space>
        )}
      </Modal>
    </div>
  );
}
