export const fmtMoney = (fen?: number | null) =>
  fen === null || fen === undefined ? '-' : `¥${(fen / 100).toFixed(2)}`;

export const fmtTime = (v?: string | null) => (v ? new Date(v).toLocaleString() : '-');

export const PURCHASE_STATUS_META: Record<string, { label: string; color: string }> = {
  DRAFT: { label: '草稿', color: 'default' },
  SUBMITTED: { label: '待收货', color: 'processing' },
  PARTIAL: { label: '部分入库', color: 'warning' },
  RECEIVED: { label: '已入库', color: 'success' },
  CLOSED: { label: '已关单', color: 'default' },
  CANCELLED: { label: '已取消', color: 'error' },
};

export function newKey(): string {
  return `k-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}
