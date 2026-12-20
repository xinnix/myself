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
import { fmtTime } from '../../purchase/utils';

type StocktakeItem = {
  id: string;
  skuId: string;
  skuCode: string;
  productName: string;
  color: string;
  size: string;
  systemQty: number;
  countedQty: number;
  diffQty: number;
  reason: string | null;
};

type StocktakeRow = {
  id: string;
  stocktakeNo: string;
  status: string;
  locationId: string;
  remark: string | null;
  operatorType: string | null;
  operatorId: string | null;
  createdAt: string;
  location: { id: string; name: string; type: string };
  items: StocktakeItem[];
};

type LocationOption = { id: string; name: string; type: string; status: string };

type CandidateRow = {
  skuId: string;
  skuCode: string;
  color: string;
  size: string;
  status: string;
  productName: string;
  styleNo: string | null;
  systemQty: number;
};

const columns: ColumnType<StocktakeRow>[] = [
  { title: '盘点单号', dataIndex: 'stocktakeNo', key: 'stocktakeNo', width: 170 },
  {
    title: '库位',
    key: 'location',
    width: 140,
    render: (_v, r) => `${r.location?.name}${r.location?.type === 'WAREHOUSE' ? '（总仓）' : ''}`,
  },
  {
    title: 'SKU 数',
    key: 'count',
    width: 80,
    render: (_v, r) => r.items?.length ?? 0,
  },
  {
    title: '盘盈 / 盘亏 / 无差异',
    key: 'diff',
    width: 180,
    render: (_v, r) => {
      const gain = (r.items ?? []).filter((i) => i.diffQty > 0).length;
      const loss = (r.items ?? []).filter((i) => i.diffQty < 0).length;
      const same = (r.items ?? []).filter((i) => i.diffQty === 0).length;
      return (
        <Space size={4}>
          {gain ? <Tag color="green">盘盈 {gain}</Tag> : null}
          {loss ? <Tag color="red">盘亏 {loss}</Tag> : null}
          {same ? <Tag>无差异 {same}</Tag> : null}
          {!gain && !loss && !same ? '-' : null}
        </Space>
      );
    },
  },
  { title: '备注', dataIndex: 'remark', key: 'remark', render: (v: string | null) => v || '-' },
  {
    title: '操作人',
    key: 'operator',
    width: 130,
    render: (_v, r) => `${r.operatorType === 'EMPLOYEE' ? '员工' : '管理员'} ${r.operatorId ?? ''}`,
  },
  { title: '盘点时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: fmtTime },
];

/** 新建盘点：选库位 → 展示候选 SKU 与当前系统数 → 填实点数与差异原因 → 过账写 ADJUST 流水 */
function CreateStocktakeModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { message } = AntApp.useApp();
  const [locationId, setLocationId] = useState<string>();
  const [search, setSearch] = useState('');
  const [counted, setCounted] = useState<Record<string, number | null>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [remark, setRemark] = useState('');
  const create = useTrpcMutation<{ id: string }>('inventory.createStocktake');

  const { data: locations = [] } = useTrpcQuery<LocationOption[]>(
    'inventory.locations',
    undefined,
    {
      enabled: open,
    },
  );
  const { data: candidates = [], isLoading } = useTrpcQuery<CandidateRow[]>(
    'inventory.stocktakeCandidates',
    { locationId, search: search.trim() || undefined, pageSize: 100 },
    { enabled: open && !!locationId },
  );

  const entries = Object.entries(counted).filter(([, v]) => v !== null && v !== undefined);

  async function submit() {
    if (!locationId) return message.warning('请选择盘点库位');
    if (!entries.length) return message.warning('请至少填写一个实点数量');
    try {
      await create.mutateAsync({
        locationId,
        remark: remark.trim() || undefined,
        items: entries.map(([skuId, v]) => ({
          skuId,
          countedQty: Number(v),
          reason: reasons[skuId]?.trim() || undefined,
        })),
      });
      message.success('盘点已过账，差异已写入 ADJUST 流水');
      setCounted({});
      setReasons({});
      setRemark('');
      setLocationId(undefined);
      onCreated();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '盘点失败');
    }
  }

  return (
    <Modal
      title="新建库存盘点"
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      confirmLoading={create.isPending}
      okText="盘点过账"
      width={900}
    >
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <Space wrap>
          <span>盘点库位</span>
          <Select
            style={{ width: 240 }}
            placeholder="选择总仓或门店"
            value={locationId}
            onChange={(v) => {
              setLocationId(v);
              setCounted({});
              setReasons({});
            }}
            options={locations.map((l) => ({
              value: l.id,
              label: `${l.name}${l.type === 'WAREHOUSE' ? '（总仓）' : ''}`,
            }))}
          />
          <Input
            style={{ width: 240 }}
            placeholder="搜索吊牌码 / 品名 / 款号"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            allowClear
          />
        </Space>
        <Table<CandidateRow>
          size="small"
          rowKey="skuId"
          loading={isLoading}
          dataSource={candidates}
          pagination={false}
          scroll={{ y: 300, x: 760 }}
          columns={[
            { title: '吊牌码', dataIndex: 'skuCode', width: 160 },
            { title: '品名', dataIndex: 'productName' },
            {
              title: '色/码',
              key: 'cs',
              width: 80,
              render: (_v, r) => `${r.color}/${r.size}`,
            },
            { title: '系统数', dataIndex: 'systemQty', width: 80 },
            {
              title: '实点数',
              key: 'counted',
              width: 110,
              render: (_v, r) => (
                <InputNumber
                  size="small"
                  min={0}
                  value={counted[r.skuId] ?? null}
                  onChange={(v) =>
                    setCounted((prev) => ({
                      ...prev,
                      [r.skuId]: v === null || v === undefined ? null : Number(v),
                    }))
                  }
                />
              ),
            },
            {
              title: '差异',
              key: 'diff',
              width: 80,
              render: (_v, r) => {
                const v = counted[r.skuId];
                if (v === null || v === undefined) return '-';
                const diff = v - r.systemQty;
                return (
                  <Tag color={diff > 0 ? 'green' : diff < 0 ? 'red' : 'default'}>
                    {diff > 0 ? `+${diff}` : diff}
                  </Tag>
                );
              },
            },
            {
              title: '差异原因',
              key: 'reason',
              width: 160,
              render: (_v, r) => (
                <Input
                  size="small"
                  placeholder="有差异时填写"
                  value={reasons[r.skuId] ?? ''}
                  onChange={(e) => setReasons((prev) => ({ ...prev, [r.skuId]: e.target.value }))}
                />
              ),
            },
          ]}
        />
        <Input
          placeholder="盘点备注（选填）"
          value={remark}
          onChange={(e) => setRemark(e.target.value)}
        />
        <Typography.Text type="secondary">
          盘点单一次性过账：差异按「实点 - 系统」写 ADJUST
          流水（盘盈加、盘亏减），余额与流水同事务， 操作人记录为当前管理员。
        </Typography.Text>
      </Space>
    </Modal>
  );
}

