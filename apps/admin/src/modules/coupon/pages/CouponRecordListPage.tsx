import { useState } from 'react';
import { Tooltip } from 'antd';
import type { ColumnType } from 'antd/es/table';
import { Link } from 'react-router-dom';
import { useList } from '@refinedev/core';
import { StandardListPage } from '../../../shared/components/StandardListPage';
import { PermissionGuard } from '../../../shared/components/PermissionGuard';
import { CouponGrantModal, GrantEntryButton } from '../components/CouponGrantModal';
import type { ActiveTemplateOption } from '../components/couponGrantLogic';
import {
  CouponStatusTag,
  CouponClaimStatusTag,
  CouponTouchStatusTag,
} from '../components/CouponStatusTag';

interface CouponRecord {
  id: string;
  token: string;
  status: string;
  expireAt: string;
  redeemedAt?: string | null;
  issuedByMemberUserid: string;
  template: { id: string; name: string } | null;
  contact: { id: string; nickname?: string | null; externalUserId?: string | null } | null;
  claimedUser: { id: string; username?: string | null } | null;
  order: { id: string; orderNo: string; status: string } | null;
  claimStatus?: string | null;
  claimedUserName?: string | null;
  touchStatus?: string | null;
  [key: string]: unknown;
}

const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

const columns: ColumnType<CouponRecord>[] = [
  {
    title: '兑换码',
    dataIndex: 'token',
    key: 'token',
    width: 100,
    render: (v: string) => <Tooltip title={v}>{v.slice(0, 8)}…</Tooltip>,
  },
  {
    title: '卡名',
    key: 'template',
    width: 180,
    render: (_v, r) => r.template?.name ?? '-',
  },
  {
    title: '客户',
    key: 'contact',
    width: 140,
    render: (_v, r) => r.contact?.nickname || r.contact?.externalUserId || '-',
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 90,
    render: (val: string) => <CouponStatusTag status={val} />,
  },
  {
    title: '领取状态',
    key: 'claimStatus',
    width: 100,
    render: (_v, r) => (r.claimStatus ? <CouponClaimStatusTag status={r.claimStatus} /> : '-'),
  },
  {
    title: '领取人',
    key: 'claimedUserName',
    width: 110,
    render: (_v, r) => r.claimedUserName || '-',
  },
  {
    title: '触达状态',
    key: 'touchStatus',
    width: 100,
    render: (_v, r) => (r.touchStatus ? <CouponTouchStatusTag status={r.touchStatus} /> : '-'),
  },
  {
    title: '订单',
    key: 'order',
    width: 160,
    render: (_v, r) =>
      r.order ? <Link to={`/orders/${r.order.id}`}>{r.order.orderNo}</Link> : '-',
  },
  {
    title: '发卡销售',
    dataIndex: 'issuedByMemberUserid',
    key: 'member',
    width: 110,
    render: (v: string | null) => v || '-',
  },
  {
    title: '兑换人',
    key: 'claimedUser',
    width: 110,
    render: (_v, r) => r.claimedUser?.username || '-',
  },
  { title: '发放时间', dataIndex: 'createdAt', key: 'createdAt', width: 150, render: fmtTime },
  { title: '过期时间', dataIndex: 'expireAt', key: 'expireAt', width: 150, render: fmtTime },
  { title: '兑换时间', dataIndex: 'redeemedAt', key: 'redeemedAt', width: 150, render: fmtTime },
];

export function CouponRecordListPage() {
  // 定向发券入口：ACTIVE 模板一次拉取，入口空态判断与 Modal 下拉共用
  const [grantOpen, setGrantOpen] = useState(false);
  const { query: templatesQuery, result: templatesResult } = useList({
    resource: 'coupon.template',
    pagination: { pageSize: 500 },
    filters: [{ field: 'status', operator: 'eq', value: 'ACTIVE' }],
  });
  const activeTemplates = (templatesResult?.data ?? []) as ActiveTemplateOption[];

  return (
    <>
      <StandardListPage<CouponRecord>
        resource="coupon.issued"
        title="发卡记录"
        hideCreateButton
        columns={columns}
        specialActions={
          <PermissionGuard permission="coupon:create">
            <GrantEntryButton
              activeCount={activeTemplates.length}
              loading={templatesQuery.isLoading}
              onClick={() => setGrantOpen(true)}
            />
          </PermissionGuard>
        }
        filterFields={[
          {
            field: 'status',
            type: 'select',
            placeholder: '状态',
            options: [
              { value: 'ISSUED', label: '待使用' },
              { value: 'REDEEMED', label: '已兑换' },
              { value: 'EXPIRED', label: '已过期' },
            ],
          },
        ]}
        permissions={{ create: 'coupon:create', update: 'coupon:update', delete: 'coupon:delete' }}
      />
      <CouponGrantModal
        open={grantOpen}
        templates={activeTemplates}
        templatesLoading={templatesQuery.isLoading}
        onClose={() => setGrantOpen(false)}
      />
    </>
  );
}
