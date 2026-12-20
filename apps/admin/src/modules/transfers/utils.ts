export const TRANSFER_STATUS_META: Record<string, { label: string; color: string }> = {
  DRAFT: { label: '草稿', color: 'default' },
  PICKING: { label: '拣货中', color: 'processing' },
  SHIPPED: { label: '已发货（在途）', color: 'blue' },
  RECEIVED: { label: '已收货', color: 'green' },
  CLOSED: { label: '已结案', color: 'default' },
  CANCELLED: { label: '已取消', color: 'red' },
};

export const TRANSFER_STATUS_OPTIONS = Object.entries(TRANSFER_STATUS_META).map(
  ([value, meta]) => ({ value, label: meta.label }),
);