function StocktakeDetailDrawer({
  stocktakeId,
  onClose,
}: {
  stocktakeId: string | null;
  onClose: () => void;
}) {
  const { data: row } = useTrpcQuery<StocktakeRow>(
    'inventory.stocktake',
    { id: stocktakeId },
    { enabled: !!stocktakeId },
  );
  return (
    <Drawer
      title={row ? `盘点单 ${row.stocktakeNo}` : '盘点单'}
      open={!!stocktakeId}
      onClose={onClose}
      width={820}
      destroyOnHidden
    >
      {row && (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Space wrap>
            <span>库位：{row.location?.name}</span>
            <span>盘点时间：{fmtTime(row.createdAt)}</span>
            <span>
              操作人：{row.operatorType === 'EMPLOYEE' ? '员工' : '管理员'} {row.operatorId ?? ''}
            </span>
          </Space>
          {row.remark && <Typography.Text type="secondary">备注：{row.remark}</Typography.Text>}
          <Table<StocktakeItem>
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
              { title: '系统数', dataIndex: 'systemQty', width: 80 },
              { title: '实点数', dataIndex: 'countedQty', width: 80 },
              {
                title: '差异',
                dataIndex: 'diffQty',
                width: 80,
                render: (v: number) => (
                  <Tag color={v > 0 ? 'green' : v < 0 ? 'red' : 'default'}>
                    {v > 0 ? `+${v}` : v}
                  </Tag>
                ),
              },
              { title: '原因', dataIndex: 'reason', render: (v: string | null) => v || '-' },
            ]}
          />
        </Space>
      )}
    </Drawer>
  );
}

export function StocktakeListPage() {
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  return (
    <>
      <StandardListPage<StocktakeRow>
        resource="inventory"
        title="库存盘点"
        meta={{ method: 'stocktakes' }}
        columns={columns}
        hideCreateButton
        searchFields={[{ field: 'search', placeholder: '盘点单号 / 吊牌码 / 品名 / 备注' }]}
        specialActions={
          <PermissionGuard permission="inventory:adjust">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新建盘点
            </Button>
          </PermissionGuard>
        }
        renderRowActions={(record) => (
          <Button type="link" size="small" onClick={() => setDetailId(record.id)}>
            详情
          </Button>
        )}
      />
      <CreateStocktakeModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          setCreateOpen(false);
          void queryClient.invalidateQueries();
        }}
      />
      <StocktakeDetailDrawer stocktakeId={detailId} onClose={() => setDetailId(null)} />
    </>
  );
}
