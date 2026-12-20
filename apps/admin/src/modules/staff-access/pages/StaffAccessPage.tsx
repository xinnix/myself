import { useState } from 'react';
import {
  App as AntApp,
  Button,
  Card,
  Form,
  Input,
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
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { useTrpcMutation, useTrpcQuery } from '../../../shared/hooks/useTrpcQuery';
import { fmtTime } from '../../purchase/utils';

type StaffRow = {
  id: string;
  name: string;
  title: string | null;
  wecomUserid: string | null;
  storeId: string | null;
  store: { id: string; name: string; type: string } | null;
  isActive: boolean;
  bound: boolean;
  boundAt: string | null;
  activeInvite: { id: string; code: string; expiresAt: string; storeId: string | null } | null;
};

type Location = { id: string; name: string; type: string; status: string };

/**
 * 员工端账号（M3 D2 兜底）：分配所属门店 → 生成邀请码 → 员工用本人微信绑定后即可登录员工端。
 * 未接企微时员工可以没有 wecomUserid。
 */
export function StaffAccessPage() {
  const { message } = AntApp.useApp();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [storeTarget, setStoreTarget] = useState<StaffRow | null>(null);
  const [storeValue, setStoreValue] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<{
    code: string;
    expiresAt: string;
    employeeName: string;
  } | null>(null);

  const { data: locations = [] } = useTrpcQuery<Location[]>('inventory.locations');
  const { data: staffList = [], isLoading: staffLoading } = useTrpcQuery<StaffRow[]>('staff.list');
  const filteredStaff = (staffList ?? []).filter(
    (row) => !search.trim() || row.name.includes(search.trim()),
  );
  const locationOptions = locations.map((l) => ({
    value: l.id,
    label: `${l.name}${l.type === 'WAREHOUSE' ? '（总仓）' : ''}`,
  }));

  const createEmployee = useTrpcMutation('staff.createEmployee');
  const updateStore = useTrpcMutation('staff.updateStore');
  const createInvite = useTrpcMutation<{ code: string; expiresAt: string }>('staff.createInvite');

  const refresh = () => queryClient.invalidateQueries();

  const columns: ColumnType<StaffRow>[] = [
    { title: '姓名', dataIndex: 'name', key: 'name', width: 120 },
    { title: '职务', dataIndex: 'title', key: 'title', width: 120, render: (v) => v || '-' },
    {
      title: '所属门店 / 总仓',
      key: 'store',
      render: (_v, r) =>
        r.store?.name ?? <Typography.Text type="secondary">未分配</Typography.Text>,
    },
    {
      title: '微信绑定',
      key: 'bound',
      width: 150,
      render: (_v, r) =>
        r.bound ? (
          <Tag color="green">已绑定 {r.boundAt ? fmtTime(r.boundAt) : ''}</Tag>
        ) : (
          <Tag>未绑定</Tag>
        ),
    },
    {
      title: '有效邀请码',
      key: 'invite',
      width: 200,
      render: (_v, r) =>
        r.activeInvite ? (
          <Space direction="vertical" size={0}>
            <Typography.Text strong copyable>
              {r.activeInvite.code}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              有效期至 {fmtTime(r.activeInvite.expiresAt)}
            </Typography.Text>
          </Space>
        ) : (
          '-'
        ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 230,
      render: (_v, r) => (
        <PermissionGuard permission="staff:manage">
          <Space size="small">
            <Button
              type="link"
              size="small"
              onClick={() => {
                setStoreTarget(r);
                setStoreValue(r.storeId);
              }}
            >
              分配门店
            </Button>
            <Button
              type="link"
              size="small"
              onClick={async () => {
                try {
                  const res = await createInvite.mutateAsync({ employeeId: r.id });
                  setInviteResult({
                    code: res.code,
                    expiresAt: res.expiresAt,
                    employeeName: r.name,
                  });
                  void refresh();
                } catch (err) {
                  message.error(err instanceof Error ? err.message : '生成邀请码失败');
                }
              }}
            >
              生成邀请码
            </Button>
          </Space>
        </PermissionGuard>
      ),
    },
  ];

  return (
    <>
      <Space direction="vertical" style={{ width: '100%' }} size="middle">
        <Space style={{ width: '100%', justifyContent: 'space-between' }}>
          <Typography.Title level={5} style={{ margin: 0 }}>
            员工端账号
          </Typography.Title>
          <PermissionGuard permission="staff:manage">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
              新增员工
            </Button>
          </PermissionGuard>
        </Space>
        <Typography.Text type="secondary">
          员工首次登录员工端（/staff/login）需管理员生成的邀请码 +
          本人微信绑定；未接企微时员工可无企微 userid。
        </Typography.Text>
        <Input
          allowClear
          placeholder="搜索姓名"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ maxWidth: 320 }}
        />
        <Card>
          <Table<StaffRow>
            rowKey="id"
            loading={staffLoading}
            columns={columns}
            dataSource={filteredStaff}
            pagination={false}
            scroll={{ x: 900 }}
          />
        </Card>
      </Space>

      {/* 新增员工 */}
      <Modal
        title="新增员工"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        destroyOnHidden
        footer={null}
      >
        <Form
          layout="vertical"
          onFinish={async (values: { name: string; title?: string; storeId?: string }) => {
            try {
              await createEmployee.mutateAsync({
                name: values.name,
                title: values.title || undefined,
                storeId: values.storeId || undefined,
              });
              message.success('员工已创建');
              setCreateOpen(false);
              void refresh();
            } catch (err) {
              message.error(err instanceof Error ? err.message : '创建失败');
            }
          }}
        >
          <Form.Item name="name" label="姓名" rules={[{ required: true, message: '请输入姓名' }]}>
            <Input placeholder="员工姓名" />
          </Form.Item>
          <Form.Item name="title" label="职务">
            <Input placeholder="如：店员 / 店长 / 仓管" />
          </Form.Item>
          <Form.Item name="storeId" label="所属门店 / 总仓">
            <Select allowClear options={locationOptions} placeholder="可稍后分配" />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={createEmployee.isPending} block>
            保存
          </Button>
        </Form>
      </Modal>

      {/* 分配门店 */}
      <Modal
        title={`分配门店 - ${storeTarget?.name ?? ''}`}
        open={!!storeTarget}
        onCancel={() => setStoreTarget(null)}
        destroyOnHidden
        onOk={async () => {
          if (!storeTarget) return;
          try {
            await updateStore.mutateAsync({ employeeId: storeTarget.id, storeId: storeValue });
            message.success('所属门店已更新');
            setStoreTarget(null);
            void refresh();
          } catch (err) {
            message.error(err instanceof Error ? err.message : '保存失败');
          }
        }}
      >
        <Select
          style={{ width: '100%' }}
          allowClear
          placeholder="选择门店/总仓（清空=不归属）"
          value={storeValue}
          onChange={(v) => setStoreValue(v ?? null)}
          options={locationOptions}
        />
      </Modal>

      {/* 邀请码结果 */}
      <Modal
        title="邀请码已生成"
        open={!!inviteResult}
        onCancel={() => setInviteResult(null)}
        footer={<Button onClick={() => setInviteResult(null)}>关闭</Button>}
      >
        {inviteResult && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Typography.Text>
              请把邀请码发给 <strong>{inviteResult.employeeName}</strong>，员工在员工端
              <Typography.Text code>/staff/login</Typography.Text> 输入邀请码并用本人微信完成绑定。
            </Typography.Text>
            <Typography.Title level={2} copyable style={{ margin: 0, letterSpacing: 4 }}>
              {inviteResult.code}
            </Typography.Title>
            <Typography.Text type="secondary">
              有效期至 {fmtTime(inviteResult.expiresAt)}，生成新邀请码后旧码立即失效。
            </Typography.Text>
          </Space>
        )}
      </Modal>
    </>
  );
}
